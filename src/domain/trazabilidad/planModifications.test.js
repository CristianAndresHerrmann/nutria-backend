const {
  PLAN_TEXT_FIELDS,
  findingCounts,
  proposalSnapshot,
  planSnapshot,
  planModification,
  modifiedItemRatio,
} = require('./planModifications');

const food = (foodId, foodName) => ({ type: 'food', foodId, foodName, foodCategories: ['protein'] });
const group = (foodGroupId, foodGroupName) => ({ type: 'food_group', foodGroupId, foodGroupName });
const recipe = (recipeId, name) => ({ type: 'recipe', recipeId, recipe: { id: recipeId, name } });
const unrecognized = (originalText) => ({ type: 'unrecognized', originalText });

const option = (order, items, description = null) => ({
  id: `o${order}`,
  order,
  description,
  items: items.map((item, index) => ({ id: `i${order}-${index}`, order: index + 1, ...item })),
});

const FIELDS = Object.fromEntries(PLAN_TEXT_FIELDS.map((field) => [field, `Texto ${field}`]));

function plan({ fields = FIELDS, meals, findings = [] }) {
  return { id: 'plan', ...fields, meals, findings };
}

const BASE_MEALS = [
  {
    mealType: 'breakfast',
    instructions: 'Desayunar sentado',
    options: [option(1, [food('leche', 'Leche'), group('frutas', 'Frutas frescas')])],
  },
  {
    mealType: 'lunch',
    instructions: null,
    options: [
      option(1, [recipe('tarta', 'Tarta de verduras'), food('manzana', 'Manzana')]),
      option(2, [food('pollo', 'Pollo'), food('arroz', 'Arroz'), food('lechuga', 'Lechuga')]),
      option(3, [unrecognized('Menú del comedor')]),
    ],
  },
];

const approvedFindings = [{ type: 'composition', severity: 'warning' }];

function diff(baseMeals, finalMeals, { baseFields = FIELDS, finalFields = FIELDS } = {}) {
  return planModification({
    baseline: planSnapshot(plan({ fields: baseFields, meals: baseMeals })),
    baselineType: 'ai_generation',
    aiGenerationId: 'gen-1',
    approved: planSnapshot(plan({ fields: finalFields, meals: finalMeals }), approvedFindings),
  });
}

describe('findingCounts', () => {
  it('cuenta por severidad y por tipo, con los tipos ordenados', () => {
    expect(
      findingCounts([
        { type: 'unrecognized_item', severity: 'blocking' },
        { type: 'composition', severity: 'warning' },
        { type: 'composition', severity: 'warning' },
      ]),
    ).toEqual({ blocking: 1, warning: 2, byType: { composition: 2, unrecognized_item: 1 } });
  });
});

describe('proposalSnapshot — la foto de la propuesta', () => {
  it('guarda los siete textos, las comidas sin ids y el nombre de las recetas desde recipeNames', () => {
    const snapshot = proposalSnapshot(
      {
        fields: { introduction: 'Intro' },
        meals: [{ id: 'm1', mealType: 'lunch', options: [{ id: 'o1', order: 1, items: [{ id: 'x', type: 'recipe', recipeId: 'tarta' }] }] }],
        findings: [{ type: 'unrecognized_item', severity: 'blocking' }],
      },
      new Map([['tarta', 'Tarta de verduras']]),
    );

    expect(Object.keys(snapshot.fields)).toEqual(PLAN_TEXT_FIELDS);
    expect(snapshot.fields.introduction).toBe('Intro');
    expect(snapshot.fields.objectives).toBeNull();
    expect(snapshot.meals).toEqual([
      {
        mealType: 'lunch',
        instructions: null,
        options: [
          {
            order: 1,
            description: null,
            items: [
              {
                type: 'recipe',
                foodId: null,
                foodName: null,
                foodGroupId: null,
                foodGroupName: null,
                recipeId: 'tarta',
                recipeName: 'Tarta de verduras',
                originalText: null,
              },
            ],
          },
        ],
      },
    ]);
    expect(snapshot.findings).toEqual({ blocking: 1, warning: 0, byType: { unrecognized_item: 1 } });
  });
});

