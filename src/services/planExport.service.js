const { PlanStatus } = require('@prisma/client');
const planRepository = require('../repositories/plan.repository');
const AppError = require('../utils/AppError');
const { renderPdf } = require('../lib/pdf');
const { planDocument } = require('../domain/exportacion/planDocument');
const { seasonAt } = require('../domain/exportacion/season');
const { toArgentinaIsoDate } = require('../utils/argentinaDate');
const { PLAN_NOT_FOUND_MESSAGE } = require('./planValidation.service');

const EXPORT_NOT_APPROVED_MESSAGE = 'Solo se exporta un plan aprobado. Aprobá el borrador para exportarlo.';

// "Sofía Núñez" → "plan-alimentario-sofia-nunez-2026-12-22.pdf": sin acentos ni
// signos, para que el nombre llegue igual por cualquier canal.
function exportFileName({ patient, approvedAt }) {
  const name = `${patient.firstName} ${patient.lastName}`
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '');
  return `${['plan-alimentario', name, toArgentinaIsoDate(approvedAt)].filter(Boolean).join('-')}.pdf`;
}

// Exportación del plan aprobado a PDF (RF-49 a RF-53, T64, DA-68). El envío al
// paciente queda a cargo del profesional, fuera del sistema (RF-52).
function createPlanExportService({ planRepository: plans, renderPdf: render, now = () => new Date() }) {
  return {
    async exportPlan(patientId, planId, nutritionistId, { includeRecipes, includeNutritionist, season }) {
      const plan = await plans.findForExport(planId, patientId, nutritionistId);
      if (!plan) throw new AppError(404, PLAN_NOT_FOUND_MESSAGE);
      if (plan.status !== PlanStatus.approved) {
        throw new AppError(409, EXPORT_NOT_APPROVED_MESSAGE, { code: 'PLAN_NOT_APPROVED' });
      }

      const exportedAt = now();
      const seasons = { auto: seasonAt(exportedAt), none: null };
      const definition = planDocument(plan, {
        includeRecipes,
        includeNutritionist,
        season: season in seasons ? seasons[season] : season,
      });
      const content = await render(definition);
      // Recién con el PDF generado: una falla no cuenta como exportación. Solo la
      // primera deja su fecha (RF-53).
      await plans.markExported(planId, patientId, nutritionistId, { exportedAt, updatedAt: plan.updatedAt });
      return { fileName: exportFileName(plan), content };
    },
  };
}

module.exports = createPlanExportService({ planRepository, renderPdf });
module.exports.createPlanExportService = createPlanExportService;
