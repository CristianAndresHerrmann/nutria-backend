const { AiGenerationResult, AiGenerationType, PlanStatus } = require('@prisma/client');
const prisma = require('../lib/prisma');

// El plan completo, en el orden en que se muestra: las comidas en el orden del
// enum (desayuno a cena), y las opciones y sus ítems por posición. Un ítem de
// receta trae su nombre: la receta es del nutricionista y no se copia (DA-16
// copia alimentos y grupos), así que se lee la vigente, con su fecha de
// modificación: al exportar, el editor avisa si cambió después de aprobar (T64).
// Los hallazgos viajan con el plan porque el editor los marca sobre sus ítems y
// opciones; su orden lo fija el serializer. De las generaciones, solo el resumen de la última: el
// contexto enviado, la respuesta cruda y la recuperación son trazabilidad
// (RF-41), no parte del plan; del retrieval viaja solo el estado. Las citas,
// solo las vigentes y en el orden de la respuesta: las quitadas quedan en la
// base como traza (T50). Las generaciones de recetas también cuelgan del plan
// (T69, DA-70) y no cuentan como suyas: por eso el filtro por type. Del plan de origen, solo su versión (T63).
const PLAN_INCLUDE = {
  previousPlan: { select: { id: true, version: true } },
  meals: {
    orderBy: { mealType: 'asc' },
    include: {
      options: {
        orderBy: { order: 'asc' },
        include: {
          items: {
            orderBy: { order: 'asc' },
            include: { recipe: { select: { id: true, name: true, availableInCatalog: true, updatedAt: true } } },
          },
        },
      },
    },
  },
  findings: { orderBy: [{ detectedAt: 'asc' }, { id: 'asc' }] },
  aiGenerations: {
    where: { type: AiGenerationType.plan },
    orderBy: { generatedAt: 'desc' },
    take: 1,
    select: {
      provider: true,
      model: true,
      templateVersion: true,
      validationResult: true,
      retrievalStatus: true,
      generatedAt: true,
    },
  },
  citations: {
    where: { removedAt: null },
    orderBy: { position: 'asc' },
    select: { id: true, field: true, title: true, organization: true, year: true, page: true, sentences: true },
  },
};

// Lo que lista el historial de planes de un paciente, con su versión, su
// aprobación y la versión de la que se copió (T63).
const PLAN_SUMMARY_SELECT = {
  id: true,
  patientId: true,
  status: true,
  version: true,
  approvedAt: true,
  previousPlan: { select: { id: true, version: true } },
  createdAt: true,
  updatedAt: true,
};

// La traza de un plan (RF-41, RNF-11): su generación completa, con el contexto
// enviado, la respuesta cruda, la recuperación y la foto de la propuesta, y el
// registro de las modificaciones del profesional (T72). Un plan tiene a lo sumo
// una generación de type = plan: solo las exitosas se vinculan con él (DA-31). Las de
// recetas (T69) no son parte de esta traza.
const PLAN_TRACE_SELECT = {
  id: true,
  status: true,
  aiGenerations: {
    where: { type: AiGenerationType.plan },
    orderBy: { generatedAt: 'desc' },
    take: 1,
    select: {
      id: true,
      provider: true,
      model: true,
      templateVersion: true,
      contextSent: true,
      rawResponse: true,
      durationMs: true,
      inputTokens: true,
      outputTokens: true,
      reasoningTokens: true,
      result: true,
      validationResult: true,
      retrievalStatus: true,
      retrieval: true,
      proposal: true,
      generatedAt: true,
    },
  },
  modification: {
    select: {
      baseline: true,
      aiGenerationId: true,
      baselineItemCount: true,
      keptItemCount: true,
      addedItemCount: true,
      removedItemCount: true,
      replacedItemCount: true,
      editedTextFields: true,
      removedCitationCount: true,
      findings: true,
      summary: true,
      recordedAt: true,
    },
  },
};

