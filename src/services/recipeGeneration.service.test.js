const { createRecipeGenerationService } = require('./recipeGeneration.service');
const { createPlanValidationService } = require('./planValidation.service');
const { iaUnavailable } = require('../clients/ia.client');

// Datos ficticios. El motor de reglas y el armado del contexto son los reales: solo los
// repositorios y el cliente de IA son fakes.
const PATIENT = { id: 'p-1', firstName: 'Ficticia', lastName: 'Prueba', cooks: true, hasOven: false };
const GROUPS = [{ id: 'lacteos', name: 'Lácteos', parentId: null }, { id: 'verduras', name: 'Verduras', parentId: null }];
const food = (id, name, foodGroupId, extra = {}) => ({ id, name, foodGroupId, active: true, categories: [], ...extra });
const FOODS = [
  food('leche', 'Leche', 'lacteos'),
  food('fiambre', 'Fiambre', 'verduras'),
  food('zanahoria', 'Zanahoria', 'verduras'),
  food('baja', 'Dado de baja', 'verduras', { active: false }),
];
const ALLERGY = { id: 'c-1', type: 'allergy', foodId: 'leche', foodGroupId: null, pathologyId: null, food: { name: 'Leche' } };
const HYPERTENSION = { id: 'c-2', type: 'pathology', pathologyId: 'hta', pathology: { name: 'Hipertensión' } };
const MODERATE_RULE = { id: 'r-1', pathologyId: 'hta', foodId: 'fiambre', severity: 'moderate', source: 'Fuente ficticia' };

const PLAN = {
  id: 'plan-1',
  status: 'draft',
  meals: [{ mealType: 'lunch', options: [{ items: [{ type: 'recipe', recipe: { id: 'tarta', name: 'Tarta de zapallito' } }] }] }],
};

const GENERATION = {
  provider: 'fake',
  model: 'fake-deterministic',
  template_version: 'recipe_proposal_v1',
  duration_ms: 7,
  input_tokens: 10,
  output_tokens: 20,
  reasoning_tokens: 5,
  raw_response: '{"name": "x"}',
};

const codeOf = (context, name) => context.foods.find((item) => item.name === name)?.code;

function responseFor(context, overrides = {}) {
  return {
    proposal: {
      name: 'Ensalada ficticia',
      preparation: '1. Cortar.',
      cooking_method: 'no_cooking',
      time_minutes: 10,
      meal_types: ['lunch'],
      ingredients: [{ code: codeOf(context, 'Zanahoria'), quantity_description: '1 unidad' }],
      ...overrides,
    },
    generation: GENERATION,
  };
}

function setup({ conditions = [], rules = [], plan = PLAN, generation, created, respond = responseFor } = {}) {
  const validation = createPlanValidationService({
    planRepository: {},
    patientConditionRepository: { findAllForPatient: async () => conditions },
    foodRepository: { findAllVisible: async () => FOODS },
    foodGroupRepository: { findAll: async () => GROUPS },
    recipeRepository: { findVisible: async () => [] },
    clinicalRuleRepository: { findActiveForPathologies: async () => rules },
  });
  const planRepository = {
    findByIdForPatient: vi.fn(async (id, patientId, nutritionistId) =>
      id === 'plan-1' && patientId === 'p-1' && nutritionistId === 'nutri-1' ? plan : null,
    ),
    recordFailedGeneration: vi.fn(async () => ({})),
  };
  const recipeGenerationRepository = {
    record: vi.fn(async () => ({ id: 'gen-1' })),
    findSuccessful: vi.fn(async (id) =>
      id === 'gen-1' ? (generation ?? { id, recipeId: null, contextSent: { meal_type: 'lunch' } }) : null,
    ),
    createRecipe: vi.fn(async (id, owner, data) => (created === undefined ? { id: 'receta-1', ...data } : created)),
  };
  const iaClient = { postJson: vi.fn(async (path, context) => respond(context)) };
  const service = createRecipeGenerationService({
    planRepository,
    patientRepository: { findByIdForNutritionist: async () => PATIENT },
    recipeGenerationRepository,
    planValidationService: validation,
    iaClient,
    generationTimeoutMs: 1234,
  });
  return { service, planRepository, recipeGenerationRepository, iaClient };
}

