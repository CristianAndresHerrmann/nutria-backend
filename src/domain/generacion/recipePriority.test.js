const { prioritizeRecipes, createRecipeScorer } = require('./recipePriority');

// Un catálogo chico con los nombres de grupos y alimentos que usan las pautas.
const group = (name, parentId = null) => ({ id: name, name, parentId });
const GROUPS = [
  group('Lácteos'),
  group('Leches y yogures', 'Lácteos'),
  group('Cereales y derivados'),
  group('Panificados y harinas', 'Cereales y derivados'),
  group('Verduras'),
  group('Verduras de hoja', 'Verduras'),
  group('Tubérculos y choclo', 'Verduras'),
  group('Frutas'),
  group('Frutas frescas', 'Frutas'),
  group('Pescados'),
  group('Huevos'),
  group('Grasas y aceites'),
  group('Aceites', 'Grasas y aceites'),
  group('Grasas sólidas y cremas', 'Grasas y aceites'),
  group('Sal, especias y hierbas'),
];
const food = (name, foodGroupId, categories = []) => ({
  id: name,
  name,
  foodGroupId,
  active: true,
  categories: categories.map((category) => ({ category })),
});
const FOODS = [
  food('Leche', 'Leches y yogures', ['protein']),
  food('Leche descremada', 'Leches y yogures', ['protein']),
  food('Pan francés', 'Panificados y harinas', ['carbohydrate']),
  food('Pan integral', 'Panificados y harinas', ['carbohydrate', 'fiber']),
  food('Lechuga', 'Verduras de hoja', ['vegetable']),
  food('Papa', 'Tubérculos y choclo', ['carbohydrate']),
  food('Banana', 'Frutas frescas', ['fiber']),
  food('Merluza', 'Pescados', ['protein']),
  food('Caballa', 'Pescados', ['protein', 'healthy_fat']),
  food('Huevo', 'Huevos', ['protein']),
  food('Aceite de oliva', 'Aceites', ['healthy_fat']),
  food('Manteca', 'Grasas sólidas y cremas', ['complementary']),
  food('Orégano', 'Sal, especias y hierbas', ['complementary']),
];
const LIGHT = ['breakfast', 'afternoon_snack'];
const MAIN = ['lunch', 'dinner'];
const recipe = (name, mealTypes, ingredients) => ({ id: name, name, mealTypes, ingredients: ingredients.map((id) => ({ food: { id } })) });

const pathology = (name) => ({ type: 'pathology', pathology: { name }, foodId: null, foodGroupId: null });
const order = (recipes, patient = {}) =>
  prioritizeRecipes(recipes, { foods: FOODS, groups: GROUPS, conditions: [], ...patient }).map(({ name }) => name);

