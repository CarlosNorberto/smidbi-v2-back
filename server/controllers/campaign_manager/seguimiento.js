const md = require('../../models');
const { isUnrestricted } = require('../../auth/ownership');
const { buildTrackingWorkbook } = require('../../reports/trackingExcel');

// Columnas del tablero de tareas (tasks_lists): 1 Pendientes, 2 En Proceso, 3 Terminado.
const TASK_STATUS_LIST = { pending: 1, progress: 2, done: 3 };
const TASK_STATUS_LABEL = { pending: 'Con tareas pendientes', progress: 'Con tareas en proceso', done: 'Con tareas terminadas', none: 'Sin tareas' };
const taskCount = (listId) =>
    `(SELECT COUNT(*)::int FROM "tasks_cards" AS "tc" WHERE "tc"."report_id" = "reportes"."id" AND "tc"."list_id" = ${listId})`;

const validStatuses = (taskStatus) => (Array.isArray(taskStatus) ? taskStatus : []).filter((st) => st === 'none' || TASK_STATUS_LIST[st]);

// Consulta del seguimiento (filtros, permisos, columnas y orden). La usan la tabla de la pantalla (paginada) y la exportación a
// Excel (todo lo que cumple los filtros), así que ambas muestran exactamente lo mismo.
const buildTrackingQuery = (req) => {
    const { user_ids, companie_ids, platform_id, month, year, task_status } = req.body;
    let general_where = {
        activo: true,
        fecha_ini: { [md.Sequelize.Op.ne]: null },
    };
    let client_where = {};
    // Solo admin y superadmin pueden ver (y filtrar por) otros responsables. El resto ve únicamente lo de las empresas de las
    // que es responsable, sin importar lo que mande en `user_ids` (el filtro del frontend se oculta, pero esto es lo que protege).
    const restrictToOwn = !isUnrestricted(req.user);
    if (!restrictToOwn && user_ids) {
        client_where.id_usuario = {
            [md.Sequelize.Op.in]: user_ids
        };
    }
    if (platform_id) {
        general_where.id_plataforma = platform_id;
    }
    // Filtro de mes: todo reporte que corra AL MENOS UN DÍA en el mes, aunque empiece antes o termine después (el primer y el
    // último día cuentan). Uno que cruza varios meses sale en cada uno, con su presupuesto completo. Las fechas se comparan
    // como texto 'AAAA-MM-DD' para que no influya la zona horaria.
    if (month && year) {
        const firstDay = `${Number(year)}-${String(Number(month)).padStart(2, '0')}-01`;
        const lastDay = `${firstDay.slice(0, 8)}${new Date(Date.UTC(year, month, 0)).getUTCDate()}`;
        general_where.fecha_ini = { [md.Sequelize.Op.lte]: lastDay };
        general_where.fecha_fin = { [md.Sequelize.Op.gte]: firstDay };
    }
    if (companie_ids && companie_ids.length > 0) {
        if (typeof companie_ids === 'string')
            client_where.id_empresa = {
                [md.Sequelize.Op.in]: companie_ids.split(',')
            };
        else
            client_where.id_empresa = {
                [md.Sequelize.Op.in]: companie_ids
            };
    }

    // Filtro por estado de tareas: reportes con al menos una tarea en alguno de los estados pedidos ('none' = sin tareas).
    const statuses = validStatuses(task_status);
    if (statuses.length > 0) {
        const conditions = statuses.map((st) =>
            st === 'none'
                ? `NOT EXISTS (SELECT 1 FROM "tasks_cards" AS "tc" WHERE "tc"."report_id" = "reportes"."id")`
                : `EXISTS (SELECT 1 FROM "tasks_cards" AS "tc" WHERE "tc"."report_id" = "reportes"."id" AND "tc"."list_id" = ${TASK_STATUS_LIST[st]})`,
        );
        general_where[md.Sequelize.Op.and] = [md.Sequelize.literal(`(${conditions.join(' OR ')})`)];
    }

    return {
        where: general_where,
        attributes: {
            include: [
                // suma total facturado por reporte
                [md.Sequelize.literal(`(SELECT SUM("presupuesto") FROM "reportes" AS "r" WHERE "r"."id_campana" = "reportes"."id_campana")`), 'total_facturado'],
                // tareas del reporte por estado
                [md.Sequelize.literal(taskCount(TASK_STATUS_LIST.pending)), 'tasks_pending'],
                [md.Sequelize.literal(taskCount(TASK_STATUS_LIST.progress)), 'tasks_progress'],
                [md.Sequelize.literal(taskCount(TASK_STATUS_LIST.done)), 'tasks_done'],
                // porcentaje_plataforma * presupuesto
                [md.Sequelize.literal(`"reportes"."porc_plataforma" * "reportes"."presupuesto"`), 'en_plataforma'],
                // Monto por dia
                [md.Sequelize.literal(`
                    ROUND(
                        CASE
                            WHEN ("reportes"."fecha_fin"::date - CURRENT_DATE::date + 1) > 0
                            THEN (("reportes"."porc_plataforma" * "reportes"."presupuesto") - COALESCE("reportes"."ejecutado", 0)) / ("reportes"."fecha_fin"::date - CURRENT_DATE::date + 1)
                            ELSE 0
                        END
                    ,2)
                `), 'monto_por_dia'],
                // Dias restantes
                [md.Sequelize.literal(`"reportes"."fecha_fin"::date - CURRENT_DATE + 1`), 'dias_restantes']
            ],
            exclude: [
                'usuario_creacion',
                'usuario_modificacion',
                'usuario_eliminacion',
                'fecha_creacion',
                'fecha_modificacion',
                'fecha_eliminacion',
                'fecha_inicio',
                'fecha_final',
                'link', 'link_w', 'link_h',
                'id_campaign',
                'id_campana',
                'id_plataforma',
                'id_objetivo'
            ]
        },
        include: [
            {
                model: md.campanas,
                as: 'campana',
                required: true,
                attributes: ['id', 'nombre'],
                include: [
                    {
                        model: md.categorias,
                        as: 'categoria',
                        required: true,
                        attributes: ['id', 'nombre'],
                        where: client_where,
                        include: [
                            {
                                model: md.empresas,
                                as: 'empresa',
                                attributes: ['id', 'nombre'],
                                ...(restrictToOwn ? { where: { id_usuario: req.user.id }, required: true } : {}),
                            }
                        ]
                    }
                ]
            },
            {
                model: md.plataformas,
                as: 'plataforma',
                attributes: ['id', 'plataforma']
            },
            {
                model: md.objetivos,
                as: 'objetivo',
                attributes: ['id', 'objetivo']
            }
        ],
        order: [
            // order desc fecha_ini
            ['fecha_ini', 'DESC'],
            // order by company (empresa)
            [{ model: md.campanas, as: 'campana' }, { model: md.categorias, as: 'categoria' }, { model: md.empresas, as: 'empresa' }, 'nombre', 'ASC'],
            // order by category (categoria)
            [{ model: md.campanas, as: 'campana' }, { model: md.categorias, as: 'categoria' }, 'nombre', 'ASC'],
            // order by campaign (campaña)
            [{ model: md.campanas, as: 'campana' }, 'nombre', 'ASC'],
            // desempate fijo: sin él un reporte podría repetirse en dos páginas
            ['id', 'ASC'],
        ],
    };
};

