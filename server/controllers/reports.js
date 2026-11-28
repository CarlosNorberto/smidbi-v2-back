const { formatInTimeZone } = require('date-fns-tz');
const { listReports, getReport, resolveParams } = require('../reports');
const { buildWorkbook } = require('../reports/excelExporter');
const md = require('../models');

const getCatalog = (req, res) => {
    res.status(200).json(listReports());
};

// TODOS los clientes (también los inactivos, para poder cerrar meses pasados). No se usa /companies/all porque esa lista
// se limita a las empresas propias de quien no es admin, y los reportes abarcan a todos.
const getCompanies = async (req, res) => {
    try {
        const companies = await md.empresas.findAll({ attributes: ['id', 'nombre', 'activo'], order: [['nombre', 'ASC']] });
        res.status(200).json(companies);
    } catch (error) {
        res.status(500).json({ message: `Error al obtener los clientes: ${error.message}` });
    }
};

// Resuelve el reporte y sus parámetros; responde el error y devuelve null si algo no cuadra.
const loadReport = (req, res) => {
    const report = getReport(req.params.id);
    if (!report) {
        res.status(404).json({ message: 'No se encontró el reporte solicitado' });
        return null;
    }
    const { params, error } = resolveParams(report, req.query);
    if (error) {
        res.status(400).json({ message: error });
        return null;
    }
    return { report, params };
};

// Los errores esperables del reporte traen `status` (404, 409…) y un mensaje para mostrar tal cual.
const sendError = (res, error, prefix) =>
    res.status(error.status || 500).json({ message: error.status ? error.message : `${prefix}: ${error.message}` });

const run = async (req, res) => {
    try {
        const loaded = loadReport(req, res);
        if (!loaded) return;
        const { report, params } = loaded;

        const data = await report.build(params);
        res.status(200).json({
            id: report.id,
            title: report.title,
            description: report.description,
            generated_at: new Date().toISOString(),
            params,
            ...data
        });
    } catch (error) {
        sendError(res, error, 'Error al generar el reporte');
    }
};

const exportExcel = async (req, res) => {
    try {
        const loaded = loadReport(req, res);
        if (!loaded) return;
        const { report, params } = loaded;

        const data = await report.build(params);
        const workbook = await buildWorkbook(report.title, data);

        const fileName = `${report.id}_${formatInTimeZone(new Date(), 'America/La_Paz', 'yyyy-MM-dd')}.xlsx`;
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition'); // para que el frontend lea el nombre
        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        if (res.headersSent) return res.end();
        sendError(res, error, 'Error al exportar el reporte');
    }
};

// Solo los reportes que declaran `buildPdf` (su diseño de PDF es propio de cada uno).
const exportPdf = async (req, res) => {
    try {
        const loaded = loadReport(req, res);
        if (!loaded) return;
        const { report, params } = loaded;
        if (!report.buildPdf) return res.status(404).json({ message: 'Este reporte no tiene versión en PDF' });

        const { buffer, fileName } = await report.buildPdf(params);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition'); // para que el frontend lea el nombre
        res.send(buffer);
    } catch (error) {
        sendError(res, error, 'Error al generar el PDF');
    }
};

module.exports = { getCatalog, getCompanies, run, exportExcel, exportPdf };
