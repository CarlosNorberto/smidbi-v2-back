// Proveedor y API key del asistente IA (tarjeta "Asistente IA" de Configuraciones, solo superadmin).
//
// La clave NUNCA se envía al navegador: solo si está cargada y sus últimos 4 caracteres. Antes de guardarla se comprueba
// con el proveedor, así no se puede dejar el asistente con una clave que no funciona.
const md = require('../models');
const { PROVIDERS, MODULE, resetAICache } = require('../assistant_ai/providers');

const keyName = (provider) => `${provider}_api_key`;

const findSetting = (key) => md.system_settings.findOne({ where: { module: MODULE, key } });

const readText = async (key) => {
    const setting = await findSetting(key);
    return setting?.active && typeof setting.value === 'string' ? setting.value.trim() : '';
};

const saveSetting = async (key, value, description, transaction) => {
    const existing = await md.system_settings.findOne({ where: { module: MODULE, key }, transaction });
    if (existing) {
        await existing.update({ value, active: true, updated_at: new Date() }, { transaction });
    } else {
        await md.system_settings.create({ module: MODULE, key, value, description, active: true }, { transaction });
    }
};

const buildConfig = async () => {
    const keys = {};
    for (const name of Object.keys(PROVIDERS)) {
        const apiKey = await readText(keyName(name));
        keys[name] = { configured: !!apiKey, hint: apiKey.length >= 12 ? apiKey.slice(-4) : null };
    }
    // El proveedor elegido: el guardado o, en instalaciones que solo cargaron la clave, el que ya tiene una.
    const stored = await readText('provider');
    const provider = PROVIDERS[stored] ? stored : (Object.keys(keys).find((name) => keys[name].configured) ?? null);
    return {
        providers: Object.entries(PROVIDERS).map(([value, p]) => ({ value, label: p.LABEL })),
        provider,
        keys,
    };
};

const getAiConfig = async (req, res) => {
    try {
        res.json(await buildConfig());
    } catch (error) {
        res.status(500).json({ error: 'Error interno del servidor: ' + error.message });
    }
};

// PUT /system_settings/ai_config/key { provider, api_key } — comprueba la clave con el proveedor y, si funciona, la
// guarda y deja ese proveedor como el activo.
const saveApiKey = async (req, res) => {
    try {
        const { provider } = req.body;
        const apiKey = typeof req.body.api_key === 'string' ? req.body.api_key.trim() : '';
        if (!Object.hasOwn(PROVIDERS, provider)) {
            return res.status(400).json({ error: 'Elija un proveedor de IA válido.' });
        }
        if (!apiKey || apiKey.length > 500 || /\s/.test(apiKey)) {
            return res.status(400).json({ error: 'Ingrese la API key completa, sin espacios.' });
        }
        try {
            await PROVIDERS[provider].listModels(apiKey);
        } catch (error) {
            const reason = error?.code === 'AI_INVALID_KEY'
                ? 'El proveedor no aceptó la API key. Revise que esté completa y activa.'
                : 'No se pudo comprobar la API key con el proveedor. Intente de nuevo en unos minutos.';
            return res.status(400).json({ error: reason });
        }
        await md.sequelize.transaction(async (transaction) => {
            await saveSetting('provider', provider, 'Proveedor de IA que usa el asistente', transaction);
            await saveSetting(keyName(provider), apiKey, `API key de ${PROVIDERS[provider].LABEL} que usa el asistente IA`, transaction);
        });
        resetAICache();
        res.json(await buildConfig());
    } catch (error) {
        res.status(500).json({ error: 'Error interno del servidor: ' + error.message });
    }
};

// DELETE /system_settings/ai_config/key/:provider — quita la clave: el asistente deja de funcionar hasta cargar otra.
const removeApiKey = async (req, res) => {
    try {
        const { provider } = req.params;
        if (!Object.hasOwn(PROVIDERS, provider)) {
            return res.status(400).json({ error: 'Elija un proveedor de IA válido.' });
        }
        await md.system_settings.destroy({ where: { module: MODULE, key: keyName(provider) } });
        resetAICache();
        res.json(await buildConfig());
    } catch (error) {
        res.status(500).json({ error: 'Error interno del servidor: ' + error.message });
    }
};

module.exports = { getAiConfig, saveApiKey, removeApiKey };
