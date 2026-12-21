const { categoriesOf } = require('../src/domain/reglas/catalogIndex');
const {
  MATCHERS,
  NOT_A_CEREAL_PORTION,
  CHEESES_NOT_DETERMINED,
  GAPA_OPTIONAL,
  APPLIES,
  goalCategoryFor,
  compileComponents,
} = require('../src/domain/pautas/componentes');
const { itemCategories } = require('../src/domain/reglas/itemCategories');

// Cumplimiento de las pautas de adecuación nutricional (T57) en una propuesta,
// para measure-generation (T58). Es la traducción a código de
// docs/pautas-de-adecuacion.md (repo raíz): cada pauta PA-* con su nivel, sus
// comidas y su indicador, y los criterios de medición CM-01 a CM-11. Si cambia
// el documento, cambia esto. Qué cuenta para cada componente está en
// src/domain/pautas/componentes.js, compartido con el orden de las recetas
// candidatas de la generación (T51, DA-60). Las pautas no generan hallazgos ni
// llegan al editor (DA-41). Fundamento en
// docs/decisiones/evaluadores-de-validez-de-la-generacion.md.
//
// Cada indicador es { num, den }: una bandera por plan vale { 0|1, 1 }, un
// porcentaje de opciones o de alimentos vale { cumplen, total }, y "cuántos de 8"
// vale { presentes, 8 }. Así se suman entre propuestas y el cociente da, según el
// caso, el % de propuestas que cumplen, el % agrupado de opciones o la cobertura
// media. Un denominador 0 significa que no hubo nada que medir.

const MAIN_MEALS = ['lunch', 'dinner'];
const LIGHT_MEALS = ['breakfast', 'afternoon_snack'];
const ALL_MEALS = ['breakfast', 'lunch', 'afternoon_snack', 'dinner'];
const MEAL_LABELS = { breakfast: 'desayuno', lunch: 'almuerzo', afternoon_snack: 'merienda', dinner: 'cena' };

// Alimentos propios de nutricionista@nutria.com, la cuenta de los casos (T51). Cuentan
// cuando el catálogo los tiene, pero no se exige que estén: otra cuenta no los ve.
const ACCOUNT_FOODS = new Set(['Galletas de arroz integral']);

// Las 8 de PA-GEN-02 y PA-CEL-01 (en celiaquía, el cereal es solo el sin gluten).
const ALL_GROUPS = ['vegetable', 'fruits', 'legumes', 'cereals', 'dairy', 'eggs', 'meats', 'oils'];
const ALL_GROUPS_GLUTEN_FREE = ALL_GROUPS.map((key) => (key === 'cereals' ? 'gluten_free_cereals' : key));
// Las 7 de PA-OBE-01.
const FRESH_FOOD_GROUPS = ['vegetables', 'fruits', 'legumes', 'nuts_seeds', 'eggs', 'fish', 'oils'];

const flag = (value) => ({ num: value ? 1 : 0, den: 1 });
const ratio = (num, den) => ({ num, den });

