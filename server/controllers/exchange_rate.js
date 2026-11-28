// Tipo de cambio (Bs por $us) en Configuraciones > Generales. Solo superadmin (ver routes/index.js).
const { fetchOfficialRate, readSetting, writeSetting, isValidRate } = require('../services/exchangeRateService');

const present = async ({ force = false } = {}) => {
    const setting = await readSetting();
    let official = null;
    let officialError = null;
    try {
        official = await fetchOfficialRate({ force });
    } catch (error) {
        officialError = error.message;
    }
    return {
        mode: setting.mode,
        rate: setting.rate,
        saved_at: setting.saved_at,
        last_official: setting.last_official,
        official,
        official_error: officialError,
    };
};

// GET /system_settings/exchange_rate?refresh=1 — lo configurado y el oficial de este momento.
const getExchangeRate = async (req, res) => {
    try {
        res.json(await present({ force: req.query.refresh === '1' }));
    } catch (error) {
        res.status(500).json({ error: `No se pudo leer el tipo de cambio: ${error.message}` });
    }
};

// PUT /system_settings/exchange_rate { mode: 'automatic' | 'manual', rate }
// En manual el valor es obligatorio; en automático es opcional y queda como respaldo.
const saveExchangeRate = async (req, res) => {
    try {
        const { mode, rate } = req.body;
        if (!['automatic', 'manual'].includes(mode)) return res.status(400).json({ error: 'El modo del tipo de cambio no es válido.' });
        const hasRate = rate !== undefined && rate !== null && rate !== '';
        if (mode === 'manual' && !hasRate) return res.status(400).json({ error: 'En modo manual debe indicar el tipo de cambio.' });
        if (hasRate && !isValidRate(Number(rate))) return res.status(400).json({ error: 'El tipo de cambio debe ser un número entre 1 y 1000.' });

        const current = await readSetting();
        await writeSetting({
            mode,
            rate: hasRate ? Math.round(Number(rate) * 10000) / 10000 : current.rate,
            saved_at: new Date().toISOString(),
            last_official: current.last_official,
        });
        res.json(await present());
    } catch (error) {
        res.status(500).json({ error: `No se pudo guardar el tipo de cambio: ${error.message}` });
    }
};

module.exports = { getExchangeRate, saveExchangeRate };
