const { createPlanService } = require('./plan.service');
const { createPlanValidationService, PLAN_NOT_FOUND_MESSAGE } = require('./planValidation.service');
const { planSnapshot } = require('../domain/trazabilidad/planModifications');

const GROUPS = [
  { id: 'carnes', name: 'Carnes', parentId: null },
  { id: 'frutas', name: 'Frutas', parentId: null },
];

const FOODS = [
  { id: 'pollo', name: 'Pollo', foodGroupId: 'carnes', active: true, categories: [{ category: 'protein' }] },
  { id: 'pera', name: 'Pera', foodGroupId: 'frutas', active: false, categories: [{ category: 'fiber' }] },
];

const RECIPES = [
  { id: 'tarta', name: 'Tarta', availableInCatalog: true, ingredients: [], mealTypes: [{ mealType: 'lunch' }] },
  { id: 'vieja', name: 'Vieja', availableInCatalog: false, ingredients: [], mealTypes: [{ mealType: 'lunch' }] },
  {
    id: 'milanesa',
    name: 'Milanesa',
    availableInCatalog: true,
    ingredients: [{ food: { id: 'pollo', name: 'Pollo', foodGroupId: 'carnes' } }],
    mealTypes: [{ mealType: 'lunch' }],
  },
];

// Un plan guardado que ya usa la pera (dada de baja después) y la receta vieja.
const STORED_PLAN = {
  id: 'plan-1',
  patientId: 'p-1',
  nutritionistId: 'nutri-1',
  status: 'draft',
  version: 1,
  introduction: 'Introducción del plan',
  clinicalRecommendations: 'Recomendación copiada del catálogo',
  updatedAt: new Date('2026-12-01T10:00:00.000Z'),
  meals: [
    {
      mealType: 'lunch',
      instructions: 'Almuerzo liviano',
      options: [
        {
          id: 'o-1',
          order: 1,
          description: 'Opción de almuerzo',
          items: [
            { id: 'i-1', order: 1, type: 'food', foodId: 'pera', foodName: 'Pera', foodCategories: ['fiber'] },
            { id: 'i-2', order: 2, type: 'recipe', recipeId: 'vieja' },
          ],
        },
      ],
    },
  ],
  findings: [],
  // Las citas vigentes, como las trae PLAN_INCLUDE (T50).
  citations: [{ id: 'cita-1', field: 'situational_diagnosis' }],
};

const lunch = (items) => [{ mealType: 'lunch', instructions: null, options: [{ description: null, items }] }];

// La línea base de las modificaciones (T72): por defecto, un plan sin
// propuesta guardada ni plan de origen.
const NO_BASELINE = { aiGeneration: null, previousPlan: null, removedCitationCount: 0 };

// restrictionConditionCount y medication definen el aviso de RF-45: por
// defecto el paciente tiene una alergia cargada.
function setup({
  conditions = [],
  stored = STORED_PLAN,
  restrictionConditionCount = 1,
  medication = null,
  baseline = NO_BASELINE,
} = {}) {
  const owns = (id, patientId, nutritionistId) => id === 'plan-1' && patientId === 'p-1' && nutritionistId === 'nutri-1';
  const planRepository = {
    findAllForPatient: vi.fn(async () => [{ id: 'plan-1', status: 'draft', approvedAt: null }]),
    findByIdForPatient: vi.fn(async (id, patientId, nutritionistId) => (owns(id, patientId, nutritionistId) ? stored : null)),
    replaceFindings: vi.fn(async (planId, nutritionistId, findings) => findings.map((finding) => ({ ...finding, planId }))),
    replaceDraft: vi.fn(async (id, patientId, nutritionistId, data) => (owns(id, patientId, nutritionistId) ? { id, ...data } : null)),
    approve: vi.fn(async (id, patientId, nutritionistId, data) => ({ ...stored, status: 'approved', ...data })),
    createCopy: vi.fn(async (nutritionistId, data) => ({ id: 'plan-2', status: 'draft', ...data })),
    findModificationBaseline: vi.fn(async (id, patientId, nutritionistId) =>
      owns(id, patientId, nutritionistId) ? baseline : null,
    ),
    findTraceForPatient: vi.fn(async (id, patientId, nutritionistId) =>
      owns(id, patientId, nutritionistId) ? { id, status: stored.status, aiGenerations: [], modification: null } : null,
    ),
  };
  const validation = createPlanValidationService({
    planRepository,
    patientConditionRepository: { findAllForPatient: async () => conditions },
    foodRepository: { findAllVisible: async () => FOODS },
    foodGroupRepository: { findAll: async () => GROUPS },
    recipeRepository: { findVisible: async () => RECIPES },
    clinicalRuleRepository: { findActiveForPathologies: async () => [] },
  });
  const patientRepository = {
    findByIdForNutritionist: async (id, nutritionistId) => (id === 'p-1' && nutritionistId === 'nutri-1' ? { id, medication } : null),
    countConditionsForNutritionist: vi.fn(async () => restrictionConditionCount),
  };
  const service = createPlanService({ planRepository, patientRepository, planValidationService: validation });
  return { service, planRepository };
}

