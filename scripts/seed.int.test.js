const { execFileSync } = require('node:child_process');
const { prisma, createTenant } = require('../src/test/integration');
const { CLINICAL_CASES } = require('./seed-data/clinical-cases');
const { CLINICAL_RULES } = require('./seed-data/clinical-rules');
const { RECOMMENDATIONS } = require('./seed-data/catalogs');
const { COMMON_RECIPES } = require('./seed-data/recipes');
const { PRIVATE_FOODS, CONTROL_RECIPES } = require('./seed-data/private-recipes');
const recipes = require('../src/repositories/recipe.repository');
const foods = require('../src/repositories/food.repository');
const recipeService = require('../src/services/recipe.service');
const planValidationService = require('../src/services/planValidation.service');

// Pasó de privado de la cuenta 1 a común en T90, con las recetas que lo usan.
const PROMOTED_FOOD = 'Galletas de arroz integral';
// El ejemplo suelto de la cuenta 1 (seed.js).
const OWN_EXAMPLE = 'Ensalada de arroz y atún';

// La prueba corre el seed completo dos veces (unos 13 s en total): necesita más que
// el testTimeout de 15 s de la suite.
const SEED_TIMEOUT_MS = 30_000;
const TEST_TIMEOUT_MS = 90_000;

it('el seed corre sin JWT_SECRET, revoca las sesiones de sus cuentas al volver a ejecutarlo y conserva los casos clínicos y las reglas', async () => {
  expect(await prisma.nutritionist.count()).toBe(0);
  const seedEnv = { ...process.env, NODE_ENV: 'development', SEED_PASSWORD: 'Integration-ficticia-123!' };
  delete seedEnv.JWT_SECRET;
  execFileSync(process.execPath, ['scripts/seed.js'], {
    env: seedEnv,
    stdio: 'pipe',
    timeout: SEED_TIMEOUT_MS,
  });
  expect(await prisma.nutritionist.count()).toBe(2);
  const owners = await prisma.nutritionist.findMany({ include: { patients: true } });
  expect(owners.every(({ patients }) => patients.length > 0)).toBe(true);
  expect(await prisma.food.count({ where: { nutritionistId: null } })).toBeGreaterThan(0);
  expect(await prisma.recipe.count({ where: { nutritionistId: null } })).toBeGreaterThan(0);
  expect(owners.every(({ tokenVersion }) => tokenVersion === 0)).toBe(true);
  expect(await prisma.clinicalRule.count({ where: { active: true } })).toBe(CLINICAL_RULES.length);

  // Una regla que no está en la matriz (T35): el seed la da de baja, no la borra.
  const diabetes = await prisma.pathology.findUniqueOrThrow({ where: { name: 'Diabetes' } });
  const chicken = await prisma.food.findFirstOrThrow({ where: { name: 'Pollo entero', nutritionistId: null } });
  const outside = await prisma.clinicalRule.create({
    data: { pathologyId: diabetes.id, foodId: chicken.id, severity: 'prohibited', source: 'Regla ficticia de la prueba, p. 1' },
  });
  // Lo mismo con una recomendación común que no está en la lista (DA-43).
  const outsideRecommendation = await prisma.clinicalRecommendation.create({
    data: { pathologyId: diabetes.id, title: 'Recomendación ficticia de la prueba', text: 'Texto ficticio.' },
  });

  // Una base cargada antes de T90: el alimento y sus recetas son privados de la cuenta 1.
  const { id: firstId } = await prisma.nutritionist.findUniqueOrThrow({ where: { email: 'nutricionista@nutria.com' } });
  const usesPromotedFood = { ingredients: { some: { food: { name: PROMOTED_FOOD } } } };
  const { count: madePrivate } = await prisma.recipe.updateMany({ where: usesPromotedFood, data: { nutritionistId: firstId } });
  expect(madePrivate).toBe(2);
  await prisma.food.updateMany({ where: { name: PROMOTED_FOOD }, data: { nutritionistId: firstId, createdById: firstId } });

  execFileSync(process.execPath, ['scripts/seed.js'], { env: seedEnv, stdio: 'pipe', timeout: SEED_TIMEOUT_MS });

  const updated = await prisma.nutritionist.findMany({ orderBy: { id: 'asc' } });
  expect(updated.map(({ id }) => id)).toEqual(owners.map(({ id }) => id).sort());
  expect(updated.every(({ tokenVersion }) => tokenVersion === 1)).toBe(true);
  expect(await prisma.clinicalRule.count()).toBe(CLINICAL_RULES.length + 1);
  expect(await prisma.clinicalRule.count({ where: { active: true } })).toBe(CLINICAL_RULES.length);
  expect(await prisma.clinicalRule.findUnique({ where: { id: outside.id } })).toMatchObject({ active: false });
  expect(await prisma.clinicalRecommendation.findUnique({ where: { id: outsideRecommendation.id } })).toMatchObject({
    active: false,
  });
  expect(await prisma.clinicalRecommendation.count({ where: { nutritionistId: null, active: true } })).toBe(
    RECOMMENDATIONS.length,
  );

  // Criterio de cierre de T41: después de volver a correr el seed, cada caso
  // clínico está una sola vez en nutricionista@nutria.com, con sus condiciones.
  for (const { code, patient } of CLINICAL_CASES) {
    const { firstName, lastName } = patient.data;
    const found = await prisma.patient.findMany({
      where: { firstName, lastName, nutritionist: { email: 'nutricionista@nutria.com' } },
      include: { conditions: true },
    });
    expect(found, code).toHaveLength(1);
    expect(found[0].conditions.map(({ type }) => type).sort(), code).toEqual(
      patient.conditions.map(({ type }) => type).sort(),
    );
  }

  // Las comunes no se duplican al repetir el seed, y las propias de la primera
  // cuenta no llegan a la segunda (RNF-05).
  expect(await prisma.recipe.count({ where: { nutritionistId: null } })).toBe(COMMON_RECIPES.length);
  const second = await prisma.nutritionist.findUniqueOrThrow({ where: { email: 'nutricionista2@nutria.com' } });
  const commonNames = COMMON_RECIPES.map(({ name }) => name).sort();
  const ownNames = [OWN_EXAMPLE, ...CONTROL_RECIPES.map(({ name }) => name)];
  const sortedNames = (rows) => rows.map(({ name }) => name).sort();
  const visibleNames = async (id) => sortedNames(await recipes.findVisible(id, { includeUnavailable: true }));

  expect(await visibleNames(firstId)).toEqual([...commonNames, ...ownNames].sort());
  expect((await visibleNames(second.id)).filter((name) => ownNames.includes(name))).toEqual([]);

  // T90: el alimento que pasó a común no queda repetido, y el privado de ejemplo sigue.
  const firstFoods = await foods.findAllVisible(firstId);
  expect(firstFoods.filter(({ name }) => name === PROMOTED_FOOD)).toEqual([expect.objectContaining({ nutritionistId: null })]);
  expect(new Set(firstFoods.map(({ name }) => name)).size).toBe(firstFoods.length);
  expect(firstFoods.filter(({ nutritionistId }) => nutritionistId === firstId).map(({ name }) => name)).toEqual(
    PRIVATE_FOODS.map(({ name }) => name),
  );

  // Una cuenta nueva (T90): las mismas comunes y ninguna de control, en el selector del
  // plan y en lo que recibe la generación.
  const { nutritionist, patient } = await createTenant('cuenta-nueva');
  expect(sortedNames(await recipeService.list(nutritionist.id, { patientId: patient.id }))).toEqual(commonNames);
  const { catalog } = await planValidationService.loadInputs(patient.id, nutritionist.id);
  expect(sortedNames(catalog.recipes)).toEqual(commonNames);
}, TEST_TIMEOUT_MS);
