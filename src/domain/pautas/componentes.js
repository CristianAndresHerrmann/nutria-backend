const { descendantIds } = require('../../utils/foodGroupTree');

// Qué cuenta para cada componente de las pautas de adecuación nutricional
// (docs/pautas-de-adecuacion.md, repo raíz). Lo usan la evaluación de las
// propuestas (scripts/adequacy-guidelines.js) y el orden de las recetas
// candidatas de la generación (recipePriority.js, T51, DA-60), así miden y
// ordenan con la misma definición. Las pautas no son reglas: no generan
// hallazgos (DA-41).

const MEAT_GROUPS = ['Carnes', 'Aves', 'Pescados', 'Mariscos'];
const VEGETABLE_GROUPS = ['Verduras de hoja', 'Hortalizas de fruto', 'Bulbos, raíces y tallos', 'Coles, flores y hongos'];

// CM-04: integral es un cereal con fibra, salvo Cebada perlada (el perlado le
// quita el salvado) y Granola (suele tener azúcar agregada). Los salvados son un
// agregado, no una porción de cereal: salen del denominador. Como es una regla y
// no una lista, cuenta también los alimentos propios de cada nutricionista.
const NOT_WHOLE_GRAINS = ['Cebada perlada', 'Granola'];
const NOT_A_CEREAL_PORTION = ['Salvado de avena', 'Salvado de trigo'];
// CM-06: cortes magros de carnes rojas (el subgrupo Carnes).
const LEAN_CUTS = ['Carne vacuna magra', 'Carne picada magra', 'Lomo de cerdo', 'Hígado vacuno'];
// PA-CEL-02: cereales y harinas sin gluten de la lista (V). Galletas de arroz
// integral es un alimento propio de la cuenta de los casos (T51).
const GLUTEN_FREE_CEREALS = [
  'Arroz blanco',
  'Arroz integral',
  'Arroz parboil',
  'Harina de maíz (polenta)',
  'Quinoa',
  'Amaranto',
  'Harina de arroz',
  'Almidón de maíz',
  'Fécula de mandioca',
  'Pan sin TACC',
  'Premezcla sin TACC',
  'Fideos sin TACC',
  'Fideos de arroz',
  'Galletitas sin TACC',
  'Tostadas de arroz',
  'Copos de maíz sin TACC',
  'Galletas de arroz integral',
];
// CM-11: quesos blandos (V, T51), los de alta o muy alta humedad. Queso rallado
// (CM-10) y Queso de cabra (los hay blandos y duros) quedan sin determinar.
const SOFT_CHEESES = [
  'Queso fresco',
  'Queso fresco descremado',
  'Queso untable',
  'Queso untable descremado',
  'Ricota',
  'Ricota descremada',
  'Queso port salut',
  'Mozzarella',
];
const CHEESES_NOT_DETERMINED = ['Queso rallado', 'Queso de cabra'];
// PA-GEN-15: los alimentos de consumo opcional que nombra la GAPA, por tipo.
const GAPA_OPTIONAL = { 'grasas sólidas o mayonesa': 'solid_fats', 'azúcar y dulces': 'sugar_sweets', 'galletitas dulces y pastelería': 'sweet_bakery' };

