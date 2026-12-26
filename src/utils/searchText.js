// Comparación de nombres sin distinguir mayúsculas ni tildes (T105): "mani"
// encuentra "Maní". La ñ se compara como n. Mismo criterio que utils/search.js del
// frontend. Se resuelve acá y no en la consulta porque Prisma no expresa
// `unaccent` en un where (docs/decisiones/busqueda-sin-distinguir-tildes.md, en el
// repo raíz).
function normalizeSearch(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

// Sin búsqueda, todos los nombres cumplen.
function matchesSearch(name, search) {
  return !search || normalizeSearch(name).includes(normalizeSearch(search));
}

function sameName(a, b) {
  return normalizeSearch(a) === normalizeSearch(b);
}

module.exports = { normalizeSearch, matchesSearch, sameName };