// Lo que va en el PDF del paciente (T64), y nada más: los hallazgos, las citas, la
// traza de la IA y los ids internos no se leen, así que no pueden filtrarse al
// documento. `status`, `approvedAt` y `updatedAt` los usa el servicio.
const PLAN_EXPORT_SELECT = {
  status: true,
  approvedAt: true,
  updatedAt: true,
  situationalDiagnosis: true,
  introduction: true,
  objectives: true,
  generalRecommendations: true,
  contextualRecommendations: true,
  clinicalRecommendations: true,
  thematicRecommendations: true,
  patient: { select: { firstName: true, lastName: true } },
  nutritionist: { select: { name: true } },
  meals: {
    orderBy: { mealType: 'asc' },
    select: {
      mealType: true,
      instructions: true,
      options: {
        orderBy: { order: 'asc' },
        select: {
          order: true,
          description: true,
          items: {
            orderBy: { order: 'asc' },
            select: {
              foodName: true,
              foodGroupName: true,
              originalText: true,
              recipe: {
                select: {
                  id: true,
                  name: true,
                  preparation: true,
                  finalNote: true,
                  ingredients: {
                    orderBy: { order: 'asc' },
                    select: { quantityDescription: true, food: { select: { name: true } } },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

// Como en patient.repository: Prisma ignora un filtro undefined, y un where
// { id, nutritionistId: undefined } buscaría planes de cualquier nutricionista.
// Se corta acá con un 500 en vez de devolver datos de otro.
function assertNutritionistId(nutritionistId) {
  if (typeof nutritionistId !== 'string' || nutritionistId.length === 0) {
    throw new Error('plan.repository: consulta sin nutritionistId');
  }
}

// Lo mismo con las citas que se conservan: un notIn undefined no filtra, y el
// reemplazo quitaría todas las citas del plan.
function assertCitationIds(citationIds) {
  if (!Array.isArray(citationIds)) {
    throw new Error('plan.repository: reemplazo sin citationIds');
  }
}

// Una comida con sus opciones e ítems, con los ids que ya trae (los genera el
// servicio para validar el plan en memoria antes de guardarlo).
// La versión del plan que se va a crear: la siguiente del paciente (T63). La
// fila del paciente se bloquea hasta el final de la transacción, así dos
// generaciones simultáneas no toman el mismo número; la UNIQUE (patient_id,
// version) queda como resguardo de la base. Un paciente ajeno no se bloquea
// (no hay fila) y la FK compuesta rechaza después el alta.
async function nextVersion(tx, patientId, nutritionistId) {
  await tx.$queryRaw`
    SELECT "id" FROM "patient"
    WHERE "id" = ${patientId}::uuid AND "nutritionist_id" = ${nutritionistId}::uuid
    FOR UPDATE
  `;
  const { _max } = await tx.plan.aggregate({ where: { patientId, nutritionistId }, _max: { version: true } });
  return (_max.version ?? 0) + 1;
}

// Sin la fecha, Prisma ignoraría el filtro y la aprobación no detectaría una
// edición simultánea.
function assertExpectedUpdatedAt(expectedUpdatedAt) {
  if (!(expectedUpdatedAt instanceof Date)) {
    throw new Error('plan.repository: aprobación sin expectedUpdatedAt');
  }
}

// Cada aprobación deja su registro de modificaciones (RF-41, T72): aprobar sin
// él es un error de programación, no un caso a tolerar.
function assertModification(modification) {
  if (!modification || typeof modification.baseline !== 'string') {
    throw new Error('plan.repository: aprobación sin registro de modificaciones');
  }
}

function mealCreateData({ id, mealType, instructions, options }) {
  return {
    id,
    mealType,
    instructions,
    options: {
      create: options.map((option) => ({
        id: option.id,
        order: option.order,
        description: option.description,
        items: { create: option.items },
      })),
    },
  };
}

// Las generaciones y las ediciones escriben el plan, su contenido y sus
// hallazgos en una sola transacción: nunca queda un plan a medias (RNF-02). Los
// hallazgos de un plan sin cambios se reemplazan con replaceFindings.
function createPlanRepository({ prisma: client }) {
  function findAllForPatient(patientId, nutritionistId) {
    assertNutritionistId(nutritionistId);
    return client.plan.findMany({
      where: { patientId, nutritionistId },
      select: PLAN_SUMMARY_SELECT,
      orderBy: { version: 'desc' },
    });
  }

  // Filtra por paciente además de nutricionista: la ruta es
  // /patients/:id/plans/:planId, y un plan de otro paciente del mismo
  // nutricionista no se encuentra bajo este.
  function findByIdForPatient(id, patientId, nutritionistId, db = client) {
    assertNutritionistId(nutritionistId);
    return db.plan.findFirst({ where: { id, patientId, nutritionistId }, include: PLAN_INCLUDE });
  }

  // El plan para el PDF (T64): null si no es de este nutricionista y de este
  // paciente. Trae también un borrador; que no se exporte lo decide el servicio.
  function findForExport(id, patientId, nutritionistId) {
    assertNutritionistId(nutritionistId);
    return client.plan.findFirst({ where: { id, patientId, nutritionistId }, select: PLAN_EXPORT_SELECT });
  }

  // Fecha de la primera exportación (RF-53): el where exige que todavía no la
  // tenga, así las siguientes no la cambian, ni dos simultáneas. `updatedAt` es la
  // que ya tenía el plan: exportar no lo modifica (RF-42).
  function markExported(id, patientId, nutritionistId, { exportedAt, updatedAt }) {
    assertNutritionistId(nutritionistId);
    return client.plan
      .updateMany({
        where: { id, patientId, nutritionistId, status: PlanStatus.approved, firstExportedAt: null },
        data: { firstExportedAt: exportedAt, updatedAt },
      })
      .then(({ count }) => count > 0);
  }

  // La traza del plan (RF-41, RNF-11; T72): null si el plan no es de este
  // nutricionista y de este paciente.
  function findTraceForPatient(id, patientId, nutritionistId) {
    assertNutritionistId(nutritionistId);
    return client.plan.findFirst({ where: { id, patientId, nutritionistId }, select: PLAN_TRACE_SELECT });
  }

  // Contra qué se comparan las modificaciones al aprobar (T72, DA-62): la foto
  // de la propuesta de la generación del plan y el plan de origen completo, si
  // es una copia (está aprobado, así que no cambia), más las citas quitadas.
  // Las dos fuentes son inmutables y la aprobación verifica que el borrador no
  // cambió, así que no hace falta leerlas dentro de la transacción. null si el
  // plan no es de este nutricionista y de este paciente.
  function findModificationBaseline(id, patientId, nutritionistId) {
    assertNutritionistId(nutritionistId);
    return loadModificationBaseline(id, patientId, nutritionistId);
  }

  async function loadModificationBaseline(id, patientId, nutritionistId) {
    const plan = await client.plan.findFirst({
      where: { id, patientId, nutritionistId },
      select: {
        previousPlanId: true,
        aiGenerations: {
          where: { type: AiGenerationType.plan, result: AiGenerationResult.success },
          orderBy: { generatedAt: 'desc' },
          take: 1,
          select: { id: true, proposal: true },
        },
        _count: { select: { citations: { where: { removedAt: { not: null } } } } },
      },
    });
    if (!plan) return null;

    const previousPlan = plan.previousPlanId
      ? await findByIdForPatient(plan.previousPlanId, patientId, nutritionistId)
      : null;
    return {
      aiGeneration: plan.aiGenerations[0] ?? null,
      previousPlan,
      removedCitationCount: plan._count.citations,
    };
  }

  // Borrador generado por la IA (T37): el plan, su contenido, los hallazgos de
  // la validación inicial, la traza de la generación y las citas, colgadas de
  // esa traza (T50). El estado (draft) lo pone la base; la versión, la
  // siguiente del paciente (T63). Si el paciente no es de este nutricionista, la
  // FK compuesta (patient_id, nutritionist_id) rechaza el alta.
  function createGenerated(nutritionistId, { patientId, fields, meals, findings, citations = [], generation }) {
    assertNutritionistId(nutritionistId);
    return client.$transaction(async (tx) => {
      const version = await nextVersion(tx, patientId, nutritionistId);
      const plan = await tx.plan.create({
        data: { ...fields, patientId, nutritionistId, version, meals: { create: meals.map(mealCreateData) } },
        select: { id: true },
      });
      if (findings.length > 0) {
        await tx.finding.createMany({ data: findings.map((finding) => ({ ...finding, planId: plan.id })) });
      }
      const trace = await tx.aiGeneration.create({
        data: { ...generation, planId: plan.id, patientId, nutritionistId },
        select: { id: true },
      });
      if (citations.length > 0) {
        await tx.planCitation.createMany({
          data: citations.map((citation) => ({ ...citation, planId: plan.id, aiGenerationId: trace.id })),
        });
      }
      return findByIdForPatient(plan.id, patientId, nutritionistId, tx);
    });
  }

  // Plan nuevo a partir de uno aprobado (RF-42, T63; que el origen esté
  // aprobado lo controla el servicio): un borrador con la versión siguiente
  // del paciente, vinculado a su origen, con el contenido ya copiado
  // y sus hallazgos. Sin traza de generación ni citas: esas quedan en el
  // origen. La FK compuesta (previous_plan_id, patient_id, nutritionist_id)
  // rechaza un origen de otro paciente o de otro nutricionista.
  function createCopy(nutritionistId, { patientId, previousPlanId, fields, meals, findings }) {
    assertNutritionistId(nutritionistId);
    return client.$transaction(async (tx) => {
      const version = await nextVersion(tx, patientId, nutritionistId);
      const plan = await tx.plan.create({
        data: {
          ...fields,
          patientId,
          nutritionistId,
          previousPlanId,
          version,
          meals: { create: meals.map(mealCreateData) },
        },
        select: { id: true },
      });
      if (findings.length > 0) {
        await tx.finding.createMany({ data: findings.map((finding) => ({ ...finding, planId: plan.id })) });
      }
      return findByIdForPatient(plan.id, patientId, nutritionistId, tx);
    });
  }

  // Aprobación (RF-42, RF-48, RF-53): el borrador pasa a aprobado con la fecha
  // de aprobación y, si se confirmó la falta de datos clínicos (RF-45), la de la
  // confirmación. Los hallazgos se reemplazan por los de la revalidación de la
  // aprobación, y quedan como los del momento de aprobar. El where lleva el
  // dueño, el estado y la fecha de modificación que leyó el servicio: un plan
  // ajeno, ya aprobado o editado mientras tanto afecta 0 filas y no se toca
  // nada. El registro de las modificaciones del profesional (RF-41, T72) se
  // escribe en esta misma transacción: sin aprobación no queda registro.
  function approve(
    id,
    patientId,
    nutritionistId,
    { findings, expectedUpdatedAt, missingDataConfirmed = false, modification },
  ) {
    assertNutritionistId(nutritionistId);
    assertExpectedUpdatedAt(expectedUpdatedAt);
    assertModification(modification);
    return client.$transaction(async (tx) => {
      const approvedAt = new Date();
      const { count } = await tx.plan.updateMany({
        where: { id, patientId, nutritionistId, status: PlanStatus.draft, updatedAt: expectedUpdatedAt },
        data: {
          status: PlanStatus.approved,
          approvedAt,
          missingDataConfirmedAt: missingDataConfirmed ? approvedAt : null,
        },
      });
      if (count === 0) return null;

      await tx.finding.deleteMany({ where: { planId: id } });
      if (findings.length > 0) {
        await tx.finding.createMany({ data: findings.map((finding) => ({ ...finding, planId: id })) });
      }
      await tx.planModification.create({ data: { ...modification, planId: id } });
      return findByIdForPatient(id, patientId, nutritionistId, tx);
    });
  }

  // Traza de una generación fallida (DA-31): sin plan, colgada del paciente. La
  // misma FK compuesta impide registrarla sobre un paciente ajeno.
  function recordFailedGeneration(patientId, nutritionistId, generation) {
    assertNutritionistId(nutritionistId);
    return client.aiGeneration.create({ data: { ...generation, patientId, nutritionistId } });
  }

  // Reemplazo completo del borrador: textos, comidas, opciones, ítems,
  // hallazgos y citas vigentes. updateMany lleva el aislamiento y el estado en
  // el where: un plan ajeno, de otro paciente o aprobado (RF-42) afecta 0 filas
  // y no se toca nada. Los hallazgos y las comidas se borran antes de recrearlas
  // (las opciones y los ítems caen en cascada). Las citas no se recrean: las
  // vigentes que no están en citationIds se marcan como quitadas, y la traza de
  // la generación no cambia (T50).
  function replaceDraft(id, patientId, nutritionistId, { fields, meals, findings, citationIds }) {
    assertNutritionistId(nutritionistId);
    assertCitationIds(citationIds);
    return client.$transaction(async (tx) => {
      const { count } = await tx.plan.updateMany({
        where: { id, patientId, nutritionistId, status: PlanStatus.draft },
        data: fields,
      });
      if (count === 0) return null;

      await tx.planCitation.updateMany({
        where: { planId: id, removedAt: null, id: { notIn: citationIds } },
        data: { removedAt: new Date() },
      });
      await tx.finding.deleteMany({ where: { planId: id } });
      await tx.planMeal.deleteMany({ where: { planId: id } });
      for (const meal of meals) {
        await tx.planMeal.create({ data: { ...mealCreateData(meal), planId: id } });
      }
      if (findings.length > 0) {
        await tx.finding.createMany({ data: findings.map((finding) => ({ ...finding, planId: id })) });
      }
      return findByIdForPatient(id, patientId, nutritionistId, tx);
    });
  }

  // Los hallazgos se recalculan en cada revalidación (RF-46): se reemplazan
  // todos los del plan, nunca se acumulan ni se descartan uno a uno. El plan se
  // bloquea por fila antes de borrar: dos revalidaciones del mismo borrador se
  // serializan, sin bloquear otros planes ni modificar updatedAt. El filtro
  // conserva el dueño y el estado editable. Devuelve los hallazgos creados, o
  // null si el plan no es un borrador del nutricionista.
  function replaceFindings(planId, nutritionistId, findings) {
    assertNutritionistId(nutritionistId);
    return client.$transaction(async (tx) => {
      const [plan] = await tx.$queryRaw`
        SELECT "id" FROM "plan"
        WHERE "id" = ${planId}::uuid
          AND "nutritionist_id" = ${nutritionistId}::uuid
          AND "status" = ${PlanStatus.draft}::"plan_status"
        FOR UPDATE
      `;
      if (!plan) return null;

      await tx.finding.deleteMany({ where: { planId } });
      return tx.finding.createManyAndReturn({ data: findings.map((finding) => ({ ...finding, planId })) });
    });
  }

  return {
    findAllForPatient,
    findByIdForPatient,
    findForExport,
    markExported,
    findTraceForPatient,
    findModificationBaseline,
    createGenerated,
    createCopy,
    approve,
    recordFailedGeneration,
    replaceDraft,
    replaceFindings,
  };
}

module.exports = createPlanRepository({ prisma });
module.exports.createPlanRepository = createPlanRepository;