// Cada componente (CM-02). Un alimento cuenta si:
// - no está en exclude (los condimentos de CM-10, que no cuentan como porción);
// - y está en foods, o está en el subárbol de uno de los groups y cumple
//   category y namePattern, si los tiene.
// Un ítem de grupo cuenta si está comprendido en uno de los groups (un grupo más
// amplio no cuenta), salvo en los componentes con category o namePattern: "un
// cereal" no asegura que sea integral.
const MATCHERS = {
  vegetable: { groups: VEGETABLE_GROUPS, exclude: ['Ajo'] },
  vegetables: { groups: ['Verduras'], exclude: ['Ajo'] },
  fresh_fruit: { groups: ['Frutas frescas'], exclude: ['Limón'] },
  fruits: { groups: ['Frutas'], exclude: ['Limón'] },
  legumes: { groups: ['Legumbres'] },
  cereals: { groups: ['Cereales y derivados'] },
  // CM-04.
  whole_grain: { groups: ['Cereales y derivados'], category: 'fiber', exclude: [...NOT_WHOLE_GRAINS, ...NOT_A_CEREAL_PORTION] },
  // PA-OBE-06: copos de cereal sin azúcar agregado.
  plain_flakes: { foods: ['Copos de maíz sin azúcar', 'Copos de maíz sin TACC'] },
  dairy: { groups: ['Lácteos'], exclude: ['Queso rallado'] },
  // CM-05: "descremada" o "descremado" en el nombre, más la Ricota, que es magra
  // aunque sea entera.
  low_fat_dairy: { groups: ['Lácteos'], namePattern: /descremad[ao]/i, foods: ['Ricota'] },
  eggs: { groups: ['Huevos'] },
  meats: { groups: MEAT_GROUPS },
  meats_or_eggs: { groups: [...MEAT_GROUPS, 'Huevos'] },
  oils: { groups: ['Aceites'] },
  fish: { groups: ['Pescados'] },
  nuts_seeds: { groups: ['Frutos secos y semillas'] },
  tubers: { groups: ['Tubérculos y choclo'] },
  plate_protein: { groups: [...MEAT_GROUPS, 'Huevos', 'Quesos'], exclude: ['Queso rallado'] },
  complex_carb: { groups: ['Legumbres', 'Cereales y derivados', 'Tubérculos y choclo'] },
  dinner_carb: { groups: ['Cereales y derivados', 'Legumbres', 'Tubérculos y choclo'] },
  healthy_fat: { groups: ['Aceites', 'Frutas oleosas', 'Frutos secos y semillas'] },
  sugars: { groups: ['Azúcares y edulcorantes'] },
  sweetener: { foods: ['Edulcorante'] },
  oily_fish: { foods: ['Caballa', 'Salmón', 'Atún al natural', 'Atún en aceite', 'Sardinas en lata'] },
  olive_oil: { foods: ['Aceite de oliva'] },
  // PA-HTA-02: Limón y Ajo sí cuentan (CM-10).
  salt_substitutes: {
    foods: [
      'Limón',
      'Vinagre',
      'Cebolla',
      'Cebolla de verdeo',
      'Puerro',
      'Ajo',
      'Orégano',
      'Perejil',
      'Laurel',
      'Pimentón',
      'Ají molido',
      'Pimienta',
      'Comino',
      'Nuez moscada',
      'Albahaca',
    ],
  },
  gluten_free_cereals: { foods: GLUTEN_FREE_CEREALS },
  gluten_free_carb: { foods: [...GLUTEN_FREE_CEREALS, 'Papa', 'Batata', 'Mandioca', 'Choclo'], groups: ['Legumbres'] },
  red_meat: { groups: ['Carnes'] },
  lean_cut: { foods: LEAN_CUTS },
  // Pautas de preferencia de la GAPA (T51): la opción saludable frente a la que
  // conviene limitar, en cada aspecto.
  fats: { groups: ['Aceites', 'Frutas oleosas', 'Frutos secos y semillas', 'Grasas sólidas y cremas'], foods: ['Mayonesa'] },
  cheeses: { groups: ['Quesos'] },
  soft_cheese: { foods: SOFT_CHEESES },
  cheese_not_determined: { foods: CHEESES_NOT_DETERMINED },
  solid_fats: { groups: ['Grasas sólidas y cremas'], foods: ['Mayonesa'] },
  sugar_sweets: { groups: ['Dulces y confituras'], foods: ['Azúcar', 'Azúcar mascabo'], exclude: ['Cacao amargo en polvo'] },
  sweet_bakery: { foods: ['Galletitas dulces simples', 'Bizcochos de grasa'] },
  sodium_sources: { groups: ['Fiambres y embutidos'], foods: ['Sal fina', 'Caldo en cubo'] },
  spices: { groups: ['Sal, especias y hierbas'], exclude: ['Sal fina', 'Sal con bajo contenido de sodio'] },
  // PA-OBE-07 (V).
  optional_foods: {
    groups: ['Fiambres y embutidos'],
    foods: [
      'Galletitas dulces simples',
      'Bizcochos de grasa',
      'Hígado vacuno',
      'Hígado de pollo',
      'Manteca',
      'Margarina',
      'Dulce de leche',
      'Mermelada',
      'Mermelada reducida en azúcar',
      'Mayonesa',
      'Kétchup',
      'Mostaza',
      'Salsa de soja',
    ],
  },
};

