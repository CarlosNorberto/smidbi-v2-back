// Piezas comunes de las consultas que la IA puede pedir (contratos y prospectos). La IA elige los filtros; todo lo que
// llega de ella se valida aquí, y las fechas, conteos y días los calcula el código.
const { normalize, words } = require('./text');

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 50;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Pedido de la IA que no se puede cumplir: se le devuelve el motivo para que lo explique en lugar de inventar.
class QueryError extends Error {
    constructor(message, extra = {}) {
        super(message);
        this.details = { error: message, ...extra };
    }
}

const toIso = (date) => date.toISOString().slice(0, 10);
const utc = (iso) => new Date(`${iso}T00:00:00Z`);
const addDays = (iso, days) => toIso(new Date(utc(iso).getTime() + days * 86400000));
const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / 86400000);

// Referencias de calendario para que la IA no tenga que calcular fechas.
const calendar = (today) => {
    const year = Number(today.slice(0, 4));
    const month = Number(today.slice(5, 7)) - 1;
    const range = (offset) => `${toIso(new Date(Date.UTC(year, month + offset, 1)))} a ${toIso(new Date(Date.UTC(year, month + offset + 1, 0)))}`;
    const weekday = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][utc(today).getUTCDay()];
    return [
        `Hoy es ${weekday} ${today} (La Paz). Ayer: ${addDays(today, -1)}.`,
        `Esta semana (lunes a domingo): ${addDays(today, -((utc(today).getUTCDay() + 6) % 7))} a ${addDays(today, 6 - ((utc(today).getUTCDay() + 6) % 7))}. Semana pasada: ${addDays(today, -7 - ((utc(today).getUTCDay() + 6) % 7))} a ${addDays(today, -1 - ((utc(today).getUTCDay() + 6) % 7))}.`,
        '«En los últimos N días» va desde la fecha de hace N días hasta hoy. «En los próximos N días» va desde hoy hasta dentro de N días.',
        `Dentro de 7 días: ${addDays(today, 7)}. Dentro de 30 días: ${addDays(today, 30)}. Hace 30 días: ${addDays(today, -30)}.`,
        `Este mes: ${range(0)}. Próximo mes: ${range(1)}. Mes pasado: ${range(-1)}.`,
        `Este año: ${year}-01-01 a ${year}-12-31.`,
    ].join('\n');
};

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

const dateArg = (args, name) => {
    const value = text(args[name]);
    if (!value) return null;
    // la segunda comprobación descarta fechas imposibles (2026-02-30), que JavaScript "corre" al mes siguiente
    if (!ISO_DATE.test(value) || Number.isNaN(Date.parse(value)) || toIso(utc(value)) !== value) {
        throw new QueryError(`La fecha de "${name}" no es válida: usa AAAA-MM-DD.`);
    }
    return value;
};

const enumArg = (args, name, allowed) => {
    const value = text(args[name]);
    if (!value) return null;
    const found = allowed.find((option) => normalize(option) === normalize(value));
    if (!found) throw new QueryError(`"${value}" no es un valor válido de "${name}".`, { valores_validos: allowed });
    return found;
};

// Nombre de un catálogo (estado, etapa, temperatura...) sin distinguir mayúsculas, acentos ni espacios.
const catalogArg = (args, name, names) => {
    const value = text(args[name]);
    if (!value) return null;
    const found = names.find((option) => normalize(option) === normalize(value));
    if (!found) throw new QueryError(`No existe "${value}" en "${name}".`, { valores_validos: names });
    return found;
};

const limitArg = (args) => {
    const value = Number(args.limite);
    return Number.isInteger(value) && value > 0 ? Math.min(value, MAX_LIMIT) : DEFAULT_LIMIT;
};

// Artículos y conectores: no sirven para buscar un nombre, y si la IA los incluye no deben impedir la coincidencia.
const FILLER = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y']);

// ¿El texto contiene todas las palabras buscadas? (sin acentos; palabra completa o comienzo de palabra)
const matches = (haystack, needle) => {
    const target = words(haystack);
    const all = words(needle);
    const meaningful = all.filter((w) => !FILLER.has(w));
    const wanted = meaningful.length ? meaningful : all;
    return wanted.length > 0 && wanted.every((w) => target.some((t) => t === w || (w.length >= 3 && t.startsWith(w))));
};

const inRange = (value, from, to) => (!from && !to) || (!!value && (!from || value >= from) && (!to || value <= to));

// Orden estable; lo que no tiene dato queda al final en cualquier sentido.
const sortRows = (rows, key, direction) => [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (!x || !y) return (x ? -1 : 0) + (y ? 1 : 0) || b.id - a.id;
    const result = String(x).localeCompare(String(y), 'es');
    return (direction === 'desc' ? -result : result) || b.id - a.id;
});

// [{ grupo, cantidad }] de mayor a menor. Un valor que sea lista (p. ej. varios servicios) cuenta en cada uno.
const countBy = (rows, getValue, emptyLabel) => {
    const counts = new Map();
    for (const row of rows) {
        const value = getValue(row);
        const values = Array.isArray(value) ? value : [value];
        for (const item of values.length ? values : [null]) {
            const key = item || emptyLabel;
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
    }
    return [...counts.entries()].map(([grupo, cantidad]) => ({ grupo, cantidad })).sort((a, b) => b.cantidad - a.cantidad);
};

// Los campos de texto libre pueden traer datos de contacto escritos a mano: se ocultan antes de enviarlos a la IA.
const scrub = (value) => (typeof value === 'string'
    ? value.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '(correo oculto)').replace(/(?:\+?\d[\s().-]?){7,}\d/g, '(número oculto)').replace(/\s+/g, ' ').trim()
    : value);

module.exports = {
    QueryError, calendar, addDays, daysBetween, text, dateArg, enumArg, catalogArg, limitArg, matches, inRange, sortRows, countBy, scrub,
};
