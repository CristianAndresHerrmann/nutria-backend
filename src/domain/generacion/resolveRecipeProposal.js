// Traduce la receta propuesta por nutria-ia (códigos cortos) a los campos de una receta
// del catálogo (T69, DA-70), con los alimentos como en la API de recetas. Función pura.
//
// Devuelve null si no se puede usar: un código que no se envió, un alimento o un tipo de
// comida repetido, o un método que el paciente no puede usar. El servicio de IA ya
// rechaza esas salidas; acá se repite, porque un ingrediente no se puede guardar como
// texto y descartarlo cambiaría la receta sin avisar.
function resolveRecipeProposal(proposal, codes, cookingMethods) {
  const foods = proposal.ingredients.map(({ code }) => codes.get(code));
  const usable =
    foods.every(Boolean) &&
    new Set(foods).size === foods.length &&
    new Set(proposal.meal_types).size === proposal.meal_types.length &&
    cookingMethods.includes(proposal.cooking_method);
  if (!usable) return null;

  return {
    name: proposal.name,
    preparation: proposal.preparation,
    cookingMethod: proposal.cooking_method,
    timeMinutes: proposal.time_minutes,
    mealTypes: [...proposal.meal_types],
    ingredients: proposal.ingredients.map(({ quantity_description: quantityDescription }, index) => ({
      quantityDescription,
      food: { id: foods[index].id, name: foods[index].name, active: foods[index].active },
    })),
  };
}

module.exports = { resolveRecipeProposal };
