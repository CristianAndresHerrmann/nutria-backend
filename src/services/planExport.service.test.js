const { createPlanExportService } = require('./planExport.service');

const PLAN = {
  status: 'approved',
  approvedAt: new Date('2026-12-22T01:00:00Z'),
  updatedAt: new Date('2026-12-22T01:00:00Z'),
  patient: { firstName: 'Íñigo', lastName: "Muñoz O'Hara" },
  nutritionist: { name: 'Lic. Ficticia' },
  meals: [],
};
const NOW = new Date('2027-07-01T12:00:00Z');
const DEFAULTS = { includeRecipes: true, includeNutritionist: true, season: 'auto' };

function setup({ plan = PLAN, renderPdf = vi.fn(async () => Buffer.from('%PDF')) } = {}) {
  const planRepository = {
    findForExport: vi.fn(async (id, patientId, nutritionistId) =>
      id === 'plan-1' && patientId === 'p-1' && nutritionistId === 'nutri-1' ? plan : null,
    ),
    markExported: vi.fn(async () => true),
  };
  return { service: createPlanExportService({ planRepository, renderPdf, now: () => NOW }), planRepository, renderPdf };
}

const contentOf = (renderPdf) => JSON.stringify(renderPdf.mock.calls[0][0].content);

describe('planExport.service (RF-49, RF-50, RF-53)', () => {
  it('devuelve el PDF con su nombre y registra la exportación', async () => {
    const { service, planRepository } = setup();

    const result = await service.exportPlan('p-1', 'plan-1', 'nutri-1', DEFAULTS);

    expect(result.content.toString()).toBe('%PDF');
    // El día de la aprobación en Argentina, sin acentos ni signos.
    expect(result.fileName).toBe('plan-alimentario-inigo-munoz-o-hara-2026-12-21.pdf');
    expect(planRepository.markExported).toHaveBeenCalledWith('plan-1', 'p-1', 'nutri-1', { exportedAt: NOW, updatedAt: PLAN.updatedAt });
  });

  it('un paciente con otro alfabeto tiene igual un nombre de archivo válido', async () => {
    const { service } = setup({ plan: { ...PLAN, patient: { firstName: '李', lastName: '明' } } });

    expect((await service.exportPlan('p-1', 'plan-1', 'nutri-1', DEFAULTS)).fileName).toBe('plan-alimentario-2026-12-21.pdf');
  });

  it.each([
    ['auto', 'Invierno'],
    ['spring', 'Primavera'],
    ['none', null],
  ])('con la estación %s, la sección es %s', async (season, label) => {
    const { service, renderPdf } = setup();

    await service.exportPlan('p-1', 'plan-1', 'nutri-1', { ...DEFAULTS, season });

    if (label) expect(contentOf(renderPdf)).toContain(label);
    else expect(contentOf(renderPdf)).not.toContain('de estación');
  });

  it('un borrador responde 409 PLAN_NOT_APPROVED sin generar ni registrar nada', async () => {
    const { service, planRepository, renderPdf } = setup({ plan: { ...PLAN, status: 'draft', approvedAt: null } });

    await expect(service.exportPlan('p-1', 'plan-1', 'nutri-1', DEFAULTS)).rejects.toMatchObject({ status: 409, code: 'PLAN_NOT_APPROVED' });
    expect(renderPdf).not.toHaveBeenCalled();
    expect(planRepository.markExported).not.toHaveBeenCalled();
  });

  it.each([
    ['otro nutricionista', ['p-1', 'plan-1', 'nutri-2']],
    ['otro paciente', ['p-2', 'plan-1', 'nutri-1']],
  ])('un plan de %s responde 404 sin registrar nada', async (_, ids) => {
    const { service, planRepository } = setup();

    await expect(service.exportPlan(...ids, DEFAULTS)).rejects.toMatchObject({ status: 404 });
    expect(planRepository.markExported).not.toHaveBeenCalled();
  });

  it('si falla la generación del PDF, no registra la exportación', async () => {
    const { service, planRepository } = setup({ renderPdf: vi.fn(async () => { throw new Error('falla ficticia'); }) });

    await expect(service.exportPlan('p-1', 'plan-1', 'nutri-1', DEFAULTS)).rejects.toThrow('falla ficticia');
    expect(planRepository.markExported).not.toHaveBeenCalled();
  });
});
