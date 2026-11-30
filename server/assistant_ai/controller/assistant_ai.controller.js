const { respondWithError } = require('../providers/ai_error');
const extractEntities =require('../services/entityExtractor.service');
const getCatalog = require('../services/catalogSearch.service');
const { generateClarification,
    generateNotFound } = require('../services/clarification.service');
const generateResponse = require('../services/responder.service');
const executeTool = require('../tools/executor');
const { getNeeds, getTool, getNeutralQuestion } = require('../config/intents');
const { answerTopics, detectTopics, topicByIntent } = require('../topics');
const { normalize } = require('../topics/text');
const { MODULES, hasModule } = require('../../auth/modules');

// "¿Qué vence esta semana?" sin decir de qué se refiere a campañas; a quien también maneja contratos se le indica cómo
// preguntar por ellos.
const CONTRACTS_HINT = '\n\n_Si te referías a contratos, pregunta por ejemplo: «¿Qué contratos vencen este mes?»._';
const wantsContractsHint = (question, tool, user) => tool === 'get_expiring_campaigns'
    && hasModule(user, MODULES.CONTRACTS)
    && !/\b(campanas?|reportes?)\b/.test(normalize(question));

// Temas, además de los de campañas, sobre los que este usuario puede preguntar (para el aviso de "fuera de alcance").
const extraTopics = (user) => [
    hasModule(user, MODULES.CONTRACTS) && 'Contratos de servicio',
    hasModule(user, MODULES.LEADS) && 'Prospectos del CRM',
].filter(Boolean);

async function handleChat(req, res) {
    try {
        const { question, selection_id } = req.body;
        const currentUser = req.user;

        if (!question?.trim()) {
            return res.status(400).json({ error: 'Question is required' });
        }

        // ── 0. Temas de un módulo (contratos, prospectos) reconocidos por sus palabras. El permiso se comprueba antes de
        // llamar a la IA. Una selección de una aclaración de campañas (selection_id) no se reinterpreta.
        const topics = selection_id ? [] : detectTopics(question);
        if (topics.length) {
            return res.json(await answerTopics({ question, topics, currentUser }));
        }

        // ── 1. Extract intent and entities from question ──
        const entities = await extractEntities(question);
        // La IA reconoció un tema de módulo en una pregunta que no usa sus palabras.
        const topicByAI = selection_id ? null : topicByIntent(entities.intent);
        if (topicByAI) {
            return res.json(await answerTopics({ question, topics: [topicByAI], currentUser }));
        }
        // "Mis campañas activas" a veces se clasifica como "campañas activas de un cliente" sin que la pregunta nombre ninguna
        // empresa: no hay a quién buscar y respondía "no se encontró". Sin empresa, es el resumen de las campañas del usuario.
        if (entities.intent === 'active_campaigns' && !entities.company_name) {
            entities.intent = 'my_campaigns_status';
        }
        const needs = getNeeds(entities.intent);
        const tool = getTool(entities.intent);

        // ── 2. Employee already selected from a list ──
        if (selection_id) {
            const resolvedIntent = entities.intent === 'unknown'
                ? 'campaign_status'
                : entities.intent;
            const resolvedTool = getTool(resolvedIntent);
            const neutralQuestion = getNeutralQuestion(resolvedIntent) || 'Dame el estado de esta campaña';
            const data = await executeTool([{ tool: resolvedTool, params: { campaign_id: selection_id, include_inactive: true, currentUser } }]);
            const response = await generateResponse(neutralQuestion, data, true);
            return res.json({ type: 'response', message: response });
        }

        console.log('ENTITIES:', entities);
        console.log('INTENT:', entities.intent);
        console.log('TOOL:', tool);

        // ── 3. No context needed → go directly to tool ──
        if (needs.length === 0) {
            const data = await executeTool([{ tool, params: { entities, days_ahead: entities.days_ahead ?? 7, currentUser } }]);
            const response = await generateResponse(question, data, false, extraTopics(currentUser));
            const hint = wantsContractsHint(question, tool, currentUser) ? CONTRACTS_HINT : '';
            return res.status(200).json({ type: 'response', message: response + hint });
        }

        // ── 4. Search context in DB ──
        const catalog = await getCatalog(entities, needs, currentUser);

        if (catalog.ambiguous) {
            const message = await generateClarification({
                question,
                options: catalog.options,
                ambiguous_type: catalog.ambiguous_type
            });
            return res.json({ type: 'clarification', message, options: catalog.options });
        }

        if (catalog.not_found) {
            // Mensaje fijo (no pasa por OpenAI) cuando la empresa existe pero no
            // está entre las asignadas a este usuario restringido (rol 'user')
            // — claro y breve, sin arriesgar que el LLM redacte algo que insinúe
            // si la empresa existe o no.
            if (catalog.restricted) {
                return res.json({
                    type: 'not_found',
                    message: 'Esa empresa no está entre tus campañas asignadas. Solo puedo mostrarte información de las campañas que tienes a cargo.'
                });
            }
            const message = await generateNotFound({
                question,
                entities,
                not_found_type: catalog.not_found_type
            });
            return res.json({ type: 'not_found', message });
        }

        // ── 5. Execute tool with resolved context ──
        const data = await executeTool([{
            tool,
            params: {
                campaign_id: catalog.campaigns[0]?.id,
                company_id: catalog.company?.id,
                include_inactive: catalog.include_inactive || false,
                start_date: entities.start_date,
                end_date: entities.end_date,
                entities,
                days_ahead: entities.days_ahead ?? 7,
                currentUser
            }
        }]);

        // ── 6. Generate final response ──
        const response = await generateResponse(question, data);
        return res.json({ type: 'response', message: response });

    } catch (error) {
        console.error('Error in chat controller:', error);
        respondWithError(res, error, { audience: 'internal', fallback: 'Ocurrió un error al procesar tu pregunta' });
    }
}

module.exports = { handleChat };