const { planDocument } = require('./planDocument');
const { renderPdf } = require('../../lib/pdf');
const { readPdf } = require('../../test/pdf');
const { withUsageText } = require('../generacion/planTexts');
const { SEASONAL_PRODUCE, ALL_YEAR_VEGETABLES } = require('../../assets/plan/seasonalProduce');
const LARGEST_PLAN = require('./fixtures/plan-mas-grande.json');

// Umbral de RNF-12 (DA-68): lo que tarda en bajar con datos móviles.
const MAX_BYTES = 500 * 1024;
const MARGIN = 56;

// Cada prueba genera y lee PDF reales: con la máquina ocupada tarda más que los 5 s
// por defecto.
vi.setConfig({ testTimeout: 30000 });

const item = (fields) => ({ foodName: null, foodGroupName: null, originalText: null, recipe: null, ...fields });

const TART = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Tarta de acelga ficticia',
  preparation: '1. Cocinar la acelga.\n2. Hornear.',
  finalNote: 'Rinde 4 porciones.',
  ingredients: [
    { quantityDescription: '1 atado', food: { name: 'Acelga' } },
    { quantityDescription: null, food: { name: 'Orégano' } },
  ],
};

// Un plan ficticio con la forma de findForExport.
const PLAN = {
  approvedAt: new Date('2026-12-22T01:00:00Z'),
  situationalDiagnosis: 'Diagnóstico ficticio con ñ y acentos: áéíóú. (F1.3–F1.5)',
  objectives: 'Objetivo ficticio.',
  introduction: 'Introducción ficticia.',
  generalRecommendations: 'Recomendación general ficticia.',
  contextualRecommendations: 'Recomendación contextual ficticia.',
  clinicalRecommendations: 'Sodio\nRecomendación clínica ficticia.',
  thematicRecommendations: null,
  patient: { firstName: 'Íñigo', lastName: 'Muñoz' },
  nutritionist: { name: 'Lic. Ágata Núñez' },
  meals: [
    {
      mealType: 'breakfast',
      instructions: 'Dividilo en dos momentos de la mañana.',
      options: [
        { order: 1, description: 'Opción 1', items: [item({ foodName: 'Avena' }), item({ foodGroupName: 'Frutas frescas' })] },
        { order: 2, description: 'Para llevar', items: [item({ recipe: TART })] },
      ],
    },
    { mealType: 'lunch', instructions: null, options: [{ order: 1, description: null, items: [item({ recipe: TART })] }] },
    { mealType: 'dinner', instructions: null, options: [] },
  ],
};

const exportPdf = async (plan, options) => {
  const buffer = await renderPdf(planDocument(plan, options));
  return { buffer, ...(await readPdf(buffer)) };
};

// Todo el texto queda dentro de los márgenes; el pie de página, en el de abajo.
function expectInsideMargins(pages) {
  for (const { items, width } of pages.slice(1)) {
    for (const { str, x, y, width: itemWidth } of items) {
      const footer = /^Página \d+ de \d+$/.test(str) || y < MARGIN;
      expect(x, str).toBeGreaterThanOrEqual(MARGIN - 1);
      expect(x + itemWidth, str).toBeLessThanOrEqual(width - MARGIN + 1);
      if (!footer) expect(y, str).toBeGreaterThanOrEqual(MARGIN);
      else expect(items.filter((other) => other.y < MARGIN).map((other) => other.str).join('')).toMatch(/^Página \d+ de \d+$/);
    }
  }
}

