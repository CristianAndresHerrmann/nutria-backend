const { validatePlan: validateWholePlan, validationResult } = require('./validatePlan');

// Los planes de estas pruebas tienen una o dos opciones por comida, así que todos
// avisan también por el mínimo (R-09). Las pruebas de las demás reglas lo dejan
// afuera; las de R-09, el orden y finding_origin_chk usan validateWholePlan.
const validatePlan = (input) => validateWholePlan(input).filter(({ type }) => type !== 'few_options');

const GROUPS = [
  { id: 'carnes', parentId: null },
  { id: 'verduras', parentId: null },
  { id: 'cereales', parentId: null },
  { id: 'lacteos', parentId: null },
];

const food = (id, name, foodGroupId, categories, extra = {}) => ({
  id,
  name,
  foodGroupId,
  active: true,
  nutritionistId: null,
  categories: categories.map((category) => ({ category })),
  ...extra,
});

const FOODS = [
  food('pollo', 'Pollo', 'carnes', ['protein']),
  food('tomate', 'Tomate', 'verduras', ['vegetable']),
  food('arroz', 'Arroz', 'cereales', ['carbohydrate']),
  food('pan', 'Pan', 'cereales', ['carbohydrate']),
  food('leche', 'Leche', 'lacteos', ['protein']),
  food('yogur', 'Yogur', 'lacteos', ['protein']),
  food('ricota', 'Ricota casera', 'lacteos', ['protein'], { nutritionistId: 'nutri-1' }),
];

const RECIPES = [
  {
    id: 'ensalada',
    name: 'Ensalada de pollo',
    mealTypes: [{ mealType: 'lunch' }, { mealType: 'dinner' }],
    ingredients: [{ food: { id: 'pollo', name: 'Pollo', foodGroupId: 'carnes' } }, { food: { id: 'tomate', name: 'Tomate', foodGroupId: 'verduras' } }],
  },
];

const CATALOG = { foods: FOODS, groups: GROUPS, recipes: RECIPES };

const foodItem = (id, foodId, order = 1) => {
  const { name, categories } = FOODS.find((row) => row.id === foodId);
  return { id, order, type: 'food', foodId, foodName: name, foodCategories: categories.map(({ category }) => category) };
};
const groupItem = (id, foodGroupId, foodGroupName, order = 1) => ({ id, order, type: 'food_group', foodGroupId, foodGroupName });
const recipeItem = (id, recipeId, order = 1) => ({ id, order, type: 'recipe', recipeId });
const unrecognizedItem = (id, originalText, order = 1) => ({ id, order, type: 'unrecognized', originalText });

const option = (id, items, order = 1) => ({ id, order, items: items.map((item, index) => ({ ...item, order: index + 1 })) });
const plan = (meals) => ({ id: 'plan-1', meals });

const COMPLETE_LUNCH = [foodItem('i-tomate', 'tomate'), foodItem('i-pollo', 'pollo'), foodItem('i-arroz', 'arroz')];

