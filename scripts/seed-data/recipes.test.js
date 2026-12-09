const { CookingMethod, MealType } = require('@prisma/client');
const { FOODS } = require('./catalogs');
const { CLINICAL_RULES } = require('./clinical-rules');
const { COMMON_RECIPES } = require('./recipes');
const { PRIVATE_FOODS, PRIVATE_RECIPES, CONTROL_RECIPES, CONTROL_RECIPE_NAMES } = require('./private-recipes');
const { missingCategories } = require('../../src/domain/reglas/mealComposition');

// Los criterios de docs/recetas-basicas.md (repo raíz) que la base no controla.
// Que cada ingrediente sea común lo valida además el servicio al cargarlas.
const foodsByName = new Map(FOODS.map((food) => [food.name, food]));

// Solo hierbas y especias entre los alimentos sin aporte a la composición: ni sal,
// ni azúcar, dulces, caldo en cubo o salsa de soja (DA-32). Tampoco fiambres. Con
// alguno, una regla de patología excluiría la receta completa.
const SEASONINGS_GROUP = 'Sal, especias y hierbas';
const isAvoided = ({ name, group, categories }) =>
  group === 'Fiambres y embutidos' ||
  (categories.includes('complementary') && (group !== SEASONINGS_GROUP || name.startsWith('Sal')));

describe('datos del seed — recetas básicas comunes (T30)', () => {
  it('no repite nombres de receta, sin distinguir mayúsculas', () => {
    const names = COMMON_RECIPES.map(({ name }) => name.toLocaleLowerCase('es'));
    expect(new Set(names).size).toBe(names.length);
  });

  it('usa solo alimentos del catálogo común, por su nombre exacto (DA-23)', () => {
    for (const { name, ingredients } of COMMON_RECIPES) {
      const missing = ingredients.filter(({ food }) => !foodsByName.has(food)).map(({ food }) => food);
      expect(missing, `"${name}" usa alimentos que no están en el catálogo`).toEqual([]);
    }
  });

  it('no repite un ingrediente dentro de una receta', () => {
    for (const { name, ingredients } of COMMON_RECIPES) {
      const foods = ingredients.map(({ food }) => food);
      expect(new Set(foods).size, `"${name}" repite un ingrediente`).toBe(foods.length);
    }
  });

  it('no lleva sal, azúcar, dulces, caldo, salsa de soja ni fiambres', () => {
    for (const { name, ingredients } of COMMON_RECIPES) {
      const avoided = ingredients.map(({ food }) => foodsByName.get(food)).filter(isAvoided).map((food) => food.name);
      expect(avoided, `"${name}" lleva alimentos evitados`).toEqual([]);
    }
  });

  it('tiene al menos 2 recetas por tipo de comida, y 2 sin cocción por tipo', () => {
    for (const mealType of Object.values(MealType)) {
      const forMeal = COMMON_RECIPES.filter(({ mealTypes }) => mealTypes.includes(mealType));
      expect(forMeal.length, mealType).toBeGreaterThanOrEqual(2);
      expect(forMeal.filter(({ cookingMethod }) => cookingMethod === CookingMethod.no_cooking).length, mealType).toBeGreaterThanOrEqual(2);
    }
  });

  it('usa valores válidos de cocción y tipo de comida, con tiempo y preparación', () => {
    for (const { name, cookingMethod, mealTypes, timeMinutes, preparation, ingredients } of COMMON_RECIPES) {
      expect(Object.values(CookingMethod), name).toContain(cookingMethod);
      expect(mealTypes.length, name).toBeGreaterThan(0);
      for (const mealType of mealTypes) expect(Object.values(MealType), name).toContain(mealType);
      expect(timeMinutes, name).toBeGreaterThan(0);
      expect(preparation, name).toBeTruthy();
      expect(ingredients.length, name).toBeGreaterThan(0);
    }
  });

  it('cubre la composición esperada de cada tipo de comida en que se ofrece (DA-29)', () => {
    for (const { name, ingredients, mealTypes } of COMMON_RECIPES) {
      const items = ingredients.map(({ food }) => ({ categories: foodsByName.get(food).categories }));
      for (const mealType of mealTypes) {
        expect(missingCategories(mealType, items), `"${name}" en ${mealType}`).toEqual([]);
      }
    }
  });
});

