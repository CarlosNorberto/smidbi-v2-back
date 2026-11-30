// Herramienta del asistente para el Gestor de Contratos. La IA elige los filtros; esta consulta los valida y devuelve los
// datos con los conteos y los días ya calculados. Es de solo lectura.
//
// DATOS QUE SALEN A LA IA (aprobados por el usuario el 30/11/2026): empresa, código, servicio, fechas, estado, solicitante,
// soporte, responsable y cantidad de contratos firmados. NO se envían correos, teléfonos, representante, razón social,
// observaciones ni archivos: ni siquiera se leen de la base. No ampliar esta lista sin aprobación.
const md = require('../../models');
const { generateContractCode } = require('../../helps');
const q = require('./query');

const SERVICES = ['Packs de Pauta', 'Traffickers', 'Consultoría · Analítica', 'Consultoría · SEO', 'Consultoría personalizada', 'Adenda', 'Otro'];
const SERVICE_FILTERS = [...SERVICES, 'Consultoría (cualquiera)'];
const SORT_KEYS = { fecha_solicitud: 'fecha_solicitud', fecha_fin: 'fin', fecha_inicio: 'inicio', empresa: 'empresa' };
const GROUPS = {
    estado: (c) => c.estado,
    servicio: (c) => c.servicio,
    responsable: (c) => c.responsable,
    mes_de_fin: (c) => c.fin?.slice(0, 7),
    mes_de_solicitud: (c) => c.fecha_solicitud?.slice(0, 7),
};
const GROUP_EMPTY = { estado: 'Sin estado', servicio: 'Sin servicio', responsable: 'Sin responsable', mes_de_fin: 'Sin fecha de fin', mes_de_solicitud: 'Sin fecha de solicitud' };

const serviceLabel = (form) => {
    if (!form) return 'Otro';
    if (form.packs_pauta) return 'Packs de Pauta';
    if (form.traffickers) return 'Traffickers';
    if (form.consulting) {
        if (form.analitica) return 'Consultoría · Analítica';
        if (form.seo) return 'Consultoría · SEO';
        return 'Consultoría personalizada';
    }
    return form.addendum ? 'Adenda' : 'Otro';
};

// Las fechas se piden como texto y se recortan a 'YYYY-MM-DD': en algunas bases la columna es `timestamp` y, según la
// conexión, llega como objeto Date (convertirlo aquí dependería de la zona horaria del servidor).
const dateAsText = (column) => [md.sequelize.cast(md.sequelize.col(`contracts.${column}`), 'text'), `${column}_text`];
const isoDay = (row, column) => row.get(`${column}_text`)?.slice(0, 10) ?? null;

const loadContracts = async (today) => {
    const [rows, signed] = await Promise.all([
        md.contracts.findAll({
            attributes: ['id', 'create_date', 'responsible_id', dateAsText('application_date'), dateAsText('start_date'), dateAsText('end_date')],
            include: [
                { model: md.company_form, as: 'company_form', attributes: ['company_name', 'packs_pauta', 'traffickers', 'consulting', 'addendum', 'analitica', 'seo'] },
                { model: md.usuarios, as: 'applicant', attributes: ['id', 'nombre'] },
                { model: md.usuarios, as: 'client_support', attributes: ['id', 'nombre'] },
                { model: md.usuarios, as: 'responsible', attributes: ['id', 'nombre'] },
                { model: md.application_status, as: 'application_status', attributes: ['id', 'application_status_name'] },
            ],
        }),
        md.signed_contracts.findAll({ attributes: ['contract_id'], raw: true }),
    ]);
    const signedCount = signed.reduce((map, s) => map.set(s.contract_id, (map.get(s.contract_id) ?? 0) + 1), new Map());
    return rows.map((row) => {
        const end = isoDay(row, 'end_date');
        const applied = isoDay(row, 'application_date');
        return {
            id: row.id,
            responsibleId: row.responsible_id,
            empresa: q.scrub(row.company_form?.company_name) || 'Sin nombre de empresa',
            codigo: generateContractCode(applied || row.create_date, row.id),
            enlace: `/admin/contract_manager/${row.id}`,
            servicio: serviceLabel(row.company_form),
            estado: row.application_status?.application_status_name ?? null,
            fecha_solicitud: applied,
            inicio: isoDay(row, 'start_date'),
            fin: end,
            situacion: !end ? 'sin fecha de fin' : end >= today ? 'vigente' : 'terminado',
            dias_hasta_el_fin: end ? q.daysBetween(today, end) : null,
            solicitante: row.applicant?.nombre ?? null,
            soporte: row.client_support?.nombre ?? null,
            responsable: row.responsible?.nombre ?? null,
            contratos_firmados: signedCount.get(row.id) ?? 0,
        };
    });
};

