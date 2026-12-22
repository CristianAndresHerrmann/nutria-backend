const { AiGenerationResult, RuleSeverity } = require('@prisma/client');
const config = require('../config/env');
const iaClient = require('../clients/ia.client');
const { iaUnavailable } = require('../clients/ia.client');
const planRepository = require('../repositories/plan.repository');
const patientRepository = require('../repositories/patient.repository');
const recommendationRepository = require('../repositories/recommendation.repository');
const planValidationService = require('./planValidation.service');
const AppError = require('../utils/AppError');
const { createGenerationCall, generationRow, catalogTooLarge } = require('./generationCall');
const { PATIENT_NOT_FOUND_MESSAGE } = require('./patient.service');
const { allowedCatalog, exceededLimit } = require('../domain/generacion/allowedCatalog');
const { buildGenerationContext } = require('../domain/generacion/buildContext');
const { resolveProposal, proposalMatchesMealTypes } = require('../domain/generacion/resolveProposal');
const { clinicalRecommendationsText } = require('../domain/generacion/planTexts');
const { buildCitations } = require('../domain/generacion/citations');
const { proposalSnapshot } = require('../domain/trazabilidad/planModifications');
const { PLAN_TEXT_MAX_LENGTH } = require('../schemas/plan.schema');
const { validationResult } = require('../domain/reglas/validatePlan');
const { planProposalResponseSchema } = require('../schemas/iaProposal.schema');

const PLAN_PROPOSALS_PATH = '/plan-proposals';

// Generación asistida del plan (RF-34, RF-37, RF-38, RF-41, RF-43; T37):
//   1. Arma el contexto mínimo y anonimizado (RNF-07) con el catálogo permitido.
//   2. Llama a nutria-ia, fuera de toda transacción.
//   3. Valida la respuesta contra el contrato, la resuelve a ítems y la pasa por
//      el motor de reglas. Copia al plan las recomendaciones clínicas vigentes de
//      las patologías del paciente, que no redacta la IA (DA-28, DA-43).
//   4. Guarda el borrador, sus ítems, sus hallazgos, sus citas y la traza en una
//      sola transacción (RNF-02: nunca queda un plan a medias). El texto citado
//      se arma con las oraciones recuperadas (T50, DA-55). La traza lleva la
//      foto de la propuesta, contra la que la aprobación registra lo que cambió
//      el profesional (T72, DA-62).
// Si la IA falla, responde 503 IA_UNAVAILABLE con reason y no crea ningún plan;
// la traza de la falla queda sin plan cuando el servicio informó la llamada al
// proveedor (DA-31). El paciente sale del filtro por el nutricionista del token
// (RNF-05): uno ajeno da 404 sin llamar a la IA.
function createPlanGenerationService({
  planRepository: plans,
  patientRepository: patients,
  recommendationRepository: recommendations,
  planValidationService: validation,
  iaClient: ia,
  generationTimeoutMs,
}) {
  const call = createGenerationCall({
    iaClient: ia,
    planRepository: plans,
    path: PLAN_PROPOSALS_PATH,
    timeoutMs: generationTimeoutMs,
  });

  return {
    async generate(patientId, nutritionistId, { mealTypes }) {
      const owner = { patientId, nutritionistId };
      const patient = await patients.findByIdForNutritionist(patientId, nutritionistId);
      if (!patient) throw new AppError(404, PATIENT_NOT_FOUND_MESSAGE);

      // Solo las reglas prohibitivas sacan alimentos y recetas del catálogo enviado
      // (DA-31); las que moderan llegan a la IA y el motor las advierte (DA-36),
      // pero sacan los grupos que las contienen (DA-43).
      const inputs = await validation.loadInputs(patientId, nutritionistId);
      const prohibitedRules = inputs.rules.filter(({ severity }) => severity === RuleSeverity.prohibited);
      const moderatedRules = inputs.rules.filter(({ severity }) => severity === RuleSeverity.moderate);

      const allowed = allowedCatalog({
        ...inputs.catalog,
        conditions: inputs.conditions,
        prohibitedRules,
        moderatedRules,
        mealTypes,
        cooks: patient.cooks,
        equipment: { hasOven: patient.hasOven, hasStovetop: patient.hasStovetop, hasMicrowave: patient.hasMicrowave },
      });
      const exceeded = exceededLimit(allowed);
      if (exceeded) throw catalogTooLarge(exceeded);

      const { context, codes } = buildGenerationContext({
        patient,
        conditions: inputs.conditions,
        catalog: allowed,
        mealTypes,
        allGroups: inputs.catalog.groups,
        moderatedRules,
        random: Math.random,
      });

      const response = await call.requestProposal(owner, context);

      const parsed = planProposalResponseSchema.safeParse(response);
      if (!parsed.success || !proposalMatchesMealTypes(parsed.data.proposal, mealTypes)) {
        await call.recordFailure(owner, 'invalid_output', response?.generation, context);
        throw iaUnavailable('invalid_output');
      }

      const { fields, meals } = resolveProposal(parsed.data.proposal, codes);
      const citations = buildCitations(parsed.data.proposal.citations, parsed.data.generation.retrieval);
      const findings = validation.computeFindings({ meals }, inputs);

      const pathologyIds = inputs.conditions.map(({ pathologyId }) => pathologyId).filter(Boolean);
      const clinical = await recommendations.findActiveForPathologies(nutritionistId, pathologyIds);
      const planFields = { ...fields, clinicalRecommendations: clinicalRecommendationsText(clinical, PLAN_TEXT_MAX_LENGTH) };
      const recipeNames = new Map([...codes.recipes.values()].map((recipe) => [recipe.id, recipe.name]));

      return plans.createGenerated(nutritionistId, {
        patientId,
        fields: planFields,
        meals,
        findings,
        citations,
        generation: {
          ...generationRow(parsed.data.generation, context),
          result: AiGenerationResult.success,
          validationResult: validationResult(findings),
          // La línea base de las modificaciones del profesional (T72, DA-62).
          proposal: proposalSnapshot({ fields: planFields, meals, findings }, recipeNames),
        },
      });
    },
  };
}

module.exports = createPlanGenerationService({
  planRepository,
  patientRepository,
  recommendationRepository,
  planValidationService,
  iaClient,
  generationTimeoutMs: config.iaGenerationTimeoutMs,
});
module.exports.createPlanGenerationService = createPlanGenerationService;
