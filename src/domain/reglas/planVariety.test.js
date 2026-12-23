const { indexCatalog } = require('./catalogIndex');
const { MIN_OPTIONS_PER_MEAL, planVarietyTracker, fewOptionsFinding } = require('./planVariety');

const CATALOG = indexCatalog({
  foods: [],
  groups: [],
  recipes: [{ id: 'licuado', name: 'Licuado de banana' }, { id: 'tarta', name: 'Tarta de acelga' }],
});

const food = (id, foodId) => ({ id, type: 'food', foodId });
const group = (id, foodGroupId) => ({ id, type: 'food_group', foodGroupId });
const recipe = (id, recipeId) => ({ id, type: 'recipe', recipeId });
const text = (id, originalText) => ({ id, type: 'unrecognized', originalText });
const option = (id, ...items) => ({ id, items });

// Recorre las opciones en orden, como validatePlan: [comida, posición, opción].
function repeatedRecipes(entries) {
  const tracker = planVarietyTracker(CATALOG);
  return entries.flatMap(([mealType, position, current]) =>
    current.items.map((item) => tracker.repeatedRecipeFinding(item, current, mealType, position)).filter(Boolean),
  );
}
function identicalOptions(entries) {
  const tracker = planVarietyTracker(CATALOG);
  return entries.map(([mealType, position, current]) => tracker.identicalOptionFinding(current, mealType, position)).filter(Boolean);
}

describe('receta repetida en el plan (R-07)', () => {
  it('avisa sobre la segunda aparición entre comidas y dice dónde está la primera', () => {
    expect(
      repeatedRecipes([
        ['breakfast', 1, option('d1', recipe('i-1', 'licuado'))],
        ['afternoon_snack', 2, option('m2', recipe('i-2', 'licuado'))],
      ]),
    ).toEqual([
      {
        type: 'repeated_recipe',
        severity: 'warning',
        optionId: null,
        optionItemId: 'i-2',
        patientConditionId: null,
        message: 'Receta Licuado de banana: ya está en la opción 1 del desayuno',
      },
    ]);
  });

  it('avisa dentro de la misma comida, aunque la opción tenga otros ítems', () => {
    const findings = repeatedRecipes([
      ['lunch', 1, option('a1', recipe('i-1', 'tarta'))],
      ['lunch', 2, option('a2', recipe('i-2', 'tarta'), group('i-3', 'frutas'))],
    ]);

    expect(findings.map(({ optionItemId }) => optionItemId)).toEqual(['i-2']);
  });

  it('una receta en tres opciones da dos avisos, los dos sobre la primera', () => {
    const findings = repeatedRecipes([
      ['breakfast', 1, option('d1', recipe('i-1', 'licuado'))],
      ['breakfast', 2, option('d2', recipe('i-2', 'licuado'))],
      ['afternoon_snack', 1, option('m1', recipe('i-3', 'licuado'))],
    ]);

    expect(findings.map(({ optionItemId, message }) => [optionItemId, message.split(': ')[1]])).toEqual([
      ['i-2', 'ya está en la opción 1 del desayuno'],
      ['i-3', 'ya está en la opción 1 del desayuno'],
    ]);
  });

  it('no avisa con recetas distintas, con la misma dos veces en una opción, ni con alimentos o grupos', () => {
    expect(
      repeatedRecipes([
        ['breakfast', 1, option('d1', recipe('i-1', 'licuado'), recipe('i-2', 'licuado'), food('i-3', 'pan'))],
        ['lunch', 1, option('a1', recipe('i-4', 'tarta'), food('i-5', 'pan'), group('i-6', 'frutas'))],
        ['dinner', 1, option('c1', food('i-7', 'pan'), group('i-8', 'frutas'), text('i-9', 'Agua'))],
      ]),
    ).toEqual([]);
  });
});