describe('validatePlan — motor de reglas v1', () => {
  describe('ítem no reconocido (DA-30)', () => {
    it('dispara un bloqueo sobre el ítem', () => {
      const findings = validatePlan({
        plan: plan([{ mealType: 'lunch', options: [option('o-1', [...COMPLETE_LUNCH, unrecognizedItem('i-x', 'tarta de acelga')])] }]),
        conditions: [],
        rules: [],
        catalog: CATALOG,
      });

      expect(findings).toEqual([
        {
          type: 'unrecognized_item',
          severity: 'blocking',
          optionId: null,
          optionItemId: 'i-x',
          patientConditionId: null,
          message: '"tarta de acelga" no está en el catálogo y no se puede validar hasta reemplazarlo por un alimento, un grupo o una receta',
        },
      ]);
    });

    it('no dispara con ítems del catálogo', () => {
      const findings = validatePlan({
        plan: plan([{ mealType: 'lunch', options: [option('o-1', COMPLETE_LUNCH)] }]),
        conditions: [],
        rules: [],
        catalog: CATALOG,
      });

      expect(findings).toEqual([]);
    });

    it('no aporta categorías: la opción puede quedar además incompleta', () => {
      const items = [foodItem('i-tomate', 'tomate'), foodItem('i-pollo', 'pollo'), unrecognizedItem('i-x', 'fideos')];

      const findings = validatePlan({ plan: plan([{ mealType: 'lunch', options: [option('o-1', items)] }]), conditions: [], rules: [], catalog: CATALOG });

      expect(findings.map(({ type }) => type)).toEqual(['unrecognized_item', 'composition']);
    });
  });

  describe('composición (RF-44)', () => {
    it('opción con composición completa: sin hallazgos', () => {
      const findings = validatePlan({
        plan: plan([{ mealType: 'dinner', options: [option('o-1', COMPLETE_LUNCH)] }]),
        conditions: [],
        rules: [],
        catalog: CATALOG,
      });

      expect(findings).toEqual([]);
    });

    it('opción incompleta: advertencia sobre la opción, sin ítem, con lo que falta', () => {
      const findings = validatePlan({
        plan: plan([{ mealType: 'dinner', options: [option('o-1', [foodItem('i-pollo', 'pollo')])] }]),
        conditions: [],
        rules: [],
        catalog: CATALOG,
      });

      expect(findings).toEqual([
        {
          type: 'composition',
          severity: 'warning',
          optionId: 'o-1',
          optionItemId: null,
          patientConditionId: null,
          message: 'Opción 1 de la cena: falta verdura e hidrato',
        },
      ]);
    });

    it('un ítem de grupo ("un lácteo") y pan completan el desayuno', () => {
      const items = [groupItem('i-lacteo', 'lacteos', 'Lácteos'), foodItem('i-pan', 'pan')];

      const findings = validatePlan({ plan: plan([{ mealType: 'breakfast', options: [option('o-1', items)] }]), conditions: [], rules: [], catalog: CATALOG });

      expect(findings).toEqual([]);
    });

    it('una receta aporta las categorías de sus ingredientes', () => {
      const items = [recipeItem('i-ensalada', 'ensalada'), foodItem('i-arroz', 'arroz')];

      const findings = validatePlan({ plan: plan([{ mealType: 'lunch', options: [option('o-1', items)] }]), conditions: [], rules: [], catalog: CATALOG });

      expect(findings).toEqual([]);
    });

    it('cada opción se evalúa por separado y el mensaje la numera dentro de su comida', () => {
      const findings = validatePlan({
        plan: plan([
          {
            mealType: 'afternoon_snack',
            options: [option('o-2', [foodItem('i-pan', 'pan')], 20), option('o-1', [foodItem('i-leche', 'leche'), foodItem('i-pan2', 'pan')], 10)],
          },
        ]),
        conditions: [],
        rules: [],
        catalog: CATALOG,
      });

      expect(findings.map(({ optionId, message }) => [optionId, message])).toEqual([['o-2', 'Opción 2 de la merienda: falta proteína']]);
    });
  });

  describe('receta fuera de su tipo de comida (R-06)', () => {
    it('advierte sobre una receta en una comida que no figura entre las suyas', () => {
      const findings = validatePlan({
        plan: plan([{ mealType: 'breakfast', options: [option('o-1', [recipeItem('i-ensalada', 'ensalada'), foodItem('i-pan', 'pan')])] }]),
        conditions: [],
        rules: [],
        catalog: CATALOG,
      });

      expect(findings.filter(({ type }) => type !== 'composition')).toEqual([
        {
          type: 'meal_type_mismatch',
          severity: 'warning',
          optionId: null,
          optionItemId: 'i-ensalada',
          patientConditionId: null,
          message: 'Receta Ensalada de pollo: no está indicada para el desayuno (se indica para almuerzo y cena)',
        },
      ]);
    });

    it('no advierte sobre una receta en uno de sus tipos de comida, ni sobre alimentos o grupos', () => {
      const findings = validatePlan({
        plan: plan([
          { mealType: 'dinner', options: [option('o-1', [recipeItem('i-ensalada', 'ensalada'), foodItem('i-arroz', 'arroz')])] },
          { mealType: 'breakfast', options: [option('o-2', [foodItem('i-pollo', 'pollo'), groupItem('i-lacteo', 'lacteos', 'Lácteos')])] },
        ]),
        conditions: [],
        rules: [],
        catalog: CATALOG,
      });

      expect(findings.filter(({ type }) => type === 'meal_type_mismatch')).toEqual([]);
    });

    it('una receta alcanzada por una condición y fuera de su comida da los dos hallazgos, la condición primero', () => {
      const conditions = [{ id: 'c-1', type: 'allergy', foodId: 'tomate', foodGroupId: null, food: { name: 'Tomate' }, foodGroup: null }];
      const findings = validatePlan({
        plan: plan([{ mealType: 'afternoon_snack', options: [option('o-1', [recipeItem('i-ensalada', 'ensalada')])] }]),
        conditions,
        rules: [],
        catalog: CATALOG,
      });

      expect(findings.filter(({ optionItemId }) => optionItemId === 'i-ensalada').map(({ type, severity }) => [type, severity])).toEqual([
        ['direct_condition', 'blocking'],
        ['meal_type_mismatch', 'warning'],
      ]);
    });
  });

  describe('condición directa dentro del plan', () => {
    const allergyToRicota = { id: 'c-1', type: 'allergy', foodId: 'ricota', foodGroupId: null, food: { name: 'Ricota casera' }, foodGroup: null };
    const preferenceForMilk = { id: 'c-2', type: 'preference', foodId: 'leche', foodGroupId: null, food: { name: 'Leche' }, foodGroup: null };

    it('bloquea un alimento privado restringido, sin optionId (finding_origin_chk)', () => {
      const items = [foodItem('i-ricota', 'ricota'), foodItem('i-pan', 'pan')];

      const findings = validatePlan({
        plan: plan([{ mealType: 'breakfast', options: [option('o-1', items)] }]),
        conditions: [allergyToRicota],
        rules: [],
        catalog: CATALOG,
      });

      expect(findings).toEqual([expect.objectContaining({ type: 'direct_condition', optionId: null, optionItemId: 'i-ricota', patientConditionId: 'c-1' })]);
    });

    it('una preferencia no genera hallazgos', () => {
      const items = [foodItem('i-leche', 'leche'), foodItem('i-pan', 'pan')];

      const findings = validatePlan({ plan: plan([{ mealType: 'breakfast', options: [option('o-1', items)] }]), conditions: [preferenceForMilk], rules: [], catalog: CATALOG });

      expect(findings).toEqual([]);
    });
  });

  describe('reglas por patología dentro del plan (T35)', () => {
    const diabetes = { id: 'c-9', type: 'pathology', pathologyId: 'diabetes', foodId: null, foodGroupId: null, pathology: { name: 'Diabetes' } };
    const allergyToBread = { id: 'c-1', type: 'allergy', foodId: 'pan', foodGroupId: null, food: { name: 'Pan' }, foodGroup: null };
    const breadModerated = { id: 'r-1', pathologyId: 'diabetes', foodId: 'pan', foodGroupId: null, severity: 'moderate', source: 'Fuente, p. 1' };
    const breakfast = () => plan([{ mealType: 'breakfast', options: [option('o-1', [foodItem('i-leche', 'leche'), foodItem('i-pan', 'pan')])] }]);

    it('una regla a moderar advierte sobre el ítem y la propuesta queda con advertencias', () => {
      const findings = validatePlan({ plan: breakfast(), conditions: [diabetes], rules: [breadModerated], catalog: CATALOG });

      expect(findings).toEqual([
        {
          type: 'pathology_rule',
          severity: 'warning',
          optionId: null,
          optionItemId: 'i-pan',
          patientConditionId: null,
          clinicalRuleId: 'r-1',
          message: 'Pan: a moderar por Diabetes (Fuente, p. 1)',
        },
      ]);
      expect(validationResult(findings)).toBe('warnings');
    });

    it('una alergia y una regla sobre el mismo alimento dan dos hallazgos', () => {
      const findings = validatePlan({ plan: breakfast(), conditions: [allergyToBread, diabetes], rules: [breadModerated], catalog: CATALOG });

      expect(findings.map(({ type, optionItemId }) => [type, optionItemId])).toEqual([
        ['direct_condition', 'i-pan'],
        ['pathology_rule', 'i-pan'],
      ]);
    });

    it('las reglas de una patología que el paciente no tiene no se evalúan', () => {
      expect(validatePlan({ plan: breakfast(), conditions: [], rules: [breadModerated], catalog: CATALOG })).toEqual([]);
    });
  });

  describe('variedad del plan (R-07 a R-09)', () => {
    const lunchOption = (id, protein, order) =>
      option(id, [foodItem(`${id}-verdura`, 'tomate'), foodItem(`${id}-proteina`, protein), foodItem(`${id}-hidrato`, 'arroz')], order);
    const threeOptions = (prefix) => [lunchOption(`${prefix}1`, 'pollo', 1), lunchOption(`${prefix}2`, 'yogur', 2), lunchOption(`${prefix}3`, 'ricota', 3)];
    const validate = (meals) => validateWholePlan({ plan: plan(meals), conditions: [], rules: [], catalog: CATALOG });

    it('un plan sin repeticiones y con tres opciones por comida no suma hallazgos', () => {
      expect(validate([{ id: 'almuerzo', mealType: 'lunch', options: threeOptions('a') }])).toEqual([]);
    });

    it('una comida que no está en el plan no avisa; una sin opciones, sí', () => {
      const findings = validate([
        { id: 'almuerzo', mealType: 'lunch', options: threeOptions('a') },
        { id: 'cena', mealType: 'dinner', options: [] },
      ]);

      expect(findings.map(({ type, mealId }) => [type, mealId])).toEqual([['few_options', 'cena']]);
    });

    it('avisa la repetición en el orden del plan, aunque las comidas y las opciones lleguen desordenadas', () => {
      const [first, second, third] = threeOptions('a');
      const findings = validate([
        { id: 'cena', mealType: 'dinner', options: [option('c2', [recipeItem('c2-receta', 'ensalada'), foodItem('c2-pan', 'pan')], 2), lunchOption('c1', 'pollo', 1)] },
        {
          id: 'almuerzo',
          mealType: 'lunch',
          options: [option('a4', [recipeItem('a4-receta', 'ensalada'), foodItem('a4-arroz', 'arroz')], 4), third, second, first],
        },
      ]);

      expect(findings.map(({ type, optionId, optionItemId, mealId, message }) => [type, optionItemId ?? optionId ?? mealId, message])).toEqual([
        ['identical_option', 'c1', 'Opción 1 de la cena: tiene los mismos ítems que la opción 1 del almuerzo'],
        ['repeated_recipe', 'c2-receta', 'Receta Ensalada de pollo: ya está en la opción 4 del almuerzo'],
        ['few_options', 'cena', 'Cena: tiene 2 opciones y se esperan al menos 3 para intercambiar'],
      ]);
      expect(validationResult(findings)).toBe('warnings');
    });

    it('validar dos veces el mismo plan da lo mismo: nada queda de una validación a la otra', () => {
      const meals = [{ id: 'almuerzo', mealType: 'lunch', options: threeOptions('a') }];
      expect(validate(meals)).toEqual(validate(meals));
    });
  });

  it('orden determinístico: comidas por tipo, opciones e ítems por posición, composición al final de la opción', () => {
    const lactoseIntolerance = { id: 'c-1', type: 'intolerance', foodId: null, foodGroupId: 'lacteos', food: null, foodGroup: { name: 'Lácteos' } };
    const diabetes = { id: 'c-2', type: 'pathology', pathologyId: 'diabetes', foodId: null, foodGroupId: null, pathology: { name: 'Diabetes' } };

    const findings = validateWholePlan({
      plan: plan([
        { id: 'cena', mealType: 'dinner', options: [option('o-cena', [foodItem('i-tomate', 'tomate')])] },
        {
          id: 'desayuno',
          mealType: 'breakfast',
          options: [
            {
              id: 'o-desayuno',
              order: 1,
              items: [
                { ...unrecognizedItem('i-x', 'mate cocido'), order: 2 },
                { ...foodItem('i-leche', 'leche'), order: 1 },
              ],
            },
          ],
        },
      ]),
      conditions: [lactoseIntolerance, diabetes],
      rules: [{ id: 'r-1', pathologyId: 'diabetes', foodId: 'leche', foodGroupId: null, severity: 'prohibited', source: 'Fuente, p. 1' }],
      catalog: CATALOG,
    });

    expect(findings.map(({ type, optionId, optionItemId, mealId }) => [type, optionId ?? optionItemId ?? mealId])).toEqual([
      ['direct_condition', 'i-leche'],
      ['pathology_rule', 'i-leche'],
      ['unrecognized_item', 'i-x'],
      ['composition', 'o-desayuno'],
      ['few_options', 'desayuno'],
      ['composition', 'o-cena'],
      ['few_options', 'cena'],
    ]);
  });

  it('cada hallazgo respeta finding_origin_chk', () => {
    const conditions = [
      { id: 'c-1', type: 'rejection', foodId: 'pollo', foodGroupId: null, food: { name: 'Pollo' }, foodGroup: null },
      { id: 'c-2', type: 'pathology', pathologyId: 'diabetes', foodId: null, foodGroupId: null, pathology: { name: 'Diabetes' } },
    ];
    const findings = validateWholePlan({
      plan: plan([
        { id: 'almuerzo', mealType: 'lunch', options: [option('o-1', [foodItem('i-pollo', 'pollo'), unrecognizedItem('i-x', 'fideos')])] },
        {
          id: 'cena',
          mealType: 'dinner',
          options: [option('o-3', [foodItem('i-pollo2', 'pollo'), unrecognizedItem('i-x2', 'fideos')], 1), option('o-4', [recipeItem('i-ensalada2', 'ensalada')], 2)],
        },
        { id: 'desayuno', mealType: 'breakfast', options: [option('o-2', [recipeItem('i-ensalada', 'ensalada'), foodItem('i-pan', 'pan')])] },
      ]),
      conditions,
      rules: [{ id: 'r-1', pathologyId: 'diabetes', foodId: null, foodGroupId: 'carnes', severity: 'prohibited', source: 'Fuente, p. 1' }],
      catalog: CATALOG,
    });

    // Solo el hallazgo de patología lleva la regla, y solo el de pocas opciones, la comida.
    const SHAPES = {
      direct_condition: { optionId: null, optionItemId: expect.any(String), patientConditionId: expect.any(String) },
      pathology_rule: { optionId: null, optionItemId: expect.any(String), patientConditionId: null, clinicalRuleId: expect.any(String) },
      unrecognized_item: { optionId: null, optionItemId: expect.any(String), patientConditionId: null },
      meal_type_mismatch: { optionId: null, optionItemId: expect.any(String), patientConditionId: null },
      composition: { optionId: expect.any(String), optionItemId: null, patientConditionId: null },
      repeated_recipe: { optionId: null, optionItemId: expect.any(String), patientConditionId: null },
      identical_option: { optionId: expect.any(String), optionItemId: null, patientConditionId: null },
      few_options: { mealId: expect.any(String), optionId: null, optionItemId: null, patientConditionId: null },
    };
    expect([...new Set(findings.map(({ type }) => type))].sort()).toEqual([
      'composition',
      'direct_condition',
      'few_options',
      'identical_option',
      'meal_type_mismatch',
      'pathology_rule',
      'repeated_recipe',
      'unrecognized_item',
    ]);
    for (const finding of findings) {
      expect(finding).toMatchObject(SHAPES[finding.type]);
      if (finding.type !== 'pathology_rule') expect(finding).not.toHaveProperty('clinicalRuleId');
      if (finding.type !== 'few_options') expect(finding).not.toHaveProperty('mealId');
    }
  });

  it('un plan sin comidas no tiene hallazgos', () => {
    expect(validatePlan({ plan: plan([]), conditions: [], rules: [], catalog: CATALOG })).toEqual([]);
  });
});

describe('validationResult (RF-41)', () => {
  it('sin hallazgos, solo advertencias o con algún bloqueo', () => {
    expect(validationResult([])).toBe('no_findings');
    expect(validationResult([{ severity: 'warning' }])).toBe('warnings');
    expect(validationResult([{ severity: 'warning' }, { severity: 'blocking' }])).toBe('blocking');
  });
});