const statusNames = async () => (await md.application_status.findAll({ attributes: ['application_status_name'], order: [['application_status_name', 'ASC']] }))
    .map((s) => s.application_status_name);

const run = async (args, { currentUser, today }) => {
    const statuses = await statusNames();
    const filters = {
        company: q.text(args.empresa),
        code: q.text(args.codigo),
        status: q.catalogArg(args, 'estado', statuses),
        noStatus: args.sin_estado === true,
        service: q.enumArg(args, 'servicio', SERVICE_FILTERS),
        responsible: q.text(args.responsable),
        mine: args.solo_mios === true,
        situation: q.enumArg(args, 'situacion', ['vigente', 'terminado', 'sin fecha de fin']),
        endFrom: q.dateArg(args, 'fin_desde'),
        endTo: q.dateArg(args, 'fin_hasta'),
        startFrom: q.dateArg(args, 'inicio_desde'),
        startTo: q.dateArg(args, 'inicio_hasta'),
        appliedFrom: q.dateArg(args, 'solicitud_desde'),
        appliedTo: q.dateArg(args, 'solicitud_hasta'),
        signed: typeof args.con_firmado === 'boolean' ? args.con_firmado : null,
    };
    const sortBy = q.enumArg(args, 'ordenar_por', Object.keys(SORT_KEYS)) ?? 'fecha_solicitud';
    const direction = q.enumArg(args, 'orden', ['asc', 'desc']) ?? (sortBy === 'empresa' ? 'asc' : 'desc');
    const group = q.enumArg(args, 'agrupar_por', Object.keys(GROUPS));
    const limit = q.limitArg(args);

    const all = await loadContracts(today);
    const idFromCode = filters.code ? Number((filters.code.match(/(\d+)\s*$/) || [])[1]) : null;
    const found = all.filter((c) =>
        (!filters.company || q.matches(c.empresa, filters.company))
        && (!filters.code || c.id === idFromCode)
        && (!filters.status || c.estado === filters.status)
        && (!filters.noStatus || !c.estado)
        && (!filters.service || (filters.service === 'Consultoría (cualquiera)' ? c.servicio.startsWith('Consultoría') : c.servicio === filters.service))
        && (!filters.responsible || (!!c.responsable && q.matches(c.responsable, filters.responsible)))
        && (!filters.mine || c.responsibleId === currentUser.id)
        && (!filters.situation || c.situacion === filters.situation)
        && q.inRange(c.fin, filters.endFrom, filters.endTo)
        && q.inRange(c.inicio, filters.startFrom, filters.startTo)
        && q.inRange(c.fecha_solicitud, filters.appliedFrom, filters.appliedTo)
        && (filters.signed === null || (c.contratos_firmados > 0) === filters.signed));

    const result = {
        total_coincidencias: found.length,
        total_registrados_en_el_gestor: all.length,
        de_las_coincidencias: {
            vigentes: found.filter((c) => c.situacion === 'vigente').length,
            terminados: found.filter((c) => c.situacion === 'terminado').length,
            sin_fecha_de_fin: found.filter((c) => c.situacion === 'sin fecha de fin').length,
        },
    };
    if (group) {
        result.conteo_por_grupo = { agrupado_por: group, grupos: q.countBy(found, GROUPS[group], GROUP_EMPTY[group]) };
    }
    // Con agrupación, la lista solo se incluye si se pidió una cantidad.
    if (!group || args.limite) {
        const rows = q.sortRows(found, SORT_KEYS[sortBy], direction).slice(0, limit);
        result.mostrados = rows.length;
        result.contratos = rows.map(({ id, responsibleId, ...contract }) => contract);
    }
    if (filters.company && !found.length) {
        // para que la IA pueda decir si el nombre existe pero lo descartaron los otros filtros
        result.coincidencias_solo_por_nombre_de_empresa = all.filter((c) => q.matches(c.empresa, filters.company)).length;
    }

    const range = (label, from, to) => (from || to) && `${label} entre ${from ?? '…'} y ${to ?? '…'}`;
    const labels = [
        filters.company && `empresa «${filters.company}»`, filters.code && `código ${filters.code}`, filters.situation && `situación: ${filters.situation}`,
        filters.service && `servicio: ${filters.service}`, filters.status && `estado «${filters.status}»`, filters.noStatus && 'sin estado',
        filters.responsible && `responsable «${filters.responsible}»`, filters.mine && 'a tu cargo',
        range('fin', filters.endFrom, filters.endTo), range('inicio', filters.startFrom, filters.startTo),
        range('solicitud', filters.appliedFrom, filters.appliedTo),
        filters.signed !== null && (filters.signed ? 'con contrato firmado' : 'sin contrato firmado'),
    ].filter(Boolean);
    const summary = [
        `contratos${labels.length ? ` (${labels.join(', ')})` : ' (todos)'}`,
        group && `agrupados por ${group.replaceAll('_', ' ')}`,
        result.contratos && found.length > 1 && `ordenados por ${sortBy.replaceAll('_', ' ')} (${direction === 'desc' ? 'de mayor a menor' : 'de menor a mayor'})`,
        result.contratos && result.mostrados < found.length ? `${result.mostrados} de ${found.length}` : `${found.length} coincidencia${found.length !== 1 ? 's' : ''}`,
    ].filter(Boolean).join(' · ');

    return { result, summary };
};

