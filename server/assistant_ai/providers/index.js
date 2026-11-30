const md = require('../../models');
const { AiError } = require('./ai_error');
const { powerKey, parsePower, activePair } = require('./power');

// Capa aislada de conexión con la IA. El resto del asistente solo conoce:
//
//   const ai = await getAI();
//   const text = await ai.complete({ system, user, json, tier, maxTokens });
//
//   tier: 'smart' (respuestas completas) | 'fast' (tareas cortas y baratas). Cada proveedor lo traduce a su modelo.
//   json: true pide una respuesta JSON válida.
//   Los fallos llegan siempre como AiError (sin crédito, clave inválida, límite, no disponible), sea cual sea el proveedor.
//
// Para sumar un proveedor (Claude, Gemini...): crear providers/<nombre>.provider.js con `create(apiKey)` que devuelva
// { name, complete }, traducir sus errores a AiError y registrarlo en PROVIDERS (debe exportar `LABEL`: así aparece solo
// en la tarjeta "Asistente IA" de Configuraciones). Cada proveedor tiene su propia clave: <nombre>_api_key.
//
// Configuración (system_settings, módulo 'assistant_ai'):
//   provider        proveedor activo (por defecto 'openai')
//   <proveedor>_api_key   clave del proveedor (openai_api_key, ...)
//   <proveedor>_power     nivel de potencia y parejas de modelos (ver power.js). Se elige en Configuraciones; allí los modelos
//                         se PRUEBAN antes de guardar y `resetAICache` hace que valgan desde la siguiente pregunta. Un proveedor
//                         nuevo debe exportar `listModels`, `testModel` y `DEFAULT_LEVELS`.
//   <proveedor>_model_smart / <proveedor>_model_fast   configuración anterior: solo se usa si todavía no hay `<proveedor>_power`;
//                         sin ninguna de las dos, el proveedor usa sus modelos por defecto.
const PROVIDERS = {
    openai: require('./openai.provider'),
};
const DEFAULT_PROVIDER = 'openai';
const MODULE = 'assistant_ai';

// Se cachea unos minutos para no consultar la BD en cada mensaje del chat.
const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = { ai: null, provider: null, apiKey: null, models: '', at: 0 };

const readSetting = async (key) => {
    const setting = await md.system_settings.findOne({ where: { module: MODULE, key, active: true } });
    return typeof setting?.value === 'string' ? setting.value.trim() : '';
};

// Nivel de potencia guardado (o null si no hay uno válido). Su valor es un objeto, no un texto como las demás.
const readPower = async (provider) => {
    const setting = await md.system_settings.findOne({ where: { module: MODULE, key: powerKey(provider), active: true } });
    return parsePower(setting?.value);
};

// Modelos en uso: la pareja del nivel de potencia elegido; si no hay nivel guardado, la configuración anterior (lo que
// esté vacío lo completa el proveedor con sus modelos por defecto).
const readModels = async (provider) => {
    const power = await readPower(provider);
    if (power) return { ...activePair(power) };
    return {
        smart: (await readSetting(`${provider}_model_smart`)) || undefined,
        fast: (await readSetting(`${provider}_model_fast`)) || undefined,
    };
};

const getAI = async () => {
    const now = Date.now();
    if (cache.ai && now - cache.at < CACHE_TTL_MS) return cache.ai;

    const provider = (await readSetting('provider')) || DEFAULT_PROVIDER;
    if (!PROVIDERS[provider]) {
        throw new AiError('AI_NOT_CONFIGURED', { provider });
    }
    const apiKey = await readSetting(`${provider}_api_key`);
    if (!apiKey) throw new AiError('AI_NOT_CONFIGURED', { provider });
    const models = await readModels(provider);
    const modelsKey = JSON.stringify(models);

    if (!cache.ai || provider !== cache.provider || apiKey !== cache.apiKey || modelsKey !== cache.models) {
        cache.ai = PROVIDERS[provider].create(apiKey, models);
        cache.provider = provider;
        cache.apiKey = apiKey;
        cache.models = modelsKey;
    }
    cache.at = now;
    return cache.ai;
};

// Descarta la copia guardada: se llama al cambiar una configuración del asistente (clave, proveedor o modelos) para que el
// cambio valga desde la siguiente pregunta, sin esperar los minutos de la caché.
const resetAICache = () => {
    cache.ai = null;
    cache.at = 0;
};

// Proveedor activo y su clave (para listar y probar modelos desde Configuraciones).
const getActiveProvider = async () => {
    const name = (await readSetting('provider')) || DEFAULT_PROVIDER;
    if (!PROVIDERS[name]) throw new AiError('AI_NOT_CONFIGURED', { provider: name });
    const apiKey = await readSetting(`${name}_api_key`);
    if (!apiKey) throw new AiError('AI_NOT_CONFIGURED', { provider: name });
    return { name, apiKey, module: PROVIDERS[name] };
};

// Potencia del proveedor activo, para la pantalla de Configuraciones. No necesita la clave de la IA.
const getPowerInfo = async () => {
    const name = (await readSetting('provider')) || DEFAULT_PROVIDER;
    if (!PROVIDERS[name]) throw new AiError('AI_NOT_CONFIGURED', { provider: name });
    const { DEFAULT_LEVELS, DEFAULT_MODELS } = PROVIDERS[name];
    const stored = await readPower(name);
    const models = await readModels(name);
    return {
        provider: name,
        configured: !!stored,
        level: stored?.level ?? 1,
        levels: stored?.levels ?? DEFAULT_LEVELS,
        defaults: DEFAULT_LEVELS,
        effective: { fast: models.fast || DEFAULT_MODELS.fast, smart: models.smart || DEFAULT_MODELS.smart },
        stored,
    };
};

module.exports = { getAI, resetAICache, getActiveProvider, getPowerInfo, PROVIDERS, MODULE };
