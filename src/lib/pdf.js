const pdfmake = require('pdfmake');
const FONTS = require('pdfmake/fonts/Roboto');

// Único lugar que conoce la librería de PDF (DA-68): recibe una definición de
// pdfmake y devuelve el archivo. Las fuentes van embebidas (solo los caracteres
// usados), así el PDF se ve igual en cualquier dispositivo.
const FONT_FILES = new Set(Object.values(FONTS.Roboto));

pdfmake.setFonts(FONTS);
// Un documento no puede bajar nada de la red ni leer otro archivo del servidor.
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((path) => FONT_FILES.has(path));

function renderPdf(definition) {
  return pdfmake.createPdf(definition).getBuffer();
}

module.exports = { renderPdf };
