const { descendantIds } = require('../../utils/foodGroupTree');
const { ruleScopes, scopeCoversFood } = require('../../utils/recipeConditionFilter');
const { MEAL_COMPOSITION } = require('../reglas/mealComposition');
const { APPLIES, GAPA_OPTIONAL, compileComponents } = require('../pautas/componentes');

// Orden de las recetas candidatas según lo que necesita el paciente (T51, DA-60).
// La IA elige en buena parte por la posición en la lista: con orden alfabético
// ganaban siempre las primeras del alfabeto, y con el orden inverso, las últimas
// (docs/decisiones/catalogo-alineado-con-las-pautas.md, repo raíz). Así, la
// posición pasa a decir cuánto le sirve la receta a este paciente. No saca ni
// agrega recetas, no es una regla (no genera hallazgos) y la IA sigue eligiendo.
//
// Las recetas se agrupan por comida: primero las de desayuno, después las de
// almuerzo, merienda y cena, según su primer tipo de comida. Dentro de cada
// grupo van por tres niveles, en este orden:
// 1. Las pautas de las patologías y del objetivo del paciente (CM-07, CM-08), y
//    las reglas que moderan algo de la receta: resta 1, porque el motor la va a
//    advertir (DA-36).
// 2. Sus preferencias: condiciones de tipo preference sobre un alimento o un grupo.
// 3. Las pautas generales (GEN) y la composición esperada de la comida (DA-29).
// Cada pauta suma 1 si la receta aporta lo que la pauta prefiere, y resta 1 si
// aporta lo que la pauta pide limitar. A igual puntaje decide el azar, para que
// no gane siempre la misma receta; sin azar, el nombre.

const MEAL_ORDER = ['breakfast', 'lunch', 'afternoon_snack', 'dinner'];
const LIGHT_MEALS = ['breakfast', 'afternoon_snack'];

// Cada pauta: [id, (receta) => 1, 0 o -1]. r.has(key): algún ingrediente es del
// componente; r.hasOther(key, preferred): alguno es del componente y no del
// preferido (por ejemplo, una carne roja que no es corte magro).
const point = (value) => (value ? 1 : 0);
const penalty = (value) => (value ? -1 : 0);
const mainPlate = (r, keys) => point(r.main && keys.every((key) => r.has(key)));

const BY_SOURCE = {
  DM2: [
    ['PA-DM2-01', (r) => mainPlate(r, ['vegetable', 'plate_protein', 'complex_carb'])],
    ['PA-DM2-03', (r) => point(r.light && r.categories.has('carbohydrate') && r.categories.has('protein'))],
    ['PA-DM2-04 · integrales', (r) => point(r.has('whole_grain'))],
    ['PA-DM2-04 · legumbres', (r) => point(r.has('legumes'))],
    ['PA-DM2-05 · pescado graso', (r) => point(r.has('oily_fish'))],
    ['PA-DM2-05 · aceite de oliva', (r) => point(r.has('olive_oil'))],
    ['PA-DM2-06', (r) => penalty(r.hasOther('sugars', 'sweetener'))],
  ],
  HTA: [['PA-HTA-02', (r) => point(r.has('salt_substitutes'))]],
  CEL: [['PA-CEL-02', (r) => point(r.has('gluten_free_carb'))]],
  OBE: [
    ['PA-OBE-01 · integrales', (r) => point(r.has('whole_grain'))],
    ['PA-OBE-02', (r) => penalty(r.hasOther('red_meat', 'lean_cut'))],
    ['PA-OBE-05', (r) => mainPlate(r, ['vegetable', 'plate_protein', 'complex_carb', 'fresh_fruit'])],
    ['PA-OBE-06', (r) => point(r.light && ['dairy', 'fresh_fruit', 'cereals'].every((key) => r.has(key)))],
    ['PA-OBE-07', (r) => penalty(r.has('optional_foods'))],
  ],
  GEN: [
    ['PA-GEN-03', (r) => point(r.main && r.has('vegetable'))],
    ['PA-GEN-04', (r) => point(r.has('fresh_fruit'))],
    ['PA-GEN-05', (r) => point(r.has('low_fat_dairy'))],
    ['PA-GEN-06 · pescado', (r) => point(r.has('fish'))],
    ['PA-GEN-06 · huevo', (r) => point(r.has('eggs'))],
    ['PA-GEN-07 · legumbres', (r) => point(r.has('legumes'))],
    ['PA-GEN-07 · integrales', (r) => point(r.has('whole_grain'))],
    ['PA-GEN-08', (r) => point(r.has('oils') || r.has('nuts_seeds'))],
    ['PA-GEN-12', (r) => penalty(r.hasOther('fats', 'healthy_fat'))],
    ['PA-GEN-13', (r) => penalty(r.hasOther('red_meat', 'lean_cut'))],
    ['PA-GEN-14', (r) => penalty(r.foods.some((food) => r.is(food, 'cheeses') && !r.is(food, 'soft_cheese') && !r.is(food, 'cheese_not_determined')))],
    ['PA-GEN-15', (r) => penalty(Object.values(GAPA_OPTIONAL).some((key) => r.has(key)))],
    ['PA-GEN-16', (r) => penalty(r.has('sodium_sources'))],
    ['DA-29 composición', (r) => point(r.mealTypes.some((mealType) => (MEAL_COMPOSITION[mealType] ?? []).every((category) => r.categories.has(category))))],
  ],
};

