// Herramienta del asistente para el Gestor de Prospectos (CRM). La IA elige los filtros; esta consulta los valida y
// devuelve los datos con los conteos y los días ya calculados. Es de solo lectura.
//
// DATOS QUE SALEN A LA IA: nombre del prospecto, rubro, etapa, temperatura, responsable, servicios, fuente/medio, fecha de
// ingreso, último contacto, estado final, estado de reunión y cuántos seguimientos tiene (con la fecha y el tipo del
// último). NO se envían correos, teléfonos, cargo ni persona de contacto, web, observaciones, situación, partner ni el
// texto de los seguimientos: ni siquiera se leen de la base. No ampliar esta lista sin aprobación.
const md = require('../../models');
const q = require('./query');

const SORT_KEYS = { fecha_ingreso: 'fecha_ingreso', ultimo_contacto: 'ultimo_contacto', nombre: 'nombre', cantidad_seguimientos: 'orden_seguimientos' };
const GROUPS = {
    etapa: (p) => p.etapa,
    temperatura: (p) => p.temperatura,
    responsable: (p) => p.responsable,
    rubro: (p) => p.rubro,
    fuente: (p) => p.fuente_medio,
    servicio: (p) => p.servicios,
    estado_final: (p) => p.estado_final,
    estado_reunion: (p) => p.estado_reunion,
    mes_de_ingreso: (p) => p.fecha_ingreso?.slice(0, 7),
    anio_de_ingreso: (p) => p.fecha_ingreso?.slice(0, 4),
};

const GROUP_EMPTY = {
    etapa: 'Sin etapa', temperatura: 'Sin temperatura', responsable: 'Sin responsable', rubro: 'Sin rubro', fuente: 'Sin fuente registrada',
    servicio: 'Sin servicio', estado_final: 'Sin estado final', estado_reunion: 'Sin estado de reunión', mes_de_ingreso: 'Sin fecha de ingreso', anio_de_ingreso: 'Sin fecha de ingreso',
};

const clean = (value) => q.scrub(value) || null;
const dateAsText = (column) => [md.sequelize.cast(md.sequelize.col(`prospect_history.${column}`), 'text'), `${column}_text`];
const isoDay = (row, column) => row.get(`${column}_text`)?.slice(0, 10) ?? null;

const loadProspects = async (today) => {
    const [deals, followUps] = await Promise.all([
        md.prospect_history.findAll({
            attributes: ['id', 'fuente_medio', dateAsText('date'), dateAsText('last_contact')],
            include: [
                { model: md.prospects, as: 'prospect', attributes: ['id', 'name', 'industry_id'], include: [{ model: md.industries, as: 'industry', attributes: ['name'] }] },
                { model: md.stages, as: 'stage', attributes: ['name'] },
                { model: md.customer_temperature, as: 'temperature', attributes: ['name'] },
                { model: md.responsibles, as: 'responsible', attributes: ['responsible'] },
                { model: md.status, as: 'final_state', attributes: ['state'] },
                { model: md.status, as: 'meeting_status', attributes: ['state'] },
                { model: md.services, as: 'services', attributes: ['service'], through: { attributes: [] } },
            ],
        }),
        // solo cuántos, cuándo y de qué tipo: la descripción del seguimiento no se lee
        md.follow_up_history.findAll({
            attributes: ['prospect_history_id', 'type', [md.sequelize.cast(md.sequelize.col('create_date'), 'text'), 'created_text']],
            raw: true,
        }),
    ]);
    const byDeal = new Map();
    for (const f of followUps) {
        const entry = byDeal.get(f.prospect_history_id) ?? { count: 0, last: '', type: null };
        entry.count += 1;
        if (f.created_text && f.created_text > entry.last) {
            entry.last = f.created_text;
            entry.type = f.type;
        }
        byDeal.set(f.prospect_history_id, entry);
    }
    return deals.map((deal) => {
        const lastContact = isoDay(deal, 'last_contact');
        const follow = byDeal.get(deal.id);
        return {
            id: deal.id,
            nombre: clean(deal.prospect?.name) ?? 'Sin nombre',
            enlace: `/admin/lead_manager/${deal.id}`,
            rubro: deal.prospect?.industry?.name ?? null,
            etapa: deal.stage?.name?.trim() ?? null,
            temperatura: deal.temperature?.name?.trim() ?? null,
            responsable: deal.responsible?.responsible?.trim() ?? null,
            servicios: (deal.services ?? []).map((s) => s.service.trim()),
            fuente_medio: clean(deal.fuente_medio),
            fecha_ingreso: isoDay(deal, 'date'),
            ultimo_contacto: lastContact,
            dias_desde_ultimo_contacto: lastContact ? q.daysBetween(lastContact, today) : null,
            estado_final: deal.final_state?.state?.trim() ?? null,
            estado_reunion: deal.meeting_status?.state?.trim() ?? null,
            seguimientos: follow?.count ?? 0,
            ultimo_seguimiento: follow?.last ? { fecha: follow.last.slice(0, 10), tipo: follow.type } : null,
            orden_seguimientos: String(follow?.count ?? 0).padStart(6, '0'),
        };
    });
};