const loadTracking = async (req, res) => {
    try {
        const { page = 1, limit = 10 } = req.query;
        const reports = await md.reportes.findAndCountAll({
            ...buildTrackingQuery(req),
            limit,
            offset: (page - 1) * limit,
        });
        // Detalle de tareas solo de los reportes de esta página (para el popover de la columna "Tareas").
        const reportIds = reports.rows.map((r) => r.id);
        const cards = reportIds.length
            ? await md.tasks_cards.findAll({
                where: { report_id: reportIds },
                attributes: ['id', 'name', 'list_id', 'report_id'],
                include: [{ model: md.usuarios, as: 'responsibles', attributes: ['id', 'nombre'], through: { attributes: [] }, required: false }],
                order: [['list_id', 'ASC'], ['order', 'ASC'], ['id', 'ASC']],
            })
            : [];
        const byReport = {};
        for (const c of cards) (byReport[c.report_id] ||= []).push({
            id: c.id,
            name: c.name,
            list_id: c.list_id,
            responsibles: (c.responsibles || []).map((u) => u.nombre),
        });
        const rows = reports.rows.map((r) => ({ ...r.toJSON(), tasks: byReport[r.id] || [] }));
        res.status(200).json({ count: reports.count, rows });
    } catch (error) {
        res.status(500).json({ message: 'Internal server error' + error.message });
    }
};

// Texto con los filtros aplicados, para dejarlo escrito arriba de la hoja (así se sabe de qué búsqueda salió el archivo).
const describeFilters = async (req) => {
    const { user_ids, companie_ids, platform_id, month, year, task_status } = req.body;
    const parts = [];
    const list = (names) => (names.length > 6 ? `${names.slice(0, 6).join(', ')} y ${names.length - 6} más` : names.join(', '));
    if (month && year) parts.push(`Mes: ${String(month).padStart(2, '0')}/${year}`);
    const companies = typeof companie_ids === 'string' ? companie_ids.split(',') : companie_ids;
    if (companies?.length) {
        const found = await md.empresas.findAll({ where: { id: companies }, attributes: ['nombre'], order: [['nombre', 'ASC']] });
        parts.push(`Clientes: ${list(found.map((e) => e.nombre))}`);
    }
    if (platform_id) {
        const platform = await md.plataformas.findByPk(platform_id, { attributes: ['plataforma'] });
        if (platform) parts.push(`Plataforma: ${platform.plataforma}`);
    }
    if (isUnrestricted(req.user) && user_ids?.length) {
        const found = await md.usuarios.findAll({ where: { id: user_ids }, attributes: ['nombre'], order: [['nombre', 'ASC']] });
        parts.push(`Responsables: ${list(found.map((u) => u.nombre))}`);
    }
    const statuses = validStatuses(task_status);
    if (statuses.length) parts.push(`Tareas: ${statuses.map((st) => TASK_STATUS_LABEL[st]).join(' o ')}`);
    return parts.length ? parts.join('  ·  ') : 'Sin filtros';
};

// Excel con TODOS los reportes que cumplen los filtros (no solo la página visible), con los mismos permisos que la pantalla.
const exportTracking = async (req, res) => {
    try {
        const reports = await md.reportes.findAll(buildTrackingQuery(req));
        if (reports.length === 0) return res.status(404).json({ message: 'No hay datos para exportar con esos filtros.' });
        const workbook = buildTrackingWorkbook({
            rows: reports.map((r) => r.toJSON()),
            filtersText: await describeFilters(req),
        });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename=seguimiento.xlsx');
        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        console.error('Error exportando el seguimiento:', error);
        if (!res.headersSent) res.status(500).json({ message: 'No se pudo generar el Excel del seguimiento.' });
        else res.end();
    }
};

module.exports = {
    loadTracking,
    exportTracking,
};