describe('datos del seed — recetas propias de nutricionista@ y de control', () => {
  const ALL_PRIVATE = [...PRIVATE_RECIPES, ...CONTROL_RECIPES];
  // Lo que ve la cuenta: el catálogo común y sus alimentos propios (T51).
  const visibleFoods = new Map([...foodsByName, ...PRIVATE_FOODS.map((food) => [food.name, food])]);

  it('sus alimentos propios no repiten un nombre del catálogo común', () => {
    expect(PRIVATE_FOODS.filter(({ name }) => foodsByName.has(name)).map(({ name }) => name)).toEqual([]);
  });

  it('no repite nombres entre ellas ni con las comunes, sin distinguir mayúsculas', () => {
    const names = [...COMMON_RECIPES, ...ALL_PRIVATE].map(({ name }) => name.toLocaleLowerCase('es'));
    expect(new Set(names).size).toBe(names.length);
  });

  it('usan alimentos del catálogo común o propios de la cuenta, por su nombre exacto y sin repetir', () => {
    for (const { name, ingredients } of ALL_PRIVATE) {
      const foods = ingredients.map(({ food }) => food);
      expect(foods.filter((food) => !visibleFoods.has(food)), name).toEqual([]);
      expect(new Set(foods).size, `"${name}" repite un ingrediente`).toBe(foods.length);
    }
  });

  it('usan valores válidos de cocción y tipo de comida, con tiempo y preparación', () => {
    for (const { name, cookingMethod, mealTypes, timeMinutes, preparation } of ALL_PRIVATE) {
      expect(Object.values(CookingMethod), name).toContain(cookingMethod);
      expect(mealTypes.length, name).toBeGreaterThan(0);
      for (const mealType of mealTypes) expect(Object.values(MealType), name).toContain(mealType);
      expect(timeMinutes, name).toBeGreaterThan(0);
      expect(preparation, name).toBeTruthy();
    }
  });

  it('cubren la composición esperada de cada tipo de comida en que se ofrecen (DA-29)', () => {
    for (const { name, ingredients, mealTypes } of ALL_PRIVATE) {
      const items = ingredients.map(({ food }) => ({ categories: visibleFoods.get(food).categories }));
      for (const mealType of mealTypes) {
        expect(missingCategories(mealType, items), `"${name}" en ${mealType}`).toEqual([]);
      }
    }
  });

  it('las propias no llevan sal, azúcar, dulces, caldo, salsa de soja ni fiambres', () => {
    for (const { name, ingredients } of PRIVATE_RECIPES) {
      const avoided = ingredients.map(({ food }) => visibleFoods.get(food)).filter(isAvoided).map((food) => food.name);
      expect(avoided, `"${name}" lleva alimentos evitados`).toEqual([]);
    }
  });

  it('cada receta de control lleva un alimento alcanzado por una regla de la matriz', () => {
    const ruleFoods = new Set(CLINICAL_RULES.map(({ food }) => food).filter(Boolean));
    const ruleGroups = new Set(CLINICAL_RULES.map(({ foodGroup }) => foodGroup).filter(Boolean));

    expect(CONTROL_RECIPE_NAMES).toEqual(CONTROL_RECIPES.map(({ name }) => name));
    for (const { name, ingredients } of CONTROL_RECIPES) {
      const reached = ingredients.filter(({ food }) => ruleFoods.has(food) || ruleGroups.has(foodsByName.get(food).group));
      expect(reached.length, name).toBeGreaterThan(0);
    }
  });
});

// PA-GEN-16 y PA-HTA-02: GAPA p. 26 pide reemplazar la sal por condimentos de todo tipo.
// Una receta de almuerzo o cena lleva una hierba o especia como ingrediente, así llega
// a cualquier paciente que la reciba como candidata (T51).
describe('datos del seed — condimentos en lugar de sal', () => {
  it('cada receta común o propia de almuerzo y cena lleva una hierba o especia, sin sal', () => {
    const isSpice = (food) => foodsByName.get(food)?.group === SEASONINGS_GROUP && !food.startsWith('Sal');
    for (const { name, ingredients, mealTypes } of [...COMMON_RECIPES, ...PRIVATE_RECIPES]) {
      if (!mealTypes.some((mealType) => mealType === 'lunch' || mealType === 'dinner')) continue;
      expect(ingredients.some(({ food }) => isSpice(food)), name).toBe(true);
    }
  });
});
