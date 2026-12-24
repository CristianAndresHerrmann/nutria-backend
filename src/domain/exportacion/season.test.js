const { seasonAt } = require('./season');
const { toArgentinaIsoDate, toArgentinaDisplayDate } = require('../../utils/argentinaDate');

const noon = (day) => new Date(`${day}T12:00:00-03:00`);

describe('seasonAt — cortes de DA-54', () => {
  it.each([
    ['2027-03-20', 'summer'],
    ['2027-03-21', 'autumn'],
    ['2027-06-20', 'autumn'],
    ['2027-06-21', 'winter'],
    ['2027-09-20', 'winter'],
    ['2027-09-21', 'spring'],
    ['2026-12-20', 'spring'],
    ['2026-12-21', 'summer'],
    ['2026-12-31', 'summer'],
    ['2027-01-01', 'summer'],
  ])('%s es %s', (day, season) => {
    expect(seasonAt(noon(day))).toBe(season);
  });

  it('usa el día de Argentina: a las 23:59 del 20/12, en UTC ya es 21/12', () => {
    expect(seasonAt(new Date('2026-12-21T02:59:00Z'))).toBe('spring');
    expect(seasonAt(new Date('2026-12-21T03:00:00Z'))).toBe('summer');
  });
});

describe('argentinaDate', () => {
  it('da el día de Argentina en los dos formatos', () => {
    const date = new Date('2027-01-01T02:30:00Z');
    expect(toArgentinaIsoDate(date)).toBe('2026-12-31');
    expect(toArgentinaDisplayDate(date)).toBe('31/12/2026');
  });
});
