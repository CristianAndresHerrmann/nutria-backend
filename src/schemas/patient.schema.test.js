const {
  createPatientSchema,
  CLINICAL_TEXT_FIELDS,
  CLINICAL_BOOLEAN_FIELDS,
  CLINICAL_TEXT_MAX_LENGTH,
} = require('./patient.schema');

describe('patient.schema', () => {
  it('acepta alta parcial con solo nombre y apellido', () => {
    const result = createPatientSchema.safeParse({ firstName: 'Ana', lastName: 'Diaz' });

    expect(result.success).toBe(true);
    expect(result.data.birthDate).toBeNull();
    expect(result.data.registrationComplete).toBe(false);
  });

  it('rechaza campos fuera del schema (ej. nutritionistId del cliente)', () => {
    const result = createPatientSchema.safeParse({
      firstName: 'Ana',
      lastName: 'Diaz',
      nutritionistId: 'no-deberia-poder-mandar-esto',
    });

    expect(result.success).toBe(false);
  });

  it('exige los cuatro datos del responsable cuando el paciente es menor', () => {
    const result = createPatientSchema.safeParse({
      firstName: 'Tomás',
      lastName: 'Gómez',
      birthDate: '2015-01-01',
    });

    expect(result.success).toBe(false);
    const paths = result.error.issues.map((issue) => issue.path[0]);
    expect(paths).toEqual(
      expect.arrayContaining(['guardianName', 'guardianRelationship', 'guardianContact', 'attendsAccompanied']),
    );
  });

  it('acepta un menor cuando vienen los cuatro datos del responsable', () => {
    const result = createPatientSchema.safeParse({
      firstName: 'Tomás',
      lastName: 'Gómez',
      birthDate: '2015-01-01',
      guardianName: 'María Gómez',
      guardianRelationship: 'Madre',
      guardianContact: '+54 342 555-0202',
      attendsAccompanied: true,
    });

    expect(result.success).toBe(true);
  });

  it('no exige responsable para un paciente adulto', () => {
    const result = createPatientSchema.safeParse({
      firstName: 'Ana',
      lastName: 'Diaz',
      birthDate: '1990-01-01',
    });

    expect(result.success).toBe(true);
  });

  it('normaliza strings vacíos a null en campos opcionales', () => {
    const result = createPatientSchema.safeParse({
      firstName: 'Ana',
      lastName: 'Diaz',
      phone: '   ',
      referenceWeight: '',
    });

    expect(result.success).toBe(true);
    expect(result.data.phone).toBeNull();
    expect(result.data.referenceWeight).toBeNull();
  });

  it('acepta varias categorías del objetivo de la lista, vacía o ausente como sin dato (T61, T79)', () => {
    const base = { firstName: 'Ana', lastName: 'Diaz' };
    const both = ['gain_weight', 'improve_habits'];
    expect(createPatientSchema.parse({ ...base, goalCategories: both }).goalCategories).toEqual(both);
    expect(createPatientSchema.parse({ ...base, goalCategories: [] }).goalCategories).toEqual([]);
    expect(createPatientSchema.parse({ ...base, goalCategories: null }).goalCategories).toEqual([]);
    expect(createPatientSchema.parse(base).goalCategories).toEqual([]);
  });

  it.each([
    ['una fuera de la lista', ['tonificar'], 'Elegí categorías de la lista'],
    ['una repetida', ['other', 'other'], 'Hay una categoría repetida'],
    ['bajar y subir de peso juntas', ['lose_weight', 'gain_weight'], 'Bajar, mantener y subir de peso no van juntas: elegí una'],
    ['mantener y bajar de peso juntas', ['maintain_weight', 'lose_weight'], 'Bajar, mantener y subir de peso no van juntas: elegí una'],
    ['un texto en vez de una lista', 'lose_weight', 'Debe ser una lista'],
  ])('rechaza las categorías del objetivo con %s, en el campo', (_, goalCategories, message) => {
    const result = createPatientSchema.safeParse({ firstName: 'Ana', lastName: 'Diaz', goalCategories });
    expect(result.success).toBe(false);
    expect(result.error.issues[0].path[0]).toBe('goalCategories');
    expect(result.error.issues[0].message).toBe(message);
  });

  it('acepta el estado fisiológico con sus fechas: el embarazo con fecha probable de parto futura y la lactancia sin fin (T79)', () => {
    const base = { firstName: 'Ana', lastName: 'Diaz' };
    const pregnancy = createPatientSchema.parse({
      ...base,
      physiologicalState: 'pregnancy',
      physiologicalStateSince: '2026-08-01',
      physiologicalStateUntil: '2099-05-08',
    });
    expect(pregnancy.physiologicalStateUntil).toEqual(new Date('2099-05-08T00:00:00.000Z'));
    const lactation = createPatientSchema.parse({ ...base, physiologicalState: 'lactation', physiologicalStateSince: '2026-10-12' });
    expect(lactation.physiologicalStateUntil).toBeNull();
    expect(createPatientSchema.parse({ ...base, physiologicalState: '' }).physiologicalState).toBeNull();
  });

  it.each([
    ['un estado fuera de la lista', { physiologicalState: 'menopausia', physiologicalStateSince: '2026-08-01' }, 'physiologicalState', 'Elegí un estado de la lista'],
    ['un estado sin inicio', { physiologicalState: 'lactation' }, 'physiologicalStateSince', 'Indicá desde cuándo'],
    ['un embarazo sin fecha probable de parto', { physiologicalState: 'pregnancy', physiologicalStateSince: '2026-08-01' }, 'physiologicalStateUntil', 'Indicá la fecha probable de parto'],
    ['un fin anterior al inicio', { physiologicalState: 'lactation', physiologicalStateSince: '2026-08-01', physiologicalStateUntil: '2026-07-01' }, 'physiologicalStateUntil', 'No puede ser anterior a la fecha de inicio'],
    ['fechas sin estado', { physiologicalStateSince: '2026-08-01' }, 'physiologicalState', 'Elegí el estado al que corresponden las fechas'],
    ['un inicio futuro', { physiologicalState: 'lactation', physiologicalStateSince: '2099-01-01' }, 'physiologicalStateSince', 'La fecha de inicio no puede ser futura'],
  ])('rechaza el estado fisiológico con %s, en el campo', (_, fields, path, message) => {
    const result = createPatientSchema.safeParse({ firstName: 'Ana', lastName: 'Diaz', ...fields });
    expect(result.success).toBe(false);
    expect(result.error.issues.map((issue) => [issue.path[0], issue.message])).toContainEqual([path, message]);
  });

  it('acepta el equipamiento y los minutos por día, y rechaza minutos no enteros o fuera de rango (T62)', () => {
    const base = { firstName: 'Ana', lastName: 'Diaz' };
    const ok = createPatientSchema.safeParse({ ...base, hasOven: false, cookingMinutesPerDay: '20' });
    expect(ok.success).toBe(true);
    expect(ok.data).toMatchObject({ hasOven: false, cookingMinutesPerDay: 20 });
    expect(createPatientSchema.parse({ ...base, cookingMinutesPerDay: '' }).cookingMinutesPerDay).toBeNull();
    for (const value of ['0', '15.5', '1441', 'treinta']) {
      const result = createPatientSchema.safeParse({ ...base, cookingMinutesPerDay: value });
      expect(result.success, value).toBe(false);
      expect(result.error.issues[0].path, value).toEqual(['cookingMinutesPerDay']);
    }
  });

  it('rechaza un email con formato inválido', () => {
    const result = createPatientSchema.safeParse({ firstName: 'Ana', lastName: 'Diaz', email: 'no-es-un-email' });

    expect(result.success).toBe(false);
  });

  it.each(['2023-02-30', '2023-02-29', '2023-13-01'])('rechaza la fecha inexistente %s', (birthDate) => {
    const result = createPatientSchema.safeParse({ firstName: 'Ana', lastName: 'Diaz', birthDate });

    expect(result.success).toBe(false);
    expect(result.error.issues.map((issue) => issue.path[0])).toContain('birthDate');
  });

  it('acepta el 29 de febrero de un año bisiesto', () => {
    const result = createPatientSchema.safeParse({ firstName: 'Ana', lastName: 'Diaz', birthDate: '2004-02-29' });

    expect(result.success).toBe(true);
    expect(result.data.birthDate.toISOString()).toBe('2004-02-29T00:00:00.000Z');
  });

  it('rechaza una fecha de nacimiento futura', () => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const result = createPatientSchema.safeParse({ firstName: 'Ana', lastName: 'Diaz', birthDate: tomorrow });

    expect(result.success).toBe(false);
    const issue = result.error.issues.find((i) => i.path[0] === 'birthDate');
    expect(issue.message).toBe('La fecha de nacimiento no puede ser futura');
  });

  it('acepta la fecha de hoy (recién nacido, con responsable)', () => {
    const today = new Date().toISOString().slice(0, 10);
    const result = createPatientSchema.safeParse({
      firstName: 'Ana',
      lastName: 'Diaz',
      birthDate: today,
      guardianName: 'María Diaz',
      guardianRelationship: 'Madre',
      guardianContact: '+54 342 555-0202',
      attendsAccompanied: true,
    });

    expect(result.success).toBe(true);
  });

  it('rechaza nombre y apellido vacíos', () => {
    const result = createPatientSchema.safeParse({ firstName: '  ', lastName: 'Diaz' });

    expect(result.success).toBe(false);
  });
});

