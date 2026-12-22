const { COVER_SVG, COVER_FIELDS, PLATE_METHOD_SVG } = require('../../assets/plan');
const {
  SEASONAL_PRODUCE,
  ALL_YEAR_VEGETABLES,
  PURCHASE_ADVICE,
  GENERAL_NOTICE,
} = require('../../assets/plan/seasonalProduce');
const { toArgentinaDisplayDate } = require('../../utils/argentinaDate');
const { patientText, printable } = require('./patientText');

// El documento del plan que recibe el paciente (RF-50, RF-51; T64, DA-68), como
// definición de pdfmake. Función pura: el PDF lo genera src/lib/pdf.js. Recibe el
// plan de planRepository.findForExport, que ya trae solo lo que va en el PDF.

const A4 = { width: 595.28, height: 841.89 };
// El ancho útil (483 pt) es el de los campos de la carátula.
const MARGIN = 56;
const CONTENT_WIDTH = 483;
const GREEN = '#006e4e';

const MEAL_TITLES = { breakfast: 'Desayuno', lunch: 'Almuerzo', afternoon_snack: 'Merienda', dinner: 'Cena' };

const INTRO_SECTIONS = [
  ['situationalDiagnosis', 'Diagnóstico situacional'],
  ['objectives', 'Objetivos'],
  ['introduction', 'Introducción'],
];

// RF-32: las clínicas, estándar por patología, separadas de las que se redactan
// para cada paciente. Los títulos son para el paciente, no los de la pantalla.
const RECOMMENDATION_SECTIONS = [
  ['generalRecommendations', 'Generales'],
  ['contextualRecommendations', 'Para tu día a día'],
  ['clinicalRecommendations', 'Según tu diagnóstico'],
  ['thematicRecommendations', 'Otras recomendaciones'],
];

const heading = (text, style = 'h1') => ({ text, style });

// Un bloque que no se parte entre dos hojas. Si no entra en una sola, pdfmake lo
// reparte sin perder contenido.
const unbreakable = (stack) => ({ unbreakable: true, stack });

// Un título no queda solo al pie de la hoja. Si lo que sigue es corto, van juntos en
// un bloque. Un párrafo largo sí se puede partir, y ahí el título lo cuida
// pageBreakBefore, que es más caro: rearma el documento por cada título que mueve.
const SHORT_TEXT_LENGTH = 600;
const isShort = ({ text }) => typeof text !== 'string' || text.length <= SHORT_TEXT_LENGTH;

function withHeadings(headings, [first, ...rest]) {
  if (isShort(first)) return [unbreakable([...headings, first]), ...rest];
  return [...headings.map((node) => ({ ...node, headlineLevel: 1 })), first, ...rest];
}

// Un nodo por párrafo; un salto de línea simple se conserva dentro del párrafo.
function paragraphs(text) {
  return text.split(/\n\s*\n/).map((paragraph) => ({ text: paragraph, style: 'paragraph' }));
}

// Un nombre que no entra en las dos líneas de su campo se achica en vez de pisar
// lo que sigue. 0,55 es el ancho medio de una letra respecto del cuerpo.
function fieldFontSize({ width, fontSize }, text) {
  const capacity = (width / (fontSize * 0.55)) * 2 * 0.9;
  return text.length <= capacity ? fontSize : Math.max(8, fontSize * Math.sqrt(capacity / text.length));
}

function coverField(field, value) {
  const text = printable(value);
  return {
    text,
    absolutePosition: { x: field.x, y: field.y },
    fontSize: fieldFontSize(field, text),
    color: field.color,
    lineHeight: 1,
  };
}

function cover({ patient, nutritionist, approvedAt }, { includeNutritionist }) {
  const { nutritionist: nutritionistField, patient: patientField, date: dateField } = COVER_FIELDS;
  return [
    { svg: COVER_SVG, width: A4.width, absolutePosition: { x: 0, y: 0 } },
    ...(includeNutritionist
      ? [
          { ...coverField(nutritionistField.label, nutritionistField.label.text), fontSize: nutritionistField.label.fontSize, bold: true },
          coverField(nutritionistField, nutritionist.name),
        ]
      : []),
    coverField(patientField, `${patient.firstName} ${patient.lastName}`),
    // La fecha identifica la versión del plan: exportarlo de nuevo no la cambia.
    coverField(dateField, toArgentinaDisplayDate(approvedAt)),
    { text: '', pageBreak: 'after' },
  ];
}

// `groupTitle` va arriba del título de la primera sección que tenga texto.
function textSections(plan, sections, style, groupTitle) {
  const present = sections.map(([field, title]) => [title, patientText(plan[field])]).filter(([, text]) => text);
  return present.flatMap(([title, text], index) =>
    withHeadings([...(groupTitle && index === 0 ? [heading(groupTitle)] : []), heading(title, style)], paragraphs(text)),
  );
}

// Las recetas del plan, sin repetir y en el orden en que aparecen.
function planRecipes(plan) {
  const recipes = new Map();
  for (const { options } of plan.meals) {
    for (const { items } of options) {
      for (const { recipe } of items) {
        if (recipe && !recipes.has(recipe.id)) recipes.set(recipe.id, { ...recipe, anchor: `receta-${recipes.size + 1}` });
      }
    }
  }
  return recipes;
}

function planItem(item, recipes) {
  const name = printable(item.recipe?.name ?? item.foodName ?? item.foodGroupName ?? item.originalText ?? '');
  const anchor = recipes.get(item.recipe?.id)?.anchor;
  if (!anchor) return { text: name };
  return {
    text: [
      { text: name, linkToDestination: anchor, color: GREEN },
      { text: ' · receta incluida', style: 'note' },
    ],
  };
}