describe('planModification — la diferencia al aprobar (RF-41)', () => {
  it('un plan aprobado sin cambios da una diferencia vacía', () => {
    const modification = diff(BASE_MEALS, structuredClone(BASE_MEALS));

    expect(modification).toMatchObject({
      baseline: 'ai_generation',
      aiGenerationId: 'gen-1',
      baselineItemCount: 8,
      keptItemCount: 8,
      addedItemCount: 0,
      removedItemCount: 0,
      replacedItemCount: 0,
      editedTextFields: [],
      summary: { meals: [] },
    });
    expect(modifiedItemRatio(modification)).toBe(0);
  });

  it('registra un reemplazo y un texto editado, con los nombres', () => {
    const finalMeals = structuredClone(BASE_MEALS);
    finalMeals[1].options[2] = option(3, [food('milanesa', 'Milanesa de pollo')]);

    const modification = diff(BASE_MEALS, finalMeals, {
      finalFields: { ...FIELDS, introduction: 'Introducción reescrita' },
    });

    expect(modification).toMatchObject({ keptItemCount: 7, replacedItemCount: 1, addedItemCount: 0, removedItemCount: 0 });
    expect(modification.editedTextFields).toEqual(['introduction']);
    expect(modification.summary.meals).toEqual([
      expect.objectContaining({
        mealType: 'lunch',
        status: 'kept',
        replaced: [
          { from: { type: 'unrecognized', name: 'Menú del comedor' }, to: { type: 'food', name: 'Milanesa de pollo' } },
        ],
      }),
    ]);
    expect(modifiedItemRatio(modification)).toBe(1 / 8);
  });

  it('un texto que solo cambia en los espacios de los extremos no cuenta como editado', () => {
    const modification = diff(BASE_MEALS, BASE_MEALS, { finalFields: { ...FIELDS, objectives: `  ${FIELDS.objectives}\n` } });
    expect(modification.editedTextFields).toEqual([]);
  });

  it('quitar la primera opción no desalinea las demás', () => {
    const finalMeals = structuredClone(BASE_MEALS);
    finalMeals[1].options = [
      option(1, [food('pollo', 'Pollo'), food('arroz', 'Arroz'), food('lechuga', 'Lechuga')]),
      option(2, [unrecognized('Menú del comedor')]),
    ];

    const modification = diff(BASE_MEALS, finalMeals);

    expect(modification).toMatchObject({ keptItemCount: 6, removedItemCount: 2, replacedItemCount: 0, addedItemCount: 0 });
    expect(modification.summary.meals[0]).toMatchObject({
      mealType: 'lunch',
      optionsRemoved: 1,
      optionsAdded: 0,
      removed: [
        { type: 'recipe', name: 'Tarta de verduras' },
        { type: 'food', name: 'Manzana' },
      ],
    });
  });

  it('cuenta los agregados y las opciones, comidas e indicaciones agregadas o quitadas', () => {
    const finalMeals = [
      {
        mealType: 'lunch',
        instructions: 'Almorzar sin pantallas',
        options: [
          option(1, [recipe('tarta', 'Tarta de verduras'), food('manzana', 'Manzana'), food('agua', 'Agua')]),
          option(2, [food('pollo', 'Pollo'), food('arroz', 'Arroz'), food('lechuga', 'Lechuga')], 'Opción rápida'),
          option(3, [unrecognized('Menú del comedor')]),
          option(4, [food('huevo', 'Huevo')]),
        ],
      },
      { mealType: 'dinner', instructions: null, options: [option(1, [food('zapallo', 'Zapallo')])] },
    ];

    const modification = diff(BASE_MEALS, finalMeals);

    // Desayuno quitado (2 ítems), un ítem agregado en la opción 1, una opción
    // nueva (1 ítem) y la cena nueva (1 ítem).
    expect(modification).toMatchObject({
      baselineItemCount: 8,
      keptItemCount: 6,
      removedItemCount: 2,
      replacedItemCount: 0,
      addedItemCount: 3,
    });
    const byMeal = Object.fromEntries(modification.summary.meals.map((change) => [change.mealType, change]));
    expect(byMeal.breakfast).toMatchObject({ status: 'removed', optionsRemoved: 1 });
    expect(byMeal.lunch).toMatchObject({
      status: 'kept',
      instructionsEdited: true,
      optionsAdded: 1,
      optionDescriptionsEdited: 1,
      added: [
        { type: 'food', name: 'Agua' },
        { type: 'food', name: 'Huevo' },
      ],
    });
    expect(byMeal.dinner).toMatchObject({ status: 'added', optionsAdded: 1, added: [{ type: 'food', name: 'Zapallo' }] });
    expect(modifiedItemRatio(modification)).toBe(2 / 8);
  });

  it('un ítem repetido en la opción cuenta cada vez (multiconjunto)', () => {
    const base = [{ mealType: 'lunch', options: [option(1, [food('pan', 'Pan'), food('pan', 'Pan')])] }];
    const final = [{ mealType: 'lunch', options: [option(1, [food('pan', 'Pan')])] }];

    expect(diff(base, final)).toMatchObject({ keptItemCount: 1, removedItemCount: 1 });
  });

  it('guarda el conteo de hallazgos de la línea base y de la aprobación', () => {
    const modification = planModification({
      baseline: planSnapshot(plan({ meals: BASE_MEALS, findings: [{ type: 'unrecognized_item', severity: 'blocking' }] })),
      baselineType: 'previous_plan',
      aiGenerationId: 'ignorado',
      approved: planSnapshot(plan({ meals: BASE_MEALS }), []),
      removedCitationCount: 2,
    });

    expect(modification.baseline).toBe('previous_plan');
    expect(modification.aiGenerationId).toBeNull();
    expect(modification.removedCitationCount).toBe(2);
    expect(modification.findings).toEqual({
      baseline: { blocking: 1, warning: 0, byType: { unrecognized_item: 1 } },
      approved: { blocking: 0, warning: 0, byType: {} },
    });
  });

  it('sin línea base registra que no hay contra qué comparar, sin conteos', () => {
    const modification = planModification({
      baseline: null,
      approved: planSnapshot(plan({ meals: BASE_MEALS }), approvedFindings),
      removedCitationCount: 1,
    });

    expect(modification).toEqual({
      baseline: 'unavailable',
      aiGenerationId: null,
      editedTextFields: [],
      removedCitationCount: 1,
      findings: { baseline: null, approved: { blocking: 0, warning: 1, byType: { composition: 1 } } },
    });
    expect(modifiedItemRatio({ baselineItemCount: null })).toBeNull();
  });

  it('con la línea base vacía la proporción es 0', () => {
    expect(modifiedItemRatio({ baselineItemCount: 0, removedItemCount: 0, replacedItemCount: 0 })).toBe(0);
  });
});
