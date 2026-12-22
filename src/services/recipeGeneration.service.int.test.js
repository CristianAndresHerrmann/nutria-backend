const planRepository = require('../repositories/plan.repository');
const patientRepository = require('../repositories/patient.repository');
const recipeRepository = require('../repositories/recipe.repository');
const recipeGenerationRepository = require('../repositories/recipeGeneration.repository');
const planValidationService = require('./planValidation.service');
const planService = require('./plan.service');
const recipeService = require('./recipe.service');
const { createRecipeGenerationService } = require('./recipeGeneration.service');
const { prisma, snapshotDatabase, createCatalog, createTenant, draftContent, generationData } = require('../test/integration');

// Recetas generadas con los repositorios reales y Postgres (T69): solo el cliente de IA
// es un fake.
const GENERATION = {
  provider: 'fake', model: 'fake-test', template_version: 'recipe_proposal_v1', duration_ms: 1,
  input_tokens: 1, output_tokens: 1, reasoning_tokens: 0, raw_response: '{}',
};
const PLAN_PROPOSAL = { fields: {}, meals: [], findings: { blocking: 0, warning: 0, byType: {} } };

let catalog;
let owner;
let other;
let plan;

function serviceWith(postJson) {
  return createRecipeGenerationService({
    planRepository, patientRepository, recipeGenerationRepository, planValidationService,
    iaClient: { postJson }, generationTimeoutMs: 1000,
  });
}

const service = serviceWith(async (_path, context) => ({
  proposal: {
    name: 'Receta propuesta ficticia', preparation: '1. Mezclar.', cooking_method: 'no_cooking', time_minutes: 5,
    meal_types: ['lunch'], ingredients: [{ code: context.foods[0].code, quantity_description: '1 taza' }],
  },
  generation: GENERATION,
}));

const generate = () => service.generate(owner.patient.id, plan.id, owner.nutritionist.id, { mealType: 'lunch' });
const add = (generationId, overrides = {}) =>
  service.add(owner.patient.id, plan.id, owner.nutritionist.id, {
    generationId, saveToCatalog: false, name: 'Receta editada ficticia', mealTypes: ['lunch'],
    ingredients: [{ foodId: catalog.food.id, quantityDescription: '2 tazas' }], ...overrides,
  });

const planBody = (items) => ({
  introduction: 'Edición ficticia',
  meals: [{ mealType: 'lunch', instructions: null, options: [{ description: null, items }] }], citationIds: [],
});

beforeEach(async () => {
  catalog = await createCatalog();
  owner = await createTenant('owner');
  other = await createTenant('other');
  plan = await planRepository.createGenerated(owner.nutritionist.id, {
    patientId: owner.patient.id, ...draftContent(),
    generation: generationData({ templateVersion: 'plan_ficticio', proposal: PLAN_PROPOSAL }),
  });
});