// CM-07 y CM-08: a quién se aplica cada fuente. Desde T61 el objetivo tiene una
// categoría, y desde T79 varias: las OBE se aplican si una es lose_weight. Un
// paciente sin categoría cae al criterio de T58: "bajar de peso" en el texto (V).
const goalCategoryFor = (goal) => (/bajar de peso/i.test(goal ?? '') ? 'lose_weight' : 'other');
const goalCategoriesOf = ({ goal, goalCategories }) =>
  goalCategories?.length ? goalCategories : [goalCategoryFor(goal)];

const APPLIES = {
  GEN: () => true,
  DM2: ({ pathologies }) => pathologies.includes('Diabetes'),
  HTA: ({ pathologies }) => pathologies.includes('Hipertensión'),
  CEL: ({ pathologies }) => pathologies.includes('Celiaquía'),
  OBE: (patient) => goalCategoriesOf(patient).includes('lose_weight'),
};

// Resuelve los componentes contra la jerarquía de grupos ({ id, name, parentId },
// completa). Devuelve foodIs(food, key) e itemGroupIs(foodGroupId, key), y los
// grupos que no encontró: la evaluación falla con ellos; el orden de la
// generación los ignora, porque el catálogo de otra instalación puede no tenerlos.
// categoriesOf(food) da las categorías del alimento, en el formato del catálogo.
function compileComponents(groups, categoriesOf) {
  const groupIdByName = new Map(groups.map((group) => [group.name, group.id]));
  const missingGroups = [];
  const compiled = {};
  for (const [key, { groups: groupNames = [], foods = [], exclude = [], category, namePattern }] of Object.entries(MATCHERS)) {
    const groupIds = new Set();
    for (const name of groupNames) {
      if (!groupIdByName.has(name)) missingGroups.push(name);
      else for (const id of descendantIds(groups, groupIdByName.get(name))) groupIds.add(id);
    }
    compiled[key] = { groupIds, foods: new Set(foods), exclude: new Set(exclude), category, namePattern };
  }

  function foodIs(food, key) {
    const { groupIds, foods, exclude, category, namePattern } = compiled[key];
    if (exclude.has(food.name)) return false;
    if (foods.has(food.name)) return true;
    if (!groupIds.has(food.foodGroupId)) return false;
    if (category && !categoriesOf(food).includes(category)) return false;
    return !namePattern || namePattern.test(food.name);
  }

  function itemGroupIs(foodGroupId, key) {
    const { groupIds, category, namePattern } = compiled[key];
    return !category && !namePattern && groupIds.has(foodGroupId);
  }

  return { foodIs, itemGroupIs, missingGroups: [...new Set(missingGroups)] };
}

module.exports = {
  MATCHERS,
  NOT_A_CEREAL_PORTION,
  LEAN_CUTS,
  GLUTEN_FREE_CEREALS,
  SOFT_CHEESES,
  CHEESES_NOT_DETERMINED,
  GAPA_OPTIONAL,
  APPLIES,
  goalCategoryFor,
  goalCategoriesOf,
  compileComponents,
};
