const { calculateAge, isMinor, ageBand, currentPhysiologicalState, populationAt } = require('./age');

describe('calculateAge', () => {
  it('devuelve null sin fecha de nacimiento', () => {
    expect(calculateAge(null)).toBeNull();
  });

  it('calcula la edad cuando ya pasó el cumpleaños este año', () => {
    const now = new Date('2026-09-16T12:00:00.000Z');
    expect(calculateAge(new Date('1992-03-14T00:00:00.000Z'), now)).toBe(34);
  });

  it('no descuenta el año el mismo día del cumpleaños', () => {
    const now = new Date('2026-03-14T00:00:00.000Z');
    expect(calculateAge(new Date('1992-03-14T00:00:00.000Z'), now)).toBe(34);
  });

  it('descuenta un año si el cumpleaños todavía no llegó este año', () => {
    const now = new Date('2026-03-13T23:59:59.000Z');
    expect(calculateAge(new Date('1992-03-14T00:00:00.000Z'), now)).toBe(33);
  });
});

describe('isMinor', () => {
  it('es true un día antes de cumplir 18', () => {
    const now = new Date('2026-05-09T00:00:00.000Z');
    expect(isMinor(new Date('2008-05-10T00:00:00.000Z'), now)).toBe(true);
  });

  it('es false el día que cumple 18', () => {
    const now = new Date('2026-05-10T00:00:00.000Z');
    expect(isMinor(new Date('2008-05-10T00:00:00.000Z'), now)).toBe(false);
  });

  it('es false sin fecha de nacimiento', () => {
    expect(isMinor(null)).toBe(false);
  });
});

describe('ageBand (T79)', () => {
  const now = new Date('2026-12-10T12:00:00.000Z');
  const born = (date) => new Date(`${date}T00:00:00.000Z`);

  it.each([
    ['2017-12-10', 'child'],
    ['2016-12-11', 'child'],
    ['2016-12-10', 'adolescent'],
    ['2008-12-11', 'adolescent'],
    ['2008-12-10', null],
    ['1966-12-11', null],
    ['1966-12-10', 'older_adult'],
  ])('nacida el %s es %s', (birthDate, band) => {
    expect(ageBand(born(birthDate), now)).toBe(band);
  });

  it('sin fecha de nacimiento no tiene franja', () => {
    expect(ageBand(null, now)).toBeNull();
  });
});

describe('currentPhysiologicalState y populationAt (T79)', () => {
  const date = (value) => new Date(`${value}T00:00:00.000Z`);
  const pregnancy = { physiologicalState: 'pregnancy', physiologicalStateSince: date('2026-08-01'), physiologicalStateUntil: date('2027-05-08') };

  it('el embarazo está vigente desde el inicio hasta la fecha probable de parto, inclusive', () => {
    expect(currentPhysiologicalState(pregnancy, date('2026-08-01'))).toBe('pregnancy');
    expect(currentPhysiologicalState(pregnancy, new Date('2027-05-08T23:00:00.000Z'))).toBe('pregnancy');
    expect(currentPhysiologicalState(pregnancy, date('2026-07-31'))).toBeNull();
    expect(currentPhysiologicalState(pregnancy, date('2027-05-09'))).toBeNull();
  });

  it('la lactancia sin fin sigue vigente', () => {
    const lactation = { physiologicalState: 'lactation', physiologicalStateSince: date('2026-10-12'), physiologicalStateUntil: null };
    expect(currentPhysiologicalState(lactation, date('2027-10-12'))).toBe('lactation');
  });

  it('sin estado no hay nada vigente', () => {
    expect(currentPhysiologicalState({}, date('2026-12-10'))).toBeNull();
  });

  it('la población suma la franja de edad y el estado vigente', () => {
    const patient = { ...pregnancy, birthDate: date('2009-01-15') };
    expect(populationAt(patient, date('2026-12-10'))).toEqual(['adolescent', 'pregnancy']);
    expect(populationAt({ birthDate: date('1990-01-01') }, date('2026-12-10'))).toEqual([]);
  });
});
