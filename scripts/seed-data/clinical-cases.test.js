const { ConditionType, GoalCategory } = require('@prisma/client');
const { EXCLUSIVE_WEIGHT_GOALS } = require('../../src/schemas/patient.schema');
const { calculateAge, populationAt } = require('../../src/utils/age');
const { FOOD_GROUPS, FOODS, PATHOLOGIES } = require('./catalogs');
const { CLINICAL_CASES } = require('./clinical-cases');

const pathologyNames = new Set(PATHOLOGIES.map(({ name }) => name));
const foodNames = new Set(FOODS.map(({ name }) => name));
const groupNames = new Set(FOOD_GROUPS.map(({ name }) => name));

const conditionsOf = (code) => CLINICAL_CASES.find((clinicalCase) => clinicalCase.code === code).patient.conditions;

describe('datos del seed — casos clínicos del Plan 5.6 (T41)', () => {
  it('no repite códigos ni nombres de paciente (el script de medición busca por nombre)', () => {
    const codes = CLINICAL_CASES.map(({ code }) => code);
    const names = CLINICAL_CASES.map(({ patient }) => `${patient.data.firstName} ${patient.data.lastName}`);
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(names).size).toBe(names.length);
  });

  it('referencia solo patologías, alimentos y grupos del catálogo común, por su nombre exacto', () => {
    for (const { code, patient } of CLINICAL_CASES) {
      for (const { type, pathology, food, foodGroup } of patient.conditions) {
        expect(Object.values(ConditionType), code).toContain(type);
        if (pathology) expect(pathologyNames.has(pathology), `${code}: ${pathology}`).toBe(true);
        if (food) expect(foodNames.has(food), `${code}: ${food}`).toBe(true);
        if (foodGroup) expect(groupNames.has(foodGroup), `${code}: ${foodGroup}`).toBe(true);
      }
    }
  });

  it('cubre los casos del Plan 5.6, más uno sin condiciones y uno con rechazo de un grupo', () => {
    const pathologies = CLINICAL_CASES.flatMap(({ patient }) => patient.conditions.map(({ pathology }) => pathology));
    expect(pathologies).toEqual(expect.arrayContaining(['Celiaquía', 'Diabetes', 'Hipertensión']));
    expect(conditionsOf('C4')).toEqual([expect.objectContaining({ type: 'allergy' })]);
    expect(conditionsOf('C5')).toEqual([expect.objectContaining({ type: 'intolerance' })]);
    expect(conditionsOf('C6')).toEqual([]);
    expect(conditionsOf('C7')).toEqual([expect.objectContaining({ type: 'rejection', foodGroup: 'Legumbres' })]);
  });

  it('incluye un caso con el objetivo "Bajar de peso", sin condiciones, para medir las pautas OBE (T57)', () => {
    const c8 = CLINICAL_CASES.find(({ code }) => code === 'C8');
    expect(c8.patient.data.goal).toBe('Bajar de peso');
    expect(c8.patient.data.goalCategories).toEqual(['lose_weight']);
    const others = CLINICAL_CASES.filter(({ code }) => code !== 'C8').flatMap(({ patient }) => patient.data.goalCategories);
    expect(others).not.toContain('lose_weight');
    expect(c8.patient.conditions).toEqual([]);
  });

  it('cada caso tiene sus categorías del objetivo, del enum y sin excluyentes juntas (T79)', () => {
    for (const { code, patient } of CLINICAL_CASES) {
      const { goalCategories } = patient.data;
      expect(goalCategories.length, code).toBeGreaterThan(0);
      for (const category of goalCategories) expect(Object.values(GoalCategory), code).toContain(category);
      expect(goalCategories.filter((category) => EXCLUSIVE_WEIGHT_GOALS.includes(category)).length, code).toBeLessThanOrEqual(1);
    }
  });

  it('cubre las poblaciones y los objetivos nuevos de T79 (DA-64)', () => {
    const dataOf = (code) => CLINICAL_CASES.find((clinicalCase) => clinicalCase.code === code).patient.data;
    const at = new Date();
    expect(populationAt(dataOf('C9'), at)).toEqual(['older_adult']);
    expect(dataOf('C9').goalCategories).toEqual(['gain_weight', 'improve_habits']);
    expect(conditionsOf('C9').map(({ type }) => type)).toEqual(['rejection', 'intolerance']);
    expect(populationAt(dataOf('C10'), at)).toEqual(['pregnancy']);
    expect(populationAt(dataOf('C11'), at)).toEqual(['lactation']);
    expect(populationAt(dataOf('C12'), at)).toEqual(['adolescent']);
    expect(dataOf('C12').goalCategories).toEqual(['sports_performance']);
  });

  it('conserva las edades y las poblaciones cualquiera sea el día en que se carga el seed (T79)', () => {
    const EXPECTED_AGES = { C1: 36, C2: 58, C3: 67, C4: 31, C5: 38, C6: 43, C7: 12, C8: 41, C9: 68, C10: 32, C11: 35, C12: 16 };
    const modulePath = require.resolve('./clinical-cases');
    try {
      for (const day of ['2026-12-10', '2028-02-29', '2031-09-15']) {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(`${day}T15:00:00Z`));
        delete require.cache[modulePath];
        const { CLINICAL_CASES: cases } = require('./clinical-cases');
        const dataOf = (code) => cases.find((clinicalCase) => clinicalCase.code === code).patient.data;
        const now = new Date();
        for (const { code, patient } of cases) {
          expect(calculateAge(patient.data.birthDate, now), `${code} el ${day}`).toBe(EXPECTED_AGES[code]);
        }
        expect(populationAt(dataOf('C10'), now), day).toEqual(['pregnancy']);
        expect(populationAt(dataOf('C11'), now), day).toEqual(['lactation']);
        expect(populationAt(dataOf('C12'), now), day).toEqual(['adolescent']);
        vi.useRealTimers();
      }
    } finally {
      vi.useRealTimers();
      delete require.cache[modulePath];
    }
  });

  it('tiene la ficha completa, con el contexto que viaja a la IA', () => {
    for (const { code, patient } of CLINICAL_CASES) {
      expect(patient.data.registrationComplete, code).toBe(true);
      expect(typeof patient.data.cooks, code).toBe('boolean');
      expect(patient.data.occupation, code).toBeTruthy();
      expect(patient.data.mealSchedule, code).toBeTruthy();
    }
  });

  it('tiene el equipamiento y los minutos por día estructurados, coherentes con el texto de la ficha (T62)', () => {
    for (const { code, patient } of CLINICAL_CASES) {
      const { homeEquipment, hasOven, hasStovetop, hasMicrowave, cookingMinutesPerDay } = patient.data;
      expect(hasOven, code).toBe(/horno/i.test(homeEquipment));
      expect(hasStovetop, code).toBe(/anafe/i.test(homeEquipment));
      expect(hasMicrowave, code).toBe(/microondas/i.test(homeEquipment));
      if (patient.data.cooks) expect(cookingMinutesPerDay, code).toBeGreaterThan(0);
      else expect(cookingMinutesPerDay, code).toBeUndefined();
    }
    const c1 = CLINICAL_CASES.find(({ code }) => code === 'C1').patient.data;
    expect(c1).toMatchObject({ hasOven: false, cookingMinutesPerDay: 20 });
  });
});
