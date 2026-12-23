const { AiGenerationResult, AiGenerationType, PlanStatus, RecipeOrigin } = require('@prisma/client');
const prisma = require('../lib/prisma');
const recipeRepository = require('./recipe.repository');

// Como en plan.repository: Prisma ignora un filtro undefined. Se corta acá con un 500 en
// vez de leer o escribir datos de otro nutricionista.
function assertNutritionistId(nutritionistId) {
  if (typeof nutritionistId !== 'string' || nutritionistId.length === 0) {
    throw new Error('recipeGeneration.repository: consulta sin nutritionistId');
  }
}

// Las generaciones de recetas para un borrador (T69, DA-70). Las fallidas las registra
// plan.repository.recordFailedGeneration, como las del plan. owner es { planId,
// patientId, nutritionistId }: los tres van en cada consulta.
function createRecipeGenerationRepository({ prisma: client, recipeRepository: recipes }) {
  // Una generación exitosa: solo la traza, sin receta. La receta se crea si el
  // profesional la incorpora.
  function record({ planId, patientId, nutritionistId }, generation) {
    assertNutritionistId(nutritionistId);
    return client.aiGeneration.create({
      data: {
        ...generation,
        type: AiGenerationType.recipe,
        result: AiGenerationResult.success,
        planId,
        patientId,
        nutritionistId,
      },
      select: { id: true },
    });
  }

  function findSuccessful(id, { planId, patientId, nutritionistId }) {
    assertNutritionistId(nutritionistId);
    return client.aiGeneration.findFirst({
      where: { id, planId, patientId, nutritionistId, type: AiGenerationType.recipe, result: AiGenerationResult.success },
      select: { id: true, recipeId: true, contextSent: true },
    });
  }

  // La receta incorporada y su vínculo con la generación, en una transacción (RNF-02).
  // Las filas de la generación y del plan se bloquean primero: dos incorporaciones de la
  // misma propuesta no crean dos recetas, y no se incorpora a un plan que se aprueba
  // mientras tanto. null si la generación ya tiene receta, no es suya o el plan no es un
  // borrador.
  function createRecipe(id, { planId, patientId, nutritionistId }, { ingredients, mealTypes, ...data }) {
    assertNutritionistId(nutritionistId);
    return client.$transaction(async (tx) => {
      const [generation] = await tx.$queryRaw`
        SELECT g."id" FROM "ai_generation" g
        JOIN "plan" p ON p."id" = g."plan_id"
        WHERE g."id" = ${id}::uuid
          AND g."plan_id" = ${planId}::uuid
          AND g."patient_id" = ${patientId}::uuid
          AND g."nutritionist_id" = ${nutritionistId}::uuid
          AND g."type" = ${AiGenerationType.recipe}::"ai_generation_type"
          AND g."result" = ${AiGenerationResult.success}::"ai_generation_result"
          AND g."recipe_id" IS NULL
          AND p."status" = ${PlanStatus.draft}::"plan_status"
        FOR UPDATE
      `;
      if (!generation) return null;

      const recipe = await recipes.create(
        nutritionistId,
        { ...data, origin: RecipeOrigin.ai_generated, originPlanId: planId },
        ingredients,
        mealTypes,
        tx,
      );
      await tx.aiGeneration.update({ where: { id }, data: { recipeId: recipe.id } });
      return recipe;
    });
  }

  return { record, findSuccessful, createRecipe };
}

module.exports = createRecipeGenerationRepository({ prisma, recipeRepository });
module.exports.createRecipeGenerationRepository = createRecipeGenerationRepository;