// La IA suele describir la opción repitiendo su título: no se imprime dos veces.
function optionDescription({ order, description }) {
  const text = patientText(description);
  return text && text.toLowerCase() !== `opción ${order}` ? text : null;
}

function mealOption(option, recipes) {
  const description = optionDescription(option);
  if (!description && option.items.length === 0) return [];
  return [
    {
      ...unbreakable([
        { text: `Opción ${option.order}`, style: 'h3' },
        ...(description ? [{ text: description }] : []),
        ...(option.items.length > 0 ? [{ ul: option.items.map((item) => planItem(item, recipes)), style: 'list' }] : []),
      ]),
      style: 'block',
    },
  ];
}

function meals(plan, recipes) {
  return plan.meals.flatMap((meal) => {
    const instructions = patientText(meal.instructions);
    const options = meal.options.flatMap((option) => mealOption(option, recipes));
    if (!instructions && options.length === 0) return [];
    // El fraccionamiento (RF-36) va entre el título y la primera opción.
    return withHeadings(
      [heading(MEAL_TITLES[meal.mealType]), ...(instructions ? [{ text: instructions, style: 'paragraph' }] : [])],
      options.length > 0 ? options : [{ text: '' }],
    );
  });
}

const asSentence = (names) => {
  const text = names.join(', ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
};

function seasonalProduce(season) {
  if (!season) return [];
  const { label, fruits, vegetables } = SEASONAL_PRODUCE[season];
  const row = (title, names) => ({ text: [{ text: `${title}: `, bold: true }, asSentence(names)], style: 'paragraph' });
  return [
    unbreakable([
      heading('Frutas y verduras de estación'),
      ...PURCHASE_ADVICE.map((text) => ({ text, style: 'paragraph' })),
      heading(label, 'h2'),
      row('Frutas', fruits),
      row('Verduras', vegetables),
      row('Verduras de todo el año', ALL_YEAR_VEGETABLES),
      { text: GENERAL_NOTICE, style: 'paragraph' },
    ]),
  ];
}

function recipeBlock(recipe) {
  const preparation = patientText(recipe.preparation);
  const finalNote = patientText(recipe.finalNote);
  return {
    ...unbreakable([
      { text: printable(recipe.name), style: 'h2', id: recipe.anchor },
      ...(recipe.ingredients.length > 0
        ? [
            { text: 'Ingredientes', style: 'h3' },
            {
              ul: recipe.ingredients.map(({ food, quantityDescription }) =>
                printable(quantityDescription ? `${food.name}: ${quantityDescription}` : food.name),
              ),
              style: 'list',
            },
          ]
        : []),
      ...(preparation ? [{ text: 'Preparación', style: 'h3' }, { text: preparation }] : []),
      ...(finalNote ? [{ text: finalNote, margin: [0, 6, 0, 0] }] : []),
    ]),
    style: 'block',
  };
}

function recipeSection(recipes) {
  return recipes.size > 0 ? withHeadings([heading('Recetas')], [...recipes.values()].map(recipeBlock)) : [];
}

// `season`: una clave de SEASONAL_PRODUCE, o null para no incluir la sección.
function planDocument(plan, { includeRecipes = true, includeNutritionist = true, season = null } = {}) {
  const recipes = includeRecipes ? planRecipes(plan) : new Map();
  return {
    pageSize: 'A4',
    pageMargins: MARGIN,
    language: 'es-AR',
    displayTitle: true,
    info: { title: 'Plan alimentario', ...(includeNutritionist && { author: plan.nutritionist.name }) },
    defaultStyle: { font: 'Roboto', fontSize: 12, lineHeight: 1.25, color: '#12221c' },
    styles: {
      h1: { fontSize: 18, bold: true, color: GREEN, margin: [0, 14, 0, 6] },
      h2: { fontSize: 14, bold: true, margin: [0, 8, 0, 4] },
      h3: { bold: true, margin: [0, 4, 0, 2] },
      paragraph: { margin: [0, 0, 0, 8] },
      block: { margin: [0, 0, 0, 10] },
      list: { margin: [4, 2, 0, 0] },
      note: { fontSize: 10, color: '#586f66' },
    },
    content: [
      ...cover(plan, { includeNutritionist }),
      // Abre la segunda hoja: más abajo, según el largo de los textos, no entraría y
      // dejaría media hoja en blanco.
      { svg: PLATE_METHOD_SVG, width: CONTENT_WIDTH, margin: [0, 0, 0, 12] },
      ...textSections(plan, INTRO_SECTIONS, 'h1'),
      ...meals(plan, recipes),
      ...textSections(plan, RECOMMENDATION_SECTIONS, 'h2', 'Recomendaciones'),
      ...seasonalProduce(season),
      ...recipeSection(recipes),
    ],
    footer: (page, pages) =>
      page === 1 ? null : { text: `Página ${page} de ${pages}`, style: 'note', alignment: 'center', margin: [0, 16, 0, 0] },
    // Un título marcado (ver withHeadings) pasa a la hoja siguiente si después de él
    // no quedó nada, o solo otros títulos.
    pageBreakBefore: (node, { getFollowingNodesOnPage, getPreviousNodesOnPage }) =>
      Boolean(node.headlineLevel) &&
      getPreviousNodesOnPage().length > 0 &&
      getFollowingNodesOnPage().every(({ headlineLevel }) => headlineLevel),
  };
}

module.exports = { planDocument };