describe('opción idéntica a otra (R-08)', () => {
  it('avisa con los mismos ítems en otro orden, en la misma comida', () => {
    expect(
      identicalOptions([
        ['lunch', 1, option('a1', food('i-1', 'pollo'), group('i-2', 'verduras'))],
        ['lunch', 2, option('a2', group('i-3', 'verduras'), food('i-4', 'pollo'))],
      ]),
    ).toEqual([
      {
        type: 'identical_option',
        severity: 'warning',
        optionId: 'a2',
        optionItemId: null,
        patientConditionId: null,
        message: 'Opción 2 del almuerzo: tiene los mismos ítems que la opción 1 del almuerzo',
      },
    ]);
  });

  it('avisa entre el almuerzo y la cena, aunque la descripción sea otra (C3 de T79)', () => {
    const findings = identicalOptions([
      ['lunch', 1, { ...option('a1', group('i-1', 'frutas'), group('i-2', 'legumbres')), description: 'Para llevar' }],
      ['dinner', 3, { ...option('c3', group('i-3', 'frutas'), group('i-4', 'legumbres')), description: 'En casa' }],
    ]);

    expect(findings.map(({ optionId, message }) => [optionId, message])).toEqual([
      ['c3', 'Opción 3 de la cena: tiene los mismos ítems que la opción 1 del almuerzo'],
    ]);
  });

  it('no avisa con una variante: el mismo acompañamiento con otra carne, o un ítem más', () => {
    expect(
      identicalOptions([
        ['lunch', 1, option('a1', food('i-1', 'milanesa de carne'), food('i-2', 'puré'))],
        ['lunch', 2, option('a2', food('i-3', 'milanesa de pollo'), food('i-4', 'puré'))],
        ['lunch', 3, option('a3', food('i-5', 'milanesa de pollo'), food('i-6', 'puré'), group('i-7', 'frutas'))],
      ]),
    ).toEqual([]);
  });

  it('no compara un alimento con su grupo, ni opciones vacías, ni opciones con recetas (R-07)', () => {
    expect(
      identicalOptions([
        ['lunch', 1, option('a1', food('i-1', 'x'))],
        ['lunch', 2, option('a2', group('i-2', 'x'))],
        ['lunch', 3, option('a3')],
        ['lunch', 4, option('a4')],
        ['dinner', 1, option('c1', recipe('i-3', 'tarta'))],
        ['dinner', 2, option('c2', recipe('i-4', 'tarta'))],
      ]),
    ).toEqual([]);
  });

  it('el texto libre se compara sin distinguir mayúsculas ni espacios al borde', () => {
    const findings = identicalOptions([
      ['lunch', 1, option('a1', text('i-1', 'Menú del comedor'))],
      ['lunch', 2, option('a2', text('i-2', ' menú del comedor '))],
    ]);

    expect(findings).toHaveLength(1);
  });
});

describe('comida con pocas opciones (R-09)', () => {
  const full = (id) => option(id, food(`i-${id}`, id));
  const meal = (...options) => ({ id: 'comida-1', mealType: 'lunch', options });

  it('el mínimo es 3 (DA-72)', () => {
    expect(MIN_OPTIONS_PER_MEAL).toBe(3);
  });

  it('avisa sobre la comida, sin opción ni ítem', () => {
    expect(fewOptionsFinding(meal(full('a'), full('b')))).toEqual({
      type: 'few_options',
      severity: 'warning',
      mealId: 'comida-1',
      optionId: null,
      optionItemId: null,
      patientConditionId: null,
      message: 'Almuerzo: tiene 2 opciones y se esperan al menos 3 para intercambiar',
    });
  });

  it.each([
    ['ninguna opción', [], 'Almuerzo: no tiene opciones y se esperan al menos 3 para intercambiar'],
    ['una opción', [full('a')], 'Almuerzo: tiene 1 opción y se esperan al menos 3 para intercambiar'],
    ['una opción vacía entre tres', [full('a'), full('b'), option('c')], 'Almuerzo: tiene 2 opciones con ítems y se esperan al menos 3 para intercambiar'],
    ['solo opciones vacías', [option('a')], 'Almuerzo: no tiene opciones con ítems y se esperan al menos 3 para intercambiar'],
  ])('avisa con %s', (_, options, message) => {
    expect(fewOptionsFinding(meal(...options)).message).toBe(message);
  });

  it('no avisa con 3 opciones o más', () => {
    expect(fewOptionsFinding(meal(full('a'), full('b'), full('c')))).toBeNull();
    expect(fewOptionsFinding(meal(full('a'), full('b'), full('c'), full('d')))).toBeNull();
  });
});
