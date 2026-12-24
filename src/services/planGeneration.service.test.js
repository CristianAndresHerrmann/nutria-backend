const { createPlanGenerationService } = require('./planGeneration.service');
const { createPlanValidationService } = require('./planValidation.service');
const { iaUnavailable } = require('../clients/ia.client');
const { PLAN_USAGE_TEXT } = require('../domain/generacion/planTexts');

// Datos ficticios. El motor de reglas y el armado del contexto son los reales:
// solo los repositorios y el cliente de IA son fakes.
const PATIENT = { id: 'p-1', nutritionistId: 'nutri-1', firstName: 'Ficticia', lastName: 'Prueba', cooks: true };

const GROUPS = [
  { id: 'verduras', name: 'Verduras', parentId: null },
  { id: 'carnes', name: 'Carnes', parentId: null },
  { id: 'lacteos', name: 'Lácteos', parentId: null },
];

const FOODS = [
  { id: 'zanahoria', name: 'Zanahoria', foodGroupId: 'verduras', active: true, categories: [{ category: 'vegetable' }] },
  { id: 'pollo', name: 'Pollo', foodGroupId: 'carnes', active: true, categories: [{ category: 'protein' }] },
  { id: 'leche', name: 'Leche', foodGroupId: 'lacteos', active: true, categories: [{ category: 'protein' }] },
];

const LACTOSE_ALLERGY = {
  id: 'c-1',
  type: 'allergy',
  foodId: 'leche',
  foodGroupId: null,
  pathologyId: null,
  food: { id: 'leche', name: 'Leche' },
  foodGroup: null,
};

const GENERATION = {
  provider: 'fake',
  model: 'fake-deterministic',
  template_version: 'plan_proposal_v1',
  duration_ms: 7,
  input_tokens: 1000,
  output_tokens: 400,
  reasoning_tokens: 120,
  raw_response: '{"meals": []}',
};

// Como el proveedor simulado de nutria-ia: arma una propuesta válida con los
// códigos del contexto que recibe. El almuerzo trae un texto libre, así la
// propuesta tiene un bloqueo (DA-30).
function proposalFor(context) {
  const foodCode = (name) => context.catalog.foods.find((food) => food.name === name).code;
  return {
    proposal: {
      situational_diagnosis: 'Diagnóstico de ejemplo',
      introduction: 'Introducción de ejemplo',
      objectives: 'Objetivos de ejemplo',
      general_recommendations: 'Generales de ejemplo',
      contextual_recommendations: 'Contextuales de ejemplo',
      thematic_recommendations: 'Temáticas de ejemplo',
      meals: context.meal_types.map((mealType) => ({
        meal_type: mealType,
        instructions: null,
        options: [
          {
            description: null,
            items: [
              { type: 'food', code: foodCode('Pollo') },
              { type: 'food', code: foodCode('Zanahoria') },
              { type: 'free_text', text: 'Mate cocido' },
            ],
          },
        ],
      })),
    },
    generation: GENERATION,
  };
}

// Como responde nutria-ia desde T49: un fragmento recuperado y una cita suya.
const RETRIEVAL = {
  status: 'ok',
  reason: null,
  corpus_version: 'corpus-v2',
  embedding_model: 'intfloat/multilingual-e5-small@ficticio',
  query_version: 'consulta_v1',
  queries: ['alimentos que conviene priorizar en el almuerzo de una persona con diabetes'],
  duration_ms: 120,
  fragments: [
    {
      code: 'F1',
      fragment_id: 'frag-1',
      document_id: '08',
      title: 'Guía ficticia',
      organization: 'Organismo ficticio',
      year: 2020,
      page: 12,
      section: 'Consejos prácticos',
      url: 'https://example.org/guia.pdf',
      score: 0.9,
      sentences: ['Primera oración.', 'Segunda oración.'],
    },
  ],
};

function withCitation(citation) {
  return vi.fn(async (path, context) => {
    const response = proposalFor(context);
    response.proposal.citations = [citation];
    response.generation = { ...GENERATION, retrieval: RETRIEVAL };
    return response;
  });
}

