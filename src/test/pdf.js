// Lee un PDF generado: el texto de cada página, normalizado, y sus fragmentos con
// la posición en puntos (el origen es la esquina inferior izquierda de la hoja).
async function readPdf(buffer) {
  const { getDocumentProxy } = await import('unpdf');
  const document = await getDocumentProxy(new Uint8Array(buffer));
  const pages = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const { items } = await page.getTextContent();
    const [, , width, height] = page.view;
    pages.push({
      width,
      height,
      text: items.map(({ str, hasEOL }) => str + (hasEOL ? ' ' : '')).join('').replace(/\s+/g, ' ').trim(),
      items: items
        .filter(({ str }) => str.trim())
        .map(({ str, transform, width: itemWidth }) => ({ str, x: transform[4], y: transform[5], width: itemWidth })),
    });
  }
  const { info } = await document.getMetadata();
  return { pages, info, text: pages.map(({ text }) => text).join(' ') };
}

module.exports = { readPdf };
