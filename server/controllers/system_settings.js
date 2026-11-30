const md = require('../models');
const { resetAICache, getActiveProvider, getPowerInfo, MODULE: AI_MODULE } = require('../assistant_ai/providers');
const { Op } = require('sequelize');
const { powerKey, parsePower, modelsToTest } = require('../assistant_ai/providers/power');
const { AiError } = require('../assistant_ai/providers/ai_error');

// ---- Modelos de la IA del asistente (equipo y cliente) -------------------------------------------------------------
// Todo lo del módulo del asistente (proveedor, API key y potencia) tiene sus propias rutas, que validan y prueban antes
// de guardar (ver controllers/ai_config.js y getAiPower/saveAiPower aquí). Las rutas genéricas no lo leen ni lo escriben:
// así la API key nunca llega al navegador.
const isAiSetting = (module) => module === AI_MODULE;
const AI_ELSEWHERE = 'Esto se configura en la tarjeta "Asistente IA" de Configuraciones > Generales.';

// Explica en español, y sin términos técnicos, por qué OpenAI no aceptó el modelo.
const explainModelError = (model, error) => {
    const status = error?.status;
    const detail = String(error?.message || '');
    if (status === 404 || /does not exist|not found|do not have access/i.test(detail)) {
        return `El modelo "${model}" no existe o su cuenta de OpenAI no tiene acceso a él. Elija uno de la lista.`;
    }
    if (status === 400) {
        return `El modelo "${model}" no es compatible con el chat del asistente. Elija otro de la lista.`;
    }
    if (status === 401 || status === 403) return 'La API key de la IA no es válida: actualícela antes de cambiar el modelo.';
    if (status === 429) return 'La cuenta de la IA no tiene saldo o alcanzó su límite de uso: no se pudo probar el modelo.';
    if (/timeout|timed out|ETIMEDOUT|aborted/i.test(`${detail} ${error?.name}`)) {
        return `El modelo "${model}" tardó demasiado en responder la prueba. Pruebe con otro o intente de nuevo.`;
    }
    return `No se pudo probar el modelo "${model}": ${detail || 'error desconocido'}.`;
};

// Devuelve un mensaje de error si el modelo no sirve, o null si pasó la prueba.
const checkModel = async (value) => {
    const model = typeof value === 'string' ? value.trim() : '';
    if (!model || model.length > 100 || !/^[\w.:-]+$/.test(model)) return 'El nombre del modelo no es válido.';
    let provider;
    try {
        provider = await getActiveProvider();
    } catch (error) {
        if (error instanceof AiError) return 'Primero configure la API key de la IA: sin ella no se puede probar el modelo.';
        throw error;
    }
    try {
        await provider.module.testModel(provider.apiKey, model);
        return null;
    } catch (error) {
        return explainModelError(model, error);
    }
};

const powerResponse = ({ stored, ...info }) => info;

// GET /system_settings/ai_power — nivel de potencia, parejas de modelos de cada nivel y modelos en uso (solo superadmin).
const getAiPower = async (req, res) => {
    try {
        res.json(powerResponse(await getPowerInfo()));
    } catch (error) {
        if (error instanceof AiError) return res.status(400).json({ error: error.message });
        res.status(500).json({ error: 'Error interno del servidor: ' + error.message });
    }
};

// PUT /system_settings/ai_power { level, levels } — prueba con una llamada real los modelos que hace falta (los que
// cambiaron y los del nivel elegido si es nuevo) y solo guarda si todos funcionan.
const saveAiPower = async (req, res) => {
    try {
        const power = parsePower(req.body);
        if (!power) {
            return res.status(400).json({ error: 'Elija un nivel del 1 al 3 e indique los dos modelos de cada nivel.' });
        }
        const info = await getPowerInfo();
        const pending = modelsToTest(power, info.stored, info.defaults);
        const problems = (await Promise.all(pending.map((model) => checkModel(model)))).filter(Boolean);
        if (problems.length) {
            return res.status(400).json({ error: [...new Set(problems)].join(' ') });
        }
        const key = powerKey(info.provider);
        const existing = await md.system_settings.findOne({ where: { module: AI_MODULE, key } });
        if (existing) {
            await existing.update({ value: power, active: true, updated_at: new Date() });
        } else {
            await md.system_settings.create({
                module: AI_MODULE, key, value: power, active: true,
                description: 'Nivel de potencia del asistente IA y parejas de modelos de cada nivel',
            });
        }
        resetAICache();
        res.json(powerResponse(await getPowerInfo()));
    } catch (error) {
        if (error instanceof AiError) return res.status(400).json({ error: error.message });
        res.status(500).json({ error: 'Error interno del servidor: ' + error.message });
    }
};

