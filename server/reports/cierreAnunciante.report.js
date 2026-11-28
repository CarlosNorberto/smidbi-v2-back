// "Cierre por anunciante": consolidado mensual de UN cliente con todas sus campañas, para cierres y facturación.
//
// Reglas:
// - El período se arma por las FECHAS DE LOS REPORTES (no por el mes escrito en la campaña, que puede no coincidir): entran los
//   reportes cuyas fechas tocan el mes.
// - Monto a facturar = PRESUPUESTO CONTRATADO (lo aprobado con el cliente), no el "gastado" que calcula el sistema (es una
//   estimación). Si un reporte cruza de un mes a otro, a cada mes le toca la parte proporcional a sus días (devengado). Se
//   calcula por diferencia de acumulados, así la suma de todos los meses da exactamente el presupuesto.
// - Todo en dólares. Lo registrado en bolivianos se convierte con el tipo de cambio (ver services/exchangeRateService.js).
// - Resultados: objetivo principal proyectado, logrado total (suma de los días) y logrado dentro del mes.
// - Solo reportes, campañas y categorías activos. Si hay reportes activos del mes en una campaña o categoría inactiva, no se
//   suman pero se AVISA (para que no quede algo sin facturar sin que nadie lo note).
const md = require('../models');
const { Op } = require('sequelize');
const { getRateForReports } = require('../services/exchangeRateService');
const { getFechaActualLaPaz } = require('../helps');

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DAY_MS = 86400000;

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const isBolivianos = (moneda) => /^\s*(bs|bob|boliv)/i.test(moneda || '');
const toDay = (value) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
    return match ? Date.UTC(+match[1], +match[2] - 1, +match[3]) / DAY_MS : null;
};
const dayToText = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const formatDate = (text) => (text ? String(text).slice(0, 10).split('-').reverse().join('/') : '');
const asNumberKey = (text) => Number(text.replace(/-/g, ''));

const periodOf = (month) => {
    const [year, m] = month.split('-').map(Number);
    const from = Date.UTC(year, m - 1, 1) / DAY_MS;
    const to = Date.UTC(year, m, 0) / DAY_MS;
    return { from, to, fromText: dayToText(from), toText: dayToText(to), label: `${MONTHS[m - 1]} ${year}` };
};

// Parte del monto que corresponde a [from, to] de un reporte que va de ini a fin (todos como número de día).
const accrued = (amount, ini, fin, from, to) => {
    const total = fin - ini + 1;
    const upTo = (day) => round2((amount * Math.min(Math.max(day - ini + 1, 0), total)) / total);
    return round2(upTo(to) - upTo(from - 1));
};

// Logrado (objetivo principal) de cada reporte: en total y dentro del período. Una sola consulta para todos.
const fetchAchieved = async (reportIds, period) => {
    if (reportIds.length === 0) return {};
    const rows = await md.sequelize.query(
        `SELECT d.id_reporte AS id,
                COALESCE(SUM(d.valor), 0) AS total,
                COALESCE(SUM(d.valor) FILTER (WHERE d.anio * 10000 + d.mes * 100 + d.dia BETWEEN :from AND :to), 0) AS periodo
         FROM reporte_dia d
         JOIN reportes r ON r.id = d.id_reporte AND r.id_objetivo = d.id_objetivo
         WHERE d.id_reporte IN (:ids)
         GROUP BY d.id_reporte`,
        {
            replacements: { ids: reportIds, from: asNumberKey(period.fromText), to: asNumberKey(period.toText) },
            type: md.sequelize.QueryTypes.SELECT,
        },
    );
    return Object.fromEntries(rows.map((r) => [r.id, { total: Number(r.total), period: Number(r.periodo) }]));
};

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

