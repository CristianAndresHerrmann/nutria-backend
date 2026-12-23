const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const plans = require('./plan.repository');
const { prisma, snapshotDatabase, createTenant, draftContent, generationData } = require('../test/integration');

let owner;
let other;

beforeEach(async () => {
  owner = await createTenant('owner');
  other = await createTenant('other');
});

function createGenerated(content = draftContent(), generation = generationData()) {
  return plans.createGenerated(owner.nutritionist.id, { patientId: owner.patient.id, ...content, generation });
}

// Recuperación y citas ficticias, con la forma que arma planGeneration (T50).
const RETRIEVAL = {
  status: 'ok', reason: null, corpus_version: 'corpus-ficticio', embedding_model: 'modelo-ficticio',
  query_version: 'consulta_v1', queries: ['consulta ficticia'], duration_ms: 50,
  fragments: [{
    code: 'F1', fragment_id: 'frag-1', document_id: 'doc-1', title: 'Guía ficticia', organization: 'Organismo ficticio',
    year: 2020, page: 7, url: 'https://example.org/guia.pdf', score: 0.9, sentences: ['Oración uno.', 'Oración dos.'],
  }],
};

function citationData(field, position, number) {
  return {
    field, position, fragmentCode: 'F1', fragmentId: 'frag-1', documentId: 'doc-1', title: 'Guía ficticia',
    organization: 'Organismo ficticio', year: 2020, page: 7, url: 'https://example.org/guia.pdf',
    sentenceNumbers: [number], sentences: [RETRIEVAL.fragments[0].sentences[number - 1]],
  };
}

