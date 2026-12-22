const { z } = require('zod');
const { MealType, OptionItemType } = require('@prisma/client');
const { optionalField } = require('./common.schema');
const { SEASONAL_PRODUCE } = require('../assets/plan/seasonalProduce');

// Ítem de una opción del plan. La misma regla es CHECK en la migración
// (option_item_type_chk): cada tipo referencia exactamente lo suyo. Acá se valida
// antes de llegar a la base para responder 400 con el campo puntual, en vez de un
// 500 por violación de constraint. El cliente solo manda la referencia: la copia
// del nombre y las categorías (DA-16) la arma el backend desde el catálogo, así
// que foodName, foodCategories o foodGroupName en el body dan 400 (strictObject).
// Lo usa la edición del borrador (updatePlanSchema).
const MAX_ORIGINAL_TEXT_LENGTH = 300;

const optionItemSchema = z.discriminatedUnion(
  'type',
  [
    z.strictObject({
      type: z.literal(OptionItemType.food),
      foodId: z.guid('El alimento no es válido'),
    }),
    z.strictObject({
      type: z.literal(OptionItemType.food_group),
      foodGroupId: z.guid('El grupo de alimentos no es válido'),
    }),
    z.strictObject({
      type: z.literal(OptionItemType.recipe),
      recipeId: z.guid('La receta no es válida'),
    }),
    // El texto de la propuesta que no se resolvió contra el catálogo (DA-26).
    z.strictObject({
      type: z.literal(OptionItemType.unrecognized),
      originalText: z
        .string('Indicá el texto del ítem')
        .trim()
        .min(1, 'Indicá el texto del ítem')
        .max(MAX_ORIGINAL_TEXT_LENGTH, `El texto del ítem no puede superar los ${MAX_ORIGINAL_TEXT_LENGTH} caracteres`),
    }),
  ],
  { error: 'El tipo de ítem no es válido' },
);

const MEAL_TYPES = Object.values(MealType);
const mealTypeField = z.enum(MEAL_TYPES, { error: 'El tipo de comida no es válido' });

// Un borrador generado siempre se puede volver a guardar tal cual. Los textos
// admiten más que la propuesta de la IA (4000, contrato de T33): las
// recomendaciones generales suman el texto de uso del plan, y las clínicas se
// copian del catálogo (DA-43).
const PLAN_TEXT_MAX_LENGTH = 10000;
const SHORT_TEXT_MAX_LENGTH = 500;
const MAX_OPTIONS_PER_MEAL = 10;
const MAX_ITEMS_PER_OPTION = 15;
// Las que puede traer una propuesta (contrato de DA-55).
const MAX_CITATIONS = 20;

function planText(maxLength) {
  return optionalField(z.string().max(maxLength, `No puede superar los ${maxLength} caracteres`));
}

function hasNoRepeats(values) {
  return new Set(values).size === values.length;
}

// POST /patients/:id/plans/generate. Sin body, se piden las cuatro comidas.
const generatePlanSchema = z.strictObject({
  mealTypes: z
    .array(mealTypeField)
    .min(1, 'Indicá al menos un tipo de comida')
    .refine(hasNoRepeats, 'Hay tipos de comida repetidos')
    .default(() => [...MEAL_TYPES]),
});

// Opciones e ítems vacíos se aceptan: es un borrador, y el guardado parcial no
// completa ni descarta nada (la composición incompleta queda como advertencia).
const optionSchema = z.strictObject({
  description: planText(SHORT_TEXT_MAX_LENGTH),
  items: z
    .array(optionItemSchema)
    .max(MAX_ITEMS_PER_OPTION, `Una opción no puede tener más de ${MAX_ITEMS_PER_OPTION} ítems`),
});

const mealSchema = z.strictObject({
  mealType: mealTypeField,
  instructions: planText(SHORT_TEXT_MAX_LENGTH),
  options: z
    .array(optionSchema)
    .max(MAX_OPTIONS_PER_MEAL, `Una comida no puede tener más de ${MAX_OPTIONS_PER_MEAL} opciones`),
});

// PUT /patients/:id/plans/:planId: reemplazo completo del borrador. Un texto
// omitido se guarda como null. Las recomendaciones clínicas son texto: las que
// se toman del catálogo se copian (DA-16, DA-27). citationIds son las citas
// vigentes que se conservan (T50): una que no está se quita. Es obligatorio,
// como el resto del reemplazo, para que omitirlo no borre las citas. Que sean
// citas vigentes de este plan lo controla el servicio.
const updatePlanSchema = z.strictObject({
  situationalDiagnosis: planText(PLAN_TEXT_MAX_LENGTH),
  introduction: planText(PLAN_TEXT_MAX_LENGTH),
  objectives: planText(PLAN_TEXT_MAX_LENGTH),
  generalRecommendations: planText(PLAN_TEXT_MAX_LENGTH),
  contextualRecommendations: planText(PLAN_TEXT_MAX_LENGTH),
  clinicalRecommendations: planText(PLAN_TEXT_MAX_LENGTH),
  thematicRecommendations: planText(PLAN_TEXT_MAX_LENGTH),
  meals: z
    .array(mealSchema)
    .max(MEAL_TYPES.length, `El plan no puede tener más de ${MEAL_TYPES.length} comidas`)
    .refine((meals) => hasNoRepeats(meals.map(({ mealType }) => mealType)), 'Hay tipos de comida repetidos'),
  citationIds: z
    .array(z.guid('La cita no es válida'))
    .max(MAX_CITATIONS, `El plan no puede tener más de ${MAX_CITATIONS} citas`)
    .refine(hasNoRepeats, 'Hay citas repetidas'),
});

// POST /patients/:id/plans/:planId/approve (T63). La confirmación de RF-45 se
// exige solo si el paciente no tiene datos clínicos cargados: lo decide el
// servicio, que responde 400 en este campo si falta.
const approvePlanSchema = z.strictObject({
  confirmMissingClinicalData: z.boolean().optional(),
});

// POST /patients/:id/plans/:planId/copy (T63): sin body.
const copyPlanSchema = z.strictObject({});

// POST /patients/:id/plans/:planId/export (T64). Sin body, el PDF sale completo.
// La estación por defecto es la de la fecha de exportación (DA-54).
const EXPORT_SEASONS = ['auto', ...Object.keys(SEASONAL_PRODUCE), 'none'];

const exportPlanSchema = z.strictObject({
  includeRecipes: z.boolean('Indicá si se incluyen las recetas').default(true),
  includeNutritionist: z.boolean('Indicá si se incluye el nombre del profesional').default(true),
  season: z.enum(EXPORT_SEASONS, { error: 'La estación no es válida' }).default('auto'),
});

// /patients/:id/plans/:planId. z.guid() por lo mismo que patientIdParamsSchema.
const planParamsSchema = z.strictObject({ id: z.guid(), planId: z.guid() });

module.exports = {
  optionItemSchema,
  generatePlanSchema,
  updatePlanSchema,
  approvePlanSchema,
  copyPlanSchema,
  exportPlanSchema,
  planParamsSchema,
  PLAN_TEXT_MAX_LENGTH,
};