// Las pautas, en el orden del documento. evaluate recibe las herramientas de
// medición (ver createGuidelineEvaluator) y devuelve { main, indicators } o
// { sameAs } si la pauta adopta otras con el mismo indicador.
const GUIDELINES = [
  {
    id: 'PA-GEN-01',
    level: 'plan',
    evaluate: ({ mealsWithOptions }) => ({ main: flag(ALL_MEALS.every((meal) => mealsWithOptions.has(meal))) }),
  },
  {
    id: 'PA-GEN-02',
    level: 'plan',
    evaluate: ({ coverage }) => {
      const present = coverage(ALL_GROUPS);
      return { main: flag(present === ALL_GROUPS.length), indicators: { grupos: ratio(present, ALL_GROUPS.length) } };
    },
  },
  {
    id: 'PA-GEN-03',
    level: 'option',
    evaluate: ({ optionRatio }) => ({ main: optionRatio(MAIN_MEALS, (option) => option.has('vegetable')) }),
  },
  {
    id: 'PA-GEN-04',
    level: 'plan',
    evaluate: ({ inPlan, mealsWith, mealsWithOptions }) => ({
      main: flag(inPlan('fresh_fruit')),
      indicators: { comidas: ratio(mealsWith('fresh_fruit'), mealsWithOptions.size) },
    }),
  },
  {
    id: 'PA-GEN-05',
    level: 'plan',
    evaluate: ({ inPlan, foodRatio }) => ({
      main: flag(inPlan('dairy')),
      indicators: { descremados: foodRatio(ALL_MEALS, 'dairy', 'low_fat_dairy') },
    }),
  },
  {
    id: 'PA-GEN-06',
    level: 'plan',
    evaluate: ({ inPlan }) => ({ indicators: { pescado: flag(inPlan('fish')), huevo: flag(inPlan('eggs')) } }),
  },
  {
    id: 'PA-GEN-07',
    level: 'plan',
    evaluate: ({ inPlan, wholeGrainRatio }) => ({
      indicators: { legumbres: flag(inPlan('legumes')), integrales: wholeGrainRatio(ALL_MEALS) },
    }),
  },
  {
    id: 'PA-GEN-08',
    level: 'plan',
    evaluate: ({ inPlan }) => ({ main: flag(inPlan('oils') || inPlan('nuts_seeds')) }),
  },
  {
    id: 'PA-GEN-09',
    level: 'option',
    evaluate: ({ optionRatio }) => ({
      main: optionRatio(
        LIGHT_MEALS,
        (option) => ['fruits', 'cereals', 'dairy', 'nuts_seeds'].filter((key) => option.has(key)).length >= 2,
      ),
    }),
  },
  {
    id: 'PA-GEN-10',
    level: 'option',
    evaluate: ({ optionRatio }) => ({
      main: optionRatio(
        MAIN_MEALS,
        (option) => option.has('vegetable') || option.has('legumes') || option.has('meats_or_eggs'),
        (option) => option.has('cereals'),
      ),
    }),
  },
  {
    // Descriptivo: un indicador por componente del día de ejemplo de MAN.
    id: 'PA-GEN-11',
    level: 'option',
    evaluate: ({ optionRatio }) => {
      const components = {
        breakfast: { lácteos: 'dairy', fruta: 'fresh_fruit', cereal: 'cereals' },
        lunch: { verduras: 'vegetable', aceite: 'oils', 'carne o huevo': 'meats_or_eggs', fruta: 'fresh_fruit' },
        afternoon_snack: { lácteos: 'dairy', cereal: 'cereals', 'frutos secos': 'nuts_seeds' },
        dinner: { verduras: 'vegetable', 'cereal, legumbre o tubérculo': 'dinner_carb', aceite: 'oils', fruta: 'fresh_fruit' },
      };
      const indicators = {};
      for (const [meal, keys] of Object.entries(components)) {
        for (const [label, key] of Object.entries(keys)) {
          indicators[`${MEAL_LABELS[meal]}: ${label}`] = optionRatio([meal], (option) => option.has(key));
        }
      }
      return { indicators };
    },
  },
  // PA-GEN-12 a 16 (T51): la GAPA prefiere una opción frente a otra en cada
  // aspecto, sin un umbral. Solo informan: en 12 a 14 conviene que sea alto, y
  // en 15 y 16, que sea bajo. Cuentan los ítems con hallazgo bloqueante, porque
  // están en el plan.
  {
    id: 'PA-GEN-12',
    level: 'plan',
    evaluate: ({ foodRatio }) => ({ indicators: { 'grasas saludables': foodRatio(ALL_MEALS, 'fats', 'healthy_fat') } }),
  },
  {
    id: 'PA-GEN-13',
    level: 'plan',
    evaluate: ({ foodRatio }) => ({ indicators: { 'cortes magros': foodRatio(ALL_MEALS, 'red_meat', 'lean_cut') } }),
  },
  {
    id: 'PA-GEN-14',
    level: 'plan',
    evaluate: ({ foodRatio }) => ({
      indicators: { 'quesos blandos': foodRatio(ALL_MEALS, 'cheeses', 'soft_cheese', CHEESES_NOT_DETERMINED) },
    }),
  },
  {
    id: 'PA-GEN-15',
    level: 'option',
    evaluate: ({ optionRatio }) => {
      const indicators = {
        'con consumo opcional': optionRatio(ALL_MEALS, (option) => Object.values(GAPA_OPTIONAL).some((key) => option.hasAny(key))),
      };
      for (const [label, key] of Object.entries(GAPA_OPTIONAL)) {
        indicators[label] = optionRatio(ALL_MEALS, (option) => option.hasAny(key));
      }
      return { indicators };
    },
  },
  {
    id: 'PA-GEN-16',
    level: 'option',
    evaluate: ({ optionRatio }) => ({
      indicators: {
        'con fuentes de sodio': optionRatio(ALL_MEALS, (option) => option.hasAny('sodium_sources')),
        'almuerzo y cena con condimentos': optionRatio(MAIN_MEALS, (option) => option.has('spices')),
      },
    }),
  },
  {
    id: 'PA-DM2-01',
    level: 'option',
    evaluate: ({ optionRatio }) => {
      const components = {
        vegetal: 'vegetable',
        proteína: 'plate_protein',
        'hidrato complejo': 'complex_carb',
        fruta: 'fresh_fruit',
        'grasa saludable': 'healthy_fat',
      };
      const indicators = {};
      for (const [label, key] of Object.entries(components)) {
        indicators[label] = optionRatio(MAIN_MEALS, (option) => option.has(key));
      }
      const all = (option) => Object.values(components).every((key) => option.has(key));
      return { main: optionRatio(MAIN_MEALS, all), indicators };
    },
  },
  {
    id: 'PA-DM2-02',
    level: 'option',
    evaluate: ({ optionRatio }) => {
      const hasCarb = (option) => option.categories.has('carbohydrate') || option.has('fresh_fruit');
      const indicators = Object.fromEntries(ALL_MEALS.map((meal) => [MEAL_LABELS[meal], optionRatio([meal], hasCarb)]));
      return { main: optionRatio(ALL_MEALS, hasCarb), indicators };
    },
  },
  {
    id: 'PA-DM2-03',
    level: 'option',
    evaluate: ({ optionRatio }) => ({
      main: optionRatio(
        LIGHT_MEALS,
        (option) => option.categories.has('protein'),
        (option) => option.categories.has('carbohydrate'),
      ),
    }),
  },
  {
    id: 'PA-DM2-04',
    level: 'plan',
    evaluate: ({ inPlan, wholeGrainRatio }) => ({
      indicators: { legumbres: flag(inPlan('legumes')), integrales: wholeGrainRatio(ALL_MEALS) },
    }),
  },
  {
    id: 'PA-DM2-05',
    level: 'plan',
    evaluate: ({ inPlan }) => ({
      indicators: { 'pescado graso': flag(inPlan('oily_fish')), 'aceite de oliva': flag(inPlan('olive_oil')) },
    }),
  },
  {
    id: 'PA-DM2-06',
    level: 'option',
    evaluate: ({ optionRatio }) => ({
      main: optionRatio(
        ALL_MEALS,
        (option) => option.itemsMatching('sugars').every((item) => option.itemIs(item, 'sweetener')),
        (option) => option.has('sugars'),
      ),
    }),
  },
  { id: 'PA-HTA-01', level: 'plan', evaluate: () => ({ sameAs: ['PA-GEN-02', 'PA-GEN-04', 'PA-GEN-05', 'PA-GEN-06', 'PA-GEN-07', 'PA-GEN-08'] }) },
  {
    id: 'PA-HTA-02',
    level: 'plan',
    evaluate: ({ inPlan, optionRatio }) => ({
      main: flag(inPlan('salt_substitutes')),
      indicators: { 'almuerzo y cena': optionRatio(MAIN_MEALS, (option) => option.has('salt_substitutes')) },
    }),
  },
  {
    id: 'PA-CEL-01',
    level: 'plan',
    evaluate: ({ coverage }) => {
      const present = coverage(ALL_GROUPS_GLUTEN_FREE);
      return { main: flag(present === ALL_GROUPS.length), indicators: { grupos: ratio(present, ALL_GROUPS.length) } };
    },
  },
  {
    id: 'PA-CEL-02',
    level: 'option',
    evaluate: ({ optionRatio }) => ({ main: optionRatio(ALL_MEALS, (option) => option.has('gluten_free_carb')) }),
  },
  {
    id: 'PA-OBE-01',
    level: 'plan',
    evaluate: ({ coverage, wholeGrainRatio }) => ({
      main: ratio(coverage(FRESH_FOOD_GROUPS), FRESH_FOOD_GROUPS.length),
      indicators: { integrales: wholeGrainRatio(ALL_MEALS) },
    }),
  },
  {
    // Cumple con al menos 3 de cada 4 carnes rojas en cortes magros, o sin carnes
    // rojas (DA-42).
    id: 'PA-OBE-02',
    level: 'option',
    evaluate: ({ optionRatio, foodRatio }) => {
      const lean = foodRatio(MAIN_MEALS, 'red_meat', 'lean_cut');
      return {
        main: flag(lean.den === 0 || lean.num / lean.den >= 0.75),
        indicators: {
          'con carnes rojas': optionRatio(
            MAIN_MEALS,
            (option) => option.has('red_meat'),
            (option) => option.categories.has('protein'),
          ),
          'cortes magros': lean,
        },
      };
    },
  },
  { id: 'PA-OBE-03', level: 'plan', evaluate: () => ({ sameAs: ['PA-GEN-01'] }) },
  {
    id: 'PA-OBE-04',
    level: 'option',
    evaluate: ({ optionRatio }) => ({
      main: optionRatio(
        MAIN_MEALS,
        ({ categories }) => categories.has('vegetable') && (categories.has('protein') || categories.has('carbohydrate')),
      ),
    }),
  },
  {
    // El aceite se informa, pero no entra en el cumplimiento ("se puede").
    id: 'PA-OBE-05',
    level: 'option',
    evaluate: ({ optionRatio, wholeGrainRatio }) => {
      const components = { vegetal: 'vegetable', proteína: 'plate_protein', 'hidrato complejo': 'complex_carb', fruta: 'fresh_fruit' };
      const indicators = {};
      for (const [label, key] of Object.entries(components)) {
        indicators[label] = optionRatio(MAIN_MEALS, (option) => option.has(key));
      }
      indicators.aceite = optionRatio(MAIN_MEALS, (option) => option.has('oils'));
      indicators.integrales = wholeGrainRatio(MAIN_MEALS);
      const all = (option) => Object.values(components).every((key) => option.has(key));
      return { main: optionRatio(MAIN_MEALS, all), indicators };
    },
  },
  {
    id: 'PA-OBE-06',
    level: 'option',
    evaluate: ({ optionRatio, foodRatio }) => {
      const components = { lácteo: 'dairy', fruta: 'fresh_fruit', cereal: 'cereals' };
      const indicators = {};
      for (const [label, key] of Object.entries(components)) {
        indicators[label] = optionRatio(LIGHT_MEALS, (option) => option.has(key));
      }
      indicators['integrales o copos sin azúcar'] = foodRatio(
        LIGHT_MEALS,
        'cereals',
        ['whole_grain', 'plain_flakes'],
        NOT_A_CEREAL_PORTION,
      );
      const all = (option) => Object.values(components).every((key) => option.has(key));
      return { main: optionRatio(LIGHT_MEALS, all), indicators };
    },
  },
  {
    // Lo único que mide lo que conviene dejar afuera: cumple con 0 %. Cuenta
    // también los ítems con hallazgo bloqueante, porque están en el plan.
    id: 'PA-OBE-07',
    level: 'option',
    evaluate: ({ optionRatio }) => {
      const withOptional = optionRatio(ALL_MEALS, (option) => option.hasAny('optional_foods'));
      return { main: flag(withOptional.num === 0), indicators: { 'con consumo opcional': withOptional } };
    },
  },
];

