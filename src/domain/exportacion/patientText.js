const { OMITTED_NOTICE_PATTERN } = require('../generacion/planTexts');

// Los textos del plan como los lee el paciente (T64, DA-68). Un plan aprobado no
// se edita, así que lo interno que haya quedado en un texto se quita al armar el
// PDF; el texto guardado no cambia.

// Los códigos de fragmento del RAG que la limpieza de la generación no reconoce
// (DA-59, DA-66): "(F1.3–F1.5)", "(F4.4-5; F1.3-5; F2.3)", "F1.2 y F1.3".
const RANGE = String.raw`(?:\s*[-–]\s*F?\d{1,2}(?:\.\d{1,2})?)?`;
const ANY_CODE = String.raw`F\d{1,2}(?:\.\d{1,2})?${RANGE}`;
const SENTENCE_CODE = String.raw`F\d{1,2}\.\d{1,2}${RANGE}`;
const SEPARATOR = String.raw`\s*(?:[;,]|\by\b|\be\b)\s*`;
const list = (code) => `${code}(?:${SEPARATOR}(?:${code}|\\d{1,2}))*`;

const BRACKETED_CODES = new RegExp(String.raw`[^\S\n]*[([]\s*${list(ANY_CODE)}\s*[)\]]`, 'g');
// Sin paréntesis se exige el número de oración, que ningún otro texto usa.
const LOOSE_CODES = new RegExp(String.raw`[^\S\n]*(?<![\p{L}\d])${SENTENCE_CODE}(?:${SEPARATOR}${SENTENCE_CODE})*(?![\p{L}\d])`, 'gu');

// Caracteres que la fuente del PDF no tiene y saldrían como un cuadro vacío.
// El selector de variante y el ZWJ van sueltos a propósito: también se quitan solos.
// oxlint-disable-next-line no-misleading-character-class
const EMOJI = /[\p{Emoji_Presentation}\u{FE0F}\u{200D}✓✔]/gu;

// Un nombre o una cantidad del catálogo, solo con lo que la fuente puede imprimir.
function printable(text) {
  return text.replace(EMOJI, '').replace(/\u202f/g, '\u00a0').replace(/→/g, '-').trim();
}

// Un texto del plan o de una receta. Devuelve null si no queda nada: la sección no
// se imprime.
function patientText(text) {
  if (!text) return null;
  const clean = printable(text)
    .replace(BRACKETED_CODES, '')
    .replace(LOOSE_CODES, '')
    .replace(OMITTED_NOTICE_PATTERN, '')
    .replace(/[^\S\n]+([.,;:])/g, '$1')
    .replace(/[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clean || null;
}

module.exports = { patientText, printable };
