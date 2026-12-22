// El día en Argentina de un instante. El servidor corre en UTC: entre las 21 y
// las 24 de Argentina, en UTC ya es el día siguiente.
const FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function argentinaDay(date) {
  const parts = Object.fromEntries(FORMAT.formatToParts(date).map(({ type, value }) => [type, value]));
  return { year: parts.year, month: parts.month, day: parts.day };
}

// AAAA-MM-DD
function toArgentinaIsoDate(date) {
  const { year, month, day } = argentinaDay(date);
  return `${year}-${month}-${day}`;
}

// DD/MM/AAAA
function toArgentinaDisplayDate(date) {
  const { year, month, day } = argentinaDay(date);
  return `${day}/${month}/${year}`;
}

module.exports = { argentinaDay, toArgentinaIsoDate, toArgentinaDisplayDate };
