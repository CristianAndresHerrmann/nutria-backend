const { argentinaDay } = require('../../utils/argentinaDate');

// La estación de una fecha, en hora de Argentina (RF-32, DA-54). Los cortes son V:
// el Manual de la GAPA lista las frutas y verduras por estación, pero no da fechas.
const STARTS = [
  { season: 'autumn', from: 321 },
  { season: 'winter', from: 621 },
  { season: 'spring', from: 921 },
  { season: 'summer', from: 1221 },
];

function seasonAt(date) {
  const { month, day } = argentinaDay(date);
  const monthDay = Number(month) * 100 + Number(day);
  // Antes del 21/3 sigue el verano que empezó el año anterior.
  return STARTS.findLast(({ from }) => monthDay >= from)?.season ?? 'summer';
}

module.exports = { seasonAt };
