const { Router } = require('express');
const planController = require('../controllers/plan.controller');
const recipeGenerationController = require('../controllers/recipeGeneration.controller');
const { requireNutritionist } = require('../middlewares/auth');
const { createGenerationRateLimiter } = require('../middlewares/rateLimit');
const validate = require('../middlewares/validate');
const { emptyQuerySchema } = require('../schemas/common.schema');
const { patientIdParamsSchema } = require('../schemas/patient.schema');
const {
  generatePlanSchema,
  updatePlanSchema,
  approvePlanSchema,
  copyPlanSchema,
  exportPlanSchema,
  planParamsSchema,
} = require('../schemas/plan.schema');
const { generateRecipeSchema, addGeneratedRecipeSchema } = require('../schemas/recipeGeneration.schema');
const { PATIENT_NOT_FOUND_MESSAGE } = require('../services/patient.service');
const { PLAN_NOT_FOUND_MESSAGE } = require('../services/planValidation.service');
const config = require('../config/env');

const router = Router();

// Un id que no es UUID responde 404 y no 400, igual que un paciente o un plan
// inexistentes o de otro nutricionista.
const byPatient = { notFoundOnInvalidParams: PATIENT_NOT_FOUND_MESSAGE };
const byPlan = { notFoundOnInvalidParams: PLAN_NOT_FOUND_MESSAGE };

const PLAN_GENERATION_RATE_LIMITED_MESSAGE = 'Alcanzaste el límite de generaciones de planes. Probá de nuevo más tarde.';

// Después de validate: un body inválido no consume cupo. Antes del controlador:
// una request bloqueada no llega al servicio de IA (DA-53).
const planGenerationRateLimiter = createGenerationRateLimiter({
  windowMs: config.planGenerationRateLimitWindowMs,
  limit: config.planGenerationRateLimitMax,
  message: PLAN_GENERATION_RATE_LIMITED_MESSAGE,
});

// Con su propio contador: generar recetas no consume el cupo de los planes (T69).
const RECIPE_GENERATION_RATE_LIMITED_MESSAGE = 'Alcanzaste el límite de generaciones de recetas. Probá de nuevo más tarde.';
const recipeGenerationRateLimiter = createGenerationRateLimiter({
  windowMs: config.recipeGenerationRateLimitWindowMs,
  limit: config.recipeGenerationRateLimitMax,
  message: RECIPE_GENERATION_RATE_LIMITED_MESSAGE,
});

/**
 * @openapi
 * /patients/{id}/plans/generate:
 *   post:
 *     tags: [Planes]
 *     summary: Genera un borrador de plan con asistencia de IA
 *     description: >
 *       Arma un contexto mínimo y anonimizado del paciente (condiciones, contexto de cocina,
 *       comidas fuera del hogar, trabajo y hábitos; sin nombre, contacto, fecha de nacimiento ni ids
 *       internos, RNF-07) y le pide una propuesta al servicio de IA. El catálogo que se ofrece son los
 *       alimentos vigentes, comunes y privados del nutricionista, sin los comprendidos en alergias,
 *       intolerancias y rechazos del paciente ni en reglas que los prohíben para sus patologías
 *       (RF-37); los grupos que no contienen ninguno de esos alimentos (un grupo amplio, como
 *       "Cereales y derivados" en celiaquía, no se ofrece); y las recetas candidatas sin esos
 *       ingredientes ni ingredientes dados de baja (RF-28); si el paciente no cocina, solo las que no
 *       requieren cocción (RF-38). Si las candidatas superan el tope del contrato de IA (200 recetas),
 *       responde 422 sin llamar a la IA. La propuesta se valida con el motor de reglas
 *       (RF-43) y el borrador se guarda con sus hallazgos y la traza de la generación (RF-41) en una
 *       sola operación. Un ítem que la IA no encontró en el catálogo queda como `unrecognized`, con un
 *       hallazgo bloqueante. En los textos libres del contexto, los emails, los teléfonos y el
 *       nombre y apellido del paciente y de su responsable se reemplazan por `[dato omitido]`. Si la
 *       IA falla, responde 503 y no crea ningún plan (RNF-02). Cada nutricionista tiene un límite de
 *       generaciones por período (`PLAN_GENERATION_RATE_LIMIT_MAX` y
 *       `PLAN_GENERATION_RATE_LIMIT_WINDOW_MS`, por defecto 20 por hora): superado, responde 429
 *       sin llamar a la IA. La propuesta es editable: no es un plan validado clínicamente.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/PatientId'
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/GeneratePlanInput' }
 *     responses:
 *       '201':
 *         description: Borrador creado, con los hallazgos de la validación inicial
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Plan' }
 *       '400': { $ref: '#/components/responses/ValidationError' }
 *       '401': { $ref: '#/components/responses/UnauthorizedError' }
 *       '403': { $ref: '#/components/responses/ForbiddenRole' }
 *       '404': { $ref: '#/components/responses/PatientNotFound' }
 *       '422': { $ref: '#/components/responses/GenerationCatalogTooLarge' }
 *       '429': { $ref: '#/components/responses/GenerationRateLimited' }
 *       '500': { $ref: '#/components/responses/InternalError' }
 *       '503': { $ref: '#/components/responses/PlanGenerationUnavailable' }
 */
