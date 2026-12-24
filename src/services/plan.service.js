const { randomUUID } = require('node:crypto');
const { FindingSeverity, OptionItemType, PlanModificationBaseline, PlanStatus } = require('@prisma/client');
const planRepository = require('../repositories/plan.repository');
const patientRepository = require('../repositories/patient.repository');
const planValidationService = require('./planValidation.service');
const AppError = require('../utils/AppError');
const { PATIENT_NOT_FOUND_MESSAGE } = require('./patient.service');
const { PLAN_NOT_FOUND_MESSAGE } = require('./planValidation.service');
const { categoriesOf } = require('../domain/reglas/catalogIndex');
const { MEAL_LABELS } = require('../domain/reglas/mealLabels');
const { RESTRICTION_CONDITION_TYPES, isMissingClinicalData } = require('../utils/missingClinicalData');
const { PLAN_TEXT_FIELDS, planSnapshot, planModification } = require('../domain/trazabilidad/planModifications');

const FOOD_NOT_FOUND_MESSAGE = 'el alimento no existe';
const FOOD_INACTIVE_MESSAGE = 'el alimento está dado de baja';
const GROUP_NOT_FOUND_MESSAGE = 'el grupo de alimentos no existe';
const RECIPE_NOT_FOUND_MESSAGE = 'la receta no existe';
const RECIPE_UNAVAILABLE_MESSAGE = 'la receta está dada de baja';
const CITATION_NOT_FOUND_MESSAGE = 'Hay citas que no son de este plan o ya se quitaron';
const PLAN_APPROVED_MESSAGE = 'El plan está aprobado y no se puede modificar. Creá un plan nuevo a partir de este.';
const PLAN_NOT_APPROVED_MESSAGE = 'Solo se crea un plan nuevo a partir de uno aprobado. Un borrador se edita directamente.';
const PLAN_CHANGED_MESSAGE = 'El plan cambió mientras se aprobaba. Revisalo y volvé a aprobarlo.';
const MISSING_CLINICAL_DATA_MESSAGE =
  'El paciente no tiene patologías, alergias, intolerancias ni medicación registradas. Confirmalo para aprobar el plan.';

// Como los ingredientes de una receta: el error va en el campo de la lista
// (meals), con la ubicación del ítem en el mensaje.
function itemError(mealType, optionIndex, itemIndex, reason) {
  const message = `Opción ${optionIndex + 1} ${MEAL_LABELS[mealType]}, ítem ${itemIndex + 1}: ${reason}`;
  return new AppError(400, message, { code: 'VALIDATION_ERROR', details: { fields: { meals: message } } });
}

function planApprovedError() {
  return new AppError(409, PLAN_APPROVED_MESSAGE, { code: 'PLAN_APPROVED' });
}

function planNotApprovedError() {
  return new AppError(409, PLAN_NOT_APPROVED_MESSAGE, { code: 'PLAN_NOT_APPROVED' });
}

function blockingFindingsError(blockingCount) {
  const message =
    blockingCount === 1
      ? 'El plan tiene un bloqueo. Corregilo antes de aprobar.'
      : `El plan tiene ${blockingCount} bloqueos. Corregilos antes de aprobar.`;
  return new AppError(409, message, { code: 'PLAN_HAS_BLOCKING_FINDINGS', details: { blockingCount } });
}

// El ítem de una copia: la misma referencia y la misma copia del catálogo
// (DA-16) que el original, sin volver a leer el catálogo.
function copiedItem({ type, foodId, foodName, foodCategories, foodGroupId, foodGroupName, recipeId, originalText }) {
  return { type, foodId, foodName, foodCategories, foodGroupId, foodGroupName, recipeId, originalText };
}

// Las comidas de una copia, con ids nuevos: el motor valida la copia en
// memoria antes de guardarla, como en la edición.
function copiedMeals(plan) {
  return plan.meals.map((meal) => ({
    id: randomUUID(),
    mealType: meal.mealType,
    instructions: meal.instructions,
    options: meal.options.map((option) => ({
      id: randomUUID(),
      order: option.order,
      description: option.description,
      items: option.items.map((item) => ({ id: randomUUID(), order: item.order, ...copiedItem(item) })),
    })),
  }));
}