// groups: la jerarquía completa ({ id, name, parentId }), no solo los grupos que
// se ofrecen. foods: los del catálogo permitido, con sus categorías.
// conditions: las del paciente (patientCondition.repository). moderatedRules: las
// reglas de sus patologías que moderan. goal y goalCategories: su objetivo (CM-08).
function createRecipeScorer({ foods, groups, conditions, moderatedRules = [], goal = null, goalCategories = [] }) {
  const categoriesOf = (food) => (food.categories ?? []).map(({ category }) => category);
  const { foodIs } = compileComponents(groups, categoriesOf);
  const foodById = new Map(foods.map((food) => [food.id, food]));

  const pathologies = conditions.filter(({ type }) => type === 'pathology').map(({ pathology }) => pathology?.name);
  const patient = { pathologies, goal, goalCategories };
  const specificSources = ['DM2', 'HTA', 'CEL', 'OBE'].filter((source) => APPLIES[source](patient));
  const preferences = conditions
    .filter(({ type }) => type === 'preference')
    .map(({ foodId, foodGroupId }) => ({ foodId, groupIds: new Set(foodGroupId ? descendantIds(groups, foodGroupId) : []) }));

  const moderated = ruleScopes(moderatedRules, groups);
  const total = (guidelines, r) => guidelines.reduce((sum, [, score]) => sum + score(r), 0);

  // { specific, preferred, general } de la receta.
  return function scoreRecipe(recipe) {
    const recipeFoods = recipe.ingredients.map(({ food }) => foodById.get(food.id) ?? food);
    const r = {
      foods: recipeFoods,
      mealTypes: recipe.mealTypes,
      light: recipe.mealTypes.some((mealType) => LIGHT_MEALS.includes(mealType)),
      main: recipe.mealTypes.some((mealType) => !LIGHT_MEALS.includes(mealType)),
      categories: new Set(recipeFoods.flatMap(categoriesOf)),
      is: foodIs,
      has: (key) => recipeFoods.some((food) => foodIs(food, key)),
      hasOther: (key, preferred) => recipeFoods.some((food) => foodIs(food, key) && !foodIs(food, preferred)),
    };
    return {
      specific:
        specificSources.reduce((sum, source) => sum + total(BY_SOURCE[source], r), 0) +
        penalty(recipeFoods.some((food) => moderated.some((scope) => scopeCoversFood(scope, food)))),
      preferred: preferences.filter(({ foodId, groupIds }) =>
        recipeFoods.some((food) => food.id === foodId || groupIds.has(food.foodGroupId)),
      ).length,
      general: total(BY_SOURCE.GEN, r),
    };
  };
}

// Las recetas en el orden en que se ofrecen. random: el desempate (Math.random en
// la generación); sin él, a igual puntaje queda el orden por nombre.
function prioritizeRecipes(recipes, { random = () => 0, ...patientCatalog }) {
  const scoreRecipe = createRecipeScorer(patientCatalog);
  const block = (recipe) => Math.min(...recipe.mealTypes.map((mealType) => MEAL_ORDER.indexOf(mealType)));
  const ranked = [...recipes]
    .sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id.localeCompare(b.id))
    .map((recipe) => ({ recipe, block: block(recipe), score: scoreRecipe(recipe), tie: random() }));
  ranked.sort(
    (a, b) =>
      a.block - b.block ||
      b.score.specific - a.score.specific ||
      b.score.preferred - a.score.preferred ||
      b.score.general - a.score.general ||
      a.tie - b.tie,
  );
  return ranked.map(({ recipe }) => recipe);
}

module.exports = { prioritizeRecipes, createRecipeScorer };
