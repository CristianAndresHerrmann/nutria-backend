// Frutas y verduras de estación y orientación de compra (RF-32, DA-54). Origen S:
// las listas y las frases son las de las fuentes, sin agregar contenido. Un cambio
// acá necesita su fuente: ver docs/decisiones/contenido-de-estacion-en-el-pdf.md
// (repo raíz). Las fuentes no se imprimen en el PDF (DA-68):
// - MAN: Ministerio de Salud de la Nación, Manual para la aplicación de las Guías
//   Alimentarias para la Población Argentina, 2018.
// - GAPA: Ministerio de Salud de la Nación, Guías alimentarias para la población
//   argentina, 2016.

// MAN p. 46, tabla "Cada estación del año posee frutas y verduras de distintos
// sabores y colores".
const SEASONAL_PRODUCE = {
  autumn: {
    label: 'Otoño',
    fruits: ['limón', 'mandarina', 'manzana', 'naranja', 'pomelo', 'pera', 'kiwi'],
    vegetables: ['berenjena', 'brócoli', 'calabaza', 'cebolla', 'repollo', 'zapallo'],
  },
  winter: {
    label: 'Invierno',
    fruits: ['limón', 'mandarina', 'naranja', 'pomelo'],
    vegetables: ['brócoli', 'papa', 'repollo', 'ajo', 'arvejas', 'radicheta', 'puerro'],
  },
  spring: {
    label: 'Primavera',
    fruits: ['ananá', 'banana', 'frutilla', 'manzana'],
    vegetables: ['alcaucil', 'coliflor', 'radicheta', 'repollo', 'zapallito verde'],
  },
  summer: {
    label: 'Verano',
    fruits: ['ananá', 'cereza', 'ciruela', 'damasco', 'durazno', 'melón', 'sandía', 'uvas', 'pelón', 'higos'],
    vegetables: ['berenjena', 'calabaza', 'pimiento o morrón', 'pepino', 'tomate', 'zapallito verde', 'zapallo'],
  },
};

const ALL_YEAR_VEGETABLES = ['acelga', 'espinaca', 'lechuga', 'rabanitos', 'remolacha', 'rúcula', 'zanahoria'];

const PURCHASE_ADVICE = [
  // GAPA p. 26
  'Las frutas y verduras de estación son más accesibles y de mejor calidad.',
  // MAN p. 46
  'Cuando aumenta su disponibilidad, baja el precio. Es bueno averiguar sobre ferias barriales, sitios de ' +
    'comercialización de productores locales o mercados regionales.',
];

// La lista no se cruza con las condiciones del paciente (DA-54).
const GENERAL_NOTICE =
  'Es una orientación general de compra, igual para todas las personas. Puede nombrar alimentos que tu plan no ' +
  'incluye: seguí siempre lo que indica tu plan.';

module.exports = { SEASONAL_PRODUCE, ALL_YEAR_VEGETABLES, PURCHASE_ADVICE, GENERAL_NOTICE };