// GET /system_settings/ai_models — modelos de chat de la cuenta de la IA y los que están en uso (solo superadmin).
const getAiModels = async (req, res) => {
    try {
        const provider = await getActiveProvider();
        const models = await provider.module.listModels(provider.apiKey);
        const current = {};
        for (const tier of ['smart', 'fast']) {
            const row = await md.system_settings.findOne({ where: { module: AI_MODULE, key: `${provider.name}_model_${tier}`, active: true } });
            current[tier] = (typeof row?.value === 'string' && row.value.trim()) || provider.module.DEFAULT_MODELS?.[tier] || null;
        }
        res.json({ provider: provider.name, models, current, defaults: provider.module.DEFAULT_MODELS || {} });
    } catch (error) {
        if (error instanceof AiError) {
            return res.status(error.code === 'AI_NOT_CONFIGURED' ? 400 : 502).json({ error: error.message });
        }
        res.status(500).json({ error: 'Error interno del servidor: ' + error.message });
    }
};

const getAll = async (req, res) => {
    try {
        const { module } = req.query;
        const where = { module: { [Op.ne]: AI_MODULE } };
        if (module) where.module = { [Op.and]: [{ [Op.eq]: module }, { [Op.ne]: AI_MODULE }] };
        const settings = await md.system_settings.findAll({
            where,
            order: [['module', 'ASC'], ['key', 'ASC']],
        });
        res.json(settings);
    } catch (error) {
        res.status(500).json({
            error: 'Error interno del servidor: ' + error.message,
        });
    }
};

const getById = async (req, res) => {
    try {
        const { id } = req.params;
        const setting = await md.system_settings.findByPk(id);
        if (!setting || isAiSetting(setting.module)) {
            return res.status(404).json({ error: 'Configuración no encontrada' });
        }
        res.json(setting);
    } catch (error) {
        res.status(500).json({
            error: 'Error interno del servidor: ' + error.message,
        });
    }
};

const create = async (req, res) => {
    try {
        const { module, key, value, description, active } = req.body;
        if (!module || !key || value === undefined) {
            return res
                .status(400)
                .json({ error: 'module, key y value son requeridos' });
        }
        if (isAiSetting(module)) {
            return res.status(400).json({ error: AI_ELSEWHERE });
        }
        const newSetting = await md.system_settings.create({
            module,
            key,
            value,
            description,
            active: active ?? true,
        });
        res.status(201).json(newSetting);
    } catch (error) {
        if (error.name === 'SequelizeUniqueConstraintError') {
            return res
                .status(409)
                .json({ error: 'Ya existe una configuración con ese module y key' });
        }
        res.status(500).json({
            error: 'Error interno del servidor: ' + error.message,
        });
    }
};

const update = async (req, res) => {
    try {
        const { id } = req.params;
        const setting = await md.system_settings.findByPk(id);
        if (!setting) {
            return res.status(404).json({ error: 'Configuración no encontrada' });
        }
        const { module, key, value, description, active } = req.body;
        const payload = { updated_at: new Date() };
        if (module !== undefined) payload.module = module;
        if (key !== undefined) payload.key = key;
        if (value !== undefined) payload.value = value;
        if (description !== undefined) payload.description = description;
        if (active !== undefined) payload.active = active;
        if (isAiSetting(setting.module) || isAiSetting(payload.module)) {
            return res.status(400).json({ error: AI_ELSEWHERE });
        }
        await setting.update(payload);
        res.json(setting);
    } catch (error) {
        if (error.name === 'SequelizeUniqueConstraintError') {
            return res
                .status(409)
                .json({ error: 'Ya existe una configuración con ese module y key' });
        }
        res.status(500).json({
            error: 'Error interno del servidor: ' + error.message,
        });
    }
};

const remove = async (req, res) => {
    try {
        const { id } = req.params;
        const setting = await md.system_settings.findByPk(id);
        if (!setting) {
            return res.status(404).json({ error: 'Configuración no encontrada' });
        }
        if (isAiSetting(setting.module)) {
            return res.status(400).json({ error: AI_ELSEWHERE });
        }
        await setting.destroy();
        res.json({ message: 'Configuración eliminada correctamente' });
    } catch (error) {
        res.status(500).json({
            error: 'Error interno del servidor: ' + error.message,
        });
    }
};

module.exports = {
    getAiPower,
    saveAiPower,
    getAiModels,
    getAll,
    getById,
    create,
    update,
    remove,
};