describe('PDF del plan (RF-50, RF-51)', () => {
  it('lleva las secciones en orden, en A4 y con la carátula completa', async () => {
    const { pages, text, info, buffer } = await exportPdf(PLAN, { season: 'summer' });

    const sections = [
      'Método del plato', 'Diagnóstico situacional', 'Objetivos', 'Introducción', 'Desayuno', 'Almuerzo Opción 1',
      'Recomendaciones', 'Frutas y verduras de estación', 'Recetas',
    ];
    const positions = sections.map((section) => text.indexOf(section));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    // La ilustración abre la segunda hoja, y el texto arranca en la misma.
    expect(pages[1].text).toMatch(/^Método del plato.*Diagnóstico situacional/);

    for (const { width, height } of pages) {
      expect(Math.round(width)).toBe(595);
      expect(Math.round(height)).toBe(842);
    }
    // La aprobación fue el 21 a la noche en Argentina, aunque en UTC ya era 22.
    for (const value of ['Plan alimentario', 'Íñigo Muñoz', '21/12/2026', 'Nutricionista', 'Lic. Ágata Núñez']) {
      expect(pages[0].text).toContain(value);
    }
    expect(info).toMatchObject({ Title: 'Plan alimentario', Author: 'Lic. Ágata Núñez' });
    expect(buffer.includes('/FontFile2')).toBe(true);
    expectInsideMargins(pages);
  });

  it('muestra las comidas con su fraccionamiento, y omite lo vacío y lo repetido', async () => {
    const { text } = await exportPdf(PLAN);

    expect(text).toContain('Dividilo en dos momentos de la mañana.');
    expect(text).toContain('Para llevar');
    expect(text).toContain('Frutas frescas');
    expect(text).not.toContain('Opción 1 Opción 1');
    expect(text).not.toContain('Cena');
    expect(text).not.toContain('Otras recomendaciones');
    expect(text).toContain('Según tu diagnóstico Sodio Recomendación clínica ficticia.');
  });

  it('no lleva hallazgos, citas, códigos, ids ni la marca NutrIA, aunque el plan los traiga', async () => {
    const { text, info } = await exportPdf({
      ...PLAN,
      id: '22222222-2222-4222-8222-222222222222',
      findings: [{ message: 'Hallazgo ficticio bloqueante' }],
      citations: [{ title: 'Guía citada ficticia' }],
      aiGenerations: [{ provider: 'proveedor-ficticio', templateVersion: 'plan_proposal_v16' }],
    });

    expect(text).not.toMatch(/hallazgo|bloqueante|guía citada|proveedor-ficticio|plan_proposal|undefined|null|\[object/i);
    expect(text).not.toMatch(/\bF\d+(\.\d+)?\b|[0-9a-f]{8}-[0-9a-f]{4}-/i);
    expect(`${text} ${JSON.stringify(info)}`).not.toMatch(/nutr\s?ia\b/i);
  });

  it('las recetas van una sola vez, y cada ítem dice que está incluida', async () => {
    const { text } = await exportPdf(PLAN);

    expect(text.split('Ingredientes')).toHaveLength(2);
    expect(text).toContain('Acelga: 1 atado');
    expect(text).toContain('Rinde 4 porciones.');
    expect(text.split('Tarta de acelga ficticia · receta incluida')).toHaveLength(3);
  });

  it('sin recetas, el plan conserva el nombre de la receta pero no su preparación', async () => {
    const { text } = await exportPdf(PLAN, { includeRecipes: false });

    expect(text).toContain('Tarta de acelga ficticia');
    expect(text).not.toMatch(/Recetas|Ingredientes|Hornear|receta incluida/);
  });

  it('sin el nombre de la nutricionista no queda el rótulo ni el autor', async () => {
    const { text, info } = await exportPdf(PLAN, { includeNutritionist: false });

    expect(text).not.toMatch(/Nutricionista|Ágata/);
    expect(info.Author).toBeUndefined();
  });

  it.each(Object.entries(SEASONAL_PRODUCE))('la estación %s lleva sus listas y las de todo el año, sin las fuentes', async (season, { label, fruits, vegetables }) => {
    const { text } = await exportPdf(PLAN, { season });

    expect(text).toContain(label);
    for (const name of [...fruits, ...vegetables, ...ALL_YEAR_VEGETABLES]) expect(text.toLowerCase()).toContain(name);
    expect(text).not.toMatch(/Fuentes|Manual para|Guías alimentarias|p\. \d/i);
  });

  it('sin estación no lleva la sección', async () => {
    expect((await exportPdf(PLAN, { season: null })).text).not.toContain('de estación');
  });

  it('un nombre largo se achica y no pisa el campo que sigue', async () => {
    const { pages } = await exportPdf({ ...PLAN, patient: { firstName: 'Nombre '.repeat(12).trim(), lastName: 'Apellido '.repeat(12).trim() } });

    const lowest = Math.min(...pages[0].items.filter(({ str }) => /Nombre|Apellido/.test(str)).map(({ y }) => y));
    const label = pages[0].items.find(({ str }) => str === 'Fecha').y;
    expect(lowest).toBeGreaterThan(label + 12);
  });
});

describe('tamaño y contenido completo (RNF-12)', () => {
  // El plan con más recetas de la corrida t83-v16-lenguaje (caso C5 de T41, 16
  // opciones y 16 recetas del seed), con el texto de uso que lleva todo plan.
  const largest = { ...LARGEST_PLAN, approvedAt: new Date(LARGEST_PLAN.approvedAt), generalRecommendations: withUsageText(null) };

  it('el plan más grande de los casos de T41 pesa menos que el umbral y no corta nada', async () => {
    const { buffer, pages, text } = await exportPdf(largest, { season: 'summer' });

    expect(buffer.length).toBeLessThan(MAX_BYTES);
    expectInsideMargins(pages);
    // Cada receta entra completa en una hoja.
    const recipes = largest.meals.flatMap(({ options }) => options.flatMap(({ items }) => items.flatMap(({ recipe }) => recipe ?? [])));
    for (const recipe of recipes) {
      const page = pages.find(({ text: content }) => content.includes(`${recipe.name} Ingredientes`));
      expect(page, recipe.name).toBeDefined();
      expect(page.text, recipe.name).toContain(recipe.finalNote);
    }
    expect(text).toContain('Cada comida tiene varias opciones');
  });

  it('ningún título queda solo al pie de una hoja', async () => {
    // Un relleno variable mueve los títulos por toda la hoja.
    const titles = /(Desayuno|Almuerzo|Merienda|Cena|Recomendaciones|Generales|Para tu día a día|Recetas)$/;
    for (const lines of [4, 9, 14, 19, 24, 29]) {
      const introduction = Array.from({ length: lines }, (_, index) => `Línea ${index + 1}.`).join('\n');
      const { pages } = await exportPdf({ ...largest, introduction });
      for (const { text } of pages.slice(1)) expect(text.replace(/ ?Página \d+ de \d+$/, '')).not.toMatch(titles);
    }
  });

  it('un título seguido de un párrafo largo tampoco queda solo, y el párrafo se puede partir', async () => {
    const long = 'Texto largo ficticio que sigue y sigue. '.repeat(60).trim();
    for (const lines of [20, 24, 28, 32]) {
      const introduction = Array.from({ length: lines }, (_, index) => `Línea ${index + 1}.`).join('\n');
      const { pages, text } = await exportPdf({ ...PLAN, situationalDiagnosis: introduction, objectives: long, introduction: null, meals: [] });
      for (const page of pages.slice(1)) expect(page.text.replace(/ ?Página \d+ de \d+$/, '')).not.toMatch(/Objetivos$/);
      expect(text.match(/sigue\./g)).toHaveLength(60);
    }
  });

  it('un plan en los topes del schema no pierde texto ni se sale de la hoja', async () => {
    const words = (prefix, length) => {
      let text = '';
      for (let index = 1; text.length + 12 < length; index += 1) text += `${prefix}${index} `;
      return `${text}${prefix}fin`;
    };
    const textFields = [
      'situationalDiagnosis', 'introduction', 'objectives', 'generalRecommendations',
      'contextualRecommendations', 'clinicalRecommendations', 'thematicRecommendations',
    ];
    const plan = {
      ...PLAN,
      ...Object.fromEntries(textFields.map((field, index) => [field, words(`t${index}x`, 10000)])),
      meals: ['breakfast', 'lunch', 'afternoon_snack', 'dinner'].map((mealType, meal) => ({
        mealType,
        instructions: words(`m${meal}x`, 500),
        options: Array.from({ length: 10 }, (_, option) => ({
          order: option + 1,
          description: words(`d${meal}o${option}x`, 500),
          items: Array.from({ length: 15 }, (__, index) => item({ originalText: words(`i${meal}o${option}n${index}x`, 300) })),
        })),
      })),
    };

    const { buffer, pages, text } = await exportPdf(plan, { season: 'summer' });

    const missing = [
      ...textFields.map((_, index) => `t${index}xfin`),
      ...plan.meals.flatMap(({ options }, meal) => [
        `m${meal}xfin`,
        ...options.flatMap(({ items }, option) => [`d${meal}o${option}xfin`, ...items.map((_, index) => `i${meal}o${option}n${index}xfin`)]),
      ]),
    ].filter((word) => !text.includes(word));
    expect(missing).toEqual([]);
    expectInsideMargins(pages);
    expect(buffer.length).toBeLessThan(MAX_BYTES);
  }, 60000);
});