describe('recipePriority — orden de las recetas candidatas según el paciente (T51, DA-60)', () => {
  it('agrupa por comida: primero las de desayuno, aunque una de almuerzo puntúe más', () => {
    const recipes = [
      recipe('Merluza con ensalada y papa', MAIN, ['Merluza', 'Lechuga', 'Papa', 'Aceite de oliva']),
      recipe('Pan francés con manteca', LIGHT, ['Pan francés', 'Manteca']),
    ];
    expect(order(recipes)).toEqual(['Pan francés con manteca', 'Merluza con ensalada y papa']);
  });

  it('en las pautas generales, prefiere lo que la GAPA prefiere y baja lo que pide limitar', () => {
    const score = createRecipeScorer({ foods: FOODS, groups: GROUPS, conditions: [] });
    // Descremado (GEN-05), integral (GEN-07), fruta (GEN-04) y la composición del desayuno.
    expect(score(recipe('Leche descremada con pan integral y banana', LIGHT, ['Leche descremada', 'Pan integral', 'Banana']))).toEqual({
      specific: 0,
      preferred: 0,
      general: 4,
    });
    // La composición suma, y la manteca resta: grasa sólida (GEN-12) y consumo opcional (GEN-15).
    expect(score(recipe('Leche con pan francés y manteca', LIGHT, ['Leche', 'Pan francés', 'Manteca'])).general).toBe(-1);
  });

  it('las pautas de la patología del paciente van antes que las generales', () => {
    const recipes = [
      recipe('Merluza con ensalada, papa y aceite', MAIN, ['Merluza', 'Lechuga', 'Papa', 'Aceite de oliva', 'Banana']),
      recipe('Caballa con papa', MAIN, ['Caballa', 'Papa']),
    ];
    // Sin patología gana la merluza, por las generales (verdura, fruta, aceite).
    expect(order(recipes)).toEqual(['Merluza con ensalada, papa y aceite', 'Caballa con papa']);
    // En diabetes también: plato completo y aceite de oliva (2) frente a pescado graso (1).
    expect(order(recipes, { conditions: [pathology('Diabetes')] })[0]).toBe('Merluza con ensalada, papa y aceite');
    // En hipertensión cuenta el reemplazo de la sal.
    const withOregano = recipe('Caballa al orégano con papa', MAIN, ['Caballa', 'Papa', 'Orégano']);
    expect(order([...recipes, withOregano], { conditions: [pathology('Hipertensión')] })[0]).toBe('Caballa al orégano con papa');
  });

  it('baja la receta con algo que una regla de su patología modera: el motor la va a advertir', () => {
    const recipes = [recipe('Huevo con pan francés', LIGHT, ['Huevo', 'Pan francés']), recipe('Pan francés con banana', LIGHT, ['Pan francés', 'Banana'])];
    const moderatesEggs = { foodId: null, foodGroupId: 'Huevos' };
    expect(order(recipes)[0]).toBe('Huevo con pan francés');
    expect(order(recipes, { moderatedRules: [moderatesEggs] })[0]).toBe('Pan francés con banana');
  });

  it('las preferencias del paciente van después de sus pautas y antes que las generales', () => {
    const recipes = [
      recipe('Leche descremada con pan integral y banana', LIGHT, ['Leche descremada', 'Pan integral', 'Banana']),
      recipe('Huevo con pan francés', LIGHT, ['Huevo', 'Pan francés']),
    ];
    const prefersEgg = { type: 'preference', foodId: 'Huevo', foodGroupId: null };
    expect(order(recipes)).toEqual(['Leche descremada con pan integral y banana', 'Huevo con pan francés']);
    expect(order(recipes, { conditions: [prefersEgg] })).toEqual(['Huevo con pan francés', 'Leche descremada con pan integral y banana']);
    // Una preferencia por un grupo alcanza a sus subgrupos.
    const prefersEggs = { type: 'preference', foodId: null, foodGroupId: 'Huevos' };
    expect(order(recipes, { conditions: [prefersEggs] })[0]).toBe('Huevo con pan francés');
  });

  it('a igual puntaje decide el azar; sin azar, el nombre', () => {
    const recipes = [recipe('B', LIGHT, ['Huevo']), recipe('A', LIGHT, ['Huevo']), recipe('C', LIGHT, ['Huevo'])];
    expect(order(recipes)).toEqual(['A', 'B', 'C']);
    const draws = [0.9, 0.1, 0.5];
    expect(order(recipes, { random: () => draws.shift() })).toEqual(['B', 'C', 'A']);
  });

  it('reconoce los componentes en un alimento propio por la regla, sin estar en ninguna lista', () => {
    const own = food('Pan de centeno integral', 'Panificados y harinas', ['carbohydrate', 'fiber']);
    const score = createRecipeScorer({ foods: [...FOODS, own], groups: GROUPS, conditions: [] });
    const plain = score(recipe('Leche con pan francés', LIGHT, ['Leche', 'Pan francés']));
    const whole = score(recipe('Leche con pan de centeno', LIGHT, ['Leche', 'Pan de centeno integral']));
    expect(whole.general - plain.general).toBe(1);
  });
});
