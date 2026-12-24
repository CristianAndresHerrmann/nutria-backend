const { FindingSeverity, FindingType, OptionItemType } = require('@prisma/client');
const { MEAL_LABELS, MEAL_NAMES } = require('./mealLabels');

// Variedad del plan (R-07 a R-09, T84; DA-72): avisa lo que le quita al paciente
// opciones para intercambiar (RF-34). Son advertencias, para la propuesta de la IA
// y para la edición manual: no es un riesgo clínico, y no impide aprobar.

// Alcanza para alternar durante la semana. Criterio V, pendiente de la entrevista
// (P-10). La plantilla de la IA (nutria-ia, plan_proposal_v17) pide el mismo
// número: si cambia uno, cambia el otro.
const MIN_OPTIONS_PER_MEAL = 3;

const locationOf = (mealType, position) => `la opción ${position} ${MEAL_LABELS[mealType]}`;

// Qué referencia un ítem. Dos ítems con la misma clave son el mismo ítem.
function itemKey(item) {
  switch (item.type) {
    case OptionItemType.food:
      return `food:${item.foodId}`;
    case OptionItemType.food_group:
      return `food_group:${item.foodGroupId}`;
    case OptionItemType.recipe:
      return `recipe:${item.recipeId}`;
    default:
      return `unrecognized:${item.originalText.trim().toLowerCase()}`;
  }
}

// Recuerda las recetas y las opciones ya vistas de un plan. validatePlan lo crea
// por cada validación y le pasa las opciones en el orden del plan: avisa la
// repetición, no la primera aparición.
function planVarietyTracker(catalog) {
  const recipes = new Map();
  const options = new Map();

  return {
    // R-07: la receta ya está en otra opción, de esta comida o de una anterior. Dos
    // veces en la misma opción no es una opción repetida.
    repeatedRecipeFinding(item, option, mealType, position) {
      if (item.type !== OptionItemType.recipe) return null;

      const first = recipes.get(item.recipeId);
      if (!first) {
        recipes.set(item.recipeId, { optionId: option.id, location: locationOf(mealType, position) });
        return null;
      }
      if (first.optionId === option.id) return null;
      return {
        type: FindingType.repeated_recipe,
        severity: FindingSeverity.warning,
        optionId: null,
        optionItemId: item.id,
        patientConditionId: null,
        message: `Receta ${catalog.recipe(item.recipeId).name}: ya está en ${first.location}`,
      };
    },

    // R-08: los mismos ítems que otra opción, sin importar el orden ni la
    // descripción. Una opción con recetas ya la avisa R-07, y una vacía no se compara.
    identicalOptionFinding(option, mealType, position) {
      if (option.items.length === 0 || option.items.some(({ type }) => type === OptionItemType.recipe)) return null;

      const key = JSON.stringify([...new Set(option.items.map(itemKey))].sort());
      const first = options.get(key);
      if (!first) {
        options.set(key, locationOf(mealType, position));
        return null;
      }
      return {
        type: FindingType.identical_option,
        severity: FindingSeverity.warning,
        optionId: option.id,
        optionItemId: null,
        patientConditionId: null,
        message: `Opción ${position} ${MEAL_LABELS[mealType]}: tiene los mismos ítems que ${first}`,
      };
    },
  };
}

// R-09: la comida tiene menos opciones que el mínimo. Una opción sin ítems no
// cuenta. Apunta a la comida, que puede no tener ninguna opción a la que apuntar.
function fewOptionsFinding(meal) {
  const count = meal.options.filter(({ items }) => items.length > 0).length;
  if (count >= MIN_OPTIONS_PER_MEAL) return null;

  const name = MEAL_NAMES[meal.mealType];
  const withItems = count < meal.options.length ? ' con ítems' : '';
  const current = count === 0 ? `no tiene opciones${withItems}` : `tiene ${count} ${count === 1 ? 'opción' : 'opciones'}${withItems}`;
  return {
    type: FindingType.few_options,
    severity: FindingSeverity.warning,
    mealId: meal.id,
    optionId: null,
    optionItemId: null,
    patientConditionId: null,
    message: `${name[0].toUpperCase()}${name.slice(1)}: ${current} y se esperan al menos ${MIN_OPTIONS_PER_MEAL} para intercambiar`,
  };
}

module.exports = { MIN_OPTIONS_PER_MEAL, planVarietyTracker, fewOptionsFinding };