const LUNCH = { mealType: 'lunch' };
const edited = (overrides = {}) => ({
  generationId: 'gen-1',
  saveToCatalog: false,
  name: 'Ensalada editada',
  mealTypes: ['lunch'],
  ingredients: [{ foodId: 'zanahoria', quantityDescription: '2 unidades' }],
  ...overrides,
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('recipeGeneration.service.generate', () => {
  it('devuelve la propuesta y guarda solo la traza, con la receta resuelta', async () => {
    const { service, iaClient, recipeGenerationRepository } = setup();

    const result = await service.generate('p-1', 'plan-1', 'nutri-1', LUNCH);

    const recipe = {
      name: 'Ensalada ficticia',
      preparation: '1. Cortar.',
      cookingMethod: 'no_cooking',
      timeMinutes: 10,
      mealTypes: ['lunch'],
      ingredients: [{ quantityDescription: '1 unidad', food: { id: 'zanahoria', name: 'Zanahoria', active: true } }],
    };
    expect(result).toEqual({ generationId: 'gen-1', recipe, findings: [] });
    const [path, context, options] = iaClient.postJson.mock.calls[0];
    expect(path).toBe('/recipe-proposals');
    expect(options).toEqual({ timeoutMs: 1234 });
    expect(context.plan_recipes).toEqual(['Tarta de zapallito']);
    expect(context.cooking_methods).not.toContain('oven');
    expect(recipeGenerationRepository.record).toHaveBeenCalledWith(
      { planId: 'plan-1', patientId: 'p-1', nutritionistId: 'nutri-1' },
      expect.objectContaining({ contextSent: context, templateVersion: 'recipe_proposal_v1', validationResult: 'no_findings', proposal: recipe }),
    );
    expect(recipeGenerationRepository.record.mock.calls[0][1]).not.toHaveProperty('retrieval');
    expect(recipeGenerationRepository.createRecipe).not.toHaveBeenCalled();
  });

  it('no ofrece los alimentos comprendidos en una condición ni los dados de baja', async () => {
    const { service, iaClient } = setup({ conditions: [ALLERGY] });

    await service.generate('p-1', 'plan-1', 'nutri-1', LUNCH);

    expect(iaClient.postJson.mock.calls[0][1].foods.map(({ name }) => name)).toEqual(['Fiambre', 'Zanahoria']);
  });

  it('una regla a moderar y una comida para la que no se indica (R-06) advierten', async () => {
    const { service, recipeGenerationRepository } = setup({
      conditions: [HYPERTENSION],
      rules: [MODERATE_RULE],
      respond: (context) =>
        responseFor(context, {
          meal_types: ['breakfast'],
          ingredients: [{ code: codeOf(context, 'Fiambre'), quantity_description: '1 feta' }],
        }),
    });

    const { findings } = await service.generate('p-1', 'plan-1', 'nutri-1', LUNCH);

    expect(findings.map(({ type, severity }) => [type, severity])).toEqual([
      ['pathology_rule', 'warning'],
      ['meal_type_mismatch', 'warning'],
    ]);
    expect(Object.keys(findings[0])).toEqual(['type', 'severity', 'message']);
    expect(recipeGenerationRepository.record.mock.calls[0][1].validationResult).toBe('warnings');
  });

  it.each([
    ['un código que no se envió', { ingredients: [{ code: 'A99', quantity_description: '1 taza' }] }],
    ['un ingrediente repetido', { ingredients: [{ code: 'A1', quantity_description: '1' }, { code: 'A1', quantity_description: '2' }] }],
    ['un método que el paciente no puede usar', { cooking_method: 'oven' }],
    ['un campo fuera del contrato', { calories: 300 }],
  ])('%s se rechaza con 503 y deja la traza de la falla en el plan', async (_label, overrides) => {
    const { service, planRepository, recipeGenerationRepository } = setup({ respond: (context) => responseFor(context, overrides) });

    await expect(service.generate('p-1', 'plan-1', 'nutri-1', LUNCH)).rejects.toMatchObject({
      status: 503,
      details: { reason: 'invalid_output' },
    });

    expect(planRepository.recordFailedGeneration).toHaveBeenCalledWith(
      'p-1',
      'nutri-1',
      expect.objectContaining({ type: 'recipe', planId: 'plan-1', result: 'invalid_response', rawResponse: GENERATION.raw_response }),
    );
    expect(recipeGenerationRepository.record).not.toHaveBeenCalled();
  });

  it('una falla del proveedor deja su traza en el plan; sin datos del proveedor, queda en el log', async () => {
    const failWith = (reason, generation) => () => {
      throw Object.assign(iaUnavailable(reason), { generation });
    };
    const traced = setup({ respond: failWith('provider_timeout', { ...GENERATION, raw_response: null }) });
    await expect(traced.service.generate('p-1', 'plan-1', 'nutri-1', LUNCH)).rejects.toMatchObject({ status: 503 });
    expect(traced.planRepository.recordFailedGeneration).toHaveBeenCalledWith(
      'p-1',
      'nutri-1',
      expect.objectContaining({ type: 'recipe', planId: 'plan-1', result: 'timeout' }),
    );

    const untraced = setup({ respond: failWith('unreachable') });
    await expect(untraced.service.generate('p-1', 'plan-1', 'nutri-1', LUNCH)).rejects.toMatchObject({ status: 503 });
    expect(untraced.planRepository.recordFailedGeneration).not.toHaveBeenCalled();
    expect(JSON.parse(console.warn.mock.calls.at(-1)[0])).toMatchObject({ event: 'ai_generation_untraced', type: 'recipe', planId: 'plan-1' });
  });
});

describe('recipeGeneration.service — borrador propio', () => {
  it.each([
    ['generate', LUNCH],
    ['add', edited()],
  ])('%s: ajeno o de otro paciente da 404 y aprobado da 409, sin llamar a la IA ni escribir', async (method, body) => {
    const { service, iaClient, recipeGenerationRepository } = setup();
    await expect(service[method]('p-1', 'plan-1', 'nutri-2', body)).rejects.toMatchObject({ status: 404 });
    await expect(service[method]('p-2', 'plan-1', 'nutri-1', body)).rejects.toMatchObject({ status: 404 });
    const approved = setup({ plan: { ...PLAN, status: 'approved' } });
    await expect(approved.service[method]('p-1', 'plan-1', 'nutri-1', body)).rejects.toMatchObject({ status: 409, code: 'PLAN_APPROVED' });

    for (const { postJson } of [iaClient, approved.iaClient]) expect(postJson).not.toHaveBeenCalled();
    expect(recipeGenerationRepository.createRecipe).not.toHaveBeenCalled();
  });
});

describe('recipeGeneration.service.add', () => {
  it.each([false, true])('guarda la receta editada; saveToCatalog %s decide si queda en el catálogo', async (saveToCatalog) => {
    const { service, recipeGenerationRepository } = setup();

    await service.add('p-1', 'plan-1', 'nutri-1', edited({ saveToCatalog }));

    expect(recipeGenerationRepository.createRecipe).toHaveBeenCalledWith(
      'gen-1',
      { planId: 'plan-1', patientId: 'p-1', nutritionistId: 'nutri-1' },
      {
        name: 'Ensalada editada',
        mealTypes: ['lunch'],
        ingredients: [{ foodId: 'zanahoria', quantityDescription: '2 unidades' }],
        availableInCatalog: saveToCatalog,
      },
    );
  });

  it('un ingrediente agregado que alcanza una condición da 409 con los hallazgos y no guarda nada', async () => {
    const { service, recipeGenerationRepository } = setup({ conditions: [ALLERGY] });

    await expect(service.add('p-1', 'plan-1', 'nutri-1', edited({ ingredients: [{ foodId: 'leche' }] }))).rejects.toMatchObject({
      status: 409,
      code: 'RECIPE_HAS_BLOCKING_FINDINGS',
      details: { findings: [{ type: 'direct_condition', severity: 'blocking', message: expect.stringContaining('Leche') }] },
    });

    expect(recipeGenerationRepository.createRecipe).not.toHaveBeenCalled();
  });

  it('una advertencia no impide incorporarla', async () => {
    const { service } = setup({ conditions: [HYPERTENSION], rules: [MODERATE_RULE] });

    await expect(service.add('p-1', 'plan-1', 'nutri-1', edited({ ingredients: [{ foodId: 'fiambre' }] }))).resolves.toMatchObject({ id: 'receta-1' });
  });

  it.each(['no-existe', 'baja'])('un alimento %s da 400 en los ingredientes', async (foodId) => {
    const { service } = setup();

    await expect(service.add('p-1', 'plan-1', 'nutri-1', edited({ ingredients: [{ foodId }] }))).rejects.toMatchObject({
      status: 400,
      details: { fields: { ingredients: expect.any(String) } },
    });
  });

  it('una propuesta inexistente da 404 y una ya usada 409, también si se usó mientras tanto', async () => {
    await expect(setup().service.add('p-1', 'plan-1', 'nutri-1', edited({ generationId: 'otra' }))).rejects.toMatchObject({ status: 404 });

    const used = { status: 409, code: 'RECIPE_PROPOSAL_ALREADY_USED' };
    const stored = setup({ generation: { id: 'gen-1', recipeId: 'receta-0', contextSent: { meal_type: 'lunch' } } });
    await expect(stored.service.add('p-1', 'plan-1', 'nutri-1', edited())).rejects.toMatchObject(used);
    await expect(setup({ created: null }).service.add('p-1', 'plan-1', 'nutri-1', edited())).rejects.toMatchObject(used);
  });
});