const fetchClosing = async ({ company_id, month }) => {
    const companyId = Number(company_id);
    if (!Number.isInteger(companyId) || companyId <= 0) throw fail('El cliente no es válido.');
    const company = await md.empresas.findByPk(companyId, { attributes: ['id', 'nombre'] });
    if (!company) throw fail('No se encontró el cliente.', 404);
    const period = periodOf(month);

    const found = await md.reportes.findAll({
        where: {
            activo: true,
            presupuesto: { [Op.ne]: null },
            fecha_ini: { [Op.lte]: period.toText },
            fecha_fin: { [Op.gte]: period.fromText },
        },
        attributes: ['id', 'nombre', 'fecha_ini', 'fecha_fin', 'presupuesto', 'objetivo_proyectado', 'id_objetivo'],
        include: [
            {
                model: md.campanas,
                as: 'campana',
                required: true,
                attributes: ['id', 'nombre', 'moneda', 'activo'],
                include: [{ model: md.categorias, as: 'categoria', required: true, attributes: ['id', 'nombre', 'activo'], where: { id_empresa: companyId } }],
            },
            { model: md.plataformas, as: 'plataforma', attributes: ['id', 'plataforma'] },
            { model: md.objetivos, as: 'objetivo', attributes: ['id', 'objetivo'] },
        ],
    });

    const valid = found.filter((r) => toDay(r.fecha_fin) >= toDay(r.fecha_ini));
    const included = valid.filter((r) => r.campana.activo && r.campana.categoria.activo);
    const excluded = valid.filter((r) => !(r.campana.activo && r.campana.categoria.activo));

    // El tipo de cambio solo se consulta si hace falta (hoy casi todo está en dólares).
    const needsRate = included.some((r) => isBolivianos(r.campana.moneda));
    let exchange = null;
    if (needsRate) {
        try {
            exchange = await getRateForReports();
        } catch (error) {
            throw fail(error.message, 409);
        }
    }

    const achieved = await fetchAchieved(included.map((r) => r.id), period);
    const today = toDay(getFechaActualLaPaz());

    const compare = (a, b) => String(a || '').localeCompare(String(b || ''), 'es', { sensitivity: 'base' });
    const rows = included
        .map((r) => {
            const ini = toDay(r.fecha_ini);
            const fin = toDay(r.fecha_fin);
            const bolivianos = isBolivianos(r.campana.moneda);
            const original = Number(r.presupuesto) || 0;
            const budget = bolivianos ? round2(original / exchange.rate) : round2(original);
            const projected = Number(r.objetivo_proyectado) || 0;
            const done = achieved[r.id] || { total: 0, period: 0 };
            return {
                reporte_id: r.id,
                categoria_id: r.campana.categoria.id,
                categoria: r.campana.categoria.nombre,
                campana_id: r.campana.id,
                campana: r.campana.nombre,
                reporte: r.nombre,
                plataforma: r.plataforma?.plataforma || 'Sin plataforma',
                fecha_ini: String(r.fecha_ini).slice(0, 10),
                fecha_fin: String(r.fecha_fin).slice(0, 10),
                estado: fin >= today ? 'En curso' : 'Finalizado',
                dias_periodo: Math.min(fin, period.to) - Math.max(ini, period.from) + 1,
                dias_total: fin - ini + 1,
                presupuesto: budget,
                facturable: accrued(budget, ini, fin, period.from, period.to),
                monto_bs: bolivianos ? original : null,
                objetivo: r.objetivo?.objetivo || '—',
                proyectado: Math.round(projected),
                logrado: done.total,
                logrado_periodo: done.period,
                efectividad: projected > 0 ? Math.round((done.total / projected) * 1000) / 10 : null,
            };
        })
        .sort((a, b) =>
            compare(a.categoria, b.categoria) || compare(a.campana, b.campana) || a.campana_id - b.campana_id
            || compare(a.fecha_ini, b.fecha_ini) || a.reporte_id - b.reporte_id);

    const sum = (list, key) => round2(list.reduce((acc, item) => acc + item[key], 0));

    const campaigns = [];
    for (const row of rows) {
        let campaign = campaigns[campaigns.length - 1];
        if (!campaign || campaign.id !== row.campana_id) {
            campaign = { id: row.campana_id, nombre: row.campana, categoria: row.categoria, rows: [] };
            campaigns.push(campaign);
        }
        campaign.rows.push(row);
    }
    campaigns.forEach((c) => {
        c.presupuesto = sum(c.rows, 'presupuesto');
        c.facturable = sum(c.rows, 'facturable');
    });

    const byPlatform = {};
    rows.forEach((r) => (byPlatform[r.plataforma] ||= []).push(r));
    const total = sum(rows, 'facturable');
    const platforms = Object.entries(byPlatform)
        .map(([plataforma, list]) => ({
            plataforma,
            reportes: list.length,
            facturable: sum(list, 'facturable'),
            porcentaje: total > 0 ? Math.round((sum(list, 'facturable') / total) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.facturable - a.facturable);

    const warnings = [];
    if (excluded.length) {
        const names = [...new Set(excluded.map((r) => r.campana.nombre))];
        warnings.push(`${excluded.length} reporte(s) del mes NO se incluyen porque su campaña o categoría está inactiva: ${names.slice(0, 5).join(', ')}${names.length > 5 ? '…' : ''}.`);
    }
    if (exchange?.warning) warnings.push(exchange.warning);

    return {
        company: { id: company.id, nombre: company.nombre },
        month,
        period: { from: period.fromText, to: period.toText, label: period.label },
        rows,
        campaigns,
        platforms,
        exchange,
        warnings,
        totals: {
            facturable: total,
            presupuesto: sum(rows, 'presupuesto'),
            campanas: campaigns.length,
            reportes: rows.length,
            prorrateados: rows.filter((r) => r.dias_periodo < r.dias_total).length,
            en_curso: rows.filter((r) => r.estado === 'En curso').length,
        },
    };
};

const exchangeText = (exchange) =>
    exchange ? `Bs ${exchange.rate.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} por $us · ${exchange.source}${exchange.detail ? ` (${exchange.detail})` : ''}` : null;

// Definición para la sección de Reportes (pantalla y Excel genéricos) + el PDF propio.
const report = {
    id: 'cierre-anunciante',
    title: 'Cierre por anunciante',
    description: 'Consolidado mensual de un cliente con todas sus campañas, para cierres y facturación. Descargable en PDF.',
    params: [
        { key: 'company_id', label: 'Cliente', type: 'company', required: true },
        { key: 'month', label: 'Mes', type: 'month', required: true },
    ],
    build: async (params) => {
        const data = await fetchClosing(params);
        const summary = [
            { key: 'client', label: 'Cliente', value: data.company.nombre, type: 'text' },
            { key: 'billable', label: `A facturar en ${data.period.label} ($us)`, value: data.totals.facturable, type: 'money' },
            { key: 'budget', label: 'Presupuesto contratado de esos reportes ($us)', value: data.totals.presupuesto, type: 'money' },
            { key: 'campaigns', label: 'Campañas', value: data.totals.campanas, type: 'integer' },
            { key: 'reports', label: 'Reportes', value: data.totals.reportes, type: 'integer' },
        ];
        if (data.exchange) summary.push({ key: 'rate', label: 'Tipo de cambio usado (Bs por $us)', value: data.exchange.rate, type: 'money' });
        return {
            columns: [
                { key: 'campana', title: 'Campaña', type: 'text' },
                { key: 'categoria', title: 'Categoría', type: 'text' },
                { key: 'reporte', title: 'Reporte', type: 'text' },
                { key: 'plataforma', title: 'Plataforma', type: 'text' },
                { key: 'fechas', title: 'Fechas', type: 'text' },
                { key: 'estado', title: 'Estado', type: 'text' },
                { key: 'dias', title: 'Días en el mes', type: 'text' },
                { key: 'presupuesto', title: 'Presupuesto ($us)', type: 'money' },
                { key: 'facturable', title: 'A facturar ($us)', type: 'money' },
                { key: 'objetivo', title: 'Objetivo', type: 'text' },
                { key: 'proyectado', title: 'Proyectado', type: 'integer' },
                { key: 'logrado', title: 'Logrado total', type: 'integer' },
                { key: 'logrado_periodo', title: 'Logrado en el mes', type: 'integer' },
                { key: 'efectividad', title: 'Efectividad', type: 'percent' },
                { key: 'nota', title: 'Nota', type: 'text' },
            ],
            rows: data.rows.map((r) => ({
                ...r,
                id: r.reporte_id,
                fechas: `${formatDate(r.fecha_ini)} - ${formatDate(r.fecha_fin)}`,
                dias: `${r.dias_periodo} de ${r.dias_total}`,
                nota: r.monto_bs !== null ? `Registrado en Bs ${r.monto_bs}` : '',
            })),
            summary,
            notices: [
                ...data.warnings,
                ...(data.exchange ? [`Montos en bolivianos convertidos a dólares: ${exchangeText(data.exchange)}.`] : []),            ],
        };
    },
    buildPdf: async (params) => {
        const data = await fetchClosing(params);
        if (data.rows.length === 0) throw fail('El cliente no tiene reportes con fechas en ese mes.', 404);
        const { renderClosingPdf } = require('./cierreAnunciantePdf');
        const safeName = data.company.nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'cliente';
        return { buffer: await renderClosingPdf({ ...data, exchangeText: exchangeText(data.exchange) }), fileName: `cierre_${safeName}_${data.month}.pdf` };
    },
};

module.exports = { report, fetchClosing, accrued };