router.post(
  '/patients/:id/plans/generate',
  requireNutritionist,
  validate({ params: patientIdParamsSchema, query: emptyQuerySchema, body: generatePlanSchema }, byPatient),
  planGenerationRateLimiter,
  planController.generatePlan,
);

/**
 * @openapi
 * /patients/{id}/plans:
 *   get:
 *     tags: [Planes]
 *     summary: Lista los planes de un paciente
 *     description: >
 *       Resumen de los planes del paciente, de la versión más nueva a la más antigua, con su
 *       estado, su fecha de aprobación y la versión de la que se copió. `current` marca el plan
 *       vigente: el último aprobado. El paciente se busca filtrando por el nutricionista del token:
 *       uno de otro nutricionista devuelve 404.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/PatientId'
 *     responses:
 *       '200':
 *         description: Planes del paciente, eventualmente ninguno
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items: { $ref: '#/components/schemas/PlanSummary' }
 *       '400': { $ref: '#/components/responses/UnknownQueryParam' }
 *       '401': { $ref: '#/components/responses/UnauthorizedError' }
 *       '403': { $ref: '#/components/responses/ForbiddenRole' }
 *       '404': { $ref: '#/components/responses/PatientNotFound' }
 *       '500': { $ref: '#/components/responses/InternalError' }
 */
router.get(
  '/patients/:id/plans',
  requireNutritionist,
  validate({ params: patientIdParamsSchema, query: emptyQuerySchema }, byPatient),
  planController.listPlans,
);

/**
 * @openapi
 * /patients/{id}/plans/{planId}:
 *   get:
 *     tags: [Planes]
 *     summary: Obtiene un plan del paciente, revalidado si es un borrador
 *     description: >
 *       Antes de responder, el borrador se revalida con el motor de reglas, así los hallazgos
 *       reflejan las condiciones actuales del paciente (RF-46). Si no cambiaron, no se reescriben y
 *       conservan sus ids. Un plan aprobado no se revalida: trae los hallazgos del momento de la
 *       aprobación (RF-42). Un plan de otro nutricionista o de otro paciente responde 404, igual que
 *       uno inexistente.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/PatientId'
 *       - $ref: '#/components/parameters/PlanId'
 *     responses:
 *       '200':
 *         description: Plan con sus hallazgos recién calculados
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Plan' }
 *       '400': { $ref: '#/components/responses/UnknownQueryParam' }
 *       '401': { $ref: '#/components/responses/UnauthorizedError' }
 *       '403': { $ref: '#/components/responses/ForbiddenRole' }
 *       '404': { $ref: '#/components/responses/PlanNotFound' }
 *       '500': { $ref: '#/components/responses/InternalError' }
 */
router.get(
  '/patients/:id/plans/:planId',
  requireNutritionist,
  validate({ params: planParamsSchema, query: emptyQuerySchema }, byPlan),
  planController.getPlan,
);

