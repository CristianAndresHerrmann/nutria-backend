const { categoriesOf } = require('../reglas/catalogIndex');
const { MEAL_COMPOSITION } = require('../reglas/mealComposition');
const { groupCategories } = require('../reglas/itemCategories');
const { prioritizeRecipes } = require('./recipePriority');
const { populationAt } = require('../../utils/age');
const {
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
} = require('./contextParts');

// Contexto mínimo y anonimizado que el backend envía a nutria-ia para generar el
// plan (IA2, RNF-07; contrato de T33, DA-28). Función pura.
//
// Se arma por lista blanca: cada campo del contrato se copia de un campo puntual
// del paciente. Lo que no está acá no viaja: nombre, apellido, fecha de
// nacimiento, contacto, convivencia, responsable, peso, antecedentes, medicación,
// tratamientos, patrones de ingesta, mediciones, observaciones de las condiciones
// (texto libre) ni ningún id interno. De la fecha de nacimiento y del estado
// fisiológico viaja solo la población a la fecha (`now`): franja de edad y estado
// vigente, sin fechas (T79, DA-64). El servicio es la segunda barrera: rechaza con
// 422 cualquier campo no declarado.
//
// Los elementos del catálogo viajan con códigos cortos (G1, A1, R1) en vez de
// UUID. `codes` traduce cada código a su entidad al resolver la propuesta, y
// queda solo en memoria.

// patient: fila de Patient; conditions: las del paciente con el nombre de lo
// que referencian (patientCondition.repository); catalog: lo que devuelve
// allowedCatalog. allGroups: la jerarquía completa de grupos, para reconocer los
// componentes de las pautas (los grupos ofrecidos pueden no incluir los padres).
// moderatedRules: las reglas de sus patologías que moderan (bajan la receta).
// Los grupos y los alimentos van por nombre; las recetas, en el orden de lo que
// necesita el paciente (recipePriority.js, T51, DA-60), con random para desempatar.
function buildGenerationContext({
  patient,
  conditions,
  catalog,
  mealTypes,
  allGroups = catalog.groups,
  moderatedRules = [],
  random,
  now = new Date(),
}) {
  const groups = withCodes('G', catalog.groups);
  const foods = withCodes('A', catalog.foods);
  const recipes = codesInOrder(
    'R',
    prioritizeRecipes(catalog.recipes, {
      foods: catalog.foods,
      groups: allGroups,
      conditions,
      moderatedRules,
      goal: patient.goal,
      goalCategories: patient.goalCategories,
      random,
    }),
  );
  const groupCodeById = new Map(groups.map(([code, group]) => [group.id, code]));
  const foodCodeById = new Map(foods.map(([code, food]) => [food.id, code]));
  const text = textFilter(patient);

  const context = {
    meal_types: [...mealTypes],
    // La composición que el motor de reglas espera en cada opción (DA-29), de la
    // misma configuración con la que la valida: orienta a la IA, no la reemplaza
    // (T60).
    expected_composition: Object.fromEntries(
      mealTypes.filter((mealType) => MEAL_COMPOSITION[mealType]).map((mealType) => [mealType, [...MEAL_COMPOSITION[mealType]]]),
    ),
    ...compact({ goal: text(patient.goal) }),
    goal_categories: [...(patient.goalCategories ?? [])],
    population: populationAt(patient, now),
    conditions: conditionsContext(conditions),
    cooking: cookingContext(patient, text),
    outside_home: outsideHomeContext(patient, text),
    work: compact({
      occupation: text(patient.occupation),
      work_context: text(patient.workContext),
    }),
    habits: compact({
      physical_activity: text(patient.physicalActivity),
      smoking: text(patient.smoking),
      alcohol: text(patient.alcohol),
      meal_schedule: text(patient.mealSchedule),
      sleep_schedule: text(patient.sleepSchedule),
    }),
    catalog: {
      // Lo que garantiza un ítem de ese grupo: las categorías que comparten todos
      // sus alimentos, como en el motor (DA-30). "Verduras" no garantiza verdura,
      // porque incluye Tubérculos y choclo (T60). Un grupo ofrecido no tiene nada
      // excluido en su subárbol (DA-40), así que sus alimentos son los permitidos.
      food_groups: groups.map(([code, group]) => ({
        code,
        name: clip(group.name, NAME_MAX_LENGTH),
        categories: groupCategories(group.id, catalog),
      })),
      // Un alimento cuyo grupo no se ofrece (DA-40) viaja sin group_code.
      foods: foods.map(([code, food]) =>
        compact({
          code,
          name: clip(food.name, NAME_MAX_LENGTH),
          group_code: groupCodeById.get(food.foodGroupId),
          categories: categoriesOf(food),
        }),
      ),
    },
    candidate_recipes: recipes.map(([code, recipe]) =>
      compact({
        code,
        name: clip(recipe.name, NAME_MAX_LENGTH),
        meal_types: recipe.mealTypes,
        cooking_method: recipe.cookingMethod,
        time_minutes: recipe.timeMinutes,
        // Los ingredientes como códigos de alimentos que ya viajan (T60), para que
        // la IA no elija solo por el nombre. allowedCatalog solo deja recetas con
        // todos sus ingredientes permitidos, así que todos tienen código.
        ingredients: [...new Set(recipe.ingredients.map(({ food }) => foodCodeById.get(food.id)).filter(Boolean))],
      }),
    ),
  };

  const codes = {
    foods: new Map(foods),
    groups: new Map(groups),
    recipes: new Map(recipes),
  };

  return { context, codes };
}

module.exports = { buildGenerationContext, CONTEXT_TEXT_MAX_LENGTH };
