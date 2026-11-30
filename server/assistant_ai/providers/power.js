// "Potencia" del asistente: tres niveles, cada uno con una pareja de modelos, y el nivel elegido. Se guarda en UNA
// configuración (system_settings, módulo 'assistant_ai', clave `<proveedor>_power`):
//   { "level": 2, "levels": [ { "fast": "...", "smart": "..." }, x3 de menor a mayor potencia ] }
// `fast` interpreta la pregunta (y redacta aclaraciones y avisos cortos); `smart` redacta las respuestas.
// Las parejas sugeridas de cada proveedor están en su archivo (`DEFAULT_LEVELS`).

const LEVEL_COUNT = 3;
const MODEL_NAME_RE = /^[\w.:-]{1,100}$/;

const powerKey = (provider) => `${provider}_power`;

// Copia limpia de la configuración, o null si no tiene la forma correcta.
const parsePower = (value) => {
    const level = value?.level;
    const levels = value?.levels;
    if (!Number.isInteger(level) || level < 1 || level > LEVEL_COUNT) return null;
    if (!Array.isArray(levels) || levels.length !== LEVEL_COUNT) return null;
    const clean = levels.map((pair) => ({
        fast: typeof pair?.fast === 'string' ? pair.fast.trim() : '',
        smart: typeof pair?.smart === 'string' ? pair.smart.trim() : '',
    }));
    if (clean.some((pair) => !MODEL_NAME_RE.test(pair.fast) || !MODEL_NAME_RE.test(pair.smart))) return null;
    return { level, levels: clean };
};

// Pareja de modelos del nivel elegido.
const activePair = (power) => power.levels[power.level - 1];

// Modelos que hay que probar antes de guardar: los que cambiaron en cualquier nivel (respecto de `previous`, o de las
// parejas sugeridas si nunca se guardó) y los dos del nivel elegido si ese nivel es nuevo o su pareja cambió.
const modelsToTest = (power, previous, defaultLevels) => {
    const baseline = previous?.levels ?? defaultLevels;
    const pending = new Set();
    power.levels.forEach((pair, i) => {
        for (const tier of ['fast', 'smart']) {
            if (pair[tier] !== baseline?.[i]?.[tier]) pending.add(pair[tier]);
        }
    });
    const current = activePair(power);
    const before = previous ? activePair(previous) : null;
    if (!before || previous.level !== power.level || before.fast !== current.fast || before.smart !== current.smart) {
        pending.add(current.fast);
        pending.add(current.smart);
    }
    return [...pending];
};

module.exports = { LEVEL_COUNT, powerKey, parsePower, activePair, modelsToTest };
