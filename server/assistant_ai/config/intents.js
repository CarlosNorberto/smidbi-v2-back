const INTENTS = {
    campaign_status: {
        needs: ['company', 'campaign'],
        tool: 'get_campaign_status',
        description: 'Estado general de una campaña: presupuesto, KPIs, avance, CTR, fechas.',
        keywords: 'cómo va, estado, resumen, avance, rendimiento, dame los datos, información sobre',
        neutral_question: 'Dame el estado de esta campaña'
    },
    daily_data: {
        needs: ['company', 'campaign'],
        tool: 'get_daily_data',
        description: 'Valores numéricos por día de una campaña. Palabras clave: datos diarios, por día, clicks por día, impresiones por día, valores diarios, histórico diario',
        keywords: 'datos diarios, por día, cada día, histórico, valores diarios',
        neutral_question: 'Dame los datos diarios de esta campaña'
    },
    projection: {
        needs: ['company', 'campaign'],
        tool: 'get_projection',
        description: 'Proyección de si la campaña alcanzará su objetivo',
        keywords: 'va a llegar, llegará, meta, proyección, alcanzar',
        neutral_question: '¿Va a llegar a la meta esta campaña?'
    },
    client_summary: {
        needs: ['company'],
        tool: 'get_client_summary',
        description: 'Resumen general de un cliente: campañas activas, presupuesto total, rendimiento general',
        keywords: 'resumen del cliente, todas las campañas de',
        neutral_question: 'Dame el resumen de este cliente'
    },
    active_campaigns: {
        needs: ['company'],
        tool: 'get_active_campaigns',
        description: 'Lista de campañas activas de UN cliente (empresa) que la pregunta nombra. Si no nombra ninguna empresa y habla en primera persona ("mis campañas activas"), NO es esta: es my_campaigns_status.',
        keywords: 'campañas activas de [empresa], campañas vigentes de [empresa], listado de campañas de [empresa]',
        neutral_question: 'Dame las campañas activas de este cliente'
    },
    active_clients: {
        needs: [],
        tool: 'get_active_clients',
        description: 'Listado o reporte de los clientes (empresas) activos, con sus campañas vigentes y presupuesto. No requiere un cliente concreto.',
        keywords: 'clientes activos, reporte de clientes, listado de clientes, mis clientes, qué clientes tenemos',
        neutral_question: 'Dame el listado de clientes activos'
    },
    low_performance: {
        needs: [],
        tool: 'get_low_performance',
        description: 'Campañas que están por debajo de su KPI esperado',
        keywords: 'van mal, bajo rendimiento, problemas, alertas',
        neutral_question: 'Dame las campañas con bajo rendimiento'
    },
    expiring_campaigns: {
        needs: [],
        tool: 'get_expiring_campaigns',
        description: 'Campañas que están por expirar o vencer pronto',
        keywords: 'vencen, por vencer, terminan pronto',
        neutral_question: '¿Cuándo vence esta campaña?'
    },
    full_report: {
        needs: ['company', 'campaign'],
        tool: 'generate_campaign_report',
        description: 'Informe completo de UNA campaña concreta (requiere nombre de campaña). No usar para reportes de clientes en general.',
        keywords: 'reporte, informe, generar, documento',
        neutral_question: 'Genera el reporte de esta campaña'
    },
    global_budget: {
        needs: [],
        tool: 'get_global_budget',
        description: 'Resumen del presupuesto de todas las campañas activas',
        keywords: 'presupuesto global, presupuesto total, todos los presupuestos',
        neutral_question: 'Dame el resumen de presupuestos'
    },
    // Temas de otros módulos: no usan herramientas de campañas (ver topics/index.js, que además comprueba el permiso).
    contracts_topic: {
        needs: [],
        tool: null,
        description: 'Preguntas sobre los CONTRATOS de servicio firmados con clientes en el Gestor de Contratos: su vigencia o vencimiento, estado de la solicitud, responsable o adendas. SOLO si la pregunta trata claramente de contratos; el vencimiento o estado de campañas y reportes NO es esto.',
        keywords: 'contrato, adenda, firma del contrato, renovación del contrato',
        neutral_question: null
    },
    prospects_topic: {
        needs: [],
        tool: null,
        description: 'Preguntas sobre PROSPECTOS u oportunidades comerciales del CRM (posibles clientes de la agencia): etapa de venta, temperatura del prospecto, seguimientos, último contacto o reuniones comerciales. Los "leads" que genera una campaña NO son esto.',
        keywords: 'prospecto, posible cliente, oportunidad de venta, seguimiento comercial, embudo',
        neutral_question: null
    },
    unknown: {
        needs: [],
        tool: 'handle_unknown',
        description: 'SOLO usar cuando la pregunta es completamente ajena al marketing: clima, geografía, cocina, deportes, política.',
        keywords: 'clima, pronóstico del tiempo, capital, país, receta, partido, elecciones',
        neutral_question: null
    },
    my_campaigns_status: {
        needs: [],
        tool: 'get_my_campaigns',
        description: 'Resumen de todas las campañas asignadas al usuario actual.',
        keywords: 'mis campañas, mis campañas activas, mis campañas vigentes, qué campañas tengo, mis reportes, lo que tengo asignado, mis cuentas',
        neutral_question: 'Dame el resumen de mis campañas'
    },
    my_low_performance: {
        needs: [],
        tool: 'get_low_performance',
        description: 'Campañas asignadas al usuario actual que están por debajo de su KPI.',
        keywords: 'mis campañas que van mal, mis campañas con problemas, mis campañas bajo rendimiento',
        neutral_question: 'Dame mis campañas con bajo rendimiento'
    },
    my_expiring_campaigns: {
        needs: [],
        tool: 'get_expiring_campaigns',
        description: 'Campañas asignadas al usuario actual que vencen pronto.',
        keywords: 'mis campañas que vencen, mis campañas por vencer, qué me vence',
        neutral_question: '¿Qué campañas mías vencen pronto?'
    }
};

function getNeeds(intent) {
    return INTENTS[intent]?.needs || [];
}

function getTool(intent) {
    return INTENTS[intent]?.tool || null;
}

function getIntentNames() {
    return Object.keys(INTENTS);
}

function getIntentDescriptions() {
    return Object.entries(INTENTS)
        .map(([key, val]) => `${key}: ${val.description} Palabras clave: ${val.keywords}`)
        .join('\n');
}

const getNeutralQuestion = (intent) => {
    return INTENTS[intent]?.neutral_question || 'Dame información sobre esta campaña';
}

module.exports = { INTENTS, getNeeds, getTool, getIntentNames, getIntentDescriptions, getNeutralQuestion };