const { z } = require('zod');
const { MealType, FoodCategoryType, ConditionType, CookingMethod, GoalCategory } = require('@prisma/client');
const { planProposalResponseSchema, recipeProposalResponseSchema } = require('./iaProposal.schema');
const spec = require('./fixtures/ia.openapi.json');
const { CONTRACT_LIMITS } = require('../domain/generacion/allowedCatalog');
const { CONTEXT_TEXT_MAX_LENGTH } = require('../domain/generacion/buildContext');
const { PLAN_RECIPES_LIMIT } = require('../domain/generacion/buildRecipeContext');
const { NAME_MAX_LENGTH } = require('../domain/generacion/contextParts');

// Se compara la validación, sin anotaciones de documentación. OpenAPI usa oneOf
// para los ítems discriminados y Zod anyOf; sus tags const son excluyentes.
const ANNOTATIONS = new Set(['title', 'description', 'default', 'examples', 'discriminator', '$schema']);

function validationShape(schema, document) {
  if (schema === null || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map((value) => validationShape(value, document));
  if (schema.$ref) {
    const referenced = schema.$ref.slice(2).split('/').reduce((value, key) => value[key], document);
    return validationShape(referenced, document);
  }
  const result = {};
  for (const key of Object.keys(schema).sort()) {
    if (ANNOTATIONS.has(key)) continue;
    const value = schema[key];
    // Zod acota los enteros al rango seguro de JS; Pydantic no los acota.
    if ((key === 'minimum' || key === 'maximum') && Math.abs(value) === Number.MAX_SAFE_INTEGER) continue;
    if (key === 'properties') {
      result.properties = Object.fromEntries(Object.keys(value).sort().map((name) => [name, validationShape(value[name], document)]));
    } else if (key === 'anyOf' || key === 'oneOf') {
      result.union = value.map((branch) => validationShape(branch, document))
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    } else if (key === 'enum' || key === 'required') result[key] = [...value].sort();
    else result[key] = validationShape(value, document);
  }
  return result;
}

describe('contrato backend ↔ IA (OpenAPI versionado, AUD-004)', () => {
  it.each(Object.entries({ MealType, FoodCategoryType, ConditionType, CookingMethod, GoalCategory }))('%s coincide con Prisma', (name, values) => {
    expect([...spec.components.schemas[name].enum].sort()).toEqual(Object.values(values).sort());
  });

  it('la propuesta Zod mantiene campos, enums, límites y variantes del contrato de IA', () => {
    const backend = z.toJSONSchema(planProposalResponseSchema, { io: 'input' });
    const response = spec.paths['/plan-proposals'].post.responses['200'].content['application/json'].schema;
    const responseSchema = spec.components.schemas[response.$ref.split('/').at(-1)];
    expect(validationShape(backend.properties.proposal, backend))
      .toEqual(validationShape(responseSchema.properties.proposal, spec));
  });

  it('la receta propuesta (T69) mantiene campos, enums y límites del contrato de IA', () => {
    const backend = z.toJSONSchema(recipeProposalResponseSchema, { io: 'input' });
    const response = spec.paths['/recipe-proposals'].post.responses['200'].content['application/json'].schema;
    const responseSchema = spec.components.schemas[response.$ref.split('/').at(-1)];
    expect(validationShape(backend.properties.proposal, backend))
      .toEqual(validationShape(responseSchema.properties.proposal, spec));
  });

  it('los topes de lo que se envía para una receta (T69) respetan el contrato', () => {
    const { foods, plan_recipes: planRecipes } = spec.components.schemas.RecipeProposalRequest.properties;
    expect(foods.maxItems).toBe(CONTRACT_LIMITS.foods);
    expect(planRecipes.maxItems).toBe(PLAN_RECIPES_LIMIT);
    expect(planRecipes.items.maxLength).toBe(NAME_MAX_LENGTH);
  });

  it('los topes del catálogo enviado respetan el contrato de entrada de IA', () => {
    const schemas = spec.components.schemas;
    expect(CONTRACT_LIMITS).toEqual({
      foods: schemas.Catalog.properties.foods.maxItems,
      groups: schemas.Catalog.properties.food_groups.maxItems,
      recipes: schemas.PlanProposalRequest.properties.candidate_recipes.maxItems,
    });
  });

  it('el tope de los textos de contexto coincide en todos los campos enviados', () => {
    const schemas = spec.components.schemas;
    for (const name of ['CookingContext', 'OutsideHomeContext', 'WorkContext', 'Habits']) {
      for (const field of Object.values(schemas[name].properties)) {
        const text = field.anyOf?.find((branch) => branch.type === 'string');
        if (text) expect(text.maxLength, `${name}: ${field.title}`).toBe(CONTEXT_TEXT_MAX_LENGTH);
      }
    }
  });
});
