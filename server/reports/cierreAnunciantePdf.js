'use strict';
// PDF del "Cierre por anunciante" (@react-pdf/renderer, sin JSX: el backend no tiene transpilador).
const fs = require('fs');
const path = require('path');
const React = require('react');
const { formatInTimeZone } = require('date-fns-tz');

const h = React.createElement;
const ASSETS = path.join(__dirname, '..', 'assets');
const LOGO = `data:image/png;base64,${fs.readFileSync(path.join(ASSETS, 'logo_smid_color.png')).toString('base64')}`;

const RED = '#E60023';
const GRAY = '#6B7280';
const BORDER = '#E5E7EB';

// @react-pdf/renderer es solo ESM: en producción (Node 16) hay que cargarlo con import() (ver planificador/pdf_template.js).
let pdfReady = null;
const loadPdfLibrary = () => {
    if (!pdfReady) {
        pdfReady = import('@react-pdf/renderer').then((mod) => {
            const font = (file) => path.join(ASSETS, 'fonts', file);
            mod.Font.register({
                family: 'CierrePoppins',
                fonts: [
                    { src: font('Poppins-Regular.ttf'), fontWeight: 400 },
                    { src: font('Poppins-SemiBold.ttf'), fontWeight: 600 },
                    { src: font('Poppins-Bold.ttf'), fontWeight: 700 },
                ],
            });
            // Sin cortar palabras con guiones.
            mod.Font.registerHyphenationCallback((word) => [word]);
            return mod;
        });
    }
    return pdfReady;
};

