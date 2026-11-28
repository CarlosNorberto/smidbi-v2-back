// Tipo de cambio del dólar en Bolivia (Bs por 1 $us), para convertir a dólares lo que esté registrado en bolivianos.
//
// Fuente automática, en este orden:
//   1. Página oficial del Banco Central de Bolivia (tipo de cambio oficial, publicado cada día hábil). Es HTML: si cambia su
//      diseño, el patrón deja de encontrarse y se pasa a las siguientes.
//   2. Servicios gratuitos de terceros que publican ese mismo dato en JSON (sin clave).
// No se usan conversores internacionales genéricos: en pruebas daban un valor distinto al oficial.
//
// En Configuraciones > Generales un superadmin elige: automático (por defecto) o un valor manual fijo. En automático, si no se
// puede consultar ninguna fuente se usa el último valor guardado (manual o el último oficial obtenido) y se avisa.
const axios = require('axios');
const { formatInTimeZone } = require('date-fns-tz');
const md = require('../models');

// Las fechas guardadas están en UTC; al mostrarlas se usa el día de Bolivia.
const localDate = (iso) => formatInTimeZone(new Date(iso), 'America/La_Paz', 'dd/MM/yyyy');

const SETTING = { module: 'moneda', key: 'usd_bob' };
const CACHE_MS = 60 * 60 * 1000; // una hora: el oficial cambia como mucho una vez al día
const TIMEOUT_MS = 8000;
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; consulta-tipo-de-cambio)' };

// Rango de cordura: descarta una página o respuesta mal interpretada.
const isValidRate = (value) => Number.isFinite(value) && value >= 1 && value <= 1000;

const parseDecimal = (text) => {
    const clean = String(text).trim();
    return Number(clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean);
};

const get = (url, options = {}) => axios.get(url, { timeout: TIMEOUT_MS, headers: HEADERS, ...options });

const SOURCES = [
    {
        name: 'Banco Central de Bolivia (tipo de cambio oficial)',
        fetch: async () => {
            const { data } = await get('https://www.bcb.gob.bo/bcb_tco_publico_ultima_cotizacion.php', { responseType: 'text' });
            const text = String(data)
                .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
                .replace(/<[^>]*>/g, ' ')
                .replace(/&nbsp;/g, ' ')
                .replace(/\s+/g, ' ');
            const rate = /ltima cotizaci[^B]{0,20}Bs\s*([\d.,]+)\s*\/\s*\$us/i.exec(text);
            const validity = /VIGENCIA:\s*(.{10,110}?\d{4}.{0,60}?\d{4}|.{10,80}?\d{4})/i.exec(text);
            return rate ? { rate: parseDecimal(rate[1]), validity: validity ? validity[1].trim() : null } : null;
        },
    },
    {
        name: 'factura.bo (publica el oficial del BCB)',
        fetch: async () => {
            const { data } = await get('https://api.factura.bo/ExchangeRate');
            const rate = Number(data?.datos?.usd_bob);
            return rate ? { rate, validity: String(data.datos.vigencia_usd || '').replace(/^VIGENCIA:\s*/i, '') || null } : null;
        },
    },
    {
        name: 'cucu.bo (publica el oficial del BCB)',
        fetch: async () => {
            const { data } = await get('https://apibcb.cucu.bo/api/v1/tc/oficial');
            const rate = Number(data?.tc_oficial?.valor);
            return rate ? { rate, validity: data.tc_oficial.vigencia_desde ? `desde ${data.tc_oficial.vigencia_desde}` : null } : null;
        },
    },
];

let cache = null;
const resetCache = () => { cache = null; };

// Tipo de cambio oficial de internet (con caché). Devuelve { rate, source, validity, fetched_at } o lanza un error.
const fetchOfficialRate = async ({ force = false } = {}) => {
    if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
    const failures = [];
    for (const source of SOURCES) {
        try {
            const result = await source.fetch();
            if (result && isValidRate(result.rate)) {
                const value = { rate: result.rate, source: source.name, validity: result.validity, fetched_at: new Date().toISOString() };
                cache = { at: Date.now(), value };
                return value;
            }
            failures.push(`${source.name}: respuesta sin un valor válido`);
        } catch (error) {
            failures.push(`${source.name}: ${error.message}`);
        }
    }
    console.warn('[tipo de cambio] no se pudo consultar ninguna fuente ->', failures.join(' | '));
    throw new Error('No se pudo consultar el tipo de cambio oficial en este momento.');
};

const readSetting = async () => {
    const row = await md.system_settings.findOne({ where: SETTING });
    const value = row && row.active && row.value && typeof row.value === 'object' ? row.value : {};
    return {
        row,
        mode: value.mode === 'manual' ? 'manual' : 'automatic',
        rate: isValidRate(Number(value.rate)) ? Number(value.rate) : null,
        saved_at: value.saved_at || null,
        last_official: value.last_official && isValidRate(Number(value.last_official.rate)) ? value.last_official : null,
    };
};

const writeSetting = async (value) => {
    const description = 'Tipo de cambio Bs por 1 $us (automático desde el BCB o manual). Se usa para convertir a dólares lo registrado en bolivianos.';
    const row = await md.system_settings.findOne({ where: SETTING });
    if (row) await row.update({ value, active: true, updated_at: new Date() });
    else await md.system_settings.create({ ...SETTING, value, description, active: true });
};

// El tipo de cambio que deben usar los reportes: { rate, source, detail, warning? }. Lanza un error si no hay ninguno.
const getRateForReports = async () => {
    const setting = await readSetting();
    if (setting.mode === 'manual' && setting.rate) {
        return { rate: setting.rate, source: 'Valor manual de Configuraciones', detail: setting.saved_at ? `guardado el ${localDate(setting.saved_at)}` : null };
    }
    try {
        const official = await fetchOfficialRate();
        // Se recuerda el último oficial obtenido, por si más adelante no hay conexión.
        if (setting.last_official?.rate !== official.rate) {
            await writeSetting({ mode: setting.mode, rate: setting.rate, saved_at: setting.saved_at, last_official: official }).catch(() => {});
        }
        return { rate: official.rate, source: official.source, detail: official.validity };
    } catch (error) {
        const backup = setting.last_official || (setting.rate ? { rate: setting.rate, source: 'Valor guardado en Configuraciones' } : null);
        if (!backup) throw new Error(`${error.message} Cargue un valor manual en Configuraciones > Generales.`);
        return {
            rate: Number(backup.rate),
            source: backup.source,
            detail: backup.fetched_at ? `obtenido el ${localDate(backup.fetched_at)}` : null,
            warning: 'No se pudo consultar el tipo de cambio actual: se usó el último valor guardado.',
        };
    }
};

module.exports = { fetchOfficialRate, getRateForReports, readSetting, writeSetting, resetCache, isValidRate };
