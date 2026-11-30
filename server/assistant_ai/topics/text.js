// Utilidades de texto para reconocer temas y nombres en las preguntas (sin IA).

// minúsculas, sin acentos ni signos; los guiones se conservan (códigos como ADM-CTR-2026-198).
const normalize = (text) => String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ#-]+/g, ' ')
    .trim();

const words = (text) => normalize(text).split(' ').filter(Boolean);

module.exports = { normalize, words };