/**
 * @openapi
 * /patients/{id}/plans/{planId}/trace:
 *   get:
 *     tags: [Planes]
 *     summary: Obtiene la traza del plan
 *     description: >
 *       Trazabilidad del plan (RF-41, RNF-11), aparte del plan porque el editor no la usa. `generation`
 *       es la generación asistida que lo produjo: el contexto anonimizado que se envió al servicio de
 *       IA, la respuesta cruda, la recuperación del corpus, la validación de la propuesta tal como
 *       llegó y la foto de la propuesta con la que se creó el borrador (`null` en un plan copiado de
 *       otro). `modification` es el registro de lo que cambió el profesional antes de aprobar,
 *       calculado en la aprobación (`null` mientras el plan es un borrador): contra la propuesta de la
 *       generación, contra el plan de origen si es una copia (RF-42), o sin línea base si el plan se
 *       generó antes de que se guardara la propuesta. Un plan de otro nutricionista o de otro paciente
 *       responde 404, igual que uno inexistente.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/PatientId'
 *       - $ref: '#/components/parameters/PlanId'
 *     responses:
 *       '200':
 *         description: Traza del plan
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/PlanTrace' }
 *       '400': { $ref: '#/components/responses/UnknownQueryParam' }
 *       '401': { $ref: '#/components/responses/UnauthorizedError' }
 *       '403': { $ref: '#/components/responses/ForbiddenRole' }
 *       '404': { $ref: '#/components/responses/PlanNotFound' }
 *       '500': { $ref: '#/components/responses/InternalError' }
 */
router.get(
  '/patients/:id/plans/:planId/trace',
  requireNutritionist,
  validate({ params: planParamsSchema, query: emptyQuerySchema }, byPlan),
  planController.getPlanTrace,
);

/**
 * @openapi
 * /patients/{id}/plans/{planId}:
 *   put:
 *     tags: [Planes]
 *     summary: Edita el borrador del plan
 *     description: >
 *       Reemplazo completo: textos, comidas, opciones e ítems se reemplazan por los que llegan, y los
 *       hallazgos se recalculan en la misma operación (RF-46). Cada ítem referencia un alimento visible
 *       para el nutricionista, un grupo, una receta propia o común, o un texto no reconocido. Un alimento o una
 *       receta dados de baja que ya estaban en el plan se pueden conservar, pero no agregar. Un error
 *       en un ítem se informa en `details.fields.meals`, con la opción y el ítem en el mensaje. Los
 *       ids de comidas, opciones, ítems y hallazgos se regeneran en cada guardado: el cliente usa
 *       los de la respuesta. `citationIds` lista las citas vigentes que se conservan (T50): una
 *       que no está se quita y queda en la trazabilidad; editar los textos no toca las citas. Una
 *       cita que no es vigente en este plan se informa en `details.fields.citationIds`. Un plan
 *       aprobado no se edita (RF-42): responde 409 `PLAN_APPROVED` sin cambiar nada.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/PatientId'
 *       - $ref: '#/components/parameters/PlanId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/PlanInput' }
 *     responses:
 *       '200':
 *         description: Borrador guardado, con sus hallazgos
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Plan' }
 *       '400': { $ref: '#/components/responses/ValidationError' }
 *       '401': { $ref: '#/components/responses/UnauthorizedError' }
 *       '403': { $ref: '#/components/responses/ForbiddenRole' }
 *       '404': { $ref: '#/components/responses/PlanNotFound' }
 *       '409': { $ref: '#/components/responses/PlanApproved' }
 *       '500': { $ref: '#/components/responses/InternalError' }
 */
router.put(
  '/patients/:id/plans/:planId',
  requireNutritionist,
  validate({ params: planParamsSchema, query: emptyQuerySchema, body: updatePlanSchema }, byPlan),
  planController.updatePlan,
);

/**
 * @openapi
 * /patients/{id}/plans/{planId}/approve:
 *   post:
 *     tags: [Planes]
 *     summary: Aprueba el borrador del plan
 *     description: >
 *       Antes de aprobar, el servidor revalida el plan con las condiciones vigentes del paciente
 *       (RF-46). Con al menos un hallazgo bloqueante responde 409 `PLAN_HAS_BLOCKING_FINDINGS` y
 *       guarda los hallazgos recién calculados en el borrador; las advertencias (regla moderada,
 *       composición, receta fuera de su comida) no impiden aprobar (RF-44). Si el paciente no tiene
 *       patologías, alergias, intolerancias ni medicación registradas, exige
 *       `confirmMissingClinicalData: true` y registra la fecha de la confirmación (RF-45); sin ella,
 *       400 en ese campo. Registra la fecha de aprobación (RF-53). El plan aprobado queda inmutable
 *       (RF-42), con los hallazgos del momento de la aprobación. En la misma operación registra lo
 *       que cambió el profesional respecto de la propuesta de la IA o del plan de origen (RF-41),
 *       consultable en la traza del plan. Un plan ya aprobado, o editado mientras se aprobaba,
 *       responde 409.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/PatientId'
 *       - $ref: '#/components/parameters/PlanId'
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ApprovePlanInput' }
 *     responses:
 *       '200':
 *         description: Plan aprobado, con sus hallazgos (solo advertencias, si las hay)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Plan' }
 *       '400': { $ref: '#/components/responses/ValidationError' }
 *       '401': { $ref: '#/components/responses/UnauthorizedError' }
 *       '403': { $ref: '#/components/responses/ForbiddenRole' }
 *       '404': { $ref: '#/components/responses/PlanNotFound' }
 *       '409': { $ref: '#/components/responses/PlanApprovalConflict' }
 *       '500': { $ref: '#/components/responses/InternalError' }
 */
