const { PLATE_METHOD_SVG, COVER_SVG, COVER_FIELDS } = require('./index');

const A4 = { width: 595, height: 842 };
const MAX_BYTES = 50 * 1024;
// Lo que dibujan igual un navegador y las librerías de PDF en JavaScript.
const ALLOWED_ELEMENTS = ['svg', 'title', 'desc', 'g', 'path', 'rect', 'circle', 'ellipse', 'text'];

const elementsOf = (svg) => [...new Set([...svg.matchAll(/<([a-zA-Z]+)/g)].map((match) => match[1]))];
const textsOf = (svg) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]);
const viewBoxOf = (svg) => svg.match(/<svg[^>]* viewBox="([^"]+)"/)[1].split(' ').map(Number);

describe.each([
  ['ilustración del método del plato', PLATE_METHOD_SVG],
  ['carátula', COVER_SVG],
])('%s', (_name, svg) => {
  it('usa solo elementos SVG que admiten las librerías de PDF', () => {
    expect(elementsOf(svg).filter((element) => !ALLOWED_ELEMENTS.includes(element))).toEqual([]);
  });

  it('no depende de estilos ni de recursos externos', () => {
    expect(svg).not.toMatch(/href|url\(|style=|class=/);
  });

  it('pesa menos de 50 KB (RNF-12)', () => {
    expect(Buffer.byteLength(svg)).toBeLessThan(MAX_BYTES);
  });
});

describe('ilustración del método del plato', () => {
  const texts = textsOf(PLATE_METHOD_SVG);

  it('nombra los tres grupos del plato con su proporción', () => {
    expect(texts).toEqual(expect.arrayContaining(['Verduras', 'Proteínas', 'Hidratos', 'de carbono']));
    expect(texts.filter((text) => text === 'la mitad del plato')).toHaveLength(1);
    expect(texts.filter((text) => text === 'un cuarto del plato')).toHaveLength(2);
  });

  it('no lleva cantidades ni calorías (RF-35)', () => {
    expect(texts.join(' ')).not.toMatch(/\d|½|¼|gramo|caloría|kcal|porción|porciones/i);
  });

  it('aclara que los alimentos dibujados son ejemplos', () => {
    expect(texts).toContain('Los alimentos dibujados son ejemplos: elegí los de tu plan.');
  });
});

describe('carátula', () => {
  it('es una hoja A4 vertical', () => {
    expect(viewBoxOf(COVER_SVG)).toEqual([0, 0, A4.width, A4.height]);
  });

  it('tiene el rótulo y el campo de los datos fijos', () => {
    expect(textsOf(COVER_SVG)).toEqual(['Plan alimentario', 'Paciente', 'Fecha']);
    expect(Object.keys(COVER_FIELDS)).toEqual(['nutritionist', 'patient', 'date']);
  });

  it('el nombre de la nutricionista es opcional y trae su propio rótulo', () => {
    const { nutritionist, patient, date } = COVER_FIELDS;
    expect(nutritionist.optional).toBe(true);
    expect(nutritionist.label.text).toBe('Nutricionista');
    expect(nutritionist.label.y + nutritionist.label.fontSize).toBeLessThan(nutritionist.y);
    expect(patient.optional || date.optional).toBeFalsy();
  });

  it('no lleva la marca de NutrIA: el plan es del profesional', () => {
    expect(textsOf(COVER_SVG).join(' ')).not.toMatch(/nutria/i);
  });

  it('los campos entran en la hoja y no se superponen', () => {
    const fields = Object.values(COVER_FIELDS);
    fields.forEach((field, index) => {
      expect(field.x + field.width).toBeLessThanOrEqual(A4.width);
      expect(field.y + field.height).toBeLessThanOrEqual(A4.height);
      if (index > 0) {
        expect(field.y).toBeGreaterThanOrEqual(fields[index - 1].y + fields[index - 1].height);
      }
    });
  });
});