describe('patient.schema — datos clínicos y contextuales (T16)', () => {
  function issueFor(result, field) {
    return result.error.issues.find((issue) => issue.path[0] === field);
  }

  it('acepta una ficha con solo algunos datos clínicos y deja el resto en null', () => {
    const result = createPatientSchema.safeParse({
      firstName: 'Ana',
      lastName: 'Diaz',
      medicalHistory: 'Hipotiroidismo familiar',
      cooks: false,
    });

    expect(result.success).toBe(true);
    expect(result.data.medicalHistory).toBe('Hipotiroidismo familiar');
    expect(result.data.cooks).toBe(false);
    for (const field of [...CLINICAL_TEXT_FIELDS, ...CLINICAL_BOOLEAN_FIELDS]) {
      if (field !== 'medicalHistory' && field !== 'cooks') expect(result.data[field]).toBeNull();
    }
  });

  it('acepta todos los campos clínicos completos', () => {
    const body = { firstName: 'Ana', lastName: 'Diaz' };
    for (const field of CLINICAL_TEXT_FIELDS) body[field] = `Dato de ${field}`;
    for (const field of CLINICAL_BOOLEAN_FIELDS) body[field] = true;

    const result = createPatientSchema.safeParse(body);

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject(body);
  });

  it('normaliza vacíos a null y recorta espacios en los textos clínicos', () => {
    const result = createPatientSchema.safeParse({
      firstName: 'Ana',
      lastName: 'Diaz',
      medication: '   ',
      occupation: '  Docente  ',
      likesCooking: '',
    });

    expect(result.success).toBe(true);
    expect(result.data.medication).toBeNull();
    expect(result.data.occupation).toBe('Docente');
    expect(result.data.likesCooking).toBeNull();
  });

  it('rechaza un texto clínico más largo que el máximo, con el error en su campo', () => {
    const result = createPatientSchema.safeParse({
      firstName: 'Ana',
      lastName: 'Diaz',
      medicalHistory: 'a'.repeat(CLINICAL_TEXT_MAX_LENGTH + 1),
    });

    expect(result.success).toBe(false);
    expect(issueFor(result, 'medicalHistory').message).toBe('No puede superar los 2000 caracteres');
  });

  it('rechaza un texto clínico que no es string', () => {
    const result = createPatientSchema.safeParse({ firstName: 'Ana', lastName: 'Diaz', smoking: 3 });

    expect(result.success).toBe(false);
    expect(issueFor(result, 'smoking').message).toBe('Debe ser texto');
  });

  it.each(CLINICAL_BOOLEAN_FIELDS)('rechaza "%s" si no es booleano', (field) => {
    const result = createPatientSchema.safeParse({ firstName: 'Ana', lastName: 'Diaz', [field]: 'si' });

    expect(result.success).toBe(false);
    expect(issueFor(result, field).message).toBe('Debe ser sí o no');
  });
});