const getTool = async () => ({
    name: 'consultar_contratos',
    description: [
        'Consulta los contratos de servicio del Gestor de Contratos. Sirve para buscar, listar, contar, ordenar y agrupar.',
        'Todos los filtros son opcionales y se combinan. Usa solo los que la pregunta pida.',
        '"Vigente" = su fecha de fin es hoy o posterior. "Vencidos", "que vencieron" o "terminados" = situacion terminado (el que vence hoy todavía está vigente). "Los últimos" o "más recientes" = ordenar_por fecha_solicitud, orden desc.',
        '"Por vencer" = fin_desde hoy y fin_hasta la fecha límite (30 días si no dicen plazo), ordenar_por fecha_fin, orden asc. "Los que vencen primero", "los próximos a vencer" o "el siguiente en vencer" son SIEMPRE de los que aún no vencieron: fin_desde hoy, ordenar_por fecha_fin, orden asc (sin fin_hasta).',
        'Para cuántos hay por estado, servicio, responsable o mes usa agrupar_por.',
        `Estados de solicitud existentes: ${(await statusNames()).join(' | ') || '(ninguno)'}.`,
    ].join(' '),
    parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
            empresa: { type: 'string', description: 'Nombre (o parte) de la empresa del contrato.' },
            codigo: { type: 'string', description: 'Código ADM-CTR-AAAA-N o el número del contrato.' },
            estado: { type: 'string', description: 'Estado de solicitud, con el nombre exacto de la lista.' },
            sin_estado: { type: 'boolean' },
            servicio: { type: 'string', enum: SERVICE_FILTERS },
            responsable: { type: 'string', description: 'Nombre de la persona responsable.' },
            solo_mios: { type: 'boolean', description: 'Solo los que tiene a cargo quien pregunta ("mis contratos").' },
            situacion: { type: 'string', enum: ['vigente', 'terminado', 'sin fecha de fin'] },
            fin_desde: { type: 'string', description: 'AAAA-MM-DD' },
            fin_hasta: { type: 'string', description: 'AAAA-MM-DD' },
            inicio_desde: { type: 'string', description: 'AAAA-MM-DD' },
            inicio_hasta: { type: 'string', description: 'AAAA-MM-DD' },
            solicitud_desde: { type: 'string', description: 'AAAA-MM-DD' },
            solicitud_hasta: { type: 'string', description: 'AAAA-MM-DD' },
            con_firmado: { type: 'boolean', description: 'true: con contrato firmado subido; false: sin ninguno.' },
            ordenar_por: { type: 'string', enum: Object.keys(SORT_KEYS) },
            orden: { type: 'string', enum: ['asc', 'desc'] },
            limite: { type: 'integer', description: 'Cantidad a mostrar si piden un número concreto (máximo 50; por defecto 25).' },
            agrupar_por: { type: 'string', enum: Object.keys(GROUPS) },
        },
    },
    run,
});

module.exports = { getTool, loadContracts };
