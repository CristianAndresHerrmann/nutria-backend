const jwt = require('jsonwebtoken');
const app = require('./app');
const patients = require('./repositories/patient.repository');
const consultations = require('./repositories/consultation.repository');
const measurements = require('./repositories/measurement.repository');
const recipes = require('./repositories/recipe.repository');
const plans = require('./repositories/plan.repository');
const { prisma, createCatalog, createTenant, snapshotDatabase, draftContent, generationData } = require('./test/integration');
const { readPdf } = require('./test/pdf');
const { proposalSnapshot } = require('./domain/trazabilidad/planModifications');

let server;
let baseUrl;
let catalog;
let owner;
let other;
let records;

beforeAll(async () => {
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => { await new Promise((resolve) => server.close(resolve)); });

beforeEach(async () => {
  catalog = await createCatalog();
  owner = await createTenant('owner');
  other = await createTenant('other');
  const condition = await prisma.patientCondition.create({ data: { patientId: owner.patient.id, type: 'allergy', foodId: catalog.food.id } });
  const consultation = await consultations.create(owner.patient.id, owner.nutritionist.id,
    { type: 'first', date: new Date('2026-01-01') }, [{ description: 'Hábito ficticio' }], [{ type: 'weight', value: 70, unit: 'kg' }]);
  const measurement = await prisma.measurement.findFirst({ where: { consultationId: consultation.id } });
  const plan = await prisma.plan.create({ data: { patientId: owner.patient.id, nutritionistId: owner.nutritionist.id, version: 1, introduction: 'Borrador ficticio' } });
  const recipe = await recipes.create(owner.nutritionist.id, { name: 'Receta privada ficticia' }, [{ foodId: catalog.food.id }], ['lunch']);
  records = { condition, consultation, measurement, plan, recipe };
});

async function request(path, nutritionist = owner.nutritionist, method = 'GET', body) {
  const headers = {};
  if (nutritionist) headers.authorization = `Bearer ${jwt.sign({}, process.env.JWT_SECRET, { subject: nutritionist.id, expiresIn: '1h' })}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}

function resourceCases() {
  const root = `/patients/${owner.patient.id}`;
  const conditionBody = { type: 'allergy', foodId: catalog.food.id, observations: 'Cambio ficticio' };
  const consultationBody = { type: 'first', date: '2026-01-01', observations: 'Cambio ficticio' };
  const measurementBody = { type: 'weight', value: 71, date: '2026-01-01' };
  const recipeBody = { name: 'Cambio ficticio', ingredients: [{ foodId: catalog.food.id }], mealTypes: ['lunch'] };
  return {
    patient: { list: '/patients', detail: root, id: owner.patient.id, update: root, body: { firstName: 'Cambio ficticio', lastName: 'Prueba' } },
    condition: { list: `${root}/conditions`, id: records.condition.id, update: `${root}/conditions/${records.condition.id}`, body: conditionBody, create: `${root}/conditions`, remove: `${root}/conditions/${records.condition.id}` },
    consultation: { list: `${root}/consultations`, detail: `${root}/consultations/${records.consultation.id}`, id: records.consultation.id, update: `${root}/consultations/${records.consultation.id}`, body: consultationBody, create: `${root}/consultations` },
    measurement: { list: `${root}/measurements`, id: records.measurement.id, update: `${root}/measurements/${records.measurement.id}`, body: measurementBody, create: `${root}/measurements`, remove: `${root}/measurements/${records.measurement.id}` },
    plan: { list: `${root}/plans`, detail: `${root}/plans/${records.plan.id}`, id: records.plan.id, update: `${root}/plans/${records.plan.id}`, body: { introduction: 'Cambio ficticio', meals: [], citationIds: [] }, create: `${root}/plans/generate`, createBody: { mealTypes: ['lunch'] } },
    recipe: { list: '/recipes', detail: `/recipes/${records.recipe.id}`, id: records.recipe.id, update: `/recipes/${records.recipe.id}`, body: recipeBody },
  };
}

describe('API real + Postgres — aislamiento por nutricionista', () => {
  it.each(['patient', 'condition', 'consultation', 'measurement', 'plan', 'recipe'])('%s: solo el dueño lee y escribe; un ajeno no altera la base', async (name) => {
    const resource = resourceCases()[name];
    const ownList = await request(resource.list);
    expect(ownList.status).toBe(200);
    expect(ownList.body.map(({ id }) => id)).toContain(resource.id);
    if (resource.detail) {
      const ownDetail = await request(resource.detail);
      expect(ownDetail.status).toBe(200);
      expect(ownDetail.body.id).toBe(resource.id);
    }
    // Un body válido también debe atravesar las capas hasta la escritura real.
    const ownUpdate = await request(resource.update, owner.nutritionist, 'PUT', resource.body);
    expect(ownUpdate.status).toBe(200);
    expect(ownUpdate.body.id).toBe(resource.id);
    const before = await snapshotDatabase();

    const foreignList = await request(resource.list, other.nutritionist);
    if (name === 'patient' || name === 'recipe') {
      expect(foreignList.status).toBe(200);
      expect(foreignList.body.map(({ id }) => id)).not.toContain(resource.id);
    } else expect(foreignList.status).toBe(404);
    if (resource.detail) expect((await request(resource.detail, other.nutritionist)).status).toBe(404);
    expect((await request(resource.update, other.nutritionist, 'PUT', resource.body)).status).toBe(404);
    if (resource.create) {
      expect((await request(resource.create, other.nutritionist, 'POST', resource.createBody || resource.body)).status).toBe(404);
    }
    if (resource.remove) expect((await request(resource.remove, other.nutritionist, 'DELETE')).status).toBe(404);
    expect((await request(resource.list, null)).status).toBe(401);
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('los IDs de hijos ajenos tampoco funcionan bajo un paciente propio', async () => {
    const before = await snapshotDatabase();
    const foreignCases = resourceCases();
    for (const name of ['condition', 'consultation', 'measurement', 'plan']) {
      const resource = foreignCases[name];
      const path = resource.update.replace(owner.patient.id, other.patient.id);
      expect((await request(path, other.nutritionist, 'PUT', resource.body)).status).toBe(404);
      if (resource.detail) {
        expect((await request(resource.detail.replace(owner.patient.id, other.patient.id), other.nutritionist)).status).toBe(404);
      }
    }
    expect(await snapshotDatabase()).toEqual(before);
  });
});

// T50: las citas de un plan generado con RAG, por la API real. Datos ficticios.
describe('Citas del plan — API real + Postgres', () => {
  const RETRIEVAL = {
    status: 'ok', reason: null, corpus_version: 'corpus-ficticio', embedding_model: 'modelo-ficticio',
    query_version: 'consulta_v1', queries: [], duration_ms: 10, fragments: [],
  };

  function citation(field, position) {
    return {
      field, position, fragmentCode: 'F1', fragmentId: 'frag-1', documentId: 'doc-1', title: 'Guía ficticia',
      organization: 'Organismo ficticio', year: 2020, page: 7, url: 'https://example.org/guia.pdf',
      sentenceNumbers: [1], sentences: ['Oración ficticia.'],
    };
  }

  function generateFor(tenant) {
    return plans.createGenerated(tenant.nutritionist.id, {
      patientId: tenant.patient.id,
      ...draftContent(),
      citations: [citation('situational_diagnosis', 0), citation('contextual_recommendations', 1)],
      generation: generationData({ retrievalStatus: 'ok', retrieval: RETRIEVAL }),
    });
  }

  const planPath = (tenant, plan) => `/patients/${tenant.patient.id}/plans/${plan.id}`;
  const body = (citationIds) => ({ situationalDiagnosis: 'Diagnóstico editado', meals: [], citationIds });

  it('el editor recibe las citas vigentes y el estado de la recuperación, sin la traza interna', async () => {
    const plan = await generateFor(owner);

    const { status, body: detail } = await request(planPath(owner, plan));

    expect(status).toBe(200);
    expect(detail.generation.retrievalStatus).toBe('ok');
    expect(detail.citations).toEqual([
      { id: expect.any(String), field: 'situationalDiagnosis', title: 'Guía ficticia', organization: 'Organismo ficticio', year: 2020, page: 7, sentences: ['Oración ficticia.'] },
      { id: expect.any(String), field: 'contextualRecommendations', title: 'Guía ficticia', organization: 'Organismo ficticio', year: 2020, page: 7, sentences: ['Oración ficticia.'] },
    ]);
    const serialized = JSON.stringify(detail);
    for (const internal of ['"retrieval"', 'fragmentId', 'removedAt', 'contextSent', 'rawResponse']) {
      expect(serialized).not.toContain(internal);
    }
  });

  it('generar → editar el texto y quitar una cita → la traza sigue consultable en la base', async () => {
    const plan = await generateFor(owner);
    const [kept, removed] = (await request(planPath(owner, plan))).body.citations;

    const saved = await request(planPath(owner, plan), owner.nutritionist, 'PUT', body([kept.id]));

    expect(saved.status).toBe(200);
    expect(saved.body.situationalDiagnosis).toBe('Diagnóstico editado');
    expect(saved.body.citations.map(({ id }) => id)).toEqual([kept.id]);
    expect(await prisma.planCitation.findUnique({ where: { id: removed.id } })).toMatchObject({ removedAt: expect.any(Date) });
    expect(await prisma.aiGeneration.findFirst({ where: { planId: plan.id } })).toMatchObject({ retrievalStatus: 'ok', retrieval: RETRIEVAL });

    // Revalidar (abrir de nuevo) no recupera la cita quitada.
    expect((await request(planPath(owner, plan))).body.citations.map(({ id }) => id)).toEqual([kept.id]);
  });

  it('no se puede conservar una cita ajena, de otro plan o ya quitada (400), y la base no cambia', async () => {
    const ownPlan = await generateFor(owner);
    const foreignPlan = await generateFor(other);
    const [ownCitation] = (await request(planPath(owner, ownPlan))).body.citations;
    const foreignCitations = (await request(planPath(other, foreignPlan), other.nutritionist)).body.citations;
    await request(planPath(owner, ownPlan), owner.nutritionist, 'PUT', body([]));
    const before = await snapshotDatabase();

    for (const [tenant, plan, ids] of [
      [other, foreignPlan, [ownCitation.id]],
      [owner, ownPlan, [foreignCitations[0].id]],
      [owner, ownPlan, [ownCitation.id]],
    ]) {
      const response = await request(planPath(tenant, plan), tenant.nutritionist, 'PUT', body(ids));
      expect(response.status).toBe(400);
      expect(response.body.error.details.fields).toHaveProperty('citationIds');
    }
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('un PUT sin citationIds da 400 y no quita ninguna cita', async () => {
    const plan = await generateFor(owner);
    const before = await snapshotDatabase();

    const response = await request(planPath(owner, plan), owner.nutritionist, 'PUT', { meals: [] });

    expect(response.status).toBe(400);
    expect(response.body.error.details.fields).toEqual({ citationIds: 'Este campo es obligatorio' });
    expect(await snapshotDatabase()).toEqual(before);
  });
});

it('los repositorios filtran consultas y mediciones incluso sin el control previo del servicio', async () => {
  const before = await snapshotDatabase();
  const patientId = owner.patient.id;
  const nutritionistId = other.nutritionist.id;
  expect(await patients.findByIdForNutritionist(patientId, nutritionistId)).toBeNull();
  expect(await patients.updateForNutritionist(patientId, nutritionistId, { firstName: 'No debe persistir' })).toBeNull();
  expect(await patients.countConditionsForNutritionist(patientId, nutritionistId, ['allergy'])).toBe(0);
  expect(await patients.countConditionsForNutritionist(patientId, owner.nutritionist.id, ['allergy'])).toBe(1);
  expect(await consultations.findAllForPatient(patientId, nutritionistId)).toEqual([]);
  expect(await consultations.findByIdForPatient(records.consultation.id, patientId, nutritionistId)).toBeNull();
  expect(await consultations.updateForPatient(records.consultation.id, patientId, nutritionistId, { observations: 'No debe persistir' })).toBeNull();
  expect(await measurements.findAllForPatient(patientId, nutritionistId)).toEqual([]);
  expect(await measurements.findByIdForPatient(records.measurement.id, patientId, nutritionistId)).toBeNull();
  expect(await measurements.updateForPatient(records.measurement.id, patientId, nutritionistId, { value: 80 })).toBe(false);
  expect(await measurements.deleteForPatient(records.measurement.id, patientId, nutritionistId)).toBe(false);
  expect(await recipes.findVisibleById(records.recipe.id, nutritionistId)).toBeNull();
  expect(await recipes.updateOwn(records.recipe.id, nutritionistId, { name: 'No debe persistir' }, [], [])).toBeNull();
  expect(await snapshotDatabase()).toEqual(before);
});

it('las recetas comunes siguen visibles y las privadas quedan limitadas a su dueño', async () => {
  const common = await recipes.upsertCommon({ name: 'Receta común ficticia' }, [{ foodId: catalog.food.id }], ['lunch']);
  expect((await recipes.findVisible(owner.nutritionist.id)).map(({ id }) => id)).toEqual(expect.arrayContaining([common.id, records.recipe.id]));
  expect((await recipes.findVisible(other.nutritionist.id)).map(({ id }) => id)).toEqual([common.id]);
  const before = await snapshotDatabase();
  expect(await recipes.updateOwn(common.id, owner.nutritionist.id, { name: 'No debe persistir' }, [], [])).toBeNull();
  expect(await snapshotDatabase()).toEqual(before);
});

describe('Selector de recetas de un plan — API real + Postgres', () => {
  it('con patientId excluye lo alcanzado por una regla prohibitiva y conserva lo que solo se modera', async () => {
    const prohibited = await prisma.food.create({ data: { name: 'Alimento prohibido ficticio', foodGroupId: catalog.group.id } });
    const moderated = await prisma.food.create({ data: { name: 'Alimento a moderar ficticio', foodGroupId: catalog.group.id } });
    await recipes.upsertCommon({ name: 'Común con prohibido' }, [{ foodId: prohibited.id }], ['lunch']);
    await recipes.upsertCommon({ name: 'Común a moderar' }, [{ foodId: moderated.id }], ['lunch']);
    await prisma.patientCondition.create({ data: { patientId: other.patient.id, type: 'pathology', pathologyId: catalog.pathology.id } });
    await prisma.clinicalRule.createMany({
      data: [
        { pathologyId: catalog.pathology.id, foodId: prohibited.id, severity: 'prohibited', source: 'Fuente ficticia, p. 1' },
        { pathologyId: catalog.pathology.id, foodId: moderated.id, severity: 'moderate', source: 'Fuente ficticia, p. 2' },
      ],
    });
    const names = ({ body }) => body.map(({ name }) => name);
    const before = await snapshotDatabase();

    const selector = await request(`/recipes?patientId=${other.patient.id}`, other.nutritionist);
    expect(selector.status).toBe(200);
    expect(names(selector)).toEqual(['Común a moderar']);
    // Sin paciente, el catálogo no se recorta; y la regla solo vale para quien tiene la patología.
    expect(names(await request('/recipes', other.nutritionist)).sort()).toEqual(['Común a moderar', 'Común con prohibido']);
    expect(names(await request(`/recipes?patientId=${owner.patient.id}`))).toContain('Común con prohibido');
    // Un paciente ajeno da 404, tenga o no reglas que aplicarle.
    expect((await request(`/recipes?patientId=${other.patient.id}`, owner.nutritionist)).status).toBe(404);
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('nunca ofrece la receta privada de otro nutricionista', async () => {
    const selector = await request(`/recipes?patientId=${other.patient.id}`, other.nutritionist);
    expect(selector.status).toBe(200);
    expect(selector.body.map(({ id }) => id)).not.toContain(records.recipe.id);
  });

  it('un plan no puede guardar la receta privada de otro nutricionista', async () => {
    const draft = await prisma.plan.create({ data: { patientId: other.patient.id, nutritionistId: other.nutritionist.id, version: 1, introduction: 'Borrador ficticio' } });
    const before = await snapshotDatabase();
    const updated = await request(`/patients/${other.patient.id}/plans/${draft.id}`, other.nutritionist, 'PUT', {
      introduction: 'Cambio ficticio',
      meals: [{ mealType: 'lunch', options: [{ items: [{ type: 'recipe', recipeId: records.recipe.id }] }] }],
      citationIds: [],
    });
    expect(updated.status).toBe(400);
    expect(await snapshotDatabase()).toEqual(before);
  });
});

describe('PATCH de disponibilidad de recetas — API real + Postgres (AUD-008)', () => {
  it('una baja desde un listado desactualizado preserva la edición y todos los hijos actuales', async () => {
    const path = `/recipes/${records.recipe.id}`;
    const staleRow = (await request(path)).body;
    const secondFood = await prisma.food.create({ data: { name: 'Segundo alimento ficticio', foodGroupId: catalog.group.id } });
    const edit = await request(path, owner.nutritionist, 'PUT', {
      name: 'Receta editada en otra pestaña', preparation: 'Preparación nueva', finalNote: 'Nota nueva',
      cookingMethod: 'no_cooking', timeMinutes: 15, purchasePlace: 'Lugar ficticio',
      ingredients: [{ foodId: secondFood.id, quantityDescription: '2 unidades' }, { foodId: catalog.food.id, quantityDescription: '1 taza' }],
      mealTypes: ['dinner', 'lunch'],
    });
    expect(edit.status).toBe(200);
    expect(edit.body.name).not.toBe(staleRow.name);
    // La baja se decide desde la copia vieja; ningún otro campo de esa fila viaja.
    const current = await recipes.findVisibleById(records.recipe.id, owner.nutritionist.id);
    const before = await snapshotDatabase();
    const patched = await request(path, owner.nutritionist, 'PATCH', { availableInCatalog: !staleRow.availableInCatalog });
    expect(patched.status).toBe(200);
    expect(patched.body).toEqual({ ...edit.body, availableInCatalog: false, updatedAt: expect.any(String) });
    expect(await recipes.findVisibleById(records.recipe.id, owner.nutritionist.id))
      .toEqual({ ...current, availableInCatalog: false, updatedAt: expect.any(Date) });
    const after = await snapshotDatabase();
    expect(after).toEqual({
      ...before,
      Recipe: before.Recipe.map((row) => ({ ...row, availableInCatalog: false, updatedAt: expect.any(Date) })),
    });
    expect((await request('/recipes')).body.map(({ id }) => id)).not.toContain(records.recipe.id);
    expect((await request('/recipes?includeUnavailable=true')).body.map(({ id }) => id)).toContain(records.recipe.id);
    // La misma baja se puede repetir y la reactivación conserva la edición.
    expect((await request(path, owner.nutritionist, 'PATCH', { availableInCatalog: false })).status).toBe(200);
    const restored = await request(path, owner.nutritionist, 'PATCH', { availableInCatalog: true });
    expect(restored.status).toBe(200);
    expect(restored.body).toEqual({ ...edit.body, availableInCatalog: true, updatedAt: expect.any(String) });
    expect((await request('/recipes')).body.map(({ id }) => id)).toContain(records.recipe.id);
  });

  it('rechaza accesos ajenos, comunes y sin autorización sin cambiar ninguna tabla', async () => {
    const common = await recipes.upsertCommon({ name: 'Receta común ficticia' }, [{ foodId: catalog.food.id }], ['lunch']);
    const admin = await prisma.nutritionist.create({ data: { name: 'Administrador ficticio', email: 'admin@example.test', passwordHash: 'unused', role: 'admin' } });
    const before = await snapshotDatabase();
    const body = { availableInCatalog: false };
    const path = `/recipes/${records.recipe.id}`;
    const foreign = await request(path, other.nutritionist, 'PATCH', body);
    const missing = await request('/recipes/00000000-0000-4000-8000-000000000099', owner.nutritionist, 'PATCH', body);
    expect(foreign.status).toBe(404);
    expect(missing).toEqual(foreign);
    expect((await request(`/recipes/${common.id}`, owner.nutritionist, 'PATCH', body)).status).toBe(403);
    expect((await request(path, null, 'PATCH', body)).status).toBe(401);
    expect((await request(path, admin, 'PATCH', body)).status).toBe(403);
    // Defensa del repositorio incluso si alguien omite el control del servicio.
    expect(await recipes.setAvailabilityOwn(records.recipe.id, other.nutritionist.id, false)).toBeNull();
    expect(await recipes.setAvailabilityOwn(common.id, owner.nutritionist.id, false)).toBeNull();
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('rechaza bodies mal tipados, campos de reemplazo y queries desconocidas sin escribir', async () => {
    const path = `/recipes/${records.recipe.id}`;
    const before = await snapshotDatabase();
    for (const body of [{}, { availableInCatalog: 'false' }, { availableInCatalog: false, name: 'Copia vieja' },
      { availableInCatalog: false, ingredients: [] }, { availableInCatalog: false, nutritionistId: other.nutritionist.id }]) {
      const response = await request(path, owner.nutritionist, 'PATCH', body);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await request(`${path}?unexpected=true`, owner.nutritionist, 'PATCH', { availableInCatalog: false })).status).toBe(400);
    expect(await snapshotDatabase()).toEqual(before);
  });
});

describe('Edición del borrador — API real + Postgres (T40, RF-46)', () => {
  it('los bloqueos siguen a lo que se guarda y a las condiciones actuales del paciente', async () => {
    const path = `/patients/${owner.patient.id}/plans/${records.plan.id}`;
    const otherFood = await prisma.food.create({ data: { name: 'Otro alimento ficticio', foodGroupId: catalog.group.id } });
    const blocking = ({ findings }) => findings.filter(({ severity }) => severity === 'blocking').map(({ type }) => type);
    const save = (items) => request(path, owner.nutritionist, 'PUT', {
      introduction: 'Borrador ficticio', meals: [{ mealType: 'lunch', options: [{ items }] }], citationIds: [],
    });

    // El paciente es alérgico a catalog.food, que también es ingrediente de la receta.
    const blocked = await save([
      { type: 'unrecognized', originalText: 'Texto ficticio' },
      { type: 'food', foodId: catalog.food.id },
      { type: 'recipe', recipeId: records.recipe.id },
    ]);
    expect(blocked.status).toBe(200);
    expect(blocking(blocked.body)).toEqual(['unrecognized_item', 'direct_condition', 'direct_condition']);

    const fixed = await save([{ type: 'food', foodId: otherFood.id }]);
    expect(fixed.status).toBe(200);
    expect(blocking(fixed.body)).toEqual([]);
    expect(blocking((await request(path)).body)).toEqual([]);

    // Una condición nueva se refleja al reabrir el borrador, sin volver a guardarlo.
    const condition = await request(`/patients/${owner.patient.id}/conditions`, owner.nutritionist, 'POST', { type: 'intolerance', foodId: otherFood.id });
    expect(condition.status).toBe(201);
    const reopened = (await request(path)).body;
    expect(blocking(reopened)).toEqual(['direct_condition']);
    expect(reopened.findings[0].patientConditionId).toBe(condition.body.id);
  });

  it('avisa receta repetida, opción idéntica y pocas opciones; corregirlas quita los avisos (T84, R-07 a R-09)', async () => {
    const path = `/patients/${owner.patient.id}/plans/${records.plan.id}`;
    const names = ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis'];
    const foods = [];
    for (const name of names) foods.push(await prisma.food.create({ data: { name: `Alimento ficticio ${name}`, foodGroupId: catalog.group.id } }));
    const recipe = await recipes.create(owner.nutritionist.id, { name: 'Receta ficticia repetida' }, [{ foodId: foods[0].id }], ['breakfast', 'afternoon_snack']);
    const food = (index) => ({ items: [{ type: 'food', foodId: foods[index].id }] });
    const withRecipe = { items: [{ type: 'recipe', recipeId: recipe.id }] };
    const VARIETY = ['repeated_recipe', 'identical_option', 'few_options'];
    const variety = ({ findings }) => findings.filter(({ type }) => VARIETY.includes(type));
    const save = (meals) => request(path, owner.nutritionist, 'PUT', { meals, citationIds: [] });

    const repeated = await save([
      { mealType: 'breakfast', options: [withRecipe, food(1), food(2)] },
      { mealType: 'afternoon_snack', options: [withRecipe, food(2)] },
    ]);
    expect(repeated.status).toBe(200);
    const snack = repeated.body.meals.find(({ mealType }) => mealType === 'afternoon_snack');
    expect(variety(repeated.body).map(({ type, severity, mealId, optionId, optionItemId }) => [type, severity, mealId ?? optionId ?? optionItemId])).toEqual([
      ['repeated_recipe', 'warning', snack.options[0].items[0].id],
      ['identical_option', 'warning', snack.options[1].id],
      ['few_options', 'warning', snack.id],
    ]);
    // Reabrir sin cambios conserva los hallazgos, con sus ids.
    expect((await request(path)).body.findings).toEqual(repeated.body.findings);

    const fixed = await save([
      { mealType: 'breakfast', options: [withRecipe, food(1), food(2)] },
      { mealType: 'afternoon_snack', options: [food(3), food(4), food(5)] },
    ]);
    expect(variety(fixed.body)).toEqual([]);

    // Son avisos: el plan se aprueba igual.
    await save([{ mealType: 'breakfast', options: [food(1), food(1)] }]);
    const approved = await request(`${path}/approve`, owner.nutritionist, 'POST', {});
    expect(approved.status).toBe(200);
    expect(variety(approved.body).map(({ type }) => type)).toEqual(['identical_option', 'few_options']);
  });

  it('las reglas de las patologías del paciente se guardan como hallazgos con su regla (T35)', async () => {
    const path = `/patients/${owner.patient.id}/plans/${records.plan.id}`;
    const moderated = await prisma.food.create({ data: { name: 'Alimento a moderar ficticio', foodGroupId: catalog.group.id } });
    await prisma.patientCondition.create({ data: { patientId: owner.patient.id, type: 'pathology', pathologyId: catalog.pathology.id } });
    const rule = await prisma.clinicalRule.create({
      data: { pathologyId: catalog.pathology.id, foodId: moderated.id, severity: 'moderate', source: 'Fuente ficticia, p. 1' },
    });
    const ruleFindings = ({ findings }) => findings.filter(({ type }) => type === 'pathology_rule');

    const saved = await request(path, owner.nutritionist, 'PUT', {
      introduction: 'Borrador ficticio', meals: [{ mealType: 'lunch', options: [{ items: [{ type: 'food', foodId: moderated.id }] }] }],
      citationIds: [],
    });
    expect(saved.status).toBe(200);
    expect(ruleFindings(saved.body)).toEqual([
      expect.objectContaining({
        severity: 'warning',
        clinicalRuleId: rule.id,
        patientConditionId: null,
        message: 'Alimento a moderar ficticio: a moderar por Patología ficticia (Fuente ficticia, p. 1)',
      }),
    ]);

    // Dar de baja la regla la saca al reabrir el borrador.
    await prisma.clinicalRule.update({ where: { id: rule.id }, data: { active: false } });
    expect(ruleFindings((await request(path)).body)).toEqual([]);
  });
});

describe('Curación del catálogo por el administrador — API real + Postgres (T25)', () => {
  let admin;

  beforeEach(async () => {
    admin = await prisma.nutritionist.create({
      data: { name: 'Administrador ficticio', email: 'admin@example.test', passwordHash: 'unused', role: 'admin' },
    });
  });

  const itemsOf = (plan) => plan.meals.flatMap(({ options }) => options.flatMap(({ items }) => items));

  it('corrige las categorías y el grupo de un privado de punta a punta; el plan conserva su copia (DA-16)', async () => {
    const created = await request('/foods', owner.nutritionist, 'POST', {
      name: 'Kéfir ficticio', foodGroupId: catalog.group.id, categories: ['protein'],
    });
    expect(created.status).toBe(201);
    const foodId = created.body.id;
    const planPath = `/patients/${owner.patient.id}/plans/${records.plan.id}`;
    const saved = await request(planPath, owner.nutritionist, 'PUT', {
      introduction: 'Borrador ficticio', meals: [{ mealType: 'lunch', options: [{ items: [{ type: 'food', foodId }] }] }],
      citationIds: [],
    });
    expect(saved.status).toBe(200);

    const otherGroup = await request('/admin/food-groups', admin, 'POST', { name: 'Otro grupo ficticio' });
    expect(otherGroup.status).toBe(201);
    const corrected = await request(`/admin/foods/${foodId}`, admin, 'PUT', {
      name: 'Kéfir corregido', foodGroupId: otherGroup.body.id, categories: ['protein', 'healthy_fat'],
    });
    expect(corrected.status).toBe(200);
    expect(corrected.body).toMatchObject({
      common: false,
      owner: { id: owner.nutritionist.id },
      createdBy: { id: owner.nutritionist.id },
    });

    // La nutricionista ve el alimento corregido; el plan, la copia que guardó.
    expect((await request(`/foods/${foodId}`)).body).toMatchObject({
      name: 'Kéfir corregido', foodGroupId: otherGroup.body.id, categories: ['protein', 'healthy_fat'],
    });
    expect(itemsOf((await request(planPath)).body)).toEqual([
      expect.objectContaining({ foodId, foodName: 'Kéfir ficticio', foodCategories: ['protein'] }),
    ]);
    // Corregirlo no lo hace visible para otro nutricionista.
    expect((await request(`/foods/${foodId}`, other.nutritionist)).status).toBe(404);
  });

  it('un grupo no puede quedar dentro de uno de sus subgrupos (400) y la base no cambia', async () => {
    const parent = (await request('/admin/food-groups', admin, 'POST', { name: 'Raíz ficticia' })).body;
    const child = (await request('/admin/food-groups', admin, 'POST', { name: 'Hijo ficticio', parentId: parent.id })).body;
    const grandchild = (await request('/admin/food-groups', admin, 'POST', { name: 'Nieto ficticio', parentId: child.id })).body;
    const before = await snapshotDatabase();

    const response = await request(`/admin/food-groups/${parent.id}`, admin, 'PUT', { name: 'Raíz ficticia', parentId: grandchild.id });

    expect(response.status).toBe(400);
    expect(response.body.error.details.fields.parentId).toBe('Un grupo no puede quedar dentro de sí mismo ni de uno de sus subgrupos');
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('pasa un privado al común: choca con un privado vigente de otro, se renombra y la actividad conserva a la autora', async () => {
    const own = (await request('/foods', owner.nutritionist, 'POST', { name: 'Caballa ficticia', foodGroupId: catalog.group.id, categories: ['protein'] })).body;
    await request('/foods', other.nutritionist, 'POST', { name: 'caballa ficticia', foodGroupId: catalog.group.id, categories: ['protein'] });
    const before = await snapshotDatabase();

    const conflict = await request(`/admin/foods/${own.id}/promote`, admin, 'POST', {});
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('CONFLICT');
    expect(conflict.body.error.details.fields.name).toMatch(/Otro nutricionista tiene un alimento privado/);
    expect(await snapshotDatabase()).toEqual(before);

    const promoted = await request(`/admin/foods/${own.id}/promote`, admin, 'POST', { name: 'Caballa ficticia en aceite' });
    expect(promoted.status).toBe(200);
    expect(promoted.body).toMatchObject({ id: own.id, common: true, owner: null, createdBy: { id: owner.nutritionist.id } });
    expect((await request('/foods', other.nutritionist)).body.map(({ name }) => name)).toContain('Caballa ficticia en aceite');
    expect((await request(`/admin/foods/${own.id}/promote`, admin, 'POST', {})).status).toBe(409);

    const activity = await request(`/admin/catalog-activity?nutritionistId=${owner.nutritionist.id}`, admin);
    expect(activity.status).toBe(200);
    expect(activity.body).toEqual([
      { id: own.id, name: 'Caballa ficticia en aceite', active: true, common: true, createdBy: { id: owner.nutritionist.id, name: owner.nutritionist.name }, createdAt: expect.any(String) },
    ]);
    // El común del fixture (sin autor) no es actividad de nadie.
    expect((await request('/admin/catalog-activity', admin)).body.map(({ id }) => id)).not.toContain(catalog.food.id);
  });

  it('un nombre duplicado da CONFLICT al editar un alimento, un grupo y una patología', async () => {
    const before = await snapshotDatabase();
    const otherFood = await prisma.food.create({ data: { name: 'Común ficticio', foodGroupId: catalog.group.id } });
    const after = await snapshotDatabase();

    const food = await request(`/admin/foods/${otherFood.id}`, admin, 'PUT', { name: 'ALIMENTO FICTICIO', foodGroupId: catalog.group.id, categories: ['protein'] });
    const pathology = await request('/admin/pathologies', admin, 'POST', { name: 'patología ficticia' });
    const group = await request('/admin/food-groups', admin, 'POST', { name: 'GRUPO FICTICIO' });

    expect([food.status, pathology.status, group.status]).toEqual([409, 409, 409]);
    expect(await snapshotDatabase()).toEqual(after);
    expect(after.Food).toHaveLength(before.Food.length + 1);
  });
});

describe('Alimentos sin distinguir tildes y origen — API real + Postgres (T105)', () => {
  const newFood = (name) => ({ name, foodGroupId: catalog.group.id, categories: ['protein'] });
  const search = async (term, nutritionist) => {
    const { status, body } = await request(`/foods?search=${encodeURIComponent(term)}`, nutritionist);
    expect(status).toBe(200);
    return body;
  };

  beforeEach(async () => {
    await prisma.food.create({ data: { name: 'Maní', foodGroupId: catalog.group.id } });
    expect((await request('/foods', owner.nutritionist, 'POST', newFood('Pasta de maní ficticia'))).status).toBe(201);
    expect((await request('/foods', other.nutritionist, 'POST', newFood('Maní ajeno ficticio'))).status).toBe(201);
  });

  it.each(['mani', 'maní', 'MANÍ'])('buscar "%s" trae el común y el propio, marcados, y nunca el privado de otro', async (term) => {
    const own = await search(term, owner.nutritionist);

    expect(own.map(({ name, own: isOwn }) => [name, isOwn])).toEqual([['Maní', false], ['Pasta de maní ficticia', true]]);
    own.forEach((food) => {
      expect(food).not.toHaveProperty('nutritionistId');
      expect(food).not.toHaveProperty('createdById');
    });
    expect((await search(term, other.nutritionist)).map(({ name }) => name)).toEqual(['Maní', 'Maní ajeno ficticio']);
  });

  it('un alta que solo cambia en las tildes da 409 y no escribe; el nombre de un privado ajeno está libre', async () => {
    const before = await snapshotDatabase();

    for (const name of ['Mani', 'Pasta de mani ficticia']) {
      const response = await request('/foods', owner.nutritionist, 'POST', newFood(name));
      expect(response.status).toBe(409);
      expect(response.body.error.details.fields.name).toBe('Ya existe un alimento con ese nombre');
    }
    expect(await snapshotDatabase()).toEqual(before);

    const free = await request('/foods', owner.nutritionist, 'POST', newFood('Mani ajeno ficticio'));
    expect(free.status).toBe(201);
    expect(free.body.own).toBe(true);
  });

  it('el administrador busca sin tildes entre los comunes y los privados de todos, y no puede dar de alta un repetido', async () => {
    const admin = await prisma.nutritionist.create({
      data: { name: 'Administrador ficticio', email: 'admin@example.test', passwordHash: 'unused', role: 'admin' },
    });

    const found = await request('/admin/foods?search=mani', admin);
    expect(found.body.map(({ name }) => name)).toEqual(['Maní', 'Maní ajeno ficticio', 'Pasta de maní ficticia']);
    expect((await request('/admin/foods', admin, 'POST', newFood('Mani'))).status).toBe(409);
    expect((await request('/admin/foods', admin, 'POST', newFood('Mani ajeno ficticio'))).status).toBe(409);
  });
});

describe('Categorías de objetivo, estado fisiológico, equipamiento y minutos por día — API real + Postgres (T61, T62, T79)', () => {
  const structured = {
    goalCategories: ['gain_weight', 'improve_habits'],
    hasOven: false,
    hasStovetop: true,
    hasMicrowave: null,
    cookingMinutesPerDay: 20,
    physiologicalState: 'pregnancy',
    physiologicalStateSince: '2026-08-01',
    physiologicalStateUntil: '2027-05-08',
  };
  const stored = {
    ...structured,
    physiologicalStateSince: new Date('2026-08-01'),
    physiologicalStateUntil: new Date('2027-05-08'),
  };
  const asJson = { ...structured, physiologicalStateSince: '2026-08-01T00:00:00.000Z', physiologicalStateUntil: '2027-05-08T00:00:00.000Z' };

  it('se guardan y se leen por la API, y null queda como sin dato', async () => {
    const path = `/patients/${owner.patient.id}`;

    const updated = await request(path, owner.nutritionist, 'PUT', { firstName: 'Paciente ficticio', lastName: 'Prueba', ...structured });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject(asJson);
    expect((await request(path)).body).toMatchObject(asJson);
    expect(await prisma.patient.findUnique({ where: { id: owner.patient.id } })).toMatchObject(stored);

    // El PUT reemplaza el objeto completo: sin los campos, vuelven a sin dato.
    const cleared = await request(path, owner.nutritionist, 'PUT', { firstName: 'Paciente ficticio', lastName: 'Prueba' });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({
      goalCategories: [],
      physiologicalState: null,
      physiologicalStateSince: null,
      physiologicalStateUntil: null,
      hasOven: null,
      hasStovetop: null,
      hasMicrowave: null,
      cookingMinutesPerDay: null,
    });
  });

  it('un valor fuera de rango o de la lista da 400 por campo y no escribe', async () => {
    const before = await snapshotDatabase();

    const response = await request(`/patients/${owner.patient.id}`, owner.nutritionist, 'PUT', {
      firstName: 'Paciente ficticio',
      lastName: 'Prueba',
      goalCategories: ['lose_weight', 'gain_weight'],
      cookingMinutesPerDay: 1441,
      physiologicalState: 'pregnancy',
      physiologicalStateSince: '2026-08-01',
    });

    expect(response.status).toBe(400);
    expect(Object.keys(response.body.error.details.fields).sort()).toEqual([
      'cookingMinutesPerDay',
      'goalCategories',
      'physiologicalStateUntil',
    ]);
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('la base rechaza minutos fuera de 1 a 1440, categorías inválidas y un estado fisiológico incompleto aunque no pasen por la API', async () => {
    const id = owner.patient.id;
    const before = await snapshotDatabase();

    for (const minutes of [0, 1441]) {
      await expect(
        prisma.$executeRaw`UPDATE patient SET cooking_minutes_per_day = ${minutes} WHERE id = ${id}::uuid`,
      ).rejects.toThrow(/patient_cooking_minutes_per_day_chk/);
    }
    await expect(
      prisma.$executeRaw`UPDATE patient SET goal_categories = ARRAY['tonificar']::goal_category[] WHERE id = ${id}::uuid`,
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`UPDATE patient SET goal_categories = ARRAY['lose_weight', 'gain_weight']::goal_category[] WHERE id = ${id}::uuid`,
    ).rejects.toThrow(/patient_goal_categories_weight_chk/);
    await expect(
      prisma.$executeRaw`UPDATE patient SET physiological_state = 'lactation' WHERE id = ${id}::uuid`,
    ).rejects.toThrow(/patient_physiological_state_since_chk/);
    await expect(
      prisma.$executeRaw`UPDATE patient SET physiological_state = 'pregnancy', physiological_state_since = '2026-08-01' WHERE id = ${id}::uuid`,
    ).rejects.toThrow(/patient_physiological_state_pregnancy_chk/);
    await expect(
      prisma.$executeRaw`UPDATE patient SET physiological_state = 'lactation', physiological_state_since = '2026-08-01', physiological_state_until = '2026-07-01' WHERE id = ${id}::uuid`,
    ).rejects.toThrow(/patient_physiological_state_until_chk/);
    expect(await snapshotDatabase()).toEqual(before);

    await prisma.$executeRaw`UPDATE patient SET cooking_minutes_per_day = ${1440} WHERE id = ${id}::uuid`;
    expect((await prisma.patient.findUnique({ where: { id } })).cookingMinutesPerDay).toBe(1440);
  });

  it('el selector no ofrece recetas de un equipo que el paciente marcó que no tiene; sin dato no filtra', async () => {
    await recipes.upsertCommon({ name: 'Común de horno', cookingMethod: 'oven' }, [{ foodId: catalog.food.id }], ['lunch']);
    await recipes.upsertCommon({ name: 'Común de anafe', cookingMethod: 'stovetop' }, [{ foodId: catalog.food.id }], ['lunch']);
    const names = ({ body }) => body.map(({ name }) => name).sort();

    expect(names(await request(`/recipes?patientId=${other.patient.id}`, other.nutritionist))).toEqual(['Común de anafe', 'Común de horno']);

    await prisma.patient.update({ where: { id: other.patient.id }, data: { hasOven: false } });
    const selector = await request(`/recipes?patientId=${other.patient.id}`, other.nutritionist);
    expect(selector.status).toBe(200);
    expect(names(selector)).toEqual(['Común de anafe']);
    // Sin paciente, el catálogo no se recorta.
    expect(names(await request('/recipes', other.nutritionist))).toEqual(['Común de anafe', 'Común de horno']);
  });
});

// T63: generar → editar → aprobar → crear plan nuevo desde el aprobado, por la
// API real. Datos ficticios. El paciente owner tiene una alergia cargada (no le
// faltan datos clínicos) y ya tiene un borrador, la versión 1 (records.plan).
describe('Aprobación y versionado del plan — API real + Postgres (T63)', () => {
  const plansPath = (tenant) => `/patients/${tenant.patient.id}/plans`;
  const planPath = (tenant, id) => `${plansPath(tenant)}/${id}`;
  const generateFor = (tenant) => plans.createGenerated(tenant.nutritionist.id, {
    patientId: tenant.patient.id, ...draftContent(), generation: generationData(),
  });

  it('recorrido completo: el bloqueo impide aprobar, el borrador no se copia, el aprobado es inmutable y se copia en un borrador vinculado', async () => {
    const otherFood = await prisma.food.create({ data: { name: 'Otro alimento ficticio', foodGroupId: catalog.group.id } });
    const generated = await generateFor(owner);
    const path = planPath(owner, generated.id);

    // El borrador generado tiene un ítem no reconocido: bloquea.
    const blocked = await request(`${path}/approve`, owner.nutritionist, 'POST', {});
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatchObject({ code: 'PLAN_HAS_BLOCKING_FINDINGS', details: { blockingCount: 1 } });
    expect((await request(path)).body.status).toBe('draft');

    // Un borrador no se copia: se edita.
    const draftCopy = await request(`${path}/copy`, owner.nutritionist, 'POST');
    expect(draftCopy.status).toBe(409);
    expect(draftCopy.body.error.code).toBe('PLAN_NOT_APPROVED');

    const edited = await request(path, owner.nutritionist, 'PUT', {
      introduction: 'Borrador corregido', meals: [{ mealType: 'lunch', options: [{ items: [{ type: 'food', foodId: otherFood.id }] }] }],
      citationIds: [],
    });
    expect(edited.status).toBe(200);

    // Solo advertencias (composición): se aprueba.
    const approved = await request(`${path}/approve`, owner.nutritionist, 'POST', {});
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: 'approved', version: 2, missingDataConfirmedAt: null, firstExportedAt: null });
    expect(approved.body.approvedAt).toEqual(expect.any(String));
    expect(approved.body.findings.every(({ severity }) => severity === 'warning')).toBe(true);

    // Inmutable: ni PUT ni otra aprobación, y abrirlo no lo revalida.
    const before = await snapshotDatabase();
    const put = await request(path, owner.nutritionist, 'PUT', { introduction: 'Cambio', meals: [], citationIds: [] });
    expect(put.status).toBe(409);
    expect(put.body.error.code).toBe('PLAN_APPROVED');
    expect((await request(`${path}/approve`, owner.nutritionist, 'POST', {})).body.error.code).toBe('PLAN_APPROVED');
    expect(await snapshotDatabase()).toEqual(before);
    await prisma.patientCondition.create({ data: { patientId: owner.patient.id, type: 'intolerance', foodId: otherFood.id } });
    const findingsAtApproval = await prisma.finding.findMany({ where: { planId: generated.id } });
    const reopened = await request(path);
    expect(reopened.body.findings).toEqual(approved.body.findings);
    expect(await prisma.finding.findMany({ where: { planId: generated.id } })).toEqual(findingsAtApproval);

    // Plan nuevo a partir del aprobado: borrador v3, vinculado, revalidado con la intolerancia nueva y editable.
    const copy = await request(`${path}/copy`, owner.nutritionist, 'POST');
    expect(copy.status).toBe(201);
    expect(copy.body).toMatchObject({ status: 'draft', version: 3, previousPlanId: generated.id, previousPlan: { version: 2 } });
    expect(copy.body.introduction).toBe('Borrador corregido');
    expect(copy.body.findings.map(({ type }) => type)).toContain('direct_condition');
    const copyEdit = await request(planPath(owner, copy.body.id), owner.nutritionist, 'PUT', {
      introduction: 'Ajuste', meals: [], citationIds: [],
    });
    expect(copyEdit.status).toBe(200);

    const list = await request(plansPath(owner));
    expect(list.body.map(({ version, status, current }) => [version, status, current])).toEqual([
      [3, 'draft', false],
      [2, 'approved', true],
      [1, 'draft', false],
    ]);
  });

  it('sin datos clínicos exige la confirmación de RF-45 y registra su fecha', async () => {
    // El paciente de other no tiene condiciones ni medicación.
    const otherFood = await prisma.food.create({ data: { name: 'Alimento confirmado ficticio', foodGroupId: catalog.group.id } });
    const generated = await generateFor(other);
    const path = planPath(other, generated.id);
    await request(path, other.nutritionist, 'PUT', {
      meals: [{ mealType: 'lunch', options: [{ items: [{ type: 'food', foodId: otherFood.id }] }] }], citationIds: [],
    });

    const unconfirmed = await request(`${path}/approve`, other.nutritionist, 'POST', {});
    expect(unconfirmed.status).toBe(400);
    expect(unconfirmed.body.error.details.fields).toHaveProperty('confirmMissingClinicalData');

    const confirmed = await request(`${path}/approve`, other.nutritionist, 'POST', { confirmMissingClinicalData: true });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.missingDataConfirmedAt).toBe(confirmed.body.approvedAt);
  });

  it('aprobar o copiar un plan ajeno responde 404 sin escribir nada', async () => {
    const before = await snapshotDatabase();
    const path = planPath(owner, records.plan.id);

    expect((await request(`${path}/approve`, other.nutritionist, 'POST', { confirmMissingClinicalData: true })).status).toBe(404);
    expect((await request(`${path}/copy`, other.nutritionist, 'POST')).status).toBe(404);
    // Bajo el paciente propio, con el id de un plan ajeno.
    const underOwn = planPath(other, records.plan.id);
    expect((await request(`${underOwn}/approve`, other.nutritionist, 'POST', {})).status).toBe(404);
    expect((await request(`${underOwn}/copy`, other.nutritionist, 'POST')).status).toBe(404);
    expect(await snapshotDatabase()).toEqual(before);
  });
});

// T64: la exportación a PDF, por la API real. Datos ficticios.
describe('Exportación del plan a PDF — API real + Postgres (T64)', () => {
  const exportPath = (tenant, id) => `/patients/${tenant.patient.id}/plans/${id}/export`;

  async function exportPlan(path, nutritionist = owner.nutritionist, body = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${jwt.sign({}, process.env.JWT_SECRET, { subject: nutritionist.id, expiresIn: '1h' })}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, headers: response.headers, content: Buffer.from(await response.arrayBuffer()) };
  }

  // Generado con IA, con una cita y un hallazgo, y aprobado por la API.
  async function approvedPlan() {
    const plan = await plans.createGenerated(owner.nutritionist.id, {
      patientId: owner.patient.id, ...draftContent(), generation: generationData(),
      citations: [{
        field: 'situational_diagnosis', position: 0, fragmentCode: 'F1', fragmentId: 'frag-1', documentId: 'doc-1',
        title: 'Guía ficticia citada', organization: 'Organismo ficticio', year: 2020, page: 7,
        url: 'https://example.org/guia.pdf', sentenceNumbers: [1], sentences: ['Oración ficticia.'],
      }],
    });
    const path = `/patients/${owner.patient.id}/plans/${plan.id}`;
    const food = await prisma.food.create({ data: { name: 'Ñandú ficticio', foodGroupId: catalog.group.id } });
    const recipe = await recipes.create(owner.nutritionist.id,
      { name: 'Guiso ficticio', preparation: 'Cocinar a fuego lento.' }, [{ foodId: food.id, quantityDescription: '1 taza' }], ['lunch']);
    const edited = await request(path, owner.nutritionist, 'PUT', {
      situationalDiagnosis: 'Diagnóstico ficticio (F1.2).',
      meals: [{ mealType: 'lunch', options: [{ items: [{ type: 'recipe', recipeId: recipe.id }, { type: 'food', foodId: food.id }] }] }],
      citationIds: (await request(path)).body.citations.map(({ id }) => id),
    });
    expect(edited.status).toBe(200);
    expect((await request(`${path}/approve`, owner.nutritionist, 'POST', {})).status).toBe(200);
    return prisma.plan.findUnique({ where: { id: plan.id } });
  }

  it('entrega el PDF del plan, y solo la primera exportación deja su fecha (RF-53)', async () => {
    const plan = await approvedPlan();
    expect(await prisma.finding.count({ where: { planId: plan.id } })).toBeGreaterThan(0);

    const first = await exportPlan(exportPath(owner, plan.id));
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('application/pdf');
    expect(first.headers.get('content-disposition')).toMatch(/filename=plan-alimentario-paciente-ficticio-owner-prueba-\d{4}-\d{2}-\d{2}\.pdf$/);
    const { text } = await readPdf(first.content);
    for (const value of ['Paciente ficticio owner Prueba', 'Diagnóstico ficticio.', 'Ñandú ficticio', 'Guiso ficticio', 'Cocinar a fuego lento.']) {
      expect(text).toContain(value);
    }
    expect(text).not.toMatch(/F1|Guía ficticia|falta|hallazgo|fake/i);

    const exported = await prisma.plan.findUnique({ where: { id: plan.id } });
    expect(exported).toEqual({ ...plan, firstExportedAt: expect.any(Date) });

    const before = await snapshotDatabase();
    const second = await exportPlan(exportPath(owner, plan.id), owner.nutritionist, { includeRecipes: false, season: 'none' });
    expect(second.status).toBe(200);
    expect((await readPdf(second.content)).text).not.toMatch(/Cocinar a fuego lento|de estación/);
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('un borrador da 409, y un plan ajeno o de otro paciente 404, sin escribir nada', async () => {
    const plan = await approvedPlan();
    const before = await snapshotDatabase();

    const draft = await exportPlan(exportPath(owner, records.plan.id));
    expect(draft.status).toBe(409);
    expect(JSON.parse(draft.content).error.code).toBe('PLAN_NOT_APPROVED');
    expect((await exportPlan(exportPath(owner, plan.id), other.nutritionist)).status).toBe(404);
    expect((await exportPlan(exportPath(other, plan.id), other.nutritionist)).status).toBe(404);
    expect(await snapshotDatabase()).toEqual(before);
  });
});

// T72: el registro de las modificaciones del profesional y la traza del plan,
// por la API real. Datos ficticios. El paciente owner tiene una alergia cargada
// (no le faltan datos clínicos).
describe('Modificaciones del profesional y traza del plan — API real + Postgres (T72)', () => {
  const planPath = (tenant, id) => `/patients/${tenant.patient.id}/plans/${id}`;

  // Un borrador generado con la foto de su propuesta, como lo deja planGeneration.
  function generateWithProposal(tenant) {
    const content = draftContent();
    return plans.createGenerated(tenant.nutritionist.id, {
      patientId: tenant.patient.id,
      ...content,
      generation: generationData({ proposal: proposalSnapshot(content) }),
    });
  }

  it('generar → editar (reemplazo y texto) → aprobar deja la diferencia en la traza; una copia sin cambios, vacía', async () => {
    const replacement = await prisma.food.create({ data: { name: 'Reemplazo ficticio', foodGroupId: catalog.group.id } });
    const generated = await generateWithProposal(owner);
    const path = planPath(owner, generated.id);

    const draftTrace = await request(`${path}/trace`);
    expect(draftTrace.status).toBe(200);
    expect(draftTrace.body).toMatchObject({ planId: generated.id, status: 'draft', modification: null });
    expect(draftTrace.body.generation.proposal.meals[0].options[0].items[0]).toMatchObject({
      type: 'unrecognized',
      originalText: 'Texto ficticio',
    });

    const edited = await request(path, owner.nutritionist, 'PUT', {
      introduction: 'Introducción reescrita',
      meals: [{ mealType: 'lunch', options: [{ items: [{ type: 'food', foodId: replacement.id }] }] }],
      citationIds: [],
    });
    expect(edited.status).toBe(200);
    expect((await request(`${path}/approve`, owner.nutritionist, 'POST', {})).status).toBe(200);

    const trace = await request(`${path}/trace`);
    expect(trace.status).toBe(200);
    expect(trace.body.generation).toMatchObject({ provider: 'fake', contextSent: { meal_types: ['lunch'] }, rawResponse: '{}' });
    expect(trace.body.modification).toMatchObject({
      baseline: 'ai_generation',
      aiGenerationId: trace.body.generation.id,
      baselineItemCount: 1,
      keptItemCount: 0,
      replacedItemCount: 1,
      addedItemCount: 0,
      removedItemCount: 0,
      modifiedItemRatio: 1,
      editedTextFields: ['introduction'],
      findings: { baseline: { blocking: 0, warning: 1, byType: { unrecognized_item: 1 } }, approved: { blocking: 0 } },
    });
    expect(trace.body.modification.summary.meals[0].replaced).toEqual([
      { from: { type: 'unrecognized', name: 'Texto ficticio' }, to: { type: 'food', name: 'Reemplazo ficticio' } },
    ]);

    // Plan nuevo a partir del aprobado, aprobado sin cambios: compara contra su origen.
    const copy = await request(`${path}/copy`, owner.nutritionist, 'POST');
    const copyPath = planPath(owner, copy.body.id);
    expect((await request(`${copyPath}/approve`, owner.nutritionist, 'POST', {})).status).toBe(200);
    const copyTrace = await request(`${copyPath}/trace`);
    expect(copyTrace.body.generation).toBeNull();
    expect(copyTrace.body.modification).toMatchObject({
      baseline: 'previous_plan',
      aiGenerationId: null,
      baselineItemCount: 1,
      keptItemCount: 1,
      modifiedItemRatio: 0,
      editedTextFields: [],
      summary: { meals: [] },
    });
  });

  it('un plan generado sin la foto de la propuesta se aprueba con el registro sin línea base', async () => {
    const replacement = await prisma.food.create({ data: { name: 'Reemplazo ficticio', foodGroupId: catalog.group.id } });
    const generated = await plans.createGenerated(owner.nutritionist.id, {
      patientId: owner.patient.id, ...draftContent(), generation: generationData(),
    });
    const path = planPath(owner, generated.id);
    await request(path, owner.nutritionist, 'PUT', {
      meals: [{ mealType: 'lunch', options: [{ items: [{ type: 'food', foodId: replacement.id }] }] }], citationIds: [],
    });

    expect((await request(`${path}/approve`, owner.nutritionist, 'POST', {})).status).toBe(200);

    const { body } = await request(`${path}/trace`);
    expect(body.modification).toMatchObject({
      baseline: 'unavailable',
      baselineItemCount: null,
      modifiedItemRatio: null,
      summary: null,
      findings: { baseline: null },
    });
  });

  it('la traza de otro nutricionista, de otro paciente o pedida por un administrador no se entrega', async () => {
    const generated = await generateWithProposal(owner);
    const admin = await prisma.nutritionist.create({
      data: { name: 'Administrador ficticio', email: 'admin-traza@example.test', passwordHash: 'unused', role: 'admin' },
    });

    expect((await request(`${planPath(owner, generated.id)}/trace`, other.nutritionist)).status).toBe(404);
    expect((await request(`${planPath(other, generated.id)}/trace`, other.nutritionist)).status).toBe(404);
    expect((await request(`${planPath(other, generated.id)}/trace`)).status).toBe(404);
    expect((await request(`${planPath(owner, generated.id)}/trace`, admin)).status).toBe(403);
    expect((await request(`${planPath(owner, generated.id)}/trace`, null)).status).toBe(401);
  });
});