function controlledError(reason, generation = GENERATION) {
  const error = iaUnavailable(reason);
  error.generation = generation;
  return error;
}

function setup({ conditions = [], rules = [], recipes = [], recommendations = [], postJson, recordFailedGeneration } = {}) {
  const clinicalRuleRepository = { findActiveForPathologies: vi.fn(async () => rules) };
  const validation = createPlanValidationService({
    planRepository: {},
    patientConditionRepository: { findAllForPatient: async () => conditions },
    foodRepository: { findAllVisible: async () => FOODS },
    foodGroupRepository: { findAll: async () => GROUPS },
    recipeRepository: { findVisible: async () => recipes },
    clinicalRuleRepository,
  });
  const planRepository = {
    createGenerated: vi.fn(async (nutritionistId, data) => ({ id: 'plan-1', nutritionistId, ...data })),
    recordFailedGeneration: recordFailedGeneration ?? vi.fn(async () => ({})),
  };
  const iaClient = { postJson: postJson ?? vi.fn(async (path, context) => proposalFor(context)) };
  const recommendationRepository = {
    findActiveForPathologies: vi.fn(async (_nutritionistId, pathologyIds) =>
      recommendations.filter(({ pathologyId }) => pathologyIds.includes(pathologyId)),
    ),
  };
  const service = createPlanGenerationService({
    planRepository,
    patientRepository: {
      findByIdForNutritionist: async (id, nutritionistId) =>
        id === PATIENT.id && nutritionistId === PATIENT.nutritionistId ? PATIENT : null,
    },
    recommendationRepository,
    planValidationService: validation,
    iaClient,
    generationTimeoutMs: 1234,
  });
  return { service, planRepository, iaClient, clinicalRuleRepository, recommendationRepository };
}

const LUNCH_ONLY = { mealTypes: ['lunch'] };

