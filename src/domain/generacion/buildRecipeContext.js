const { CookingMethod } = require('@prisma/client');
const { categoriesOf } = require('../reglas/catalogIndex');
const { fitsEquipment } = require('../../utils/recipeConditionFilter');
const {
  NAME_MAX_LENGTH,
  clip,
  withCodes,
  textFilter,
  conditionsContext,
  cookingContext,
  outsideHomeContext,
} = require('./contextParts');

// Contexto mínimo y anonimizado para generar una receta (T69, RF-39; DA-70). Función
// pura, por lista blanca como el del plan (buildContext.js). Del paciente viajan las
// condiciones (tipo y nombre), la cocina, las comidas fuera de casa y las categorías del
// objetivo. Del plan, la comida pedida y los nombres de las recetas del último borrador
// guardado, para no repetirlas: ni sus textos ni el resto de sus ítems.

// Tope de plan_recipes en el contrato.
const PLAN_RECIPES_LIMIT = 100;

// Los métodos que el paciente puede usar: sin cocción si no cocina (RF-38), y si no,
// los que admite su equipamiento (T62). El mismo criterio que filtra las recetas
// candidatas de un plan (allowedCatalog).
function allowedCookingMethods(patient) {
  if (patient.cooks === false) return [CookingMethod.no_cooking];
  return Object.values(CookingMethod).filter((cookingMethod) => fitsEquipment({ cookingMethod }, patient));
}

// Los nombres de las recetas del borrador, sin repetir. Los escribe el profesional,
// así que pasan por el mismo filtro que los textos libres.
function planRecipeNames(plan, patient) {
  const name = textFilter(patient, NAME_MAX_LENGTH);
  const names = plan.meals
    .flatMap((meal) => meal.options.flatMap((option) => option.items))
    .map((item) => name(item.recipe?.name))
    .filter(Boolean);
  return [...new Set(names)].slice(0, PLAN_RECIPES_LIMIT);
}

// foods: los permitidos para el paciente (allowedCatalog). codes traduce cada código a
// su alimento al resolver la propuesta, y queda solo en memoria.
function buildRecipeContext({ patient, conditions, foods, mealType, plan }) {
  const codes = withCodes('A', foods);
  const text = textFilter(patient);

  const context = {
    meal_type: mealType,
    goal_categories: [...(patient.goalCategories ?? [])],
    conditions: conditionsContext(conditions),
    cooking: cookingContext(patient, text),
    outside_home: outsideHomeContext(patient, text),
    cooking_methods: allowedCookingMethods(patient),
    plan_recipes: planRecipeNames(plan, patient),
    foods: codes.map(([code, food]) => ({
      code,
      name: clip(food.name, NAME_MAX_LENGTH),
      categories: categoriesOf(food),
    })),
  };

  return { context, codes: new Map(codes) };
}

module.exports = { buildRecipeContext, allowedCookingMethods, PLAN_RECIPES_LIMIT };