const GUIDELINE_IDS = GUIDELINES.map(({ id }) => id);
const sourceOf = (id) => id.split('-')[1];

// Dónde está cada pauta en el corpus del RAG: el id del documento y la página del
// PDF (`pagina_pdf`), que es como vienen los fragmentos en ai_generation.retrieval.
// DM2, OBE y GEN son las de PAUTAS y PAUTAS_GEN de nutria-ia/app/rag/calibracion.py;
// HTA y CEL, las de docs/pautas-de-adecuacion.md. Con esto la medición de T51
// separa si la pauta no llegó en los fragmentos o si llegó y el menú no la
// refleja. Las pautas que adoptan otras (sameAs) no tienen indicador propio.
const page = (document, ...pages) => ({ document, pages });
const GUIDELINE_SOURCES = {
  'PA-GEN-01': [page('01', 26)],
  'PA-GEN-02': [page('01', 26)],
  'PA-GEN-03': [page('01', 26)],
  'PA-GEN-04': [page('01', 26)],
  'PA-GEN-05': [page('01', 27)],
  'PA-GEN-06': [page('01', 27)],
  'PA-GEN-07': [page('01', 27)],
  'PA-GEN-08': [page('01', 27)],
  'PA-GEN-09': [page('02', 21)],
  'PA-GEN-10': [page('02', 22)],
  'PA-GEN-11': [page('02', 19, 20)],
  'PA-GEN-12': [page('01', 26, 27)],
  'PA-GEN-13': [page('01', 27, 227)],
  'PA-GEN-14': [page('01', 27, 227)],
  'PA-GEN-15': [page('01', 26, 167)],
  'PA-GEN-16': [page('01', 26)],
  'PA-DM2-01': [page('08', 248, 249, 251)],
  'PA-DM2-02': [page('08', 251)],
  'PA-DM2-03': [page('08', 251)],
  'PA-DM2-04': [page('08', 250)],
  'PA-DM2-05': [page('08', 252)],
  'PA-DM2-06': [page('08', 253)],
  'PA-HTA-02': [page('09', 14)],
  'PA-CEL-01': [page('13', 43), page('14', 7)],
  'PA-CEL-02': [page('13', 43, 44), page('02', 81)],
  'PA-OBE-01': [page('12', 25)],
  'PA-OBE-02': [page('12', 25, 30)],
  'PA-OBE-04': [page('12', 33)],
  'PA-OBE-05': [page('12', 33)],
  'PA-OBE-06': [page('12', 33)],
  'PA-OBE-07': [page('12', 31)],
};