describe('plan.service.list', () => {
  it('lista los planes del paciente del nutricionista', async () => {
    const { service, planRepository } = setup();

    await expect(service.list('p-1', 'nutri-1')).resolves.toEqual([
      { id: 'plan-1', status: 'draft', approvedAt: null, current: false },
    ]);
    expect(planRepository.findAllForPatient).toHaveBeenCalledWith('p-1', 'nutri-1');
  });

  it('marca como vigente solo el último aprobado (DA-61)', async () => {
    const { service, planRepository } = setup();
    planRepository.findAllForPatient.mockResolvedValueOnce([
      { id: 'v4', status: 'draft', approvedAt: null },
      { id: 'v3', status: 'approved', approvedAt: new Date('2026-12-05T00:00:00.000Z') },
      { id: 'v2', status: 'draft', approvedAt: null },
      { id: 'v1', status: 'approved', approvedAt: new Date('2026-11-01T00:00:00.000Z') },
    ]);

    const plans = await service.list('p-1', 'nutri-1');

    expect(plans.map(({ id, current }) => [id, current])).toEqual([
      ['v4', false],
      ['v3', true],
      ['v2', false],
      ['v1', false],
    ]);
  });

  it('un paciente de otro nutricionista da 404', async () => {
    const { service, planRepository } = setup();

    await expect(service.list('p-1', 'nutri-2')).rejects.toMatchObject({ status: 404 });
    expect(planRepository.findAllForPatient).not.toHaveBeenCalled();
  });
});

describe('plan.service.get — el borrador se revalida al abrirlo (RF-46)', () => {
  it('recalcula los hallazgos con las condiciones actuales del paciente', async () => {
    const allergy = { id: 'c-1', type: 'allergy', foodId: 'pera', foodGroupId: null, food: { name: 'Pera' }, foodGroup: null };
    const { service, planRepository } = setup({ conditions: [allergy] });

    const plan = await service.get('p-1', 'plan-1', 'nutri-1');

    expect(planRepository.replaceFindings).toHaveBeenCalledTimes(1);
    expect(plan.findings.map(({ type, patientConditionId }) => [type, patientConditionId])).toEqual([
      ['direct_condition', 'c-1'],
      ['composition', null],
      ['few_options', null],
    ]);
  });

  it.each([
    ['de otro nutricionista', 'p-1', 'nutri-2'],
    ['de otro paciente', 'p-2', 'nutri-1'],
  ])('un plan %s da 404 sin escribir nada', async (_, patientId, nutritionistId) => {
    const { service, planRepository } = setup();

    await expect(service.get(patientId, 'plan-1', nutritionistId)).rejects.toMatchObject({
      status: 404,
      message: PLAN_NOT_FOUND_MESSAGE,
    });
    expect(planRepository.replaceFindings).not.toHaveBeenCalled();
  });

  it('un plan aprobado no se revalida: conserva los hallazgos de la aprobación (RF-42)', async () => {
    const allergy = { id: 'c-1', type: 'allergy', foodId: 'pera', foodGroupId: null, food: { name: 'Pera' }, foodGroup: null };
    const approved = { ...STORED_PLAN, status: 'approved', approvedAt: new Date(), findings: [] };
    const { service, planRepository } = setup({ conditions: [allergy], stored: approved });

    const plan = await service.get('p-1', 'plan-1', 'nutri-1');

    expect(plan.findings).toEqual([]);
    expect(planRepository.replaceFindings).not.toHaveBeenCalled();
  });
});

