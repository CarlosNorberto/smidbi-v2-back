const { sessionAuth, requireModule } = require('../../auth/middleware');
const reports = require('../../controllers/reports');
const { MODULES } = require('../../auth/modules');

module.exports = (app) => {

    // REPORTES (admin, superadmin y quien tenga el módulo 'reports'; ver auth/modules.js)
    // Los reportes los arma el backend (server/reports/); estas rutas son genéricas:
    // agregar un reporte nuevo no requiere tocar este archivo.
    const guard = [sessionAuth, requireModule(MODULES.REPORTS)];
    app.get(process.env.PREFIX_API + '/reports/catalog', ...guard, reports.getCatalog);
    // Clientes que se pueden elegir en los reportes. Antes de '/reports/:id'.
    app.get(process.env.PREFIX_API + '/reports/companies', ...guard, reports.getCompanies);
    app.get(process.env.PREFIX_API + '/reports/:id/export', ...guard, reports.exportExcel);
    app.get(process.env.PREFIX_API + '/reports/:id/pdf', ...guard, reports.exportPdf);
    app.get(process.env.PREFIX_API + '/reports/:id', ...guard, reports.run);
};
