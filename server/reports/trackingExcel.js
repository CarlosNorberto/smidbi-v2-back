const ExcelJS = require('exceljs');
const { formatInTimeZone } = require('date-fns-tz');

const TIMEZONE = 'America/La_Paz';
const MONEY = '#,##0.00';

const toNumber = (value) => (value === null || value === undefined || value === '' ? null : Number(value));
// 'YYYY-MM-DD' -> fecha de Excel (medianoche UTC: así Excel muestra ese mismo día, sin correrlo por zona horaria).
const toDate = (value) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
    return match ? new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])) : null;
};
// Mismo enlace que el botón "Link" de la pantalla de seguimiento.
const clientLink = (empresa, campaignId) =>
    empresa?.id ? `https://smidbi.site/report/${empresa.id}/${encodeURIComponent(encodeURIComponent(empresa.nombre))}/view/${campaignId}` : null;

// Columnas de la hoja. `sum`: columna que se totaliza al pie.
const COLUMNS = [
    { header: 'Cliente', width: 28, value: (r) => r.campana?.categoria?.empresa?.nombre },
    { header: 'Categoría', width: 22, value: (r) => r.campana?.categoria?.nombre },
    { header: 'Campaña', width: 34, value: (r) => r.campana?.nombre },
    // Es el total de la CAMPAÑA: se escribe solo en su primera fila (como la celda unida de la pantalla) para que sumar la
    // columna no cuente la misma campaña varias veces.
    { header: 'Total Facturado (campaña)', width: 18, numFmt: MONEY, sum: true, value: (r, first) => (first ? toNumber(r.total_facturado) : null) },
    { header: 'Reporte', width: 34, value: (r) => r.nombre },
    { header: 'Plataforma', width: 18, value: (r) => r.plataforma?.plataforma },
    { header: 'KPI Principal', width: 18, value: (r) => r.objetivo?.objetivo },
    { header: 'Fecha Inicio', width: 13, numFmt: 'dd/mm/yyyy', value: (r) => toDate(r.fecha_ini) },
    { header: 'Fecha Fin', width: 13, numFmt: 'dd/mm/yyyy', value: (r) => toDate(r.fecha_fin) },
    { header: 'Presupuesto', width: 14, numFmt: MONEY, sum: true, value: (r) => toNumber(r.presupuesto) },
    // Se guarda como fracción (0.30 = 30 %).
    { header: '% Plataforma', width: 13, numFmt: '0.00%', value: (r) => toNumber(r.porc_plataforma) },
    { header: 'En plataforma', width: 15, numFmt: MONEY, sum: true, value: (r) => toNumber(r.en_plataforma) },
    { header: 'Monto por día', width: 14, numFmt: MONEY, value: (r) => toNumber(r.monto_por_dia) },
    { header: 'Conversiones', width: 14, numFmt: '#,##0', value: (r) => toNumber(r.conversiones) },
    { header: 'Obj. Proyectado', width: 16, numFmt: MONEY, value: (r) => toNumber(r.objetivo_proyectado) },
    { header: 'Pauta', width: 10, value: (r) => (r.estado_pauta ? 'Abierta' : 'Cerrada') },
    { header: 'Seguimiento Finalizado', width: 14, value: (r) => (r.seguimiento_finalizado ? 'Sí' : 'No') },
    { header: 'Tareas Pendientes', width: 11, numFmt: '#,##0', value: (r) => toNumber(r.tasks_pending) },
    { header: 'Tareas En Proceso', width: 11, numFmt: '#,##0', value: (r) => toNumber(r.tasks_progress) },
    { header: 'Tareas Terminadas', width: 11, numFmt: '#,##0', value: (r) => toNumber(r.tasks_done) },
    { header: 'Link del cliente', width: 14, value: (r) => { const url = clientLink(r.campana?.categoria?.empresa, r.campana?.id); return url ? { text: 'Abrir', hyperlink: url } : null; }, link: true },
];

// Agrupado como en la pantalla: cliente → categoría → campaña (y dentro, lo más reciente primero).
const compareText = (a, b) => String(a || '').localeCompare(String(b || ''), 'es', { sensitivity: 'base' });
const sortRows = (rows) =>
    [...rows].sort((a, b) =>
        compareText(a.campana?.categoria?.empresa?.nombre, b.campana?.categoria?.empresa?.nombre)
        || compareText(a.campana?.categoria?.nombre, b.campana?.categoria?.nombre)
        || compareText(a.campana?.nombre, b.campana?.nombre)
        || (a.campana?.id || 0) - (b.campana?.id || 0)
        || compareText(b.fecha_ini, a.fecha_ini)
        || a.id - b.id);

const buildTrackingWorkbook = ({ rows, filtersText }) => {
    const workbook = new ExcelJS.Workbook();
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Seguimiento');

    sheet.addRow(['Seguimiento']).font = { bold: true, size: 14 };
    sheet.addRow([`Filtros: ${filtersText}`]);
    sheet.addRow([`Generado: ${formatInTimeZone(new Date(), TIMEZONE, 'dd/MM/yyyy HH:mm')} (hora de Bolivia)  ·  ${rows.length} reportes`])
        .font = { italic: true, color: { argb: 'FF666666' } };
    sheet.addRow([]);

    const header = sheet.addRow(COLUMNS.map((c) => c.header));
    header.height = 30;
    header.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });
    const headerNumber = header.number;

    const totals = COLUMNS.map(() => 0);
    const seenCampaigns = new Set();
    for (const report of sortRows(rows)) {
        const firstOfCampaign = !seenCampaigns.has(report.campana?.id);
        seenCampaigns.add(report.campana?.id);
        const values = COLUMNS.map((c) => c.value(report, firstOfCampaign) ?? null);
        const row = sheet.addRow(values);
        COLUMNS.forEach((c, i) => {
            if (c.numFmt) row.getCell(i + 1).numFmt = c.numFmt;
            if (c.link && values[i]) row.getCell(i + 1).font = { color: { argb: 'FF0563C1' }, underline: true };
            if (c.sum) totals[i] += values[i] || 0;
        });
    }
    const lastDataRow = sheet.lastRow.number;

    // Totales con SUBTOTAL: si se filtra la hoja en Excel, suman solo las filas visibles.
    const totalRow = sheet.addRow([]);
    totalRow.getCell(1).value = 'TOTAL';
    COLUMNS.forEach((c, i) => {
        if (!c.sum) return;
        const letter = sheet.getColumn(i + 1).letter;
        const cell = totalRow.getCell(i + 1);
        cell.value = { formula: `SUBTOTAL(9,${letter}${headerNumber + 1}:${letter}${lastDataRow})`, result: Math.round(totals[i] * 100) / 100 };
        cell.numFmt = c.numFmt;
    });
    totalRow.font = { bold: true };
    totalRow.eachCell({ includeEmpty: false }, (cell) => {
        cell.border = { top: { style: 'thin' } };
    });

    COLUMNS.forEach((c, i) => { sheet.getColumn(i + 1).width = c.width; });
    sheet.views = [{ state: 'frozen', xSplit: 1, ySplit: headerNumber }];
    sheet.autoFilter = { from: { row: headerNumber, column: 1 }, to: { row: lastDataRow, column: COLUMNS.length } };

    return workbook;
};

module.exports = { buildTrackingWorkbook };