describe('plan.service.update — edición del borrador', () => {
  const TEXTS = { introduction: 'Nueva introducción', clinicalRecommendations: null };

  it('guarda el contenido con las copias del catálogo y los hallazgos en una sola escritura', async () => {
    const { service, planRepository } = setup();
    const meals = lunch([
      { type: 'food', foodId: 'pollo' },
      { type: 'food_group', foodGroupId: 'frutas' },
      { type: 'recipe', recipeId: 'tarta' },
      { type: 'unrecognized', originalText: 'Mate cocido' },
    ]);

    await service.update('p-1', 'plan-1', 'nutri-1', { ...TEXTS, citationIds: [], meals });

    expect(planRepository.replaceDraft).toHaveBeenCalledTimes(1);
    const [id, patientId, nutritionistId, data] = planRepository.replaceDraft.mock.calls[0];
    expect([id, patientId, nutritionistId]).toEqual(['plan-1', 'p-1', 'nutri-1']);
    expect(data.fields).toEqual(TEXTS);

    const items = data.meals[0].options[0].items.map(({ id: _id, ...item }) => item);
    expect(items).toEqual([
      { order: 1, type: 'food', foodId: 'pollo', foodName: 'Pollo', foodCategories: ['protein'] },
      { order: 2, type: 'food_group', foodGroupId: 'frutas', foodGroupName: 'Frutas' },
      { order: 3, type: 'recipe', recipeId: 'tarta' },
      { order: 4, type: 'unrecognized', originalText: 'Mate cocido' },
    ]);
    expect(data.findings.map(({ type }) => type)).toEqual(['unrecognized_item', 'composition', 'few_options']);
    expect(data.findings[0].optionItemId).toBe(data.meals[0].options[0].items[3].id);
    expect(data.findings[2].mealId).toBe(data.meals[0].id);
  });

  it('un guardado parcial se conserva tal cual, sin completar nada (borrador)', async () => {
    const { service, planRepository } = setup();
    const meals = [
      { mealType: 'lunch', instructions: null, options: [{ description: 'Opción vacía', items: [] }] },
      { mealType: 'dinner', instructions: 'Liviana', options: [] },
    ];

    await service.update('p-1', 'plan-1', 'nutri-1', { ...TEXTS, citationIds: [], meals });

    const [, , , data] = planRepository.replaceDraft.mock.calls[0];
    expect(data.meals.map(({ mealType, instructions, options }) => [mealType, instructions, options.length])).toEqual([
      ['lunch', null, 1],
      ['dinner', 'Liviana', 0],
    ]);
    expect(data.meals[0].options[0]).toMatchObject({ description: 'Opción vacía', items: [] });
  });

  it('conserva un alimento y una receta dados de baja que ya estaban en el plan', async () => {
    const { service, planRepository } = setup();

    await service.update('p-1', 'plan-1', 'nutri-1', {
      ...TEXTS,
      citationIds: [],
      meals: lunch([
        { type: 'food', foodId: 'pera' },
        { type: 'recipe', recipeId: 'vieja' },
      ]),
    });

    expect(planRepository.replaceDraft).toHaveBeenCalledTimes(1);
  });

  // Criterios de cierre de T40: un bloqueo aparece y se levanta solo con lo que
  // se guarda; no hay forma de descartarlo sin cambiar el ítem.
  describe('los bloqueos siguen al contenido guardado (RF-46)', () => {
    const POLLO_ALLERGY = { id: 'c-1', type: 'allergy', foodId: 'pollo', foodGroupId: null, food: { name: 'Pollo' }, foodGroup: null };
    const blocking = (data) =>
      data.findings.filter(({ severity }) => severity === 'blocking').map(({ type, message }) => [type, message]);

    async function saveTwice(first, second) {
      const { service, planRepository } = setup({ conditions: [POLLO_ALLERGY] });
      await service.update('p-1', 'plan-1', 'nutri-1', { ...TEXTS, citationIds: [], meals: lunch(first) });
      await service.update('p-1', 'plan-1', 'nutri-1', { ...TEXTS, citationIds: [], meals: lunch(second) });
      return planRepository.replaceDraft.mock.calls.map(([, , , data]) => data);
    }

    it('agregar un alimento contraindicado genera el bloqueo junto al ítem', async () => {
      const [before, after] = await saveTwice(
        [{ type: 'food_group', foodGroupId: 'frutas' }],
        [{ type: 'food_group', foodGroupId: 'frutas' }, { type: 'food', foodId: 'pollo' }],
      );

      expect(blocking(before)).toEqual([]);
      expect(blocking(after)).toEqual([['direct_condition', 'Pollo: alergia del paciente (Pollo)']]);
      expect(after.findings[0].optionItemId).toBe(after.meals[0].options[0].items[1].id);
    });

    it('reemplazar el alimento contraindicado levanta el bloqueo', async () => {
      const [before, after] = await saveTwice(
        [{ type: 'food', foodId: 'pollo' }],
        [{ type: 'food_group', foodGroupId: 'frutas' }],
      );

      expect(blocking(before).map(([type]) => type)).toEqual(['direct_condition']);
      expect(blocking(after)).toEqual([]);
    });

    it('asignar una receta con un ingrediente contraindicado la bloquea', async () => {
      const [withRecipe, withoutRecipe] = await saveTwice(
        [{ type: 'recipe', recipeId: 'milanesa' }],
        [{ type: 'recipe', recipeId: 'tarta' }],
      );

      expect(blocking(withRecipe)).toEqual([
        ['direct_condition', 'Receta Milanesa, ingrediente Pollo: alergia del paciente (Pollo)'],
      ]);
      expect(blocking(withoutRecipe)).toEqual([]);
    });

    it('reemplazar un ítem no reconocido por uno del catálogo resuelve su bloqueo', async () => {
      const [kept, replaced] = await saveTwice(
        [{ type: 'unrecognized', originalText: 'Mate cocido' }],
        [{ type: 'food_group', foodGroupId: 'frutas' }],
      );

      expect(blocking(kept).map(([type]) => type)).toEqual(['unrecognized_item']);
      expect(blocking(replaced)).toEqual([]);
    });
  });

  it.each([
    ['un alimento que no ve el nutricionista', { type: 'food', foodId: 'privado-de-otro' }, 'el alimento no existe'],
    ['un grupo inexistente', { type: 'food_group', foodGroupId: 'no-existe' }, 'el grupo de alimentos no existe'],
    ['una receta ajena', { type: 'recipe', recipeId: 'receta-de-otro' }, 'la receta no existe'],
  ])('rechaza %s con 400 en details.fields.meals y no escribe', async (_, item, reason) => {
    const { service, planRepository } = setup();
    const meals = lunch([{ type: 'food', foodId: 'pollo' }, item]);

    const error = await service.update('p-1', 'plan-1', 'nutri-1', { ...TEXTS, citationIds: [], meals }).catch((caught) => caught);

    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(error.details.fields.meals).toBe(`Opción 1 del almuerzo, ítem 2: ${reason}`);
    expect(planRepository.replaceDraft).not.toHaveBeenCalled();
  });

  it.each([
    ['un alimento', { type: 'food', foodId: 'pera' }, 'el alimento está dado de baja'],
    ['una receta', { type: 'recipe', recipeId: 'vieja' }, 'la receta está dada de baja'],
  ])('no deja agregar %s dado de baja a un plan que no lo tenía', async (_, item, reason) => {
    const { service, planRepository } = setup();
    planRepository.findByIdForPatient.mockResolvedValueOnce({ ...STORED_PLAN, meals: [] });

    await expect(service.update('p-1', 'plan-1', 'nutri-1', { ...TEXTS, citationIds: [], meals: lunch([item]) })).rejects.toMatchObject({
      status: 400,
      details: { fields: { meals: `Opción 1 del almuerzo, ítem 1: ${reason}` } },
    });
    expect(planRepository.replaceDraft).not.toHaveBeenCalled();
  });

  // T50: el profesional conserva o quita las citas; editar los textos no las toca.
  it.each([
    ['conserva una cita vigente', ['cita-1']],
    ['quita una cita al no mandarla', []],
  ])('%s: pasa citationIds aparte de los textos', async (_, citationIds) => {
    const { service, planRepository } = setup();

    await service.update('p-1', 'plan-1', 'nutri-1', { ...TEXTS, citationIds, meals: [] });

    const [, , , data] = planRepository.replaceDraft.mock.calls[0];
    expect(data.citationIds).toEqual(citationIds);
    expect(data.fields).toEqual(TEXTS);
  });

  it('una cita que no es vigente en este plan da 400 en details.fields.citationIds y no escribe', async () => {
    const { service, planRepository } = setup();

    const error = await service
      .update('p-1', 'plan-1', 'nutri-1', { ...TEXTS, citationIds: ['cita-1', 'cita-de-otro-plan'], meals: [] })
      .catch((caught) => caught);

    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(error.details.fields.citationIds).toBe('Hay citas que no son de este plan o ya se quitaron');
    expect(planRepository.replaceDraft).not.toHaveBeenCalled();
  });

  it.each([
    ['de otro nutricionista', 'p-1', 'nutri-2'],
    ['de otro paciente', 'p-2', 'nutri-1'],
  ])('un plan %s da 404 sin escribir nada', async (_, patientId, nutritionistId) => {
    const { service, planRepository } = setup();

    await expect(service.update(patientId, 'plan-1', nutritionistId, { ...TEXTS, citationIds: [], meals: [] })).rejects.toMatchObject({
      status: 404,
    });
    expect(planRepository.replaceDraft).not.toHaveBeenCalled();
  });
});