function createWithCitations() {
  return createGenerated(
    { ...draftContent(), citations: [citationData('situational_diagnosis', 0, 1), citationData('contextual_recommendations', 1, 2)] },
    generationData({ retrievalStatus: 'ok', retrieval: RETRIEVAL }),
  );
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe('revalidaciones concurrentes contra Postgres (AUD-015)', () => {
  it.each([['el mismo plan', true], ['planes distintos', false]])('dos reemplazos sobre %s conservan un solo juego de hallazgos', async (_label, samePlan) => {
    const firstContent = draftContent();
    const firstFindings = firstContent.findings;
    firstContent.findings = [];
    const firstPlan = await createGenerated(firstContent);
    const secondContent = draftContent();
    const secondFindings = samePlan ? firstFindings : secondContent.findings;
    secondContent.findings = [];
    const secondPlan = samePlan ? firstPlan : await createGenerated(secondContent);
    const firstPaused = deferred();
    const resumeFirst = deferred();
    const secondStarted = deferred();
    let transactions = 0;
    let firstPid;
    // Se ejecutan las transacciones y queries reales. Solo se demora la primera
    // inserción para forzar el intercalado: no depende de carreras del scheduler.
    const controlled = plans.createPlanRepository({ prisma: {
      $transaction: (work) => prisma.$transaction(async (tx) => {
        const index = transactions++;
        const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        if (index === 0) firstPid = pid;
        else secondStarted.resolve(pid);
        return work({ ...tx, finding: {
          ...tx.finding,
          async createManyAndReturn(args) {
            if (index === 0) {
              firstPaused.resolve();
              await resumeFirst.promise;
            }
            return tx.finding.createManyAndReturn(args);
          },
        } });
      }, { timeout: 10000 }),
    } });

    const first = controlled.replaceFindings(firstPlan.id, owner.nutritionist.id, firstFindings);
    first.catch(firstPaused.reject);
    let second;
    let secondFinished = false;
    let blockingObserved = false;
    try {
      await firstPaused.promise;
      second = controlled.replaceFindings(secondPlan.id, owner.nutritionist.id, secondFindings);
      second.then(() => { secondFinished = true; }, (error) => { secondFinished = true; secondStarted.reject(error); });
      const secondPid = await secondStarted.promise;
      const deadline = Date.now() + 3000;
      while (!secondFinished && Date.now() < deadline) {
        const [{ blocked }] = await prisma.$queryRaw`
          SELECT ${firstPid}::int = ANY(pg_blocking_pids(${secondPid}::int)) AS blocked
        `;
        if (blocked) { blockingObserved = true; break; }
        await delay(10);
      }
    } finally {
      resumeFirst.resolve();
      await Promise.allSettled([first, second]);
    }
    await first;
    await second;
    expect(await prisma.finding.findMany({ where: { planId: firstPlan.id } })).toHaveLength(1);
    expect(await prisma.finding.findMany({ where: { planId: secondPlan.id } })).toHaveLength(1);
    expect(blockingObserved).toBe(samePlan);
    expect(await prisma.plan.findUnique({ where: { id: firstPlan.id } })).toEqual(expect.objectContaining({ updatedAt: firstPlan.updatedAt }));
    expect(await prisma.plan.findUnique({ where: { id: secondPlan.id } })).toEqual(expect.objectContaining({ updatedAt: secondPlan.updatedAt }));
  });

  it('un fallo al insertar los nuevos hallazgos restaura los anteriores y deja el plan intacto', async () => {
    const original = await createGenerated();
    const before = await snapshotDatabase();
    await expect(plans.replaceFindings(original.id, owner.nutritionist.id, [{
      type: 'unrecognized_item', severity: 'warning', optionItemId: randomUUID(), message: 'Hallazgo ficticio con referencia inválida',
    }])).rejects.toMatchObject({ code: 'P2003' });
    expect(await snapshotDatabase()).toEqual(before);
  });
});

describe('planes contra Postgres — atomicidad y aislamiento', () => {
  it('guarda juntos el borrador incompleto, sus hijos, hallazgos y traza', async () => {
    const content = draftContent();
    const saved = await createGenerated(content);
    const stored = await plans.findByIdForPatient(saved.id, owner.patient.id, owner.nutritionist.id);

    expect(stored).toEqual(saved);
    expect(stored).toMatchObject({ status: 'draft', introduction: content.fields.introduction, objectives: null });
    expect(stored.meals[0].options[0].items).toMatchObject(content.meals[0].options[0].items);
    expect(stored.findings).toMatchObject(content.findings);
    const trace = await prisma.aiGeneration.findFirst({ where: { planId: saved.id } });
    expect(trace).toMatchObject({ ...generationData(), patientId: owner.patient.id, nutritionistId: owner.nutritionist.id });
  });

  it.each(['finding', 'generation'])('createGenerated revierte todo si falla %s después de crear los hijos', async (failure) => {
    const content = draftContent();
    const generation = generationData();
    if (failure === 'finding') content.findings[0].optionItemId = randomUUID();
    else generation.durationMs = -1;
    const before = await snapshotDatabase();

    const operation = createGenerated(content, generation);
    if (failure === 'finding') await expect(operation).rejects.toMatchObject({ code: 'P2003' });
    else await expect(operation).rejects.toThrow('ai_generation_metrics_chk');

    expect(await snapshotDatabase()).toEqual(before);
  });

  it('replaceDraft reemplaza hijos y hallazgos, conserva la traza y permite guardar sin comidas', async () => {
    const original = await createGenerated();
    const replacement = draftContent();
    replacement.fields.introduction = 'Edición ficticia';
    const saved = await plans.replaceDraft(original.id, owner.patient.id, owner.nutritionist.id, replacement);

    expect(saved.introduction).toBe('Edición ficticia');
    expect(saved.meals[0].id).toBe(replacement.meals[0].id);
    expect(saved.findings).toMatchObject(replacement.findings);
    expect(await prisma.optionItem.findUnique({ where: { id: original.meals[0].options[0].items[0].id } })).toBeNull();
    expect(await prisma.aiGeneration.count({ where: { planId: original.id } })).toBe(1);

    const empty = await plans.replaceDraft(original.id, owner.patient.id, owner.nutritionist.id, {
      fields: { introduction: null }, meals: [], findings: [], citationIds: [],
    });
    expect(empty).toMatchObject({ introduction: null, meals: [], findings: [] });
  });

  it.each(['meal', 'finding'])('replaceDraft restaura textos, hijos y hallazgos si falla %s tras borrarlos', async (failure) => {
    const original = await createGenerated();
    const replacement = draftContent();
    replacement.fields.introduction = 'No debe persistir';
    if (failure === 'meal') {
      // La primera comida ya se insertó cuando la segunda viola la unicidad.
      replacement.meals.push({ id: randomUUID(), mealType: 'lunch', options: [] });
    } else replacement.findings[0].optionItemId = randomUUID();
    const before = await snapshotDatabase();

    await expect(plans.replaceDraft(original.id, owner.patient.id, owner.nutritionist.id, replacement))
      .rejects.toMatchObject({ code: failure === 'meal' ? 'P2002' : 'P2003' });

    expect(await snapshotDatabase()).toEqual(before);
  });

  it('un nutricionista ajeno no lee, reemplaza ni revalida un plan', async () => {
    const original = await createWithCitations();
    const before = await snapshotDatabase();
    const foreignId = other.nutritionist.id;

    expect(await plans.findAllForPatient(owner.patient.id, foreignId)).toEqual([]);
    expect(await plans.findByIdForPatient(original.id, owner.patient.id, foreignId)).toBeNull();
    expect(await plans.replaceDraft(original.id, owner.patient.id, foreignId, draftContent())).toBeNull();
    expect(await plans.replaceFindings(original.id, foreignId, [])).toBeNull();
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('un plan tampoco se encuentra bajo otro paciente del mismo nutricionista', async () => {
    const original = await createGenerated();
    const sibling = await prisma.patient.create({ data: { firstName: 'Otro ficticio', lastName: 'Prueba', nutritionistId: owner.nutritionist.id } });
    const before = await snapshotDatabase();

    expect(await plans.findByIdForPatient(original.id, sibling.id, owner.nutritionist.id)).toBeNull();
    expect(await plans.replaceDraft(original.id, sibling.id, owner.nutritionist.id, draftContent())).toBeNull();
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('createManyAndReturn devuelve los hallazgos persistidos y elimina los anteriores', async () => {
    const original = await createGenerated();
    const findings = [{ type: 'composition', severity: 'warning', optionId: original.meals[0].options[0].id, message: 'Composición ficticia' }];

    const returned = await plans.replaceFindings(original.id, owner.nutritionist.id, findings);

    expect(returned).toHaveLength(1);
    expect(returned).toMatchObject(findings);
    expect(await prisma.finding.findMany({ where: { planId: original.id } })).toEqual(returned);
    expect(await prisma.finding.findUnique({ where: { id: original.findings[0].id } })).toBeNull();
  });

  it('finding_origin_chk admite el hallazgo de receta fuera de su comida sobre un ítem, y no sobre una opción (R-06)', async () => {
    const original = await createGenerated();
    const option = original.meals[0].options[0];
    const finding = { type: 'meal_type_mismatch', severity: 'warning', message: 'Receta ficticia fuera de su comida' };

    const returned = await plans.replaceFindings(original.id, owner.nutritionist.id, [{ ...finding, optionItemId: option.items[0].id }]);
    expect(returned).toMatchObject([{ ...finding, optionItemId: option.items[0].id, optionId: null }]);

    await expect(plans.replaceFindings(original.id, owner.nutritionist.id, [{ ...finding, optionId: option.id }]))
      .rejects.toThrow('finding_origin_chk');
  });

  it('finding_origin_chk admite cada hallazgo de variedad sobre lo que señala, y nada más (R-07 a R-09)', async () => {
    const original = await createGenerated();
    const [meal] = original.meals;
    const [option] = meal.options;
    const targets = { mealId: meal.id, optionId: option.id, optionItemId: option.items[0].id };
    const expected = { repeated_recipe: 'optionItemId', identical_option: 'optionId', few_options: 'mealId' };

    for (const [type, own] of Object.entries(expected)) {
      const finding = { type, severity: 'warning', message: 'Aviso ficticio' };
      for (const [column, id] of Object.entries(targets)) {
        const write = plans.replaceFindings(original.id, owner.nutritionist.id, [{ ...finding, [column]: id }]);
        if (column === own) expect(await write).toMatchObject([{ ...finding, [column]: id }]);
        else await expect(write, `${type} con ${column}`).rejects.toThrow('finding_origin_chk');
      }
      await expect(plans.replaceFindings(original.id, owner.nutritionist.id, [{ ...finding, ...targets }])).rejects.toThrow('finding_origin_chk');
    }
    // Los tipos anteriores no señalan una comida.
    await expect(plans.replaceFindings(original.id, owner.nutritionist.id, [
      { type: 'composition', severity: 'warning', message: 'Aviso ficticio', optionId: option.id, mealId: meal.id },
    ])).rejects.toThrow('finding_origin_chk');
  });

  it('las FK compuestas rechazan planes y trazas sobre un paciente ajeno', async () => {
    const before = await snapshotDatabase();
    await expect(plans.createGenerated(other.nutritionist.id, {
      patientId: owner.patient.id, ...draftContent(), generation: generationData(),
    })).rejects.toMatchObject({ code: 'P2003' });
    await expect(plans.recordFailedGeneration(owner.patient.id, other.nutritionist.id,
      generationData({ result: 'timeout', rawResponse: null, validationResult: null })))
      .rejects.toMatchObject({ code: 'P2003' });
    expect(await snapshotDatabase()).toEqual(before);
  });
});

describe('recuperación y citas contra Postgres (T50)', () => {
  it('guarda la recuperación en la traza y las citas colgadas de ella; el plan trae solo las vigentes', async () => {
    const saved = await createWithCitations();

    const trace = await prisma.aiGeneration.findFirst({ where: { planId: saved.id } });
    expect(trace).toMatchObject({ retrievalStatus: 'ok', retrieval: RETRIEVAL });
    expect(saved.aiGenerations[0]).toMatchObject({ retrievalStatus: 'ok' });
    expect(saved.aiGenerations[0]).not.toHaveProperty('retrieval');
    expect(saved.citations).toEqual([
      { id: expect.any(String), field: 'situational_diagnosis', title: 'Guía ficticia', organization: 'Organismo ficticio', year: 2020, page: 7, sentences: ['Oración uno.'] },
      { id: expect.any(String), field: 'contextual_recommendations', title: 'Guía ficticia', organization: 'Organismo ficticio', year: 2020, page: 7, sentences: ['Oración dos.'] },
    ]);
    const rows = await prisma.planCitation.findMany({ where: { planId: saved.id } });
    expect(rows.every(({ aiGenerationId }) => aiGenerationId === trace.id)).toBe(true);
  });

  it('quitar una cita y editar el texto no rompen la traza: la cita queda marcada y la recuperación intacta', async () => {
    const saved = await createWithCitations();
    const [kept, removed] = saved.citations;
    const traceBefore = await prisma.aiGeneration.findFirst({ where: { planId: saved.id } });

    const edited = draftContent();
    edited.fields = { situationalDiagnosis: 'Diagnóstico editado por el profesional' };
    edited.citationIds = [kept.id];
    const afterRemoval = await plans.replaceDraft(saved.id, owner.patient.id, owner.nutritionist.id, edited);

    expect(afterRemoval.situationalDiagnosis).toBe('Diagnóstico editado por el profesional');
    expect(afterRemoval.citations.map(({ id }) => id)).toEqual([kept.id]);
    const removedRow = await prisma.planCitation.findUnique({ where: { id: removed.id } });
    expect(removedRow).toMatchObject({ removedAt: expect.any(Date), sentences: ['Oración dos.'] });
    expect(await prisma.aiGeneration.findFirst({ where: { planId: saved.id } })).toEqual(traceBefore);

    // Otra edición del texto conserva la cita vigente y no cambia cuándo se quitó la otra.
    const again = draftContent();
    again.fields = { situationalDiagnosis: 'Segunda edición' };
    again.citationIds = [kept.id];
    const afterEdit = await plans.replaceDraft(saved.id, owner.patient.id, owner.nutritionist.id, again);
    expect(afterEdit.citations.map(({ id }) => id)).toEqual([kept.id]);
    expect(await prisma.planCitation.findUnique({ where: { id: removed.id } })).toEqual(removedRow);
  });

  it('una falla registra la recuperación con su estado y motivo, sin plan ni citas', async () => {
    const unavailable = { ...RETRIEVAL, status: 'unavailable', reason: 'database', corpus_version: null, fragments: [] };
    const trace = await plans.recordFailedGeneration(owner.patient.id, owner.nutritionist.id, generationData({
      result: 'invalid_response', rawResponse: 'respuesta ficticia', validationResult: null,
      retrievalStatus: 'unavailable', retrieval: unavailable,
    }));

    expect(await prisma.aiGeneration.findUnique({ where: { id: trace.id } })).toMatchObject({
      planId: null, retrievalStatus: 'unavailable', retrieval: { status: 'unavailable', reason: 'database' },
    });
    expect(await prisma.planCitation.count()).toBe(0);
  });

  it.each([
    ['el estado sin la recuperación', { retrievalStatus: 'ok' }],
    ['la recuperación sin el estado', { retrieval: RETRIEVAL }],
  ])('ai_generation_retrieval_chk rechaza %s', async (_label, overrides) => {
    await expect(plans.recordFailedGeneration(owner.patient.id, owner.nutritionist.id,
      generationData({ result: 'timeout', rawResponse: null, validationResult: null, ...overrides })))
      .rejects.toThrow('ai_generation_retrieval_chk');
  });

  it.each([
    ['sin oraciones', { sentenceNumbers: [], sentences: [] }],
    ['más de cinco oraciones', { sentenceNumbers: [1, 2, 3, 4, 5, 6], sentences: ['a', 'b', 'c', 'd', 'e', 'f'] }],
    ['un texto por número distinto', { sentenceNumbers: [1, 2], sentences: ['a'] }],
    ['posición negativa', { position: -1 }],
  ])('plan_citation_sentences_chk rechaza una cita %s', async (_label, overrides) => {
    const saved = await createWithCitations();
    const trace = await prisma.aiGeneration.findFirst({ where: { planId: saved.id } });
    await expect(prisma.planCitation.create({ data: {
      ...citationData('situational_diagnosis', 5, 1), planId: saved.id, aiGenerationId: trace.id, ...overrides,
    } })).rejects.toThrow('plan_citation_sentences_chk');
  });
});

describe('ai_generation — CHECK de las migraciones', () => {
  it.each([
    ['durationMs', -1, 'ai_generation_metrics_chk'],
    ['inputTokens', -1, 'ai_generation_metrics_chk'],
    ['outputTokens', -1, 'ai_generation_metrics_chk'],
    ['reasoningTokens', -1, 'ai_generation_metrics_chk'],
    ['rawResponse', null, 'ai_generation_response_chk'],
    ['planId', null, 'ai_generation_plan_chk'],
  ])('rechaza %s = %s', async (field, value, constraint) => {
    const plan = await prisma.plan.create({ data: { patientId: owner.patient.id, nutritionistId: owner.nutritionist.id, version: 1 } });
    const before = await snapshotDatabase();
    await expect(prisma.aiGeneration.create({ data: {
      ...generationData(), patientId: owner.patient.id, nutritionistId: owner.nutritionist.id, planId: plan.id,
      [field]: value,
    } })).rejects.toThrow(constraint);
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('invalid_response también exige respuesta cruda', async () => {
    await expect(plans.recordFailedGeneration(owner.patient.id, owner.nutritionist.id,
      generationData({ result: 'invalid_response', rawResponse: null, validationResult: null })))
      .rejects.toThrow('ai_generation_response_chk');
  });

  it('una falla no admite resultado de validación ni plan', async () => {
    await expect(plans.recordFailedGeneration(owner.patient.id, owner.nutritionist.id,
      generationData({ result: 'timeout', rawResponse: null }))).rejects.toThrow('ai_generation_validation_chk');
    const plan = await prisma.plan.create({ data: { patientId: owner.patient.id, nutritionistId: owner.nutritionist.id, version: 1 } });
    await expect(prisma.aiGeneration.create({ data: {
      ...generationData({ result: 'provider_error', rawResponse: null, validationResult: null }),
      patientId: owner.patient.id, nutritionistId: owner.nutritionist.id, planId: plan.id,
    } })).rejects.toThrow('ai_generation_plan_chk');
  });

  it.each(['timeout', 'provider_error', 'invalid_response'])('guarda una falla %s sin plan', async (result) => {
    const trace = await plans.recordFailedGeneration(owner.patient.id, owner.nutritionist.id,
      generationData({ result, rawResponse: result === 'invalid_response' ? 'respuesta ficticia inválida' : null, validationResult: null }));
    expect(trace).toMatchObject({ result, planId: null, patientId: owner.patient.id, nutritionistId: owner.nutritionist.id });
    expect(await prisma.aiGeneration.findUnique({ where: { id: trace.id } })).toEqual(trace);
  });
});

// Un registro de modificaciones sin línea base (T72): el mínimo que acepta la
// aprobación.
const UNAVAILABLE = {
  baseline: 'unavailable', editedTextFields: [], removedCitationCount: 0,
  findings: { baseline: null, approved: { blocking: 0, warning: 1, byType: { composition: 1 } } },
};

describe('aprobación, versión y vínculo entre planes contra Postgres (T63)', () => {
  const warning = (plan) => [{
    type: 'composition', severity: 'warning', optionId: plan.meals[0].options[0].id, message: 'Composición ficticia',
  }];

  function approve(plan, overrides = {}) {
    return plans.approve(plan.id, owner.patient.id, owner.nutritionist.id, {
      findings: warning(plan), expectedUpdatedAt: plan.updatedAt, modification: UNAVAILABLE, ...overrides,
    });
  }

  function copyOf(plan, { nutritionistId = owner.nutritionist.id, patientId = owner.patient.id } = {}) {
    const { fields, meals } = draftContent();
    return plans.createCopy(nutritionistId, { patientId, previousPlanId: plan.id, fields, meals, findings: [] });
  }

  it('numera los planes de cada paciente desde 1, en el orden en que se crean', async () => {
    const first = await createGenerated();
    const second = await createGenerated();
    const othersFirst = await plans.createGenerated(other.nutritionist.id, {
      patientId: other.patient.id, ...draftContent(), generation: generationData(),
    });

    expect([first.version, second.version, othersFirst.version]).toEqual([1, 2, 1]);
  });

  it('dos generaciones simultáneas del mismo paciente no toman la misma versión', async () => {
    const created = await Promise.all([createGenerated(), createGenerated(), createGenerated()]);

    expect(created.map(({ version }) => version).sort()).toEqual([1, 2, 3]);
  });

  it('la UNIQUE (patient_id, version) rechaza una versión repetida', async () => {
    await createGenerated();
    await expect(prisma.plan.create({ data: { patientId: owner.patient.id, nutritionistId: owner.nutritionist.id, version: 1 } }))
      .rejects.toMatchObject({ code: 'P2002' });
  });

  it('approve deja el plan aprobado con su fecha y los hallazgos de la aprobación', async () => {
    const draft = await createGenerated();

    const approved = await approve(draft, { missingDataConfirmed: true });

    expect(approved).toMatchObject({ status: 'approved', approvedAt: expect.any(Date) });
    expect(approved.missingDataConfirmedAt).toEqual(approved.approvedAt);
    expect(approved.findings).toMatchObject(warning(draft));
    expect(await prisma.finding.findUnique({ where: { id: draft.findings[0].id } })).toBeNull();
  });

  it('un plan aprobado no se reemplaza, no se revalida ni se vuelve a aprobar: el repositorio no escribe', async () => {
    const approved = await approve(await createGenerated());
    const before = await snapshotDatabase();

    expect(await plans.replaceDraft(approved.id, owner.patient.id, owner.nutritionist.id, draftContent())).toBeNull();
    expect(await plans.replaceFindings(approved.id, owner.nutritionist.id, [])).toBeNull();
    expect(await approve(approved)).toBeNull();
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('approve no escribe si el borrador se editó después de leerlo', async () => {
    const draft = await createGenerated();
    await delay(5);
    await plans.replaceDraft(draft.id, owner.patient.id, owner.nutritionist.id, draftContent());
    const before = await snapshotDatabase();

    expect(await approve(draft)).toBeNull();
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('un nutricionista ajeno no aprueba ni copia un plan', async () => {
    const draft = await createGenerated();
    const before = await snapshotDatabase();

    expect(await plans.approve(draft.id, owner.patient.id, other.nutritionist.id, {
      findings: [], expectedUpdatedAt: draft.updatedAt, modification: UNAVAILABLE,
    })).toBeNull();
    // Con el paciente ajeno, la base lo rechaza por la versión o por la FK compuesta.
    await expect(copyOf(draft, { nutritionistId: other.nutritionist.id }))
      .rejects.toMatchObject({ code: expect.stringMatching(/^P200[23]$/) });
    await expect(copyOf(draft, { nutritionistId: other.nutritionist.id, patientId: other.patient.id }))
      .rejects.toMatchObject({ code: 'P2003' });
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('createCopy crea un borrador vinculado con la versión siguiente, sin citas ni traza, y no toca el origen', async () => {
    const source = await approve(await createWithCitations());
    const sourceBefore = await prisma.plan.findUnique({ where: { id: source.id }, include: { findings: true, citations: true } });

    const copy = await copyOf(source);

    expect(copy).toMatchObject({ status: 'draft', version: 2, previousPlanId: source.id, previousPlan: { id: source.id, version: 1 } });
    expect(copy.approvedAt).toBeNull();
    expect(copy.citations).toEqual([]);
    expect(await prisma.aiGeneration.count({ where: { planId: copy.id } })).toBe(0);
    expect(await prisma.plan.findUnique({ where: { id: source.id }, include: { findings: true, citations: true } }))
      .toEqual(sourceBefore);
  });

  it('la FK compuesta del vínculo rechaza un origen de otro paciente del mismo nutricionista', async () => {
    const sibling = await prisma.patient.create({ data: { firstName: 'Otro ficticio', lastName: 'Prueba', nutritionistId: owner.nutritionist.id } });
    const siblingPlan = await plans.createGenerated(owner.nutritionist.id, {
      patientId: sibling.id, ...draftContent(), generation: generationData(),
    });
    const before = await snapshotDatabase();

    await expect(copyOf(siblingPlan)).rejects.toMatchObject({ code: 'P2003' });
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('borrar un paciente borra en cascada sus planes vinculados', async () => {
    const source = await createGenerated();
    await copyOf(await copyOf(source));

    await prisma.patient.delete({ where: { id: owner.patient.id } });

    expect(await prisma.plan.count({ where: { patientId: owner.patient.id } })).toBe(0);
  });

  it.each([
    ['aprobado sin fecha de aprobación', { status: 'approved' }, 'plan_approval_chk'],
    ['borrador con fecha de aprobación', { approvedAt: new Date() }, 'plan_approval_chk'],
    ['confirmación de datos faltantes sin aprobación', { missingDataConfirmedAt: new Date() }, 'plan_missing_data_confirmation_chk'],
    ['exportación sin aprobación', { firstExportedAt: new Date() }, 'plan_first_export_chk'],
    ['versión 0', { version: 0 }, 'plan_version_chk'],
  ])('rechaza un plan %s', async (_label, data, constraint) => {
    const draft = await createGenerated();
    const before = await snapshotDatabase();

    await expect(prisma.plan.update({ where: { id: draft.id }, data })).rejects.toThrow(constraint);
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('plan_previous_plan_chk rechaza un plan vinculado consigo mismo', async () => {
    const draft = await createGenerated();

    await expect(prisma.plan.update({ where: { id: draft.id }, data: { previousPlanId: draft.id } }))
      .rejects.toThrow('plan_previous_plan_chk');
  });
});

describe('modificaciones del profesional y traza del plan contra Postgres (T72)', () => {
  const PROPOSAL = { fields: {}, meals: [], findings: { blocking: 0, warning: 1, byType: { unrecognized_item: 1 } } };

  // Un registro contra la propuesta de la generación, con los conteos
  // coherentes (conservados + quitados + reemplazados = línea base).
  function againstGeneration(aiGenerationId, overrides = {}) {
    return {
      baseline: 'ai_generation', aiGenerationId, baselineItemCount: 3, keptItemCount: 1, addedItemCount: 1,
      removedItemCount: 1, replacedItemCount: 1, editedTextFields: ['introduction'], removedCitationCount: 1,
      findings: { baseline: PROPOSAL.findings, approved: UNAVAILABLE.findings.approved },
      summary: { meals: [] }, ...overrides,
    };
  }

  async function generatedWithProposal() {
    const plan = await createGenerated(draftContent(), generationData({ proposal: PROPOSAL }));
    const [generation] = await prisma.aiGeneration.findMany({ where: { planId: plan.id } });
    return { plan, generation };
  }

  function approveWith(plan, modification) {
    return plans.approve(plan.id, owner.patient.id, owner.nutritionist.id, {
      findings: [], expectedUpdatedAt: plan.updatedAt, modification,
    });
  }

  it('la aprobación escribe el registro en su transacción, y la traza lo devuelve con la generación', async () => {
    const { plan, generation } = await generatedWithProposal();

    await approveWith(plan, againstGeneration(generation.id));
    const trace = await plans.findTraceForPatient(plan.id, owner.patient.id, owner.nutritionist.id);

    expect(trace).toMatchObject({
      id: plan.id,
      status: 'approved',
      aiGenerations: [{ id: generation.id, proposal: PROPOSAL, contextSent: { meal_types: ['lunch'] }, rawResponse: '{}' }],
      modification: { baseline: 'ai_generation', aiGenerationId: generation.id, replacedItemCount: 1, editedTextFields: ['introduction'] },
    });
  });

  it('un borrador no tiene registro, y la traza de otro nutricionista o de otro paciente no se encuentra', async () => {
    const { plan } = await generatedWithProposal();

    expect(await plans.findTraceForPatient(plan.id, owner.patient.id, owner.nutritionist.id)).toMatchObject({ modification: null });
    expect(await plans.findTraceForPatient(plan.id, owner.patient.id, other.nutritionist.id)).toBeNull();
    expect(await plans.findTraceForPatient(plan.id, other.patient.id, owner.nutritionist.id)).toBeNull();
  });

  it('findModificationBaseline trae la propuesta, el plan de origen de una copia y las citas quitadas', async () => {
    const source = await createWithCitations();
    await plans.replaceDraft(source.id, owner.patient.id, owner.nutritionist.id, { ...draftContent(), citationIds: [source.citations[0].id] });
    const reread = await plans.findByIdForPatient(source.id, owner.patient.id, owner.nutritionist.id);

    const baseline = await plans.findModificationBaseline(source.id, owner.patient.id, owner.nutritionist.id);
    expect(baseline).toMatchObject({ aiGeneration: { proposal: null }, previousPlan: null, removedCitationCount: 1 });

    await approveWith(reread, UNAVAILABLE);
    const { meals, fields } = draftContent();
    const copy = await plans.createCopy(owner.nutritionist.id, { patientId: owner.patient.id, previousPlanId: source.id, fields, meals, findings: [] });
    const copyBaseline = await plans.findModificationBaseline(copy.id, owner.patient.id, owner.nutritionist.id);

    expect(copyBaseline).toMatchObject({ aiGeneration: null, previousPlan: { id: source.id, status: 'approved' }, removedCitationCount: 0 });
    expect(copyBaseline.previousPlan.meals[0].options[0].items).toHaveLength(1);
    expect(await plans.findModificationBaseline(copy.id, owner.patient.id, other.nutritionist.id)).toBeNull();
  });

  it('una aprobación rechazada por otro registro del mismo plan no deja el plan aprobado (UNIQUE plan_id)', async () => {
    const { plan, generation } = await generatedWithProposal();
    await prisma.planModification.create({ data: { ...againstGeneration(generation.id), planId: plan.id } });
    const before = await snapshotDatabase();

    await expect(approveWith(plan, againstGeneration(generation.id))).rejects.toMatchObject({ code: 'P2002' });
    expect(await snapshotDatabase()).toEqual(before);
  });

  it.each([
    ['contra la generación sin la generación', (id) => againstGeneration(id, { aiGenerationId: null }), 'plan_modification_baseline_chk'],
    ['contra el plan de origen con una generación', (id) => againstGeneration(id, { baseline: 'previous_plan' }), 'plan_modification_baseline_chk'],
    ['con línea base y sin conteos', (id) => againstGeneration(id, { keptItemCount: null }), 'plan_modification_counts_chk'],
    ['con línea base y sin detalle', (id) => againstGeneration(id, { summary: undefined }), 'plan_modification_counts_chk'],
    ['con conteos que no suman la línea base', (id) => againstGeneration(id, { keptItemCount: 2 }), 'plan_modification_counts_chk'],
    ['con un conteo negativo', (id) => againstGeneration(id, { addedItemCount: -1 }), 'plan_modification_counts_chk'],
    ['sin línea base y con conteos', () => ({ ...UNAVAILABLE, baselineItemCount: 0 }), 'plan_modification_counts_chk'],
  ])('rechaza un registro %s', async (_label, build, constraint) => {
    const { plan, generation } = await generatedWithProposal();
    const before = await snapshotDatabase();

    await expect(prisma.planModification.create({ data: { ...build(generation.id), planId: plan.id } })).rejects.toThrow(constraint);
    expect(await snapshotDatabase()).toEqual(before);
  });

  it('ai_generation_proposal_chk rechaza una propuesta en una generación fallida', async () => {
    await expect(plans.recordFailedGeneration(owner.patient.id, owner.nutritionist.id,
      generationData({ result: 'provider_error', rawResponse: null, validationResult: null, proposal: PROPOSAL })))
      .rejects.toThrow('ai_generation_proposal_chk');
  });

  it('borrar un paciente borra en cascada los registros de sus planes', async () => {
    const { plan, generation } = await generatedWithProposal();
    await approveWith(plan, againstGeneration(generation.id));

    await prisma.patient.delete({ where: { id: owner.patient.id } });

    expect(await prisma.planModification.count()).toBe(0);
  });
});