const names = async (model, column, where) => [...new Set((await model.findAll({ attributes: [column], where, raw: true }))
    .map((r) => String(r[column] ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));

// Catálogos con los que la IA debe nombrar los filtros. Los estados salen solo de los que usan los prospectos.
const loadCatalogs = async () => {
    const used = async (column) => {
        const ids = (await md.prospect_history.findAll({ attributes: [[md.sequelize.fn('DISTINCT', md.sequelize.col(column)), 'id']], raw: true }))
            .map((r) => r.id).filter(Boolean);
        return ids.length ? names(md.status, 'state', { id: ids }) : [];
    };
    const [stages, temperatures, responsibles, industries, services, finalStates, meetingStates] = await Promise.all([
        names(md.stages, 'name'), names(md.customer_temperature, 'name'), names(md.responsibles, 'responsible'),
        names(md.industries, 'name'), names(md.services, 'service'), used('final_state_id'), used('meeting_status_id'),
    ]);
    return { stages, temperatures, responsibles, industries, services, finalStates, meetingStates };
};

const run = async (args, { currentUser, today }) => {
    const catalogs = await loadCatalogs();
    const filters = {
        name: q.text(args.nombre),
        stage: q.catalogArg(args, 'etapa', catalogs.stages),
        noStage: args.sin_etapa === true,
        temperature: q.catalogArg(args, 'temperatura', catalogs.temperatures),
        noTemperature: args.sin_temperatura === true,
        responsible: q.catalogArg(args, 'responsable', catalogs.responsibles),
        noResponsible: args.sin_responsable === true,
        mine: args.solo_mios === true,
        industry: q.catalogArg(args, 'rubro', catalogs.industries),
        service: q.catalogArg(args, 'servicio', catalogs.services),
        source: q.text(args.fuente),
        finalState: q.catalogArg(args, 'estado_final', catalogs.finalStates),
        meetingState: q.catalogArg(args, 'estado_reunion', catalogs.meetingStates),
        entryFrom: q.dateArg(args, 'ingreso_desde'),
        entryTo: q.dateArg(args, 'ingreso_hasta'),
        contactFrom: q.dateArg(args, 'ultimo_contacto_desde'),
        contactTo: q.dateArg(args, 'ultimo_contacto_hasta'),
        idleDays: Number.isInteger(args.sin_contacto_hace_dias) && args.sin_contacto_hace_dias > 0 ? args.sin_contacto_hace_dias : null,
        never: args.sin_registro_de_contacto === true,
    };
    const sortBy = q.enumArg(args, 'ordenar_por', Object.keys(SORT_KEYS)) ?? 'fecha_ingreso';
    const direction = q.enumArg(args, 'orden', ['asc', 'desc']) ?? (sortBy === 'nombre' ? 'asc' : 'desc');
    const group = q.enumArg(args, 'agrupar_por', Object.keys(GROUPS));
    const limit = q.limitArg(args);

    // Los responsables del CRM son una lista propia de nombres, sin relación con los usuarios: "mis prospectos" se resuelve
    // comparando nombres, y si quien pregunta no figura en esa lista se explica en vez de devolver otra cosa.
    let mineName = null;
    if (filters.mine) {
        mineName = catalogs.responsibles.find((r) => q.matches(r, currentUser.nombre) || q.matches(currentUser.nombre, r)) ?? null;
        if (!mineName) {
            throw new q.QueryError('Quien pregunta no figura en la lista de responsables del CRM, así que no se pueden identificar "sus" prospectos.', { responsables_del_crm: catalogs.responsibles });
        }
    }

    const all = await loadProspects(today);
    const idleLimit = filters.idleDays ? q.addDays(today, -filters.idleDays) : null;
    const found = all.filter((p) =>
        (!filters.name || q.matches(p.nombre, filters.name))
        && (!filters.stage || p.etapa === filters.stage)
        && (!filters.noStage || !p.etapa)
        && (!filters.temperature || p.temperatura === filters.temperature)
        && (!filters.noTemperature || !p.temperatura)
        && (!filters.responsible || p.responsable === filters.responsible)
        && (!filters.noResponsible || !p.responsable)
        && (!mineName || p.responsable === mineName)
        && (!filters.industry || p.rubro === filters.industry)
        && (!filters.service || p.servicios.includes(filters.service))
        && (!filters.source || (!!p.fuente_medio && q.matches(p.fuente_medio, filters.source)))
        && (!filters.finalState || p.estado_final === filters.finalState)
        && (!filters.meetingState || p.estado_reunion === filters.meetingState)
        && q.inRange(p.fecha_ingreso, filters.entryFrom, filters.entryTo)
        && q.inRange(p.ultimo_contacto, filters.contactFrom, filters.contactTo)
        && (!idleLimit || (!!p.ultimo_contacto && p.ultimo_contacto <= idleLimit))
        && (!filters.never || !p.ultimo_contacto));

    const result = {
        total_coincidencias: found.length,
        total_registrados_en_el_crm: all.length,
        // para que la IA avise cuando una respuesta por etapa o temperatura se apoya en muy pocos datos
        datos_cargados_en_todo_el_crm: {
            con_etapa: all.filter((p) => p.etapa).length,
            con_temperatura: all.filter((p) => p.temperatura).length,
            con_fecha_de_ultimo_contacto: all.filter((p) => p.ultimo_contacto).length,
        },
    };
    if (idleLimit) {
        result.nota = `"Sin contacto hace ${filters.idleDays} días" incluye solo los que tienen fecha de último contacto igual o anterior al ${idleLimit}. Los que no tienen ninguna fecha registrada no están incluidos.`;
    }
    if (group) {
        const groups = q.countBy(found, GROUPS[group], GROUP_EMPTY[group]);
        result.conteo_por_grupo = { agrupado_por: group, cantidad_de_grupos: groups.length, grupos: groups.slice(0, 40) };
    }
    if (!group || args.limite) {
        const rows = q.sortRows(found, SORT_KEYS[sortBy], direction).slice(0, limit);
        result.mostrados = rows.length;
        result.prospectos = rows.map(({ id, orden_seguimientos, ...prospect }) => prospect);
    }

    const range = (label, from, to) => (from || to) && `${label} entre ${from ?? '…'} y ${to ?? '…'}`;
    const labels = [
        filters.name && `nombre «${filters.name}»`, filters.stage && `etapa «${filters.stage}»`, filters.noStage && 'sin etapa',
        filters.temperature && `temperatura «${filters.temperature}»`, filters.noTemperature && 'sin temperatura',
        filters.responsible && `responsable «${filters.responsible}»`, filters.noResponsible && 'sin responsable', mineName && `responsable «${mineName}» (tú)`,
        filters.industry && `rubro «${filters.industry}»`, filters.service && `servicio «${filters.service}»`, filters.source && `fuente «${filters.source}»`,
        filters.finalState && `estado final «${filters.finalState}»`, filters.meetingState && `reunión «${filters.meetingState}»`,
        range('ingreso', filters.entryFrom, filters.entryTo), range('último contacto', filters.contactFrom, filters.contactTo),
        filters.idleDays && `sin contacto hace ${filters.idleDays} días o más`, filters.never && 'sin fecha de contacto',
    ].filter(Boolean);
    const summary = [
        `prospectos${labels.length ? ` (${labels.join(', ')})` : ' (todos)'}`,
        group && `agrupados por ${group.replaceAll('_', ' ')}`,
        result.prospectos && found.length > 1 && `ordenados por ${sortBy.replaceAll('_', ' ')} (${direction === 'desc' ? 'de mayor a menor' : 'de menor a mayor'})`,
        result.prospectos && result.mostrados < found.length ? `${result.mostrados} de ${found.length}` : `${found.length} coincidencia${found.length !== 1 ? 's' : ''}`,
    ].filter(Boolean).join(' · ');

    return { result, summary };
};

const getTool = async () => {
    const c = await loadCatalogs();
    const list = (values) => values.join(' | ') || '(sin datos)';
    return {
        name: 'consultar_prospectos',
        description: [
            'Consulta los prospectos (oportunidades comerciales) del CRM. Sirve para buscar, listar, contar, ordenar y agrupar.',
            'Todos los filtros son opcionales y se combinan. Usa solo los que la pregunta pida.',
            '"Los últimos" o "más recientes" = ordenar_por fecha_ingreso, orden desc. Para cantidades por categoría usa agrupar_por.',
            'Usa los nombres exactos de estas listas.',
            `Etapas: ${list(c.stages)}. Temperaturas: ${list(c.temperatures)}. Responsables: ${list(c.responsibles)}.`,
            `Servicios: ${list(c.services)}. Rubros: ${list(c.industries)}.`,
            `Estados finales: ${list(c.finalStates)}. Estados de reunión: ${list(c.meetingStates)}.`,
        ].join(' '),
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                nombre: { type: 'string', description: 'Nombre (o parte) del prospecto.' },
                etapa: { type: 'string' },
                sin_etapa: { type: 'boolean' },
                temperatura: { type: 'string' },
                sin_temperatura: { type: 'boolean' },
                responsable: { type: 'string' },
                sin_responsable: { type: 'boolean' },
                solo_mios: { type: 'boolean', description: 'Solo los de quien pregunta ("mis prospectos").' },
                rubro: { type: 'string' },
                servicio: { type: 'string' },
                fuente: { type: 'string', description: 'Fuente o medio por el que llegó (texto).' },
                estado_final: { type: 'string' },
                estado_reunion: { type: 'string' },
                ingreso_desde: { type: 'string', description: 'AAAA-MM-DD' },
                ingreso_hasta: { type: 'string', description: 'AAAA-MM-DD' },
                ultimo_contacto_desde: { type: 'string', description: 'AAAA-MM-DD' },
                ultimo_contacto_hasta: { type: 'string', description: 'AAAA-MM-DD' },
                sin_contacto_hace_dias: { type: 'integer', description: 'Su último contacto fue hace al menos estos días.' },
                sin_registro_de_contacto: { type: 'boolean', description: 'No tienen ninguna fecha de último contacto.' },
                ordenar_por: { type: 'string', enum: Object.keys(SORT_KEYS) },
                orden: { type: 'string', enum: ['asc', 'desc'] },
                limite: { type: 'integer', description: 'Cantidad a mostrar si piden un número concreto (máximo 50; por defecto 25).' },
                agrupar_por: { type: 'string', enum: Object.keys(GROUPS) },
            },
        },
        run,
    };
};

module.exports = { getTool, loadProspects };
