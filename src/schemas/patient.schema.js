const { z } = require('zod');
const { GoalCategory, PhysiologicalState } = require('@prisma/client');
const { isMinor } = require('../utils/age');
const { calendarDate, optionalField, pastOrTodayDate } = require('./common.schema');

// Hoy se acepta (recién nacido).
const birthDateField = optionalField(pastOrTodayDate('La fecha de nacimiento'));

// Datos clínicos y contextuales (RF-04 a RF-14, T16). Todos opcionales: la
// ficha se puede guardar con solo algunos y completarse después (RNF-03,
// RNF-09). El mensaje no nombra el campo porque viaja como clave en
// details.fields y el frontend lo muestra debajo del input.
const CLINICAL_TEXT_MAX_LENGTH = 2000;

const CLINICAL_TEXT_FIELDS = [
  'medicalHistory',
  'medication',
  'externalTreatment',
  'physicalActivity',
  'smoking',
  'alcohol',
  'mealSchedule',
  'sleepSchedule',
  'intakePatterns',
  'cookingTime',
  'homeEquipment',
  'usualShoppingPlace',
  'mealsOutsideHome',
  'outsideEquipment',
  'occupation',
  'workContext',
];

const CLINICAL_BOOLEAN_FIELDS = ['cooks', 'likesCooking', 'hasOven', 'hasStovetop', 'hasMicrowave'];

// Minutos por día para cocinar (T62). Un día tiene 1440: más es un error de carga.
const COOKING_MINUTES_MAX = 1440;
const cookingMinutesField = optionalField(
  z.coerce
    .number('Debe ser un número')
    .int('Debe ser un número entero de minutos')
    .positive('Debe ser mayor a cero')
    .max(COOKING_MINUTES_MAX, `No puede superar los ${COOKING_MINUTES_MAX} minutos`),
);

const clinicalTextField = optionalField(
  z
    .string('Debe ser texto')
    .max(CLINICAL_TEXT_MAX_LENGTH, `No puede superar los ${CLINICAL_TEXT_MAX_LENGTH} caracteres`),
);
const clinicalBooleanField = optionalField(z.boolean('Debe ser sí o no'));

// Categorías del objetivo (T79, DA-64): selección múltiple, sin repetidas. Bajar,
// mantener y subir de peso se excluyen entre sí (también hay un CHECK en la base).
// null, "" o ausente es la lista vacía, "sin dato".
const EXCLUSIVE_WEIGHT_GOALS = ['lose_weight', 'maintain_weight', 'gain_weight'];
const goalCategoriesField = z.preprocess(
  (value) => (value === undefined || value === null || value === '' ? [] : value),
  z
    .array(z.enum(Object.values(GoalCategory), 'Elegí categorías de la lista'), 'Debe ser una lista')
    .refine((values) => new Set(values).size === values.length, 'Hay una categoría repetida')
    .refine(
      (values) => values.filter((value) => EXCLUSIVE_WEIGHT_GOALS.includes(value)).length <= 1,
      'Bajar, mantener y subir de peso no van juntas: elegí una',
    ),
);

// Estado fisiológico (T79, DA-64). El fin del embarazo es la fecha probable de
// parto, que puede ser futura; el inicio no.
const physiologicalStateFields = {
  physiologicalState: optionalField(z.enum(Object.values(PhysiologicalState), 'Elegí un estado de la lista')),
  physiologicalStateSince: optionalField(pastOrTodayDate('La fecha de inicio')),
  physiologicalStateUntil: optionalField(calendarDate('La fecha de fin')),
};

const clinicalPatientFields = {
  ...Object.fromEntries(CLINICAL_TEXT_FIELDS.map((field) => [field, clinicalTextField])),
  ...Object.fromEntries(CLINICAL_BOOLEAN_FIELDS.map((field) => [field, clinicalBooleanField])),
  cookingMinutesPerDay: cookingMinutesField,
};

const basePatientFields = {
  firstName: z.string().trim().min(1, 'El nombre es obligatorio'),
  lastName: z.string().trim().min(1, 'El apellido es obligatorio'),
  birthDate: birthDateField,
  phone: optionalField(z.string().max(50)),
  email: optionalField(z.string().email('El email no tiene un formato válido')),
  livesWith: optionalField(z.string().max(255)),
  goal: optionalField(z.string().max(255)),
  goalCategories: goalCategoriesField,
  ...physiologicalStateFields,
  referenceWeight: optionalField(z.coerce.number('El peso de referencia debe ser un número').positive('El peso de referencia debe ser mayor a cero')),
  guardianName: optionalField(z.string().max(255)),
  guardianRelationship: optionalField(z.string().max(255)),
  guardianContact: optionalField(z.string().max(255)),
  attendsAccompanied: optionalField(z.boolean()),
  ...clinicalPatientFields,
  registrationComplete: z.boolean().default(false),
};

const GUARDIAN_FIELDS = ['guardianName', 'guardianRelationship', 'guardianContact', 'attendsAccompanied'];

function requireGuardianForMinors(data, ctx) {
  if (!isMinor(data.birthDate)) return;

  for (const field of GUARDIAN_FIELDS) {
    if (data[field] === null || data[field] === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: [field],
        message: 'Dato del adulto responsable obligatorio: el paciente es menor de edad',
      });
    }
  }
}

// Las mismas reglas que los CHECK de la migración, con el error en el campo.
function validatePhysiologicalState(data, ctx) {
  const { physiologicalState: state, physiologicalStateSince: since, physiologicalStateUntil: until } = data;
  const issue = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (!state) {
    if (since) issue('physiologicalState', 'Elegí el estado al que corresponden las fechas');
    else if (until) issue('physiologicalState', 'Elegí el estado al que corresponde la fecha');
    return;
  }
  if (!since) issue('physiologicalStateSince', 'Indicá desde cuándo');
  if (state === 'pregnancy' && !until) issue('physiologicalStateUntil', 'Indicá la fecha probable de parto');
  if (since && until && until < since) issue('physiologicalStateUntil', 'No puede ser anterior a la fecha de inicio');
}

// Alta y edición comparten el mismo formulario en el frontend (mismo modo,
// misma forma de body), así que comparten también el schema: ambas mandan el
// objeto completo, no un diff parcial de campos.
const patientSchema = z
  .strictObject(basePatientFields)
  .superRefine(requireGuardianForMinors)
  .superRefine(validatePhysiologicalState);

// z.guid() y no z.uuid(): z.uuid() exige los bits de versión del RFC y
// rechazaría ids con la forma 8-4-4-4-12 que el servicio sí acepta
// (UUID_REGEX en patient.service.js). Las dos validaciones tienen que coincidir.
const patientIdParamsSchema = z.strictObject({ id: z.guid() });

module.exports = {
  createPatientSchema: patientSchema,
  updatePatientSchema: patientSchema,
  patientIdParamsSchema,
  GUARDIAN_FIELDS,
  CLINICAL_TEXT_FIELDS,
  CLINICAL_BOOLEAN_FIELDS,
  CLINICAL_TEXT_MAX_LENGTH,
  COOKING_MINUTES_MAX,
  EXCLUSIVE_WEIGHT_GOALS,
};
