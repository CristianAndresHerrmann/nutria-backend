const { createPlanRepository } = require('./plan.repository');

// Igual que patient.repository.test: verifica que la consulta real a Prisma lleve
// nutritionistId en el where. Si alguna lo perdiera, el aislamiento (RNF-05)
// dependería solo de lo que haga el servicio.
function createFakePrisma({ updateCount = 1, planFound = true, maxVersion = 2 } = {}) {
  const prisma = {
    $queryRaw: vi.fn(async () => (planFound ? [{ id: 'plan-1' }] : [])),
    plan: {
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(async () => (planFound ? { id: 'plan-1', nutritionistId: 'nutri-1' } : null)),
      create: vi.fn(async () => ({ id: 'plan-1' })),
      updateMany: vi.fn(async () => ({ count: updateCount })),
      aggregate: vi.fn(async () => ({ _max: { version: maxVersion } })),
    },
    planMeal: {
      deleteMany: vi.fn(async () => ({ count: 1 })),
      create: vi.fn(async ({ data }) => data),
    },
    finding: {
      deleteMany: vi.fn(async () => ({ count: 2 })),
      createMany: vi.fn(async ({ data }) => ({ count: data.length })),
      createManyAndReturn: vi.fn(async ({ data }) => data),
    },
    aiGeneration: {
      create: vi.fn(async () => ({ id: 'gen-1' })),
    },
    planCitation: {
      createMany: vi.fn(async ({ data }) => ({ count: data.length })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    planModification: {
      create: vi.fn(async ({ data }) => data),
    },
  };
  prisma.$transaction = vi.fn(async (callback) => callback(prisma));
  return prisma;
}

const MEALS = [
  {
    id: 'm-1',
    mealType: 'lunch',
    instructions: null,
    options: [
      {
        id: 'o-1',
        order: 1,
        description: null,
        items: [{ id: 'i-1', order: 1, type: 'food', foodId: 'pollo', foodName: 'Pollo', foodCategories: ['protein'] }],
      },
    ],
  },
];

const FINDINGS = [
  { type: 'composition', severity: 'warning', optionId: 'o-1', optionItemId: null, patientConditionId: null, message: 'X' },
];

const MODIFICATION = { baseline: 'unavailable', aiGenerationId: null, editedTextFields: [], removedCitationCount: 0, findings: {} };

const CITATIONS = [{ field: 'situational_diagnosis', position: 0, fragmentCode: 'F1', sentenceNumbers: [1], sentences: ['Oración.'] }];

const GENERATION = {
  contextSent: { meal_types: ['lunch'] },
  provider: 'fake',
  model: 'fake-1',
  templateVersion: 'v1',
  rawResponse: '{}',
  durationMs: 12,
  result: 'success',
  validationResult: 'warnings',
};

describe('plan.repository — filtro por nutricionista en cada consulta', () => {
  it('findAllForPatient filtra por paciente y nutritionistId a la vez, y trae solo el resumen', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    await repository.findAllForPatient('p-1', 'nutri-1');

    const [query] = prisma.plan.findMany.mock.calls[0];
    expect(query.where).toEqual({ patientId: 'p-1', nutritionistId: 'nutri-1' });
    expect(Object.keys(query.select)).toEqual([
      'id',
      'patientId',
      'status',
      'version',
      'approvedAt',
      'previousPlan',
      'createdAt',
      'updatedAt',
    ]);
    expect(query.select.previousPlan).toEqual({ select: { id: true, version: true } });
    expect(query.orderBy).toEqual({ version: 'desc' });
  });

  it('findByIdForPatient filtra por id, paciente y nutritionistId a la vez', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    await repository.findByIdForPatient('plan-1', 'p-1', 'nutri-1');

    expect(prisma.plan.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'plan-1', patientId: 'p-1', nutritionistId: 'nutri-1' } }),
    );
  });

  it('findByIdForPatient trae el plan completo en orden y solo el resumen de la última generación', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    await repository.findByIdForPatient('plan-1', 'p-1', 'nutri-1');

    const { include } = prisma.plan.findFirst.mock.calls[0][0];
    expect(include.meals.orderBy).toEqual({ mealType: 'asc' });
    expect(include.meals.include.options.orderBy).toEqual({ order: 'asc' });
    expect(include.meals.include.options.include.items.orderBy).toEqual({ order: 'asc' });
    expect(include.meals.include.options.include.items.include.recipe.select).toEqual({
      id: true,
      name: true,
      availableInCatalog: true,
      updatedAt: true,
    });
    expect(include).toHaveProperty('findings');
    expect(include.aiGenerations).toMatchObject({ orderBy: { generatedAt: 'desc' }, take: 1 });
    expect(include.aiGenerations.select).not.toHaveProperty('contextSent');
    expect(include.aiGenerations.select).not.toHaveProperty('rawResponse');
    // Del retrieval viaja solo el estado; las citas, solo las vigentes (T50).
    expect(include.aiGenerations.select).toMatchObject({ retrievalStatus: true });
    expect(include.aiGenerations.select).not.toHaveProperty('retrieval');
    expect(include.citations).toMatchObject({ where: { removedAt: null }, orderBy: { position: 'asc' } });
  });

  it('findForExport filtra por plan, paciente y nutricionista, y no lee hallazgos, citas, traza ni ids del plan (T64)', async () => {
    const prisma = createFakePrisma();

    await createPlanRepository({ prisma }).findForExport('plan-1', 'p-1', 'nutri-1');

    const { where, select } = prisma.plan.findFirst.mock.calls[0][0];
    expect(where).toEqual({ id: 'plan-1', patientId: 'p-1', nutritionistId: 'nutri-1' });
    for (const field of ['id', 'findings', 'citations', 'aiGenerations', 'modification']) expect(select).not.toHaveProperty(field);
    expect(select.patient.select).toEqual({ firstName: true, lastName: true });
    expect(select.nutritionist.select).toEqual({ name: true });
  });

  it.each([[1, true], [0, false]])('markExported solo escribe en un aprobado propio que no se exportó (%i filas)', async (updateCount, expected) => {
    const prisma = createFakePrisma({ updateCount });
    const dates = { exportedAt: new Date('2026-12-22T12:00:00Z'), updatedAt: new Date('2026-12-20T12:00:00Z') };

    await expect(createPlanRepository({ prisma }).markExported('plan-1', 'p-1', 'nutri-1', dates)).resolves.toBe(expected);

    expect(prisma.plan.updateMany).toHaveBeenCalledWith({
      where: { id: 'plan-1', patientId: 'p-1', nutritionistId: 'nutri-1', status: 'approved', firstExportedAt: null },
      data: { firstExportedAt: dates.exportedAt, updatedAt: dates.updatedAt },
    });
  });

  it('createGenerated escribe plan, contenido, hallazgos y generación en una sola transacción', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    await repository.createGenerated('nutri-1', {
      patientId: 'p-1',
      fields: { introduction: 'Hola' },
      meals: MEALS,
      findings: FINDINGS,
      citations: CITATIONS,
      generation: GENERATION,
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const { data } = prisma.plan.create.mock.calls[0][0];
    expect(data).toMatchObject({ introduction: 'Hola', patientId: 'p-1', nutritionistId: 'nutri-1', version: 3 });
    // La versión se calcula con el paciente bloqueado, en la misma transacción.
    const [parts, ...values] = prisma.$queryRaw.mock.calls[0];
    expect(values).toEqual(['p-1', 'nutri-1']);
    expect(parts.join('?')).toContain('FOR UPDATE');
    expect(prisma.plan.aggregate).toHaveBeenCalledWith({
      where: { patientId: 'p-1', nutritionistId: 'nutri-1' },
      _max: { version: true },
    });
    expect(data.meals.create[0]).toMatchObject({ id: 'm-1', mealType: 'lunch' });
    expect(data.meals.create[0].options.create[0]).toMatchObject({ id: 'o-1', order: 1, items: { create: MEALS[0].options[0].items } });
    expect(prisma.finding.createMany).toHaveBeenCalledWith({ data: [{ ...FINDINGS[0], planId: 'plan-1' }] });
    expect(prisma.aiGeneration.create).toHaveBeenCalledWith({
      data: { ...GENERATION, planId: 'plan-1', patientId: 'p-1', nutritionistId: 'nutri-1' },
      select: { id: true },
    });
    expect(prisma.planCitation.createMany).toHaveBeenCalledWith({
      data: [{ ...CITATIONS[0], planId: 'plan-1', aiGenerationId: 'gen-1' }],
    });
    expect(prisma.plan.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'plan-1', patientId: 'p-1', nutritionistId: 'nutri-1' } }),
    );
  });

  it('el primer plan de un paciente es la versión 1', async () => {
    const prisma = createFakePrisma({ maxVersion: null });
    const repository = createPlanRepository({ prisma });

    await repository.createGenerated('nutri-1', { patientId: 'p-1', fields: {}, meals: [], findings: [], generation: GENERATION });

    expect(prisma.plan.create.mock.calls[0][0].data.version).toBe(1);
  });

  it('createCopy crea el borrador vinculado con la versión siguiente, sin traza ni citas', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    await repository.createCopy('nutri-1', {
      patientId: 'p-1',
      previousPlanId: 'plan-0',
      fields: { introduction: 'Copia' },
      meals: MEALS,
      findings: FINDINGS,
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const { data } = prisma.plan.create.mock.calls[0][0];
    expect(data).toMatchObject({
      introduction: 'Copia',
      patientId: 'p-1',
      nutritionistId: 'nutri-1',
      previousPlanId: 'plan-0',
      version: 3,
    });
    expect(data).not.toHaveProperty('status');
    expect(data.meals.create[0]).toMatchObject({ id: 'm-1', mealType: 'lunch' });
    expect(prisma.finding.createMany).toHaveBeenCalledWith({ data: [{ ...FINDINGS[0], planId: 'plan-1' }] });
    expect(prisma.aiGeneration.create).not.toHaveBeenCalled();
    expect(prisma.planCitation.createMany).not.toHaveBeenCalled();
  });

  it('approve filtra por plan, paciente, nutricionista, estado y fecha leída, y reemplaza los hallazgos', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });
    const expectedUpdatedAt = new Date('2026-12-01T10:00:00.000Z');

    await repository.approve('plan-1', 'p-1', 'nutri-1', {
      findings: FINDINGS,
      expectedUpdatedAt,
      missingDataConfirmed: true,
      modification: MODIFICATION,
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const { where, data } = prisma.plan.updateMany.mock.calls[0][0];
    expect(where).toEqual({ id: 'plan-1', patientId: 'p-1', nutritionistId: 'nutri-1', status: 'draft', updatedAt: expectedUpdatedAt });
    expect(data).toMatchObject({ status: 'approved', approvedAt: expect.any(Date) });
    expect(data.missingDataConfirmedAt).toBe(data.approvedAt);
    expect(prisma.finding.deleteMany).toHaveBeenCalledWith({ where: { planId: 'plan-1' } });
    expect(prisma.finding.createMany).toHaveBeenCalledWith({ data: [{ ...FINDINGS[0], planId: 'plan-1' }] });
    expect(prisma.planModification.create).toHaveBeenCalledWith({ data: { ...MODIFICATION, planId: 'plan-1' } });
  });

  it('approve sin confirmación de datos faltantes no registra esa fecha', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    await repository.approve('plan-1', 'p-1', 'nutri-1', { findings: [], expectedUpdatedAt: new Date(), modification: MODIFICATION });

    expect(prisma.plan.updateMany.mock.calls[0][0].data.missingDataConfirmedAt).toBeNull();
    expect(prisma.finding.createMany).not.toHaveBeenCalled();
  });

  it('approve no toca nada si el plan es ajeno, ya está aprobado o cambió (0 filas)', async () => {
    const prisma = createFakePrisma({ updateCount: 0 });
    const repository = createPlanRepository({ prisma });

    const result = await repository.approve('plan-1', 'p-1', 'nutri-1', {
      findings: FINDINGS,
      expectedUpdatedAt: new Date(),
      modification: MODIFICATION,
    });

    expect(result).toBeNull();
    expect(prisma.finding.deleteMany).not.toHaveBeenCalled();
    expect(prisma.finding.createMany).not.toHaveBeenCalled();
    expect(prisma.planModification.create).not.toHaveBeenCalled();
  });

  it('approve sin la fecha leída no llega a Prisma: no detectaría una edición simultánea', () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    expect(() => repository.approve('plan-1', 'p-1', 'nutri-1', { findings: [], modification: MODIFICATION })).toThrow();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('approve sin el registro de modificaciones no llega a Prisma (RF-41, T72)', () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    expect(() => repository.approve('plan-1', 'p-1', 'nutri-1', { findings: [], expectedUpdatedAt: new Date() })).toThrow();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('findTraceForPatient filtra por id, paciente y nutritionistId, con la generación completa y el registro', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    await repository.findTraceForPatient('plan-1', 'p-1', 'nutri-1');

    const { where, select } = prisma.plan.findFirst.mock.calls[0][0];
    expect(where).toEqual({ id: 'plan-1', patientId: 'p-1', nutritionistId: 'nutri-1' });
    expect(select.aiGenerations.select).toMatchObject({ contextSent: true, rawResponse: true, proposal: true });
    expect(select.aiGenerations.select).not.toHaveProperty('nutritionistId');
    expect(select.modification.select).not.toHaveProperty('planId');
  });

  it('findModificationBaseline trae la propuesta de la generación exitosa, el plan de origen y las citas quitadas', async () => {
    const prisma = createFakePrisma();
    prisma.plan.findFirst
      .mockResolvedValueOnce({
        previousPlanId: 'plan-0',
        aiGenerations: [{ id: 'gen-1', proposal: { meals: [] } }],
        _count: { citations: 2 },
      })
      .mockResolvedValueOnce({ id: 'plan-0', status: 'approved' });
    const repository = createPlanRepository({ prisma });

    const baseline = await repository.findModificationBaseline('plan-1', 'p-1', 'nutri-1');

    expect(baseline).toEqual({
      aiGeneration: { id: 'gen-1', proposal: { meals: [] } },
      previousPlan: { id: 'plan-0', status: 'approved' },
      removedCitationCount: 2,
    });
    const [first, second] = prisma.plan.findFirst.mock.calls.map(([query]) => query);
    expect(first.where).toEqual({ id: 'plan-1', patientId: 'p-1', nutritionistId: 'nutri-1' });
    expect(first.select.aiGenerations.where).toEqual({ type: 'plan', result: 'success' });
    expect(first.select._count.select.citations).toEqual({ where: { removedAt: { not: null } } });
    expect(second.where).toEqual({ id: 'plan-0', patientId: 'p-1', nutritionistId: 'nutri-1' });
  });

  it('findModificationBaseline de un plan ajeno devuelve null', async () => {
    const prisma = createFakePrisma({ planFound: false });
    const repository = createPlanRepository({ prisma });

    await expect(repository.findModificationBaseline('plan-1', 'p-1', 'nutri-2')).resolves.toBeNull();
    expect(prisma.plan.findFirst).toHaveBeenCalledTimes(1);
  });

  it('createGenerated usa el nutritionistId del servicio aunque los campos traigan otro', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    await repository.createGenerated('nutri-1', {
      patientId: 'p-1',
      fields: { nutritionistId: 'nutri-ajeno' },
      meals: [],
      findings: [],
      generation: GENERATION,
    });

    expect(prisma.plan.create.mock.calls[0][0].data.nutritionistId).toBe('nutri-1');
    expect(prisma.finding.createMany).not.toHaveBeenCalled();
    expect(prisma.planCitation.createMany).not.toHaveBeenCalled();
  });

  it('recordFailedGeneration registra la traza sin plan, con el paciente y el nutricionista', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });
    const failed = { ...GENERATION, result: 'timeout', rawResponse: null, validationResult: undefined };

    await repository.recordFailedGeneration('p-1', 'nutri-1', failed);

    expect(prisma.aiGeneration.create).toHaveBeenCalledWith({ data: { ...failed, patientId: 'p-1', nutritionistId: 'nutri-1' } });
    expect(prisma.plan.create).not.toHaveBeenCalled();
  });

  it('replaceDraft reemplaza contenido y hallazgos en una transacción, filtrando por plan, paciente, nutricionista y estado', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    await repository.replaceDraft('plan-1', 'p-1', 'nutri-1', {
      fields: { introduction: 'Nueva' },
      meals: MEALS,
      findings: FINDINGS,
      citationIds: ['cita-1'],
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.plan.updateMany).toHaveBeenCalledWith({
      where: { id: 'plan-1', patientId: 'p-1', nutritionistId: 'nutri-1', status: 'draft' },
      data: { introduction: 'Nueva' },
    });
    expect(prisma.finding.deleteMany).toHaveBeenCalledWith({ where: { planId: 'plan-1' } });
    expect(prisma.planMeal.deleteMany).toHaveBeenCalledWith({ where: { planId: 'plan-1' } });
    expect(prisma.planMeal.create.mock.calls[0][0].data).toMatchObject({ id: 'm-1', planId: 'plan-1' });
    expect(prisma.finding.createMany).toHaveBeenCalledWith({ data: [{ ...FINDINGS[0], planId: 'plan-1' }] });
    // Las vigentes que no se conservan se marcan como quitadas; no se borran.
    expect(prisma.planCitation.updateMany).toHaveBeenCalledWith({
      where: { planId: 'plan-1', removedAt: null, id: { notIn: ['cita-1'] } },
      data: { removedAt: expect.any(Date) },
    });
  });

  it('replaceDraft no toca nada cuando el plan es ajeno (0 filas)', async () => {
    const prisma = createFakePrisma({ updateCount: 0 });
    const repository = createPlanRepository({ prisma });

    const result = await repository.replaceDraft('plan-ajeno', 'p-1', 'nutri-1', {
      fields: {},
      meals: MEALS,
      findings: FINDINGS,
      citationIds: [],
    });

    expect(result).toBeNull();
    expect(prisma.planCitation.updateMany).not.toHaveBeenCalled();
    expect(prisma.finding.deleteMany).not.toHaveBeenCalled();
    expect(prisma.planMeal.deleteMany).not.toHaveBeenCalled();
    expect(prisma.planMeal.create).not.toHaveBeenCalled();
  });

  it('replaceDraft sin citationIds no llega a Prisma: quitaría todas las citas', () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    expect(() => repository.replaceDraft('plan-1', 'p-1', 'nutri-1', { fields: {}, meals: [], findings: [] })).toThrow();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('replaceFindings bloquea el borrador propio antes de borrar y crear sus hallazgos en una transacción', async () => {
    const prisma = createFakePrisma();
    const repository = createPlanRepository({ prisma });

    const saved = await repository.replaceFindings('plan-1', 'nutri-1', FINDINGS);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const [parts, ...values] = prisma.$queryRaw.mock.calls[0];
    expect(values).toEqual(['plan-1', 'nutri-1', 'draft']);
    const sql = parts.join('?');
    expect(sql).toContain('"id" = ?::uuid');
    expect(sql).toContain('"nutritionist_id" = ?::uuid');
    expect(sql).toContain('"status" = ?::"plan_status"');
    expect(sql).toContain('FOR UPDATE');
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(prisma.finding.deleteMany.mock.invocationCallOrder[0]);
    expect(prisma.finding.deleteMany).toHaveBeenCalledWith({ where: { planId: 'plan-1' } });
    expect(prisma.finding.createManyAndReturn).toHaveBeenCalledWith({ data: [{ ...FINDINGS[0], planId: 'plan-1' }] });
    expect(saved).toEqual([{ ...FINDINGS[0], planId: 'plan-1' }]);
  });

  it('replaceFindings devuelve null sin borrar ni escribir si no hay un borrador propio', async () => {
    const prisma = createFakePrisma({ planFound: false });
    const repository = createPlanRepository({ prisma });

    const result = await repository.replaceFindings('plan-ajeno', 'nutri-1', []);

    expect(result).toBeNull();
    expect(prisma.finding.deleteMany).not.toHaveBeenCalled();
    expect(prisma.finding.createManyAndReturn).not.toHaveBeenCalled();
  });

  // Prisma ignora un filtro undefined: sin esta barrera, un nutritionistId vacío
  // convertiría cada consulta en una búsqueda sobre los planes de todos.
  describe.each([undefined, null, ''])('con nutritionistId %j', (nutritionistId) => {
    it('ninguna operación llega a Prisma', () => {
      const prisma = createFakePrisma();
      const repository = createPlanRepository({ prisma });
      const content = { patientId: 'p-1', fields: {}, meals: [], findings: [], citationIds: [], generation: GENERATION };

      expect(() => repository.findAllForPatient('p-1', nutritionistId)).toThrow();
      expect(() => repository.findByIdForPatient('plan-1', 'p-1', nutritionistId)).toThrow();
      expect(() => repository.createGenerated(nutritionistId, content)).toThrow();
      expect(() => repository.recordFailedGeneration('p-1', nutritionistId, GENERATION)).toThrow();
      expect(() => repository.replaceDraft('plan-1', 'p-1', nutritionistId, content)).toThrow();
      expect(() => repository.replaceFindings('plan-1', nutritionistId, [])).toThrow();
      expect(() => repository.createCopy(nutritionistId, { ...content, previousPlanId: 'plan-0' })).toThrow();
      expect(() =>
        repository.approve('plan-1', 'p-1', nutritionistId, {
          findings: [],
          expectedUpdatedAt: new Date(),
          modification: MODIFICATION,
        }),
      ).toThrow();
      expect(() => repository.findTraceForPatient('plan-1', 'p-1', nutritionistId)).toThrow();
      expect(() => repository.findModificationBaseline('plan-1', 'p-1', nutritionistId)).toThrow();
      expect(() => repository.findForExport('plan-1', 'p-1', nutritionistId)).toThrow();
      expect(() => repository.markExported('plan-1', 'p-1', nutritionistId, { exportedAt: new Date(), updatedAt: new Date() })).toThrow();

      expect(prisma.plan.findMany).not.toHaveBeenCalled();
      expect(prisma.plan.findFirst).not.toHaveBeenCalled();
      expect(prisma.plan.updateMany).not.toHaveBeenCalled();
      expect(prisma.aiGeneration.create).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
  });
});