router.post(
  '/patients/:id/plans/:planId/approve',
  requireNutritionist,
  validate({ params: planParamsSchema, query: emptyQuerySchema, body: approvePlanSchema }, byPlan),
  planController.approvePlan,
);

/**
 * @openapi
 * /patients/{id}/plans/{planId}/copy:
 *   post:
 *     tags: [Planes]
 *     summary: Crea un plan nuevo a partir de uno aprobado
 *     description: >
 *       Crea un borrador con la versión siguiente del paciente, vinculado al plan aprobado de
 *       origen (`previousPlanId`, RF-42), que no se modifica. Un borrador no se copia: se edita
 *       directamente (409 `PLAN_NOT_APPROVED`). Copia los textos, las comidas, las opciones y los ítems, con las copias del
 *       catálogo que ya tenían (DA-16), y revalida el plan nuevo con las condiciones actuales del
 *       paciente (RF-46). No copia las citas ni la traza de la generación: quedan en el plan de
 *       origen. Sin body.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/PatientId'
 *       - $ref: '#/components/parameters/PlanId'
 *     responses:
 *       '201':
 *         description: Borrador creado, con sus hallazgos recalculados
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Plan' }
 *       '400': { $ref: '#/components/responses/ValidationError' }
 *       '401': { $ref: '#/components/responses/UnauthorizedError' }
 *       '403': { $ref: '#/components/responses/ForbiddenRole' }
 *       '404': { $ref: '#/components/responses/PlanNotFound' }
 *       '409': { $ref: '#/components/responses/PlanNotApproved' }
 *       '500': { $ref: '#/components/responses/InternalError' }
 */
router.post(
  '/patients/:id/plans/:planId/copy',
  requireNutritionist,
  validate({ params: planParamsSchema, query: emptyQuerySchema, body: copyPlanSchema }, byPlan),
  planController.copyPlan,
);

/**
 * @openapi
 * /patients/{id}/plans/{planId}/export:
 *   post:
 *     tags: [Planes]
 *     summary: Exporta el plan aprobado a PDF
 *     description: >
 *       Devuelve el PDF que el profesional le entrega al paciente (RF-50 a RF-52): carátula con la
 *       fecha de aprobación, ilustración del método del plato, diagnóstico situacional, objetivos,
 *       introducción, comidas con sus opciones, recomendaciones, frutas y verduras de estación
 *       (RF-32) y recetas. No lleva hallazgos, citas, códigos ni la traza de la IA. Las recetas son
 *       las vigentes, porque el plan no las copia. Un borrador no se exporta (RF-49). La primera
 *       exportación registra `firstExportedAt`, y las siguientes no la cambian (RF-53). Un plan de
 *       otro nutricionista o de otro paciente responde 404, igual que uno inexistente.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/PatientId'
 *       - $ref: '#/components/parameters/PlanId'
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ExportPlanInput' }
 *     responses:
 *       '200':
 *         description: PDF del plan, en A4 y con las fuentes embebidas
 *         headers:
 *           Content-Disposition:
 *             description: Nombre del archivo, con el paciente y la fecha de aprobación
 *             schema: { type: string, example: 'attachment; filename=plan-alimentario-paciente-ficticio-2026-12-22.pdf' }
 *         content:
 *           application/pdf:
 *             schema: { type: string, format: binary }
 *       '400': { $ref: '#/components/responses/ValidationError' }
 *       '401': { $ref: '#/components/responses/UnauthorizedError' }
 *       '403': { $ref: '#/components/responses/ForbiddenRole' }
 *       '404': { $ref: '#/components/responses/PlanNotFound' }
 *       '409': { $ref: '#/components/responses/PlanExportNotApproved' }
 *       '500': { $ref: '#/components/responses/InternalError' }
 */
router.post(
  '/patients/:id/plans/:planId/export',
  requireNutritionist,
  validate({ params: planParamsSchema, query: emptyQuerySchema, body: exportPlanSchema }, byPlan),
  planController.exportPlan,
);

