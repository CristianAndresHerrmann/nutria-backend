const { OptionItemType } = require('@prisma/client');
const { conditionScopes } = require('../../utils/recipeConditionFilter');
const { indexCatalog } = require('./catalogIndex');
const { directConditionFindings } = require('./directCondition');
const { pathologyRuleFindings, pathologyRuleScopes } = require('./pathologyRule');
const { recipeMealTypeFinding } = require('./recipeMealType');

// Una receta que todavía no se guardó, contra las mismas reglas que un ítem de receta
// del plan (T69, DA-70): condiciones directas, reglas por patología y tipo de comida.
// Función pura. La composición esperada no se evalúa: es de la opción completa.
//
// recipe: { name, mealTypes, ingredients: [{ foodId }] }, con alimentos del catálogo.
// Los hallazgos salen con type, severity y message: no hay ítem ni opción a la que
// referirlos.
const DRAFT_ID = 'propuesta';

function validateRecipe({ recipe, mealType, conditions, rules, catalog }) {
  const foods = indexCatalog({ ...catalog, recipes: [] });
  const draft = {
    id: DRAFT_ID,
    name: recipe.name,
    mealTypes: recipe.mealTypes.map((value) => ({ mealType: value })),
    ingredients: recipe.ingredients.map(({ foodId }) => ({ food: foods.food(foodId) })),
  };
  const index = indexCatalog({ ...catalog, recipes: [draft] });
  const item = { id: DRAFT_ID, type: OptionItemType.recipe, recipeId: DRAFT_ID };

  return [
    ...directConditionFindings(item, conditionScopes(conditions, catalog.groups), index),
    ...pathologyRuleFindings(item, pathologyRuleScopes(rules, conditions, catalog.groups), index),
    recipeMealTypeFinding(item, mealType, index),
  ]
    .filter(Boolean)
    .map(({ type, severity, message }) => ({ type, severity, message }));
}

module.exports = { validateRecipe };