describe('planGeneration.service.generate — de punta a punta con el proveedor simulado', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('crea el borrador con sus ítems, sus hallazgos y la traza de la generación en una sola escritura', async () => {
    const { service, planRepository, iaClient } = setup();

    await service.generate('p-1', 'nutri-1', LUNCH_ONLY);

    expect(planRepository.createGenerated).toHaveBeenCalledTimes(1);
    const [nutritionistId, data] = planRepository.createGenerated.mock.calls[0];
    expect(nutritionistId).toBe('nutri-1');
    expect(data.patientId).toBe('p-1');
    expect(data.fields).toMatchObject({ introduction: 'Introducción de ejemplo', clinicalRecommendations: null });

    const items = data.meals[0].options[0].items;
    expect(items.map(({ type, foodId, originalText }) => [type, foodId ?? originalText])).toEqual([
      ['food', 'pollo'],
      ['food', 'zanahoria'],
      ['unrecognized', 'Mate cocido'],
    ]);

    // El almuerzo tiene proteína y verdura pero no hidrato: advertencia de
    // composición. El texto libre bloquea. Una sola opción advierte (R-09).
    expect(data.findings.map(({ type, severity }) => [type, severity])).toEqual([
      ['unrecognized_item', 'blocking'],
      ['composition', 'warning'],
      ['few_options', 'warning'],
    ]);
    expect(data.findings[0].optionItemId).toBe(items[2].id);

    const [, contextSent] = iaClient.postJson.mock.calls[0];
    expect(data.generation).toEqual({
      contextSent,
      provider: 'fake',
      model: 'fake-deterministic',
      templateVersion: 'plan_proposal_v1',
      durationMs: 7,
      inputTokens: 1000,
      outputTokens: 400,
      reasoningTokens: 120,
      rawResponse: '{"meals": []}',
      result: 'success',
      validationResult: 'blocking',
      proposal: expect.any(Object),
    });
    expect(data.citations).toEqual([]);
  });

  it('guarda en la traza la foto de la propuesta tal como se creó el borrador (T72, DA-62)', async () => {
    const { service, planRepository } = setup();

    await service.generate('p-1', 'nutri-1', LUNCH_ONLY);

    const [, data] = planRepository.createGenerated.mock.calls[0];
    const { proposal } = data.generation;
    expect(proposal.fields).toEqual({ ...data.fields });
    expect(proposal.meals).toHaveLength(1);
    expect(proposal.meals[0]).toMatchObject({ mealType: 'lunch', instructions: null });
    expect(proposal.meals[0].options[0].items.map(({ type, foodName, originalText }) => [type, foodName ?? originalText])).toEqual([
      ['food', 'Pollo'],
      ['food', 'Zanahoria'],
      ['unrecognized', 'Mate cocido'],
    ]);
    // Sin ids: se regeneran en cada guardado.
    expect(proposal.meals[0].options[0]).not.toHaveProperty('id');
    expect(proposal.findings).toEqual({
      blocking: 1,
      warning: 2,
      byType: { composition: 1, few_options: 1, unrecognized_item: 1 },
    });
  });

  it('llama al servicio de IA por POST /plan-proposals con el tope propio de la generación', async () => {
    const { service, iaClient } = setup();

    await service.generate('p-1', 'nutri-1', LUNCH_ONLY);

    expect(iaClient.postJson).toHaveBeenCalledWith('/plan-proposals', expect.any(Object), { timeoutMs: 1234 });
  });

  it('el contexto enviado no tiene datos identificatorios ni ids, y no ofrece lo que el paciente no puede comer', async () => {
    const { service, iaClient } = setup({ conditions: [LACTOSE_ALLERGY] });

    await service.generate('p-1', 'nutri-1', LUNCH_ONLY);

    const [, context] = iaClient.postJson.mock.calls[0];
    const serialized = JSON.stringify(context);
    for (const value of ['Ficticia', 'Prueba', 'p-1', 'nutri-1', 'c-1', 'pollo', 'zanahoria']) {
      expect(serialized).not.toContain(`"${value}"`);
    }
    expect(context.catalog.foods.map(({ name }) => name)).toEqual(['Pollo', 'Zanahoria']);
    expect(context.conditions).toEqual([{ type: 'allergy', name: 'Leche' }]);
  });

  it('solo las reglas prohibitivas de las patologías del paciente sacan alimentos del catálogo enviado', async () => {
    const pathology = { id: 'c-2', type: 'pathology', pathologyId: 'hta', pathology: { name: 'Hipertensión' } };
    const rules = [
      { id: 'r-1', pathologyId: 'hta', foodId: 'leche', foodGroupId: null, severity: 'prohibited', source: 'Fuente, p. 1' },
      { id: 'r-2', pathologyId: 'hta', foodId: 'pollo', foodGroupId: null, severity: 'moderate', source: 'Fuente, p. 2' },
    ];
    const { service, iaClient, clinicalRuleRepository } = setup({ conditions: [pathology], rules });

    const plan = await service.generate('p-1', 'nutri-1', LUNCH_ONLY);

    expect(clinicalRuleRepository.findActiveForPathologies).toHaveBeenCalledWith(['hta']);
    const [, context] = iaClient.postJson.mock.calls[0];
    expect(context.catalog.foods.map(({ name }) => name)).toEqual(['Pollo', 'Zanahoria']);
    expect(plan.findings).toContainEqual(expect.objectContaining({ type: 'pathology_rule', severity: 'warning', clinicalRuleId: 'r-2' }));
  });

  it('una regla a moderar no saca su alimento, pero sí el grupo que lo contiene (DA-43)', async () => {
    const pathology = { id: 'c-2', type: 'pathology', pathologyId: 'hta', pathology: { name: 'Hipertensión' } };
    const rules = [{ id: 'r-2', pathologyId: 'hta', foodId: 'pollo', foodGroupId: null, severity: 'moderate', source: 'Fuente, p. 2' }];
    const { service, iaClient } = setup({ conditions: [pathology], rules });

    await service.generate('p-1', 'nutri-1', LUNCH_ONLY);

    const [, context] = iaClient.postJson.mock.calls[0];
    expect(context.catalog.foods.map(({ name }) => name)).toContain('Pollo');
    expect(context.catalog.food_groups.map(({ name }) => name)).not.toContain('Carnes');
    expect(context.catalog.food_groups.map(({ name }) => name)).toContain('Verduras');
  });

  it('copia al plan las recomendaciones clínicas vigentes de las patologías del paciente (DA-43)', async () => {
    const pathology = { id: 'c-2', type: 'pathology', pathologyId: 'hta', pathology: { name: 'Hipertensión' } };
    const recommendations = [
      { id: 'rec-1', pathologyId: 'hta', title: 'Alimentación reducida en sodio', text: 'Cocinar sin sal.' },
      { id: 'rec-2', pathologyId: 'dm2', title: 'De otra patología', text: 'No corresponde.' },
    ];
    const { service, planRepository, recommendationRepository } = setup({ conditions: [pathology], recommendations });

    await service.generate('p-1', 'nutri-1', LUNCH_ONLY);

    expect(recommendationRepository.findActiveForPathologies).toHaveBeenCalledWith('nutri-1', ['hta']);
    const [, data] = planRepository.createGenerated.mock.calls[0];
    expect(data.fields.clinicalRecommendations).toBe('Alimentación reducida en sodio\nCocinar sin sal.');
  });

  it('las recomendaciones generales empiezan con el texto fijo de uso del plan (DA-43)', async () => {
    const { service, planRepository } = setup();

    await service.generate('p-1', 'nutri-1', LUNCH_ONLY);

    const [, data] = planRepository.createGenerated.mock.calls[0];
    expect(data.fields.generalRecommendations).toBe(`${PLAN_USAGE_TEXT}\n\nGenerales de ejemplo`);
  });

  it('un paciente de otro nutricionista da 404 sin llamar a la IA ni escribir nada', async () => {
    const { service, planRepository, iaClient } = setup();

    await expect(service.generate('p-1', 'nutri-2', LUNCH_ONLY)).rejects.toMatchObject({ status: 404 });
    expect(iaClient.postJson).not.toHaveBeenCalled();
    expect(planRepository.createGenerated).not.toHaveBeenCalled();
    expect(planRepository.recordFailedGeneration).not.toHaveBeenCalled();
  });

  it('con más recetas candidatas que el tope del contrato responde 422 con código propio, sin llamar a la IA ni dejar traza', async () => {
    const recipes = Array.from({ length: 201 }, (_, index) => ({
      id: `r-${index}`,
      name: `Receta ${index}`,
      availableInCatalog: true,
      cookingMethod: 'stovetop',
      mealTypes: [{ mealType: 'lunch' }],
      ingredients: [{ food: { id: 'pollo', name: 'Pollo', foodGroupId: 'carnes', active: true } }],
    }));
    const { service, planRepository, iaClient } = setup({ recipes });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({
      status: 422,
      code: 'GENERATION_CATALOG_TOO_LARGE',
      message: expect.stringContaining('201 recetas candidatas'),
      details: { kind: 'recipes', count: 201, limit: 200 },
    });
    expect(iaClient.postJson).not.toHaveBeenCalled();
    expect(planRepository.createGenerated).not.toHaveBeenCalled();
    expect(planRepository.recordFailedGeneration).not.toHaveBeenCalled();
  });

  it.each([
    ['provider_timeout', 'timeout'],
    ['provider_error', 'provider_error'],
    ['invalid_output', 'invalid_response'],
  ])('una falla %s responde 503 sin crear el plan y deja la traza %s sin plan', async (reason, result) => {
    const postJson = vi.fn(async () => {
      throw controlledError(reason);
    });
    const { service, planRepository } = setup({ postJson });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({
      status: 503,
      code: 'IA_UNAVAILABLE',
      details: { reason },
    });
    expect(planRepository.createGenerated).not.toHaveBeenCalled();
    expect(planRepository.recordFailedGeneration).toHaveBeenCalledWith(
      'p-1',
      'nutri-1',
      expect.objectContaining({ result, provider: 'fake', contextSent: expect.any(Object) }),
    );
    expect(planRepository.recordFailedGeneration.mock.calls[0][2]).not.toHaveProperty('planId');
  });

  it.each(['unreachable', 'timeout'])('con el servicio %s responde 503 sin escribir nada', async (reason) => {
    const postJson = vi.fn(async () => {
      throw iaUnavailable(reason);
    });
    const { service, planRepository } = setup({ postJson });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({ status: 503, details: { reason } });
    expect(planRepository.createGenerated).not.toHaveBeenCalled();
    expect(planRepository.recordFailedGeneration).not.toHaveBeenCalled();
  });

  it('una falla sin datos del proveedor deja una línea JSON en el log, sin datos del paciente', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const postJson = vi.fn(async () => {
      throw iaUnavailable('unreachable');
    });
    const { service } = setup({ postJson });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({ status: 503 });

    expect(warn).toHaveBeenCalledTimes(1);
    const line = JSON.parse(warn.mock.calls[0][0]);
    expect(line).toEqual({ event: 'ai_generation_untraced', reason: 'unreachable', patientId: 'p-1', durationMs: expect.any(Number) });
  });

  it('una falla con traza no deja la línea de falla sin traza', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const postJson = vi.fn(async () => {
      throw controlledError('provider_error');
    });
    const { service } = setup({ postJson });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({ status: 503 });
    expect(warn).not.toHaveBeenCalled();
  });

  it('una respuesta 200 fuera del contrato es una salida inválida: 503 sin plan, con su traza', async () => {
    const postJson = vi.fn(async (path, context) => {
      const response = proposalFor(context);
      response.proposal.meals[0].options[0].items[0].grams = 150;
      return response;
    });
    const { service, planRepository } = setup({ postJson });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({
      status: 503,
      details: { reason: 'invalid_output' },
    });
    expect(planRepository.createGenerated).not.toHaveBeenCalled();
    expect(planRepository.recordFailedGeneration).toHaveBeenCalledWith(
      'p-1',
      'nutri-1',
      expect.objectContaining({ result: 'invalid_response', rawResponse: '{"meals": []}' }),
    );
  });

  it('una propuesta con comidas distintas de las pedidas es una salida inválida', async () => {
    const postJson = vi.fn(async (path, context) => proposalFor({ ...context, meal_types: ['dinner'] }));
    const { service, planRepository } = setup({ postJson });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({
      status: 503,
      details: { reason: 'invalid_output' },
    });
    expect(planRepository.createGenerated).not.toHaveBeenCalled();
  });

  it('guarda la recuperación en la traza y las citas con el texto armado de las oraciones recuperadas (T50)', async () => {
    const postJson = withCitation({ field: 'situational_diagnosis', fragment_code: 'F1', sentences: [2, 1] });
    const { service, planRepository } = setup({ postJson });

    await service.generate('p-1', 'nutri-1', LUNCH_ONLY);

    expect(planRepository.createGenerated).toHaveBeenCalledTimes(1);
    const [, data] = planRepository.createGenerated.mock.calls[0];
    expect(data.generation).toMatchObject({ retrievalStatus: 'ok', retrieval: RETRIEVAL });
    expect(data.citations).toEqual([
      {
        field: 'situational_diagnosis',
        position: 0,
        fragmentCode: 'F1',
        fragmentId: 'frag-1',
        documentId: '08',
        title: 'Guía ficticia',
        organization: 'Organismo ficticio',
        year: 2020,
        page: 12,
        url: 'https://example.org/guia.pdf',
        sentenceNumbers: [2, 1],
        sentences: ['Segunda oración.', 'Primera oración.'],
      },
    ]);
  });

  it('con la recuperación caída guarda el estado y el motivo, sin citas (DA-55, punto 5)', async () => {
    const unavailable = { ...RETRIEVAL, status: 'unavailable', reason: 'timeout', corpus_version: null, fragments: [] };
    const postJson = vi.fn(async (path, context) => ({
      ...proposalFor(context),
      generation: { ...GENERATION, retrieval: unavailable },
    }));
    const { service, planRepository } = setup({ postJson });

    await service.generate('p-1', 'nutri-1', LUNCH_ONLY);

    const [, data] = planRepository.createGenerated.mock.calls[0];
    expect(data.generation).toMatchObject({ retrievalStatus: 'unavailable', retrieval: unavailable });
    expect(data.generation.retrieval.reason).toBe('timeout');
    expect(data.citations).toEqual([]);
  });

  it('una falla del proveedor con recuperación la registra en la traza sin plan (DA-31)', async () => {
    const postJson = vi.fn(async () => {
      throw controlledError('provider_error', { ...GENERATION, retrieval: RETRIEVAL });
    });
    const { service, planRepository } = setup({ postJson });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({ status: 503 });
    expect(planRepository.recordFailedGeneration).toHaveBeenCalledWith(
      'p-1',
      'nutri-1',
      expect.objectContaining({ result: 'provider_error', retrievalStatus: 'ok', retrieval: RETRIEVAL }),
    );
    // Sin propuesta no hay foto (ai_generation_proposal_chk).
    expect(planRepository.recordFailedGeneration.mock.calls[0][2]).not.toHaveProperty('proposal');
  });

  it.each([
    ['un código no enviado', { field: 'situational_diagnosis', fragment_code: 'F2', sentences: [1] }],
    ['una oración inexistente', { field: 'situational_diagnosis', fragment_code: 'F1', sentences: [3] }],
    ['un texto que no puede citar', { field: 'objectives', fragment_code: 'F1', sentences: [1] }],
    ['oraciones repetidas', { field: 'situational_diagnosis', fragment_code: 'F1', sentences: [1, 1] }],
    ['un código mal formado', { field: 'situational_diagnosis', fragment_code: 'X1', sentences: [1] }],
  ])('una cita con %s es una salida inválida', async (_case, citation) => {
    const { service, planRepository } = setup({ postJson: withCitation(citation) });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({
      status: 503,
      details: { reason: 'invalid_output' },
    });
    expect(planRepository.createGenerated).not.toHaveBeenCalled();
    // La propuesta rechazada conserva lo que se recuperó (T50).
    expect(planRepository.recordFailedGeneration).toHaveBeenCalledWith(
      'p-1',
      'nutri-1',
      expect.objectContaining({ result: 'invalid_response', retrievalStatus: 'ok', retrieval: RETRIEVAL }),
    );
  });

  it('una cita sin la recuperación del RAG es una salida inválida', async () => {
    const postJson = vi.fn(async (path, context) => {
      const response = proposalFor(context);
      response.proposal.citations = [{ field: 'situational_diagnosis', fragment_code: 'F1', sentences: [1] }];
      return response;
    });
    const { service } = setup({ postJson });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({
      details: { reason: 'invalid_output' },
    });
  });

  it('si no se puede escribir la traza de la falla, el cliente recibe igual el 503 de la IA', async () => {
    const postJson = vi.fn(async () => {
      throw controlledError('provider_error');
    });
    const recordFailedGeneration = vi.fn(async () => {
      throw new Error('base caída');
    });
    const { service } = setup({ postJson, recordFailedGeneration });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({
      status: 503,
      details: { reason: 'provider_error' },
    });
  });

  it('una salida inválida sin respuesta cruda no se registra (ai_generation_response_chk)', async () => {
    const postJson = vi.fn(async () => {
      throw controlledError('invalid_output', { ...GENERATION, raw_response: null });
    });
    const { service, planRepository } = setup({ postJson });

    await expect(service.generate('p-1', 'nutri-1', LUNCH_ONLY)).rejects.toMatchObject({ status: 503 });
    expect(planRepository.recordFailedGeneration).not.toHaveBeenCalled();
  });
});