// Los nombres pueden traer emojis o letras "decorativas" de redes sociales, que la fuente del PDF no dibuja: las letras se
// convierten a normales y lo demás que no sea texto latino se quita.
const printable = (value) =>
    String(value ?? '')
        .normalize('NFC')
        .replace(/[\u{1D400}-\u{1D7FF}]/gu, (c) => c.normalize('NFKC'))
        .replace(/[^\s -ɏ‐-‧‰-⁞₠-⃏№™]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
const percent = (n) => `${Number(n).toLocaleString('es-BO', { maximumFractionDigits: 1 })}%`;
const money = (n) => Number(n).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const integer = (n) => Number(n).toLocaleString('es-BO', { maximumFractionDigits: 0 });
const shortDate = (text) => `${text.slice(8, 10)}/${text.slice(5, 7)}`;
const fullDate = (text) => text.split('-').reverse().join('/');
const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// Columnas del detalle (los anchos suman 100).
const COLUMNS = [
    { title: 'Reporte', width: 21, value: (r) => printable(r.reporte) },
    { title: 'Plataforma', width: 10, value: (r) => r.plataforma },
    { title: 'Fechas', width: 10, value: (r) => `${shortDate(r.fecha_ini)} al ${shortDate(r.fecha_fin)}${r.estado === 'En curso' ? ' *' : ''}` },
    { title: 'Días en el mes', width: 6, align: 'center', value: (r) => `${r.dias_periodo}/${r.dias_total}` },
    { title: 'Objetivo', width: 10, value: (r) => r.objetivo },
    { title: 'Proyectado', width: 8, align: 'right', value: (r) => integer(r.proyectado) },
    { title: 'Logrado total', width: 8, align: 'right', value: (r) => integer(r.logrado), note: (r) => (r.dias_periodo < r.dias_total ? `en el mes: ${integer(r.logrado_periodo)}` : null) },
    { title: 'Efect.', width: 6, align: 'right', value: (r) => (r.efectividad === null ? '—' : percent(r.efectividad)) },
    { title: 'Presupuesto $us', width: 10, align: 'right', value: (r) => money(r.presupuesto), note: (r) => (r.monto_bs !== null ? `Bs ${money(r.monto_bs)}` : null) },
    { title: 'A facturar $us', width: 11, align: 'right', bold: true, value: (r) => money(r.facturable) },
];
const BEFORE_AMOUNTS = COLUMNS.slice(0, -2).reduce((acc, c) => acc + c.width, 0);

const buildDocument = (pdf, data) => {
    const { Document, Page, View, Text, Image, StyleSheet } = pdf;
    const styles = StyleSheet.create({
        page: { fontFamily: 'CierrePoppins', fontSize: 7.5, color: '#1A1A1A', paddingTop: 22, paddingBottom: 28, paddingHorizontal: 28 },
        header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', borderBottomWidth: 2, borderBottomColor: RED, paddingBottom: 6, marginBottom: 7 },
        title: { fontSize: 16, fontWeight: 700 },
        client: { fontSize: 12, fontWeight: 600, color: RED, marginTop: 2 },
        muted: { color: GRAY },
        logo: { width: 66, marginBottom: 3 },
        cards: { flexDirection: 'row', gap: 8, marginBottom: 7 },
        card: { flex: 1, borderWidth: 1, borderColor: BORDER, borderRadius: 4, paddingVertical: 3, paddingHorizontal: 7 },
        cardMain: { flex: 1.5, backgroundColor: RED, borderColor: RED, color: '#FFFFFF' },
        cardLabel: { fontSize: 7, color: GRAY },
        cardValue: { fontSize: 11.5, fontWeight: 700 },
        warning: { borderWidth: 1, borderColor: '#F59E0B', backgroundColor: '#FFFBEB', borderRadius: 4, padding: 6, marginBottom: 8 },
        tableHead: { flexDirection: 'row', backgroundColor: '#1F2937', color: '#FFFFFF', fontWeight: 600 },
        campaignRow: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: '#F3F4F6', paddingVertical: 4, paddingHorizontal: 4, marginTop: 4 },
        row: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: BORDER },
        cell: { paddingVertical: 2, paddingHorizontal: 4 },
        subtotal: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#9CA3AF', fontWeight: 600 },
        total: { flexDirection: 'row', backgroundColor: RED, color: '#FFFFFF', fontWeight: 700, fontSize: 9, marginTop: 6 },
        sectionTitle: { fontSize: 9.5, fontWeight: 700, marginBottom: 3 },
        closing: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 7 },
        notes: { width: '48%', borderLeftWidth: 0.5, borderLeftColor: BORDER, paddingLeft: 8, color: GRAY, fontSize: 6.5, gap: 2 },
        footer: { position: 'absolute', bottom: 12, left: 28, right: 28, flexDirection: 'row', justifyContent: 'space-between', color: GRAY, fontSize: 7 },
    });

    const cell = (column, content, key, extra = {}) =>
        h(View, { key, style: [styles.cell, { width: `${column.width}%` }] },
            h(Text, { style: { textAlign: column.align || 'left', ...extra } }, content));

    const tableHead = h(View, { style: styles.tableHead, fixed: true }, COLUMNS.map((c) => cell(c, c.title, c.title)));

    const amountsRow = (style, label, presupuesto, facturable, key) =>
        h(View, { key, style, wrap: false },
            h(View, { style: [styles.cell, { width: `${BEFORE_AMOUNTS}%` }] }, h(Text, { style: { textAlign: 'right' } }, label)),
            cell(COLUMNS[COLUMNS.length - 2], money(presupuesto), 'p'),
            cell(COLUMNS[COLUMNS.length - 1], money(facturable), 'f'));

    const campaignBlocks = data.campaigns.flatMap((campaign) => [
        // `minPresenceAhead` evita que el título de la campaña quede solo al final de una página.
        h(View, { key: `h${campaign.id}`, style: styles.campaignRow, wrap: false, minPresenceAhead: 40 },
            h(Text, { style: { fontWeight: 700 } }, printable(campaign.nombre)),
            h(Text, { style: styles.muted }, printable(campaign.categoria))),
        ...campaign.rows.map((r) =>
            h(View, { key: r.reporte_id, style: styles.row, wrap: false },
                COLUMNS.map((c) =>
                    h(View, { key: c.title, style: [styles.cell, { width: `${c.width}%` }] },
                        h(Text, { style: { textAlign: c.align || 'left', fontWeight: c.bold ? 600 : 400 } }, c.value(r)),
                        c.note && c.note(r) ? h(Text, { style: [styles.muted, { textAlign: c.align || 'left', fontSize: 6.5 }] }, c.note(r)) : null)))),
        amountsRow(styles.subtotal, `Subtotal ${printable(campaign.nombre)}`, campaign.presupuesto, campaign.facturable, `s${campaign.id}`),
    ]);

    const platformColumns = [
        { title: 'Plataforma', width: 55, value: (p) => p.plataforma },
        { title: 'Reportes', width: 15, align: 'center', value: (p) => String(p.reportes) },
        { title: 'A facturar $us', width: 20, align: 'right', value: (p) => money(p.facturable) },
        { title: '%', width: 10, align: 'right', value: (p) => percent(p.porcentaje) },
    ];

    const card = (label, value, main = false) =>
        h(View, { style: main ? [styles.card, styles.cardMain] : styles.card },
            h(Text, { style: [styles.cardLabel, main ? { color: '#FFFFFF' } : {}] }, label),
            h(Text, { style: styles.cardValue }, value));

    const notes = [        'Proyectado y logrado total corresponden al objetivo principal de cada reporte, por todo el período del reporte ("en el mes": lo logrado dentro de este mes); la efectividad es logrado sobre proyectado. No se muestra el gasto en plataformas.',
        'No incluye impuestos, comisiones, mark up ni reajustes.',
        data.totals.en_curso > 0 ? '* Reporte en curso: sus resultados todavía pueden cambiar.' : null,
        data.exchangeText ? `Montos en bolivianos convertidos a dólares: ${data.exchangeText}.` : null,
    ].filter(Boolean);

    return h(Document, { title: `Cierre ${data.company.nombre} ${data.period.label}`, author: 'SMID' },
        h(Page, { size: 'A4', orientation: 'landscape', style: styles.page },
            h(View, { style: styles.header },
                h(View, null,
                    h(Text, { style: styles.title }, 'Cierre por anunciante'),
                    h(Text, { style: styles.client }, printable(data.company.nombre)),
                    h(Text, { style: styles.muted }, `${capitalize(data.period.label)} (del ${fullDate(data.period.from)} al ${fullDate(data.period.to)}) · Montos en dólares ($us)`)),
                h(View, { style: { alignItems: 'flex-end' } },
                    h(Image, { src: LOGO, style: styles.logo }),
                    h(Text, { style: styles.muted }, `Generado el ${formatInTimeZone(new Date(), 'America/La_Paz', 'dd/MM/yyyy HH:mm')}`))),
            h(View, { style: styles.cards },
                card(`MONTO A FACTURAR · ${data.period.label.toUpperCase()}`, `$us ${money(data.totals.facturable)}`, true),
                card('Presupuesto contratado de los reportes del mes', `$us ${money(data.totals.presupuesto)}`),
                card('Campañas', String(data.totals.campanas)),
                card('Reportes', String(data.totals.reportes))),
            ...data.warnings.map((text, i) => h(View, { key: `w${i}`, style: styles.warning }, h(Text, null, `Atención: ${printable(text)}`))),
            // La cabecera va dentro del mismo bloque que las filas: así solo se repite en las páginas que ocupa la tabla.
            h(View, null,
                tableHead,
                ...campaignBlocks,
                amountsRow(styles.total, 'TOTAL DEL CLIENTE', data.totals.presupuesto, data.totals.facturable, 'total')),
            // Resumen por plataforma y notas lado a lado, siempre juntos.
            h(View, { style: styles.closing, wrap: false },
                h(View, { style: { width: '49%' } },
                    h(Text, { style: styles.sectionTitle }, 'Resumen por plataforma'),
                    h(View, { style: styles.tableHead }, platformColumns.map((c) => cell(c, c.title, c.title))),
                    data.platforms.map((p) => h(View, { key: p.plataforma, style: styles.row }, platformColumns.map((c) => cell(c, c.value(p), c.title))))),
                h(View, { style: styles.notes }, notes.map((note, i) => h(Text, { key: i }, note)))),
            h(View, { style: styles.footer, fixed: true },
                h(Text, null, `SMID · Cierre ${printable(data.company.nombre)} · ${data.period.label}`),
                h(Text, { render: ({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}` }))));
};

const renderClosingPdf = async (data) => {
    const pdf = await loadPdfLibrary();
    return pdf.renderToBuffer(buildDocument(pdf, data));
};

module.exports = { renderClosingPdf };