describe('recetas generadas con IA contra Postgres (T69)', () => {
  it('proponer no crea ninguna receta; incorporarla la crea privada, fuera del catálogo y vinculada a su traza', async () => {
    const { generationId } = await generate();

    expect(await prisma.recipe.count()).toBe(0);
    expect(await prisma.aiGeneration.findUnique({ where: { id: generationId } })).toMatchObject({
      type: 'recipe', planId: plan.id, patientId: owner.patient.id, recipeId: null, result: 'success',
      validationResult: 'no_findings', retrievalStatus: null, proposal: { name: 'Receta propuesta ficticia' },
    });

    const recipe = await add(generationId);

    expect(await prisma.recipe.findUnique({ where: { id: recipe.id }, include: { ingredients: true } })).toMatchObject({
      name: 'Receta editada ficticia', nutritionistId: owner.nutritionist.id, origin: 'ai_generated', originPlanId: plan.id,
      availableInCatalog: false, ingredients: [{ foodId: catalog.food.id, quantityDescription: '2 tazas' }],
    });
    expect(await prisma.aiGeneration.findUnique({ where: { id: generationId } })).toMatchObject({
      recipeId: recipe.id, proposal: { name: 'Receta propuesta ficticia' },
    });
  });

  it('el plan conserva su generación, su traza y su línea base después de proponer recetas, también fallidas', async () => {
    const read = async () => ({
      generation: (await planRepository.findByIdForPatient(plan.id, owner.patient.id, owner.nutritionist.id)).aiGenerations,
      trace: await planRepository.findTraceForPatient(plan.id, owner.patient.id, owner.nutritionist.id),
      baseline: await planRepository.findModificationBaseline(plan.id, owner.patient.id, owner.nutritionist.id),
    });
    const before = await read();
    expect(before.generation).toMatchObject([{ templateVersion: 'plan_ficticio' }]);

    await add((await generate()).generationId);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = serviceWith(async () => ({ proposal: {}, generation: GENERATION }));
    await expect(broken.generate(owner.patient.id, plan.id, owner.nutritionist.id, { mealType: 'lunch' })).rejects.toMatchObject({ status: 503 });
    vi.restoreAllMocks();

    expect(await prisma.aiGeneration.count({ where: { planId: plan.id, type: 'recipe' } })).toBe(2);
    expect(await read()).toEqual(before);
  });

  it('el borrador acepta la receta fuera del catálogo generada para él, y otro plan la rechaza', async () => {
    const recipe = await add((await generate()).generationId);
    const items = [{ type: 'recipe', recipeId: recipe.id }];

    const saved = await planService.update(owner.patient.id, plan.id, owner.nutritionist.id, planBody(items));
    expect(saved.meals[0].options[0].items).toMatchObject([{ recipeId: recipe.id }]);

    const second = await planRepository.createGenerated(owner.nutritionist.id, {
      patientId: owner.patient.id, ...draftContent(), generation: generationData(),
    });
    await expect(planService.update(owner.patient.id, second.id, owner.nutritionist.id, planBody(items))).rejects.toMatchObject({ status: 400 });
  });

  it('la receta guardada en el catálogo no la ve otro nutricionista', async () => {
    const recipe = await add((await generate()).generationId, { saveToCatalog: true });

    expect((await recipeRepository.findVisible(owner.nutritionist.id)).map(({ id }) => id)).toEqual([recipe.id]);
    expect(await recipeRepository.findVisible(other.nutritionist.id, { includeUnavailable: true })).toEqual([]);
    await expect(recipeService.get(recipe.id, other.nutritionist.id)).rejects.toMatchObject({ status: 404 });
  });

  it('otro nutricionista no propone ni incorpora sobre un plan ajeno, y no se escribe nada', async () => {
    const { generationId } = await generate();
    const before = await snapshotDatabase();
    const body = { generationId, saveToCatalog: true, name: 'X', mealTypes: ['lunch'], ingredients: [{ foodId: catalog.food.id }] };

    await expect(service.generate(owner.patient.id, plan.id, other.nutritionist.id, { mealType: 'lunch' })).rejects.toMatchObject({ status: 404 });
    await expect(service.add(owner.patient.id, plan.id, other.nutritionist.id, body)).rejects.toMatchObject({ status: 404 });
    // También por el repositorio, sin el control previo del servicio.
    const foreign = { planId: plan.id, patientId: owner.patient.id, nutritionistId: other.nutritionist.id };
    expect(await recipeGenerationRepository.findSuccessful(generationId, foreign)).toBeNull();
    expect(await recipeGenerationRepository.createRecipe(generationId, foreign, { name: 'X', mealTypes: ['lunch'], ingredients: [{ foodId: catalog.food.id }] })).toBeNull();

    expect(await snapshotDatabase()).toEqual(before);
  });

  it('un ingrediente alcanzado por una condición no guarda ninguna receta', async () => {
    const { generationId } = await generate();
    await prisma.patientCondition.create({ data: { patientId: owner.patient.id, type: 'allergy', foodId: catalog.food.id } });

    await expect(add(generationId)).rejects.toMatchObject({ code: 'RECIPE_HAS_BLOCKING_FINDINGS' });

    expect(await prisma.recipe.count()).toBe(0);
  });

  it('dos incorporaciones simultáneas de la misma propuesta crean una sola receta', async () => {
    const { generationId } = await generate();

    const results = await Promise.allSettled([add(generationId), add(generationId)]);

    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find(({ status }) => status === 'rejected').reason).toMatchObject({ code: 'RECIPE_PROPOSAL_ALREADY_USED' });
    expect(await prisma.recipe.count()).toBe(1);
  });
});

describe('ai_generation — CHECK de las generaciones de recetas (T69)', () => {
  const row = (overrides) => ({ data: {
    ...generationData(), patientId: owner.patient.id, nutritionistId: owner.nutritionist.id, planId: plan.id, type: 'recipe', ...overrides,
  } });
  const FAILURE = { result: 'timeout', rawResponse: null, validationResult: null };

  it('una de receta exige el plan, también si falla; y una fallida con plan se admite', async () => {
    await expect(prisma.aiGeneration.create(row({ planId: null }))).rejects.toThrow('ai_generation_plan_chk');
    await expect(prisma.aiGeneration.create(row({ ...FAILURE, planId: null }))).rejects.toThrow('ai_generation_plan_chk');
    await expect(prisma.aiGeneration.create(row(FAILURE))).resolves.toMatchObject({ planId: plan.id });
  });

  it('solo una de receta exitosa admite la receta incorporada', async () => {
    const recipe = await prisma.recipe.create({ data: { name: 'Receta ficticia', nutritionistId: owner.nutritionist.id } });
    await expect(prisma.aiGeneration.create(row({ type: 'plan', recipeId: recipe.id }))).rejects.toThrow('ai_generation_recipe_chk');
    await expect(prisma.aiGeneration.create(row({ ...FAILURE, recipeId: recipe.id }))).rejects.toThrow('ai_generation_recipe_chk');
    await expect(prisma.aiGeneration.create(row({ recipeId: recipe.id }))).resolves.toMatchObject({ recipeId: recipe.id });
  });
});
