const fs = require('node:fs');
const path = require('node:path');

// Recursos gráficos fijos del plan (RF-33, DA-67), iguales para todos los
// pacientes. Van al PDF como SVG, en puntos: 1 unidad del dibujo es 1 pt impreso.
const readSvg = (fileName) => fs.readFileSync(path.join(__dirname, fileName), 'utf8');

const PLATE_METHOD_SVG = readSvg('metodo-del-plato.svg');
const COVER_SVG = readSvg('caratula.svg');

// Espacio en blanco de la carátula para cada dato, medido desde la esquina
// superior izquierda de la hoja. Los nombres admiten dos líneas. El de la
// nutricionista es opcional y encabeza la hoja, sobre la franja verde: su rótulo no
// está en el dibujo, para que al omitirlo no quede suelto.
const COVER_FIELDS = {
  nutritionist: {
    optional: true,
    label: { text: 'Nutricionista', x: 56, y: 70, fontSize: 12, color: '#cfe6dc' },
    x: 56,
    y: 90,
    width: 483,
    height: 64,
    fontSize: 24,
    color: '#f9fdfb',
  },
  patient: { x: 56, y: 518, width: 483, height: 48, fontSize: 18, color: '#12221c' },
  date: { x: 56, y: 608, width: 483, height: 24, fontSize: 18, color: '#12221c' },
};

module.exports = { PLATE_METHOD_SVG, COVER_SVG, COVER_FIELDS };