/**
 * @openapi
 * /patients/{id}/plans/{planId}/recipes/generate:
 *   post:
 *     tags: [Planes]
 *     summary: Propone una receta con IA para el borrador
 *     description: >
 *       Le pide al servicio de IA una receta para una comida del borrador (RF-39). Viajan los
 *       alimentos permitidos para el paciente (sin los comprendidos en sus alergias, intolerancias y
 *       rechazos ni en reglas que los prohíben, RF-37), sus condiciones (tipo y nombre), su contexto de
 *       cocina y de comidas fuera del hogar, las categorías de su objetivo, los métodos de cocción que
 *       puede usar y los nombres de las recetas del último borrador guardado, para no repetirlas. No
 *       viajan datos identificatorios (RNF-07). La propuesta se valida con el motor de reglas y se
 *       devuelve con sus hallazgos. No crea ninguna receta: solo queda la traza de la generación, y se
 *       guarda con `POST /patients/{id}/plans/{planId}/recipes`. Cada nutricionista tiene un límite por
 *       período (`RECIPE_GENERATION_RATE_LIMIT_MAX` y `RECIPE_GENERATION_RATE_LIMIT_WINDOW_MS`, por
 *       defecto 20 por hora), aparte del de los planes. La propuesta no está validada clínicamente.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/PatientId'
 *       - $ref: '#/components/parameters/PlanId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/GenerateRecipeInput' }
 *     responses:
 *       '201':
 *         description: Receta propuesta, con sus hallazgos
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/RecipeProposal' }
 *       '400': { $ref: '#/components/responses/ValidationError' }
 *       '401': { $ref: '#/components/responses/UnauthorizedError' }
 *       '403': { $ref: '#/components/responses/ForbiddenRole' }
 *       '404': { $ref: '#/components/responses/PlanNotFound' }
 *       '409': { $ref: '#/components/responses/PlanApproved' }
 *       '422': { $ref: '#/components/responses/GenerationCatalogTooLarge' }
 *       '429': { $ref: '#/components/responses/GenerationRateLimited' }
 *       '500': { $ref: '#/components/responses/InternalError' }
 *       '503': { $ref: '#/components/responses/RecipeGenerationUnavailable' }
 */
router.post(
  '/patients/:id/plans/:planId/recipes/generate',
  requireNutritionist,
  validate({ params: planParamsSchema, query: emptyQuerySchema, body: generateRecipeSchema }, byPlan),
  recipeGenerationRateLimiter,
  recipeGenerationController.generateRecipe,
);

/**
 * @openapi
 * /patients/{id}/plans/{planId}/recipes:
 *   post:
 *     tags: [Planes]
 *     summary: Guarda una receta propuesta por la IA, como la dejó el profesional
 *     description: >
 *       Crea la receta a partir de una propuesta de este borrador, con los cambios del profesional
 *       (RF-39). Queda privada del nutricionista del token, con `origin` `ai_generated`, y fuera del
 *       catálogo salvo que `saveToCatalog` sea `true`; se puede usar en este borrador en los dos casos.
 *       La receta editada se vuelve a validar: con un bloqueo responde 409
 *       `RECIPE_HAS_BLOCKING_FINDINGS` con los hallazgos en `details.findings`, y no guarda nada. Una
 *       propuesta se incorpora una sola vez. No modifica el plan: el ítem se suma al guardar el
 *       borrador con `PUT /patients/{id}/plans/{planId}`.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/PatientId'
 *       - $ref: '#/components/parameters/PlanId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/GeneratedRecipeInput' }
 *     responses:
 *       '201':
 *         description: Receta creada
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Recipe' }
 *       '400': { $ref: '#/components/responses/ValidationError' }
 *       '401': { $ref: '#/components/responses/UnauthorizedError' }
 *       '403': { $ref: '#/components/responses/ForbiddenRole' }
 *       '404': { $ref: '#/components/responses/PlanOrRecipeProposalNotFound' }
 *       '409': { $ref: '#/components/responses/GeneratedRecipeConflict' }
 *       '500': { $ref: '#/components/responses/InternalError' }
 */
router.post(
  '/patients/:id/plans/:planId/recipes',
  requireNutritionist,
  validate({ params: planParamsSchema, query: emptyQuerySchema, body: addGeneratedRecipeSchema }, byPlan),
  recipeGenerationController.addGeneratedRecipe,
);

module.exports = router;
