const { sessionAuth, requireRole } = require('../../auth/middleware');
const reports = require('../../controllers/reports');
const { REPORT_VIEWER_ROLES } = require('../../auth/roles');

module.exports = (app) => {

    // REPORTES (admin, superadmin y el rol 'reports'; ver auth/roles.js)
    // Los reportes los arma el backend (server/reports/); estas rutas son genéricas:
    // agregar un reporte nuevo no requiere tocar este archivo.
    const guard = [sessionAuth, requireRole(...REPORT_VIEWER_ROLES)];
    app.get(process.env.PREFIX_API + '/reports/catalog', ...guard, reports.getCatalog);
    // Clientes que se pueden elegir en los reportes. Antes de '/reports/:id'.
    app.get(process.env.PREFIX_API + '/reports/companies', ...guard, reports.getCompanies);
    app.get(process.env.PREFIX_API + '/reports/:id/export', ...guard, reports.exportExcel);
    app.get(process.env.PREFIX_API + '/reports/:id/pdf', ...guard, reports.exportPdf);
    app.get(process.env.PREFIX_API + '/reports/:id', ...guard, reports.run);
};
