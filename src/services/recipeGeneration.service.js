const { FindingSeverity, PlanStatus, RuleSeverity } = require('@prisma/client');
const config = require('../config/env');
const iaClient = require('../clients/ia.client');
const { iaUnavailable } = require('../clients/ia.client');
const planRepository = require('../repositories/plan.repository');
const patientRepository = require('../repositories/patient.repository');
const recipeGenerationRepository = require('../repositories/recipeGeneration.repository');
const planValidationService = require('./planValidation.service');
const AppError = require('../utils/AppError');
const { PLAN_NOT_FOUND_MESSAGE } = require('./planValidation.service');
const { planApprovedError } = require('./plan.service');
const { ingredientsError, FOOD_NOT_FOUND_MESSAGE, FOOD_INACTIVE_MESSAGE } = require('./recipe.service');
const { createGenerationCall, generationRow, catalogTooLarge } = require('./generationCall');
const { allowedCatalog, exceededLimit } = require('../domain/generacion/allowedCatalog');
const { buildRecipeContext } = require('../domain/generacion/buildRecipeContext');
const { resolveRecipeProposal } = require('../domain/generacion/resolveRecipeProposal');
const { validateRecipe } = require('../domain/reglas/validateRecipe');
const { validationResult } = require('../domain/reglas/validatePlan');
const { recipeProposalResponseSchema } = require('../schemas/iaProposal.schema');

const RECIPE_PROPOSALS_PATH = '/recipe-proposals';

const PROPOSAL_NOT_FOUND_MESSAGE = 'La propuesta de receta no existe';
const PROPOSAL_ALREADY_USED_MESSAGE = 'Esta propuesta ya se incorporó como receta.';

function proposalAlreadyUsed() {
  return new AppError(409, PROPOSAL_ALREADY_USED_MESSAGE, { code: 'RECIPE_PROPOSAL_ALREADY_USED' });
}

function blockingFindingsError(findings) {
  return new AppError(409, 'La receta tiene ingredientes que el paciente no puede consumir. Cambialos para incorporarla.', {
    code: 'RECIPE_HAS_BLOCKING_FINDINGS',
    details: { findings },
  });
}

// Recetas generadas con IA para un borrador (T69, RF-39; DA-70), en dos pasos:
//   1. generate pide la propuesta con el catálogo permitido del paciente, la valida con
//      el motor de reglas y guarda solo la traza (RF-41).
//   2. add guarda la receta como la dejó el profesional, privada y con origen
//      ai_generated, después de revalidarla. Si descarta la propuesta, no queda ninguna.
// Los dos exigen un borrador del nutricionista del token y de ese paciente: uno ajeno da
// 404 (RNF-05) y uno aprobado, 409 (RF-42). La receta se suma al plan cuando el
// profesional guarda el borrador.
function createRecipeGenerationService({
  planRepository: plans,
  patientRepository: patients,
  recipeGenerationRepository: generations,
  planValidationService: validation,
  iaClient: ia,
  generationTimeoutMs,
}) {
  const call = createGenerationCall({
    iaClient: ia,
    planRepository: plans,
    path: RECIPE_PROPOSALS_PATH,
    timeoutMs: generationTimeoutMs,
    traceFields: ({ planId }) => ({ type: 'recipe', planId }),
  });

  async function findDraft({ planId, patientId, nutritionistId }) {
    const plan = await plans.findByIdForPatient(planId, patientId, nutritionistId);
    if (!plan) throw new AppError(404, PLAN_NOT_FOUND_MESSAGE);
    if (plan.status === PlanStatus.approved) throw planApprovedError();
    return plan;
  }

  // Los alimentos que ve el nutricionista, vigentes, como en el alta de una receta: uno
  // privado de otro cuenta como inexistente.
  function assertIngredientFoods(ingredients, foods) {
    const foodsById = new Map(foods.map((food) => [food.id, food]));
    for (const { foodId } of ingredients) {
      const food = foodsById.get(foodId);
      if (!food) throw ingredientsError(FOOD_NOT_FOUND_MESSAGE);
      if (!food.active) throw ingredientsError(FOOD_INACTIVE_MESSAGE);
    }
  }

  return {
    async generate(patientId, planId, nutritionistId, { mealType }) {
      const owner = { planId, patientId, nutritionistId };
      const plan = await findDraft(owner);
      const patient = await patients.findByIdForNutritionist(patientId, nutritionistId);
      if (!patient) throw new AppError(404, PLAN_NOT_FOUND_MESSAGE);

      const inputs = await validation.loadInputs(patientId, nutritionistId);
      // Los alimentos permitidos son los mismos que los de un plan (RF-37). Las recetas
      // y los grupos no viajan: un ingrediente es siempre un alimento.
      const { foods } = allowedCatalog({
        ...inputs.catalog,
        recipes: [],
        conditions: inputs.conditions,
        prohibitedRules: inputs.rules.filter(({ severity }) => severity === RuleSeverity.prohibited),
        mealTypes: [mealType],
      });
      const exceeded = exceededLimit({ foods, groups: [], recipes: [] });
      if (exceeded) throw catalogTooLarge(exceeded);

      const { context, codes } = buildRecipeContext({ patient, conditions: inputs.conditions, foods, mealType, plan });
      const response = await call.requestProposal(owner, context);

      const parsed = recipeProposalResponseSchema.safeParse(response);
      const recipe = parsed.success
        ? resolveRecipeProposal(parsed.data.proposal, codes, context.cooking_methods)
        : null;
      if (!recipe) {
        await call.recordFailure(owner, 'invalid_output', response?.generation, context);
        throw iaUnavailable('invalid_output');
      }

      const findings = validateRecipe({
        recipe: { ...recipe, ingredients: recipe.ingredients.map(({ food }) => ({ foodId: food.id })) },
        mealType,
        ...inputs,
      });
      const { id: generationId } = await generations.record(owner, {
        ...generationRow(parsed.data.generation, context),
        validationResult: validationResult(findings),
        proposal: recipe,
      });
      return { generationId, recipe, findings };
    },

    async add(patientId, planId, nutritionistId, { generationId, saveToCatalog, ...recipe }) {
      const owner = { planId, patientId, nutritionistId };
      await findDraft(owner);
      const generation = await generations.findSuccessful(generationId, owner);
      if (!generation) throw new AppError(404, PROPOSAL_NOT_FOUND_MESSAGE);
      if (generation.recipeId) throw proposalAlreadyUsed();

      // Lo que se guarda es lo que editó el profesional, no la propuesta: se revalida.
      const inputs = await validation.loadInputs(patientId, nutritionistId);
      assertIngredientFoods(recipe.ingredients, inputs.catalog.foods);
      const findings = validateRecipe({ recipe, mealType: generation.contextSent.meal_type, ...inputs });
      if (findings.some(({ severity }) => severity === FindingSeverity.blocking)) throw blockingFindingsError(findings);

      const created = await generations.createRecipe(generationId, owner, {
        ...recipe,
        availableInCatalog: saveToCatalog,
      });
      if (!created) {
        // Cambió mientras tanto: el plan se aprobó o se borró, o la propuesta ya se usó.
        await findDraft(owner);
        throw proposalAlreadyUsed();
      }
      return created;
    },
  };
}

module.exports = createRecipeGenerationService({
  planRepository,
  patientRepository,
  recipeGenerationRepository,
  planValidationService,
  iaClient,
  generationTimeoutMs: config.iaGenerationTimeoutMs,
});
module.exports.createRecipeGenerationService = createRecipeGenerationService;