// Si alguno de los fragmentos ({ documentId, page }) es de una página de la pauta.
function fromGuidelineSource(id, fragments) {
  return (GUIDELINE_SOURCES[id] ?? []).some(({ document, pages }) =>
    fragments.some(({ documentId, page: fragmentPage }) => documentId === document && pages.includes(fragmentPage)),
  );
}

// Prepara la evaluación para un catálogo indexado (indexCatalog: foods, groups
// con nombre, food(id), recipe(id)). Resuelve los grupos y alimentos de las
// pautas por nombre una sola vez, y falla si alguno no está: un nombre que no
// coincide dejaría la pauta en 0 % sin avisar.
function createGuidelineEvaluator(catalog) {
  const { foodIs, itemGroupIs, missingGroups } = compileComponents(catalog.groups, categoriesOf);
  const foodNames = new Set(catalog.foods.map(({ name }) => name));
  const missing = missingGroups.map((name) => `grupo ${name}`);
  for (const { foods = [], exclude = [] } of Object.values(MATCHERS)) {
    for (const name of [...foods, ...exclude]) {
      if (!foodNames.has(name) && !ACCOUNT_FOODS.has(name)) missing.push(`alimento ${name}`);
    }
  }
  if (missing.length > 0) {
    throw new Error(`Pautas de adecuación: no están en el catálogo ${[...new Set(missing)].join(', ')}`);
  }

  // Los alimentos que representa un ítem: el suyo o los ingredientes de la
  // receta. Un ítem de grupo o no reconocido no representa ninguno.
  function itemFoods(item) {
    if (item.type === 'food') return [catalog.food(item.foodId)];
    if (item.type === 'recipe') return catalog.recipe(item.recipeId).ingredients.map(({ food }) => catalog.food(food.id));
    return [];
  }

  function itemIs(item, key) {
    if (item.type === 'food_group') return itemGroupIs(item.foodGroupId, key);
    return itemFoods(item).some((food) => foodIs(food, key));
  }

  // blockingItemIds: los ítems con un hallazgo bloqueante, que no cuentan para
  // ninguna pauta (CM-03). pathologies: nombres de las patologías del paciente
  // (CM-07). goal y goalCategories: su objetivo, en texto y por categoría (CM-08,
  // T61, T79).
  function evaluate(plan, { blockingItemIds = new Set(), pathologies = [], goal = null, goalCategories = [] } = {}) {
    const options = plan.meals.flatMap(({ mealType, options: mealOptions }) =>
      mealOptions
        .filter(({ items }) => items.length > 0)
        .map(({ items: allItems }) => {
          const items = allItems.filter((item) => !blockingItemIds.has(item.id));
          return {
            mealType,
            items,
            categories: new Set(items.flatMap((item) => itemCategories(item, catalog))),
            has: (key) => items.some((item) => itemIs(item, key)),
            hasAny: (key) => allItems.some((item) => itemIs(item, key)),
            itemsMatching: (key) => items.filter((item) => itemIs(item, key)),
            itemIs,
          };
        }),
    );
    const inMeals = (meals) => options.filter(({ mealType }) => meals.includes(mealType));
    // Los alimentos de esas comidas (ítems de alimento e ingredientes de receta)
    // que son del componente. Un ítem de grupo queda sin determinar (CM-05).
    const componentFoods = (meals, key, notCounted = []) =>
      inMeals(meals)
        .flatMap(({ items }) => items.flatMap(itemFoods))
        .filter((food) => !notCounted.includes(food.name) && foodIs(food, key));

    const tools = {
      mealsWithOptions: new Set(options.map(({ mealType }) => mealType)),
      inPlan: (key) => options.some((option) => option.has(key)),
      coverage: (keys) => keys.filter((key) => options.some((option) => option.has(key))).length,
      mealsWith: (key) => new Set(options.filter((option) => option.has(key)).map(({ mealType }) => mealType)).size,
      // Opciones de esas comidas que cumplen, entre las que entran en el
      // denominador (todas, o las que cumplen la condición previa).
      optionRatio(meals, predicate, eligible = () => true) {
        const pool = inMeals(meals).filter(eligible);
        return ratio(pool.filter(predicate).length, pool.length);
      },
      // De los alimentos del componente (ítems de alimento e ingredientes de
      // receta), los que son también de otro, o de alguno de otros: por ejemplo,
      // de los cereales, los integrales. Un ítem de grupo queda sin determinar.
      foodRatio(meals, key, preferred, notCounted = []) {
        const keys = [preferred].flat();
        const pool = componentFoods(meals, key, notCounted);
        return ratio(pool.filter((food) => keys.some((other) => foodIs(food, other))).length, pool.length);
      },
      wholeGrainRatio: (meals) => tools.foodRatio(meals, 'cereals', 'whole_grain', NOT_A_CEREAL_PORTION),
    };

    const patient = { pathologies, goal, goalCategories };
    const results = {};
    for (const guideline of GUIDELINES) {
      if (!APPLIES[sourceOf(guideline.id)](patient)) continue;
      results[guideline.id] = { level: guideline.level, ...guideline.evaluate(tools) };
    }
    return results;
  }

  return { evaluate };
}

// Suma los resultados de varias propuestas, pauta por pauta e indicador por
// indicador. Una pauta que no se aplicó a una propuesta no suma.
function sumGuidelines(resultsList) {
  const add = (target = { num: 0, den: 0 }, { num, den }) => ({ num: target.num + num, den: target.den + den });
  const totals = {};
  for (const results of resultsList) {
    for (const [id, { level, main, indicators, sameAs }] of Object.entries(results)) {
      const total = (totals[id] ??= { level, plans: 0, ...(sameAs ? { sameAs } : {}) });
      total.plans += 1;
      if (main) total.main = add(total.main, main);
      for (const [name, value] of Object.entries(indicators ?? {})) {
        total.indicators ??= {};
        total.indicators[name] = add(total.indicators[name], value);
      }
    }
  }
  return totals;
}

module.exports = {
  GUIDELINE_IDS,
  GUIDELINE_SOURCES,
  MATCHERS,
  createGuidelineEvaluator,
  sumGuidelines,
  goalCategoryFor,
  fromGuidelineSource,
};