describe('plan.service.update — un plan aprobado es inmutable (RF-42)', () => {
  it('responde 409 PLAN_APPROVED sin escribir', async () => {
    const { service, planRepository } = setup({ stored: { ...STORED_PLAN, status: 'approved', approvedAt: new Date() } });

    await expect(service.update('p-1', 'plan-1', 'nutri-1', { citationIds: [], meals: [] })).rejects.toMatchObject({
      status: 409,
      code: 'PLAN_APPROVED',
    });
    expect(planRepository.replaceDraft).not.toHaveBeenCalled();
  });

  it('si el repositorio no escribe porque se aprobó mientras tanto, también responde 409', async () => {
    const { service, planRepository } = setup();
    planRepository.replaceDraft.mockResolvedValueOnce(null);
    planRepository.findByIdForPatient
      .mockResolvedValueOnce(STORED_PLAN)
      .mockResolvedValueOnce({ ...STORED_PLAN, status: 'approved', approvedAt: new Date() });

    await expect(service.update('p-1', 'plan-1', 'nutri-1', { citationIds: [], meals: [] })).rejects.toMatchObject({
      status: 409,
      code: 'PLAN_APPROVED',
    });
  });
});

describe('plan.service.approve (RF-44 a RF-46, RF-53)', () => {
  const PERA_ALLERGY = { id: 'c-1', type: 'allergy', foodId: 'pera', foodGroupId: null, food: { name: 'Pera' }, foodGroup: null };

  it('con solo advertencias aprueba, con los hallazgos recalculados y la fecha leída', async () => {
    const { service, planRepository } = setup();

    await service.approve('p-1', 'plan-1', 'nutri-1', {});

    expect(planRepository.approve).toHaveBeenCalledTimes(1);
    const [id, patientId, nutritionistId, data] = planRepository.approve.mock.calls[0];
    expect([id, patientId, nutritionistId]).toEqual(['plan-1', 'p-1', 'nutri-1']);
    expect(data.findings.map(({ type, severity }) => [type, severity])).toEqual([
      ['composition', 'warning'],
      ['few_options', 'warning'],
    ]);
    expect(data.expectedUpdatedAt).toBe(STORED_PLAN.updatedAt);
    expect(data.missingDataConfirmed).toBe(false);
  });

  it('con un bloqueo responde 409, guarda los hallazgos recién calculados y no aprueba', async () => {
    const { service, planRepository } = setup({ conditions: [PERA_ALLERGY] });

    const error = await service.approve('p-1', 'plan-1', 'nutri-1', {}).catch((caught) => caught);

    expect(error).toMatchObject({ status: 409, code: 'PLAN_HAS_BLOCKING_FINDINGS', details: { blockingCount: 1 } });
    expect(planRepository.replaceFindings).toHaveBeenCalledTimes(1);
    expect(planRepository.replaceFindings.mock.calls[0][2].map(({ type }) => type)).toContain('direct_condition');
    expect(planRepository.approve).not.toHaveBeenCalled();
  });

  it('sin datos clínicos y sin confirmación responde 400 en el campo y no aprueba (RF-45)', async () => {
    const { service, planRepository } = setup({ restrictionConditionCount: 0 });

    const error = await service.approve('p-1', 'plan-1', 'nutri-1', {}).catch((caught) => caught);

    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(error.details.fields).toHaveProperty('confirmMissingClinicalData');
    expect(planRepository.approve).not.toHaveBeenCalled();
  });

  it('sin datos clínicos y con confirmación aprueba y registra la confirmación', async () => {
    const { service, planRepository } = setup({ restrictionConditionCount: 0 });

    await service.approve('p-1', 'plan-1', 'nutri-1', { confirmMissingClinicalData: true });

    expect(planRepository.approve.mock.calls[0][3].missingDataConfirmed).toBe(true);
  });

  it('con medicación cargada no hace falta confirmar, aunque no tenga condiciones', async () => {
    const { service, planRepository } = setup({ restrictionConditionCount: 0, medication: 'Metformina' });

    await service.approve('p-1', 'plan-1', 'nutri-1', {});

    expect(planRepository.approve.mock.calls[0][3].missingDataConfirmed).toBe(false);
  });

  it('un plan ya aprobado responde 409 PLAN_APPROVED', async () => {
    const { service, planRepository } = setup({ stored: { ...STORED_PLAN, status: 'approved', approvedAt: new Date() } });

    await expect(service.approve('p-1', 'plan-1', 'nutri-1', {})).rejects.toMatchObject({ status: 409, code: 'PLAN_APPROVED' });
    expect(planRepository.approve).not.toHaveBeenCalled();
  });

  it('registra las modificaciones contra la propuesta de la generación (RF-41, T72)', async () => {
    // La IA propuso la pera y un texto libre; el profesional cambió el texto
    // libre por la receta y reescribió la introducción.
    const [storedOption] = STORED_PLAN.meals[0].options;
    const proposal = planSnapshot({
      ...STORED_PLAN,
      introduction: 'Introducción de la IA',
      meals: [
        {
          ...STORED_PLAN.meals[0],
          options: [{ ...storedOption, items: [storedOption.items[0], { type: 'unrecognized', originalText: 'Guiso' }] }],
        },
      ],
      findings: [{ type: 'unrecognized_item', severity: 'blocking' }],
    });
    const { service, planRepository } = setup({
      baseline: { aiGeneration: { id: 'gen-1', proposal }, previousPlan: null, removedCitationCount: 1 },
    });

    await service.approve('p-1', 'plan-1', 'nutri-1', {});

    expect(planRepository.findModificationBaseline).toHaveBeenCalledWith('plan-1', 'p-1', 'nutri-1');
    const { modification } = planRepository.approve.mock.calls[0][3];
    expect(modification).toMatchObject({
      baseline: 'ai_generation',
      aiGenerationId: 'gen-1',
      baselineItemCount: 2,
      keptItemCount: 1,
      replacedItemCount: 1,
      editedTextFields: ['introduction'],
      removedCitationCount: 1,
      findings: {
        baseline: { blocking: 1 },
        approved: { blocking: 0, warning: 2, byType: { composition: 1, few_options: 1 } },
      },
    });
    expect(modification.summary.meals[0].replaced).toEqual([
      { from: { type: 'unrecognized', name: 'Guiso' }, to: { type: 'recipe', name: null } },
    ]);
  });

  it('una copia registra las modificaciones contra su plan de origen (RF-42)', async () => {
    const { service, planRepository } = setup({
      baseline: { aiGeneration: null, previousPlan: { ...STORED_PLAN, status: 'approved' }, removedCitationCount: 0 },
    });

    await service.approve('p-1', 'plan-1', 'nutri-1', {});

    expect(planRepository.approve.mock.calls[0][3].modification).toMatchObject({
      baseline: 'previous_plan',
      aiGenerationId: null,
      baselineItemCount: 2,
      keptItemCount: 2,
      editedTextFields: [],
      summary: { meals: [] },
    });
  });

  it('un plan generado antes de T72 se aprueba con el registro sin línea base', async () => {
    const { service, planRepository } = setup({
      baseline: { aiGeneration: { id: 'gen-0', proposal: null }, previousPlan: null, removedCitationCount: 0 },
    });

    await service.approve('p-1', 'plan-1', 'nutri-1', {});

    const { modification } = planRepository.approve.mock.calls[0][3];
    expect(modification).toMatchObject({ baseline: 'unavailable', aiGenerationId: null, editedTextFields: [] });
    expect(modification).not.toHaveProperty('baselineItemCount');
  });

  it('con un bloqueo no calcula las modificaciones', async () => {
    const { service, planRepository } = setup({ conditions: [PERA_ALLERGY] });

    await service.approve('p-1', 'plan-1', 'nutri-1', {}).catch(() => {});

    expect(planRepository.findModificationBaseline).not.toHaveBeenCalled();
  });

  it('si el borrador se editó mientras se aprobaba responde 409 PLAN_CHANGED', async () => {
    const { service, planRepository } = setup();
    planRepository.approve.mockResolvedValueOnce(null);

    await expect(service.approve('p-1', 'plan-1', 'nutri-1', {})).rejects.toMatchObject({ status: 409, code: 'PLAN_CHANGED' });
  });

  it.each([
    ['de otro nutricionista', 'p-1', 'nutri-2'],
    ['de otro paciente', 'p-2', 'nutri-1'],
  ])('un plan %s da 404 sin escribir nada', async (_, patientId, nutritionistId) => {
    const { service, planRepository } = setup();

    await expect(service.approve(patientId, 'plan-1', nutritionistId, {})).rejects.toMatchObject({ status: 404 });
    expect(planRepository.approve).not.toHaveBeenCalled();
    expect(planRepository.replaceFindings).not.toHaveBeenCalled();
  });
});

