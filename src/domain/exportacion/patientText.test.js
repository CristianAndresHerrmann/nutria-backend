const { patientText, printable } = require('./patientText');
const { clinicalRecommendationsText } = require('../generacion/planTexts');

describe('patientText', () => {
  it.each([
    // Restos reales de las mediciones de T83.
    ['Conservar en la heladera y calentar en microondas. (F4.4-5; F1.3-5; F2.3)', 'Conservar en la heladera y calentar en microondas.'],
    ['Elegí agua (F1.3–F1.5).', 'Elegí agua.'],
    ['Sumá verduras F1.2 y F1.3.', 'Sumá verduras.'],
    ['Sumá verduras [F1].', 'Sumá verduras.'],
    ['Sumá verduras (F1, F2.1 y F10.12) en la cena.', 'Sumá verduras en la cena.'],
  ])('quita los códigos de fragmento: %s', (text, expected) => {
    expect(patientText(text)).toBe(expected);
  });

  it.each([
    'Cociná 1/2 taza de arroz (15 minutos) y 1.5 litros de agua.',
    'Elegí yogur (natural, sin azúcar); evitá los fritos.',
    'Vitamina B12, omega 3 y F1 en la tele.',
    '1. Hervir.\n2. Servir.\n\nRinde 2 porciones.',
    'Paciente con HbA1c 6.5.',
  ])('no toca un texto sin restos: %s', (text) => {
    expect(patientText(text)).toBe(text);
  });

  it('quita el aviso interno de las recomendaciones que no entraron en el plan', () => {
    const recommendations = [{ title: 'Sodio', text: 'Evitá la sal.' }, { title: 'Otra', text: 'x'.repeat(300) }];
    const two = [...recommendations, { title: 'Tercera', text: 'x'.repeat(300) }];

    expect(patientText(clinicalRecommendationsText(recommendations, 200))).toBe('Sodio\nEvitá la sal.');
    expect(patientText(clinicalRecommendationsText(two, 200))).toBe('Sodio\nEvitá la sal.');
  });

  it('sin texto, o solo con restos, devuelve null', () => {
    expect([null, undefined, '', '  ', '(F1.2)'].map(patientText)).toEqual([null, null, null, null, null]);
  });

  it('cambia o quita los caracteres que la fuente no tiene', () => {
    expect(patientText('Mezclar → servir 🥗')).toBe('Mezclar - servir');
    expect(printable('Ensalada 🥗 de Ñoquis ✓')).toBe('Ensalada  de Ñoquis');
  });
});
