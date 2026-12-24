const { z } = require('zod');
const { MealType } = require('@prisma/client');
const { recipeFields } = require('./recipe.schema');

// POST /patients/:id/plans/:planId/recipes/generate (T69): la comida para la que se pide.
const generateRecipeSchema = z.strictObject({
  mealType: z.enum(Object.values(MealType), 'El tipo de comida no es válido'),
});

// POST /patients/:id/plans/:planId/recipes: la receta como la dejó el profesional, con
// los mismos campos que el alta de una receta, y la generación de la que salió. Por
// defecto no queda en el catálogo.
const addGeneratedRecipeSchema = z.strictObject({
  ...recipeFields,
  generationId: z.guid('La propuesta no es válida'),
  saveToCatalog: z.boolean('Debe ser verdadero o falso').default(false),
});

module.exports = { generateRecipeSchema, addGeneratedRecipeSchema };