describe('plan.service.trace — la traza del plan (RF-41, RNF-11)', () => {
  it('devuelve la traza del plan del nutricionista', async () => {
    const { service, planRepository } = setup();

    await expect(service.trace('p-1', 'plan-1', 'nutri-1')).resolves.toMatchObject({ id: 'plan-1', modification: null });
    expect(planRepository.findTraceForPatient).toHaveBeenCalledWith('plan-1', 'p-1', 'nutri-1');
  });

  it.each([
    ['de otro nutricionista', 'p-1', 'nutri-2'],
    ['de otro paciente', 'p-2', 'nutri-1'],
  ])('la traza de un plan %s da 404', async (_, patientId, nutritionistId) => {
    const { service } = setup();

    await expect(service.trace(patientId, 'plan-1', nutritionistId)).rejects.toMatchObject({
      status: 404,
      message: PLAN_NOT_FOUND_MESSAGE,
    });
  });
});

describe('plan.service.copy — plan nuevo a partir de uno aprobado (RF-42)', () => {
  const APPROVED_PLAN = { ...STORED_PLAN, status: 'approved', approvedAt: new Date() };

  it('copia el aprobado: vínculo, textos, comidas e ítems con ids nuevos y las copias de DA-16', async () => {
    const { service, planRepository } = setup({ stored: APPROVED_PLAN });

    await service.copy('p-1', 'plan-1', 'nutri-1');

    expect(planRepository.createCopy).toHaveBeenCalledTimes(1);
    const [nutritionistId, data] = planRepository.createCopy.mock.calls[0];
    expect(nutritionistId).toBe('nutri-1');
    expect(data).toMatchObject({ patientId: 'p-1', previousPlanId: 'plan-1' });
    expect(data.fields).toMatchObject({
      introduction: 'Introducción del plan',
      clinicalRecommendations: 'Recomendación copiada del catálogo',
    });
    expect(data.fields).not.toHaveProperty('status');

    const [meal] = data.meals;
    expect(meal).toMatchObject({ mealType: 'lunch', instructions: 'Almuerzo liviano' });
    expect(meal.options[0]).toMatchObject({ order: 1, description: 'Opción de almuerzo' });
    expect(meal.options[0].id).not.toBe('o-1');
    const items = meal.options[0].items;
    expect(items.map(({ id }) => id)).not.toContain('i-1');
    expect(items[0]).toMatchObject({ order: 1, type: 'food', foodId: 'pera', foodName: 'Pera', foodCategories: ['fiber'] });
    expect(items[1]).toMatchObject({ order: 2, type: 'recipe', recipeId: 'vieja' });
    expect(planRepository.replaceDraft).not.toHaveBeenCalled();
    expect(planRepository.approve).not.toHaveBeenCalled();
  });

  it('recalcula los hallazgos con las condiciones actuales, sobre los ids nuevos', async () => {
    const allergy = { id: 'c-1', type: 'allergy', foodId: 'pera', foodGroupId: null, food: { name: 'Pera' }, foodGroup: null };
    const { service, planRepository } = setup({ stored: APPROVED_PLAN, conditions: [allergy] });

    await service.copy('p-1', 'plan-1', 'nutri-1');

    const [, data] = planRepository.createCopy.mock.calls[0];
    const direct = data.findings.find(({ type }) => type === 'direct_condition');
    expect(direct.optionItemId).toBe(data.meals[0].options[0].items[0].id);
  });

  it('un borrador no se copia: 409 PLAN_NOT_APPROVED sin crear nada', async () => {
    const { service, planRepository } = setup();

    await expect(service.copy('p-1', 'plan-1', 'nutri-1')).rejects.toMatchObject({ status: 409, code: 'PLAN_NOT_APPROVED' });
    expect(planRepository.createCopy).not.toHaveBeenCalled();
  });

  it('un plan de otro nutricionista da 404 sin crear nada', async () => {
    const { service, planRepository } = setup({ stored: APPROVED_PLAN });

    await expect(service.copy('p-1', 'plan-1', 'nutri-2')).rejects.toMatchObject({ status: 404 });
    expect(planRepository.createCopy).not.toHaveBeenCalled();
  });
});