// El plan vigente es el último aprobado (DA-61): no es un estado del plan.
function markCurrent(summaries) {
  const approved = summaries.filter(({ approvedAt }) => approvedAt);
  const current = approved.reduce((latest, plan) => (!latest || plan.approvedAt > latest.approvedAt ? plan : latest), null);
  return summaries.map((plan) => ({ ...plan, current: plan === current }));
}

// Lo que el plan ya referenciaba antes de editarlo: un alimento o una receta
// dados de baja se pueden conservar, pero no agregar (como en las recetas). La
// excepción es una receta generada con IA para este mismo plan (T69, DA-70): nace
// fuera del catálogo y se puede agregar a su borrador, por eso va el planId.
function previousReferences(plan) {
  const items = plan.meals.flatMap((meal) => meal.options.flatMap((option) => option.items));
  return {
    planId: plan.id,
    foodIds: new Set(items.map(({ foodId }) => foodId).filter(Boolean)),
    recipeIds: new Set(items.map(({ recipeId }) => recipeId).filter(Boolean)),
  };
}

// Planes alimentarios de un paciente (RF-34, RF-40, RF-46), su ciclo de vida
// (T63): aprobación, inmutabilidad y planes nuevos a partir de otro (RF-42,
// RF-44, RF-45, RF-48, RF-53), y su traza (RF-41, T72). Un plan ajeno o de
// otro paciente da el mismo 404 que uno inexistente (RNF-05).
function createPlanService({ planRepository: plans, patientRepository: patients, planValidationService: validation }) {
  // El ítem como se guarda: la referencia que manda el cliente más la copia del
  // catálogo (DA-16), que arma el backend. El catálogo es el de entrada del motor:
  // lo que ve el nutricionista, incluidas las bajas.
  function resolveEditedItem(item, catalog, previous, fail) {
    switch (item.type) {
      case OptionItemType.food: {
        const food = catalog.foodsById.get(item.foodId);
        if (!food) throw fail(FOOD_NOT_FOUND_MESSAGE);
        if (!food.active && !previous.foodIds.has(food.id)) throw fail(FOOD_INACTIVE_MESSAGE);
        return { type: item.type, foodId: food.id, foodName: food.name, foodCategories: categoriesOf(food) };
      }
      case OptionItemType.food_group: {
        const group = catalog.groupsById.get(item.foodGroupId);
        if (!group) throw fail(GROUP_NOT_FOUND_MESSAGE);
        return { type: item.type, foodGroupId: group.id, foodGroupName: group.name };
      }
      case OptionItemType.recipe: {
        const recipe = catalog.recipesById.get(item.recipeId);
        if (!recipe) throw fail(RECIPE_NOT_FOUND_MESSAGE);
        const usable =
          recipe.availableInCatalog || previous.recipeIds.has(recipe.id) || recipe.originPlanId === previous.planId;
        if (!usable) throw fail(RECIPE_UNAVAILABLE_MESSAGE);
        return { type: item.type, recipeId: recipe.id };
      }
      default:
        return { type: item.type, originalText: item.originalText };
    }
  }

  // Las comidas como se guardan, con ids nuevos: el motor valida el plan en
  // memoria y los hallazgos se escriben junto con el contenido.
  function resolveMeals(meals, { catalog }, previous) {
    const indexed = {
      foodsById: new Map(catalog.foods.map((food) => [food.id, food])),
      groupsById: new Map(catalog.groups.map((group) => [group.id, group])),
      recipesById: new Map(catalog.recipes.map((recipe) => [recipe.id, recipe])),
    };

    return meals.map((meal) => ({
      id: randomUUID(),
      mealType: meal.mealType,
      instructions: meal.instructions,
      options: meal.options.map((option, optionIndex) => ({
        id: randomUUID(),
        order: optionIndex + 1,
        description: option.description,
        items: option.items.map((item, itemIndex) => {
          const fail = (reason) => itemError(meal.mealType, optionIndex, itemIndex, reason);
          return { id: randomUUID(), order: itemIndex + 1, ...resolveEditedItem(item, indexed, previous, fail) };
        }),
      })),
    }));
  }

  // Las citas solo se conservan o se quitan (T50): no se agregan ni se
  // recuperan. Una cita de otro plan, ajena o ya quitada da 400 en el campo,
  // con el mismo mensaje en los tres casos.
  function assertOwnCitations(plan, citationIds) {
    const current = new Set((plan.citations ?? []).map(({ id }) => id));
    if (citationIds.some((id) => !current.has(id))) {
      throw new AppError(400, CITATION_NOT_FOUND_MESSAGE, {
        code: 'VALIDATION_ERROR',
        details: { fields: { citationIds: CITATION_NOT_FOUND_MESSAGE } },
      });
    }
  }

  async function findOwnPlan(patientId, planId, nutritionistId) {
    const plan = await plans.findByIdForPatient(planId, patientId, nutritionistId);
    if (!plan) throw new AppError(404, PLAN_NOT_FOUND_MESSAGE);
    return plan;
  }

  // Cuando una escritura protegida por el estado no afectó filas: el plan ya
  // no existe (404) o está aprobado (409).
  async function notWritable(patientId, planId, nutritionistId) {
    const current = await plans.findByIdForPatient(planId, patientId, nutritionistId);
    if (current?.status === PlanStatus.approved) return planApprovedError();
    return current ? null : new AppError(404, PLAN_NOT_FOUND_MESSAGE);
  }

  // RF-45: sin patologías, alergias, intolerancias ni medicación, aprobar exige
  // la confirmación explícita del profesional. Devuelve si faltaban datos.
  async function assertClinicalDataConfirmed(patientId, nutritionistId, confirmed) {
    const patient = await patients.findByIdForNutritionist(patientId, nutritionistId);
    if (!patient) throw new AppError(404, PLAN_NOT_FOUND_MESSAGE);
    const restrictionConditionCount = await patients.countConditionsForNutritionist(
      patientId,
      nutritionistId,
      RESTRICTION_CONDITION_TYPES,
    );
    const missing = isMissingClinicalData({ medication: patient.medication, restrictionConditionCount });
    if (missing && confirmed !== true) {
      throw new AppError(400, MISSING_CLINICAL_DATA_MESSAGE, {
        code: 'VALIDATION_ERROR',
        details: { fields: { confirmMissingClinicalData: MISSING_CLINICAL_DATA_MESSAGE } },
      });
    }
    return missing;
  }

  // Lo que cambió el profesional antes de aprobar (RF-41, T72, DA-62): el plan
  // que se aprueba, con los hallazgos de la aprobación, contra la propuesta de
  // su generación o, si es una copia, contra su plan de origen (RF-42). Un plan
  // generado antes de que se guardara la propuesta queda sin línea base.
  async function modificationFor(plan, patientId, nutritionistId, findings) {
    const source = await plans.findModificationBaseline(plan.id, patientId, nutritionistId);
    if (!source) throw new AppError(404, PLAN_NOT_FOUND_MESSAGE);
    const approved = planSnapshot(plan, findings);
    const { aiGeneration, previousPlan, removedCitationCount } = source;

    if (aiGeneration?.proposal) {
      return planModification({
        baseline: aiGeneration.proposal,
        baselineType: PlanModificationBaseline.ai_generation,
        aiGenerationId: aiGeneration.id,
        approved,
        removedCitationCount,
      });
    }
    if (previousPlan) {
      return planModification({
        baseline: planSnapshot(previousPlan),
        baselineType: PlanModificationBaseline.previous_plan,
        approved,
        removedCitationCount,
      });
    }
    return planModification({ baseline: null, approved, removedCitationCount });
  }

  return {
    async list(patientId, nutritionistId) {
      if (!(await patients.findByIdForNutritionist(patientId, nutritionistId))) {
        throw new AppError(404, PATIENT_NOT_FOUND_MESSAGE);
      }
      return markCurrent(await plans.findAllForPatient(patientId, nutritionistId));
    },

    // Un borrador se revalida al abrirlo: refleja los cambios en las
    // condiciones del paciente desde el último guardado (RF-46).
    get(patientId, planId, nutritionistId) {
      return validation.revalidate(patientId, planId, nutritionistId);
    },

    // Reemplazo completo del borrador: guarda y revalida en la misma
    // transacción. Editar los textos no toca las citas. Un plan aprobado no se
    // edita (RF-42): lo frena el servicio y, además, el where del repositorio.
    async update(patientId, planId, nutritionistId, { meals, citationIds, ...fields }) {
      const plan = await findOwnPlan(patientId, planId, nutritionistId);
      if (plan.status === PlanStatus.approved) throw planApprovedError();
      assertOwnCitations(plan, citationIds);
      const inputs = await validation.loadInputs(patientId, nutritionistId);

      const resolvedMeals = resolveMeals(meals, inputs, previousReferences(plan));
      const findings = validation.computeFindings({ meals: resolvedMeals }, inputs);

      const saved = await plans.replaceDraft(planId, patientId, nutritionistId, {
        fields,
        meals: resolvedMeals,
        findings,
        citationIds,
      });
      if (!saved) throw (await notWritable(patientId, planId, nutritionistId)) ?? new AppError(404, PLAN_NOT_FOUND_MESSAGE);
      return saved;
    },

    // Aprobación (RF-42, RF-44 a RF-46, RF-53). El servidor revalida con las
    // condiciones vigentes del paciente: con un bloqueo, guarda los hallazgos
    // recién calculados (el editor muestra el motivo) y responde 409. Las
    // advertencias no impiden aprobar. Los hallazgos de la aprobación quedan
    // con el plan aprobado, y el registro de las modificaciones del profesional
    // (RF-41, T72) se escribe en la misma transacción.
    async approve(patientId, planId, nutritionistId, { confirmMissingClinicalData } = {}) {
      const plan = await findOwnPlan(patientId, planId, nutritionistId);
      if (plan.status === PlanStatus.approved) throw planApprovedError();

      const findings = validation.computeFindings(plan, await validation.loadInputs(patientId, nutritionistId));
      const blockingCount = findings.filter(({ severity }) => severity === FindingSeverity.blocking).length;
      if (blockingCount > 0) {
        await plans.replaceFindings(planId, nutritionistId, findings);
        throw blockingFindingsError(blockingCount);
      }
      const missingDataConfirmed = await assertClinicalDataConfirmed(patientId, nutritionistId, confirmMissingClinicalData);
      const modification = await modificationFor(plan, patientId, nutritionistId, findings);

      const approved = await plans.approve(planId, patientId, nutritionistId, {
        findings,
        expectedUpdatedAt: plan.updatedAt,
        missingDataConfirmed,
        modification,
      });
      if (!approved) {
        throw (await notWritable(patientId, planId, nutritionistId)) ??
          new AppError(409, PLAN_CHANGED_MESSAGE, { code: 'PLAN_CHANGED' });
      }
      return approved;
    },

    // La traza del plan (RF-41, RNF-11): su generación y el registro de las
    // modificaciones del profesional, que existe desde la aprobación (T72).
    async trace(patientId, planId, nutritionistId) {
      const trace = await plans.findTraceForPatient(planId, patientId, nutritionistId);
      if (!trace) throw new AppError(404, PLAN_NOT_FOUND_MESSAGE);
      return trace;
    },

    // Plan nuevo a partir de uno aprobado (RF-42, DA-61): un borrador
    // vinculado a su origen, que no cambia, con los textos, las comidas, las
    // opciones y los ítems copiados (con las copias del catálogo de DA-16),
    // revalidado con las condiciones actuales del paciente. Un borrador no se
    // copia: se edita. Las citas no se copian: son la traza de la generación
    // del origen.
    async copy(patientId, planId, nutritionistId) {
      const source = await findOwnPlan(patientId, planId, nutritionistId);
      if (source.status !== PlanStatus.approved) throw planNotApprovedError();
      const meals = copiedMeals(source);
      const findings = validation.computeFindings({ meals }, await validation.loadInputs(patientId, nutritionistId));
      // Los siete textos del plan, tal cual.
      const fields = Object.fromEntries(PLAN_TEXT_FIELDS.map((field) => [field, source[field]]));

      return plans.createCopy(nutritionistId, { patientId, previousPlanId: source.id, fields, meals, findings });
    },
  };
}

module.exports = createPlanService({ planRepository, patientRepository, planValidationService });
module.exports.createPlanService = createPlanService;
module.exports.planApprovedError = planApprovedError;
