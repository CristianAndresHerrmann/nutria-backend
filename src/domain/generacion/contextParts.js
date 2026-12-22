// Piezas comunes del contexto que viaja a nutria-ia, para la generación del plan y la
// de una receta (T69, DA-70): el recorte a los topes del contrato, el filtro de datos
// identificatorios (RNF-07), los códigos cortos y los bloques que comparten los dos
// contratos. Funciones puras.

// Topes de ContextText y Name del contrato. Un texto más largo se trunca: si
// no, el servicio respondería 422 y el plan no se podría generar.
const CONTEXT_TEXT_MAX_LENGTH = 500;
const NAME_MAX_LENGTH = 120;

function clip(value, maxLength) {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (text.length === 0) return undefined;
  return text.length > maxLength ? text.slice(0, maxLength).trimEnd() : text;
}

// Sin claves undefined ni null: el contexto que se guarda en ai_generation es
// exactamente el que se envió.
function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null));
}

// Los textos libres los escribe el profesional, y la lista blanca no impide que
// traigan un dato identificatorio ("trabaja con su hermano Juan Pérez, tel. 342
// 555-0101"). Antes de enviarlos se reemplazan los emails, los teléfonos y las
// palabras del nombre y apellido del paciente y de su responsable. No detecta
// nombres de terceros: es un filtro determinístico, no un reconocedor de
// entidades.
const REDACTED = '[dato omitido]';
const EMAIL_PATTERN = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
// Siete o más dígitos, con separadores comunes en un teléfono entre ellos. Los
// separadores no incluyen dígitos, así el patrón no tiene backtracking
// exponencial sobre un texto largo.
const PHONE_PATTERN = /\+?\(?\d(?:[\s().-]{0,3}\d){6,}/g;
const MIN_NAME_WORD_LENGTH = 3;

// Cada letra con o sin tilde, para que "Martin" encuentre "Martín" y al revés.
const ACCENT_VARIANTS = { a: 'aá', e: 'eé', i: 'ií', o: 'oó', u: 'uúü', n: 'nñ' };

function stripAccents(text) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

function accentInsensitiveSource(word) {
  return [...stripAccents(word).toLowerCase()]
    .map((char) => (ACCENT_VARIANTS[char] ? `[${ACCENT_VARIANTS[char]}]` : escapeRegExp(char)))
    .join('');
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function namePatterns(patient) {
  const words = [patient.firstName, patient.lastName, patient.guardianName]
    .filter((value) => typeof value === 'string')
    .flatMap((value) => value.split(/[^\p{L}]+/u))
    .filter((word) => word.length >= MIN_NAME_WORD_LENGTH);

  return [...new Set(words.map((word) => stripAccents(word).toLowerCase()))].map(
    (word) => new RegExp(`(?<![\\p{L}\\p{N}])${accentInsensitiveSource(word)}(?![\\p{L}\\p{N}])`, 'giu'),
  );
}

function redact(text, patterns) {
  return patterns.reduce(
    (result, pattern) => result.replace(pattern, REDACTED),
    text.replace(EMAIL_PATTERN, REDACTED).replace(PHONE_PATTERN, REDACTED),
  );
}

function conditionName(condition) {
  return clip(condition.pathology?.name ?? condition.food?.name ?? condition.foodGroup?.name, NAME_MAX_LENGTH);
}

const byName = (a, b) => a.name.localeCompare(b.name, 'es') || a.id.localeCompare(b.id);

const codesInOrder = (prefix, entities) => entities.map((entity, index) => [`${prefix}${index + 1}`, entity]);

function withCodes(prefix, entities) {
  return codesInOrder(prefix, [...entities].sort(byName));
}

// El filtro para los textos libres de un paciente.
// Se filtra antes de truncar, así un email o un teléfono no queda cortado a
// medias y sin reemplazar.
function textFilter(patient, maxLength = CONTEXT_TEXT_MAX_LENGTH) {
  const patterns = namePatterns(patient);
  return (value) => (typeof value === 'string' ? clip(redact(value, patterns), maxLength) : undefined);
}

// Solo el tipo y el nombre de lo que referencian: las observaciones son texto libre.
function conditionsContext(conditions) {
  return conditions.map((condition) => ({ type: condition.type, name: conditionName(condition) }));
}

function cookingContext(patient, text) {
  return compact({
    cooks: patient.cooks,
    likes_cooking: patient.likesCooking,
    cooking_time: text(patient.cookingTime),
    home_equipment: text(patient.homeEquipment),
    usual_shopping_place: text(patient.usualShoppingPlace),
    // Estructurados (T62): el equipamiento ya filtró las recetas en
    // allowedCatalog. Los minutos viajan como dato y no filtran: la plantilla
    // vigente le pide a la IA no descartar una receta por superarlos (DA-50).
    has_oven: patient.hasOven,
    has_stovetop: patient.hasStovetop,
    has_microwave: patient.hasMicrowave,
    minutes_per_day: patient.cookingMinutesPerDay,
  });
}

function outsideHomeContext(patient, text) {
  return compact({
    meals_outside_home: text(patient.mealsOutsideHome),
    outside_equipment: text(patient.outsideEquipment),
  });
}

module.exports = {
  CONTEXT_TEXT_MAX_LENGTH,
  NAME_MAX_LENGTH,
  clip,
  compact,
  codesInOrder,
  withCodes,
  textFilter,
  conditionsContext,
  cookingContext,
  outsideHomeContext,
};
