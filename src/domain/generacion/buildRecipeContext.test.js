const { buildRecipeContext, allowedCookingMethods, PLAN_RECIPES_LIMIT } = require('./buildRecipeContext');

// Datos ficticios. Cada dato que no tiene que viajar es único y fácil de buscar.
const PATIENT = {
  id: 'uuid-paciente',
  firstName: 'NombreFicticioZeta',
  lastName: 'ApellidoFicticioOmega',
  guardianName: 'ResponsableFicticioNombre',
  birthDate: new Date('1990-04-17T00:00:00.000Z'),
  email: 'paciente.ficticio@example.com',
  medication: 'MedicacionFicticiaReservada',
  goal: 'ObjetivoFicticioPersonal',
  goalCategories: ['improve_habits'],
  occupation: 'OcupacionFicticia',
  cooks: true,
  likesCooking: null,
  hasOven: false,
  hasStovetop: true,
  hasMicrowave: null,
  cookingMinutesPerDay: 30,
  mealsOutsideHome: 'Almuerza con nombreficticiozeta, tel. 342 555-0101',
  outsideEquipment: 'Microondas',
};

const CONDITIONS = [
  { id: 'uuid-condicion', type: 'pathology', pathology: { name: 'Celiaquía' }, observations: 'ObservacionReservada' },
];

const FOODS = [
  { id: 'uuid-zapallito', name: 'Zapallito', foodGroupId: 'uuid-grupo', active: true, categories: [{ category: 'vegetable' }] },
  { id: 'uuid-arroz', name: 'Arroz', foodGroupId: 'uuid-grupo', active: true, categories: [{ category: 'carbohydrate' }] },
];

const recipeItem = (name) => ({ type: 'recipe', recipe: { id: 'uuid-receta', name } });
const planWith = (items) => ({
  id: 'uuid-plan',
  introduction: 'IntroduccionReservada',
  meals: [{ mealType: 'lunch', instructions: 'InstruccionReservada', options: [{ description: 'DescripcionReservada', items }] }],
});

function build(overrides = {}) {
  return buildRecipeContext({
    patient: PATIENT,
    conditions: CONDITIONS,
    foods: FOODS,
    mealType: 'lunch',
    plan: planWith([]),
    ...overrides,
  });
}

describe('buildRecipeContext', () => {
  it('envía exactamente los campos del contrato, con los alimentos como códigos', () => {
    const { context, codes } = build({
      plan: planWith([recipeItem('Tarta de verduras'), { type: 'food', foodName: 'AlimentoDelPlan' }, recipeItem('Tarta de verduras')]),
    });

    expect(context).toEqual({
      meal_type: 'lunch',
      goal_categories: ['improve_habits'],
      conditions: [{ type: 'pathology', name: 'Celiaquía' }],
      cooking: { cooks: true, has_oven: false, has_stovetop: true, minutes_per_day: 30 },
      outside_home: { meals_outside_home: 'Almuerza con [dato omitido], tel. [dato omitido]', outside_equipment: 'Microondas' },
      cooking_methods: ['stovetop', 'microwave', 'no_cooking'],
      plan_recipes: ['Tarta de verduras'],
      foods: [
        { code: 'A1', name: 'Arroz', categories: ['carbohydrate'] },
        { code: 'A2', name: 'Zapallito', categories: ['vegetable'] },
      ],
    });
    expect(codes.get('A2').id).toBe('uuid-zapallito');
  });

  it('no lleva datos identificatorios, textos del plan ni ids, tampoco en el nombre de una receta', () => {
    const { context } = build({ plan: planWith([recipeItem('Guiso para Nombreficticiozeta y ResponsableFicticioNombre')]) });

    expect(context.plan_recipes).toEqual(['Guiso para [dato omitido] y [dato omitido]']);
    expect(JSON.stringify(context)).not.toMatch(/FicticioZeta|Omega|ResponsableFicticio|1990|example\.com|Reservad|Personal|Ocupacion|uuid-|555/i);
  });

  it('acota los nombres de recetas a los topes del contrato', () => {
    const items = Array.from({ length: PLAN_RECIPES_LIMIT + 5 }, (_, index) => recipeItem(`${index} ${'x'.repeat(200)}`));

    const { context } = build({ plan: planWith(items) });

    expect(context.plan_recipes).toHaveLength(PLAN_RECIPES_LIMIT);
    expect(context.plan_recipes[0]).toHaveLength(120);
  });
});

describe('allowedCookingMethods', () => {
  it.each([
    ['no cocina', { cooks: false, hasOven: true }, ['no_cooking']],
    ['sin datos: no filtra', { cooks: null, hasOven: null }, ['oven', 'stovetop', 'microwave', 'no_cooking']],
    ['sin horno ni hornalla', { cooks: true, hasOven: false, hasStovetop: false }, ['microwave', 'no_cooking']],
  ])('%s', (_label, patient, expected) => {
    expect([...allowedCookingMethods(patient)].sort()).toEqual([...expected].sort());
  });
});
