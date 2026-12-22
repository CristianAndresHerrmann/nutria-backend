const { AiGenerationResult } = require('@prisma/client');
const AppError = require('../utils/AppError');
const { generationInfoSchema } = require('../schemas/iaProposal.schema');

// Lo común a las generaciones con IA, la de un plan (T37) y la de una receta (T69): las
// columnas de la traza, la llamada a nutria-ia y el registro de sus fallas (DA-31).

const LIMIT_LABELS = { recipes: 'recetas candidatas', foods: 'alimentos permitidos', groups: 'grupos permitidos' };
const LIMIT_HINTS = {
  recipes: 'Generá menos comidas a la vez o da de baja recetas propias que no uses.',
  foods: 'Da de baja alimentos propios que no uses.',
  groups: 'Revisá el catálogo de grupos.',
};

// Un catálogo permitido más grande que el contrato de nutria-ia no se envía: el
// servicio respondería 422 y terminaría en un 500 (DA-40). No hubo llamada al
// proveedor, así que no queda traza.
function catalogTooLarge({ kind, count, limit }) {
  return new AppError(
    422,
    `Hay ${count} ${LIMIT_LABELS[kind]} para este paciente y la generación admite hasta ${limit}. ${LIMIT_HINTS[kind]}`,
    { code: 'GENERATION_CATALOG_TOO_LARGE', details: { kind, count, limit } },
  );
}

// Cómo terminó la llamada al proveedor, según el reason del error controlado.
// Las fallas sin datos del proveedor (servicio caído, timeout del backend) no
// tienen con qué registrarse: quedan solo en el log.
const FAILED_RESULTS = {
  provider_timeout: AiGenerationResult.timeout,
  provider_error: AiGenerationResult.provider_error,
  invalid_output: AiGenerationResult.invalid_response,
};

// Columnas de ai_generation a partir de details.generation del servicio. La
// recuperación va entera, como llegó (T50, DA-55): también en las fallas, así
// una propuesta rechazada por citas inválidas conserva los fragmentos que se le
// enviaron al proveedor. Sin recuperación (un servicio sin RAG, o una receta) las dos
// columnas se omiten y quedan null: Prisma no acepta null en una columna Json.
function generationRow(info, contextSent) {
  return {
    contextSent,
    provider: info.provider,
    model: info.model,
    templateVersion: info.template_version,
    durationMs: info.duration_ms,
    inputTokens: info.input_tokens ?? null,
    outputTokens: info.output_tokens ?? null,
    reasoningTokens: info.reasoning_tokens ?? null,
    rawResponse: info.raw_response ?? null,
    ...(info.retrieval && { retrievalStatus: info.retrieval.status, retrieval: info.retrieval }),
  };
}

// path: el endpoint de nutria-ia; traceFields(owner): las columnas propias de cada tipo
// de generación (las de una receta llevan type y planId). owner identifica al paciente
// y a su nutricionista, y lo que traceFields necesite.
function createGenerationCall({ iaClient: ia, planRepository: plans, path, timeoutMs, traceFields = () => ({}) }) {
  // La traza de una falla no puede tapar el error de la IA: si no se puede
  // escribir, queda en el log y el cliente recibe igual el 503.
  async function recordFailure(owner, reason, info, contextSent) {
    const parsed = generationInfoSchema.safeParse(info);
    // Una respuesta inválida se registra con la respuesta cruda
    // (ai_generation_response_chk): sin ella no hay traza que guardar.
    if (!parsed.success || (reason === 'invalid_output' && !parsed.data.raw_response)) {
      console.error(`generación: la falla ${reason} no trae datos válidos de la llamada al proveedor`);
      return;
    }
    try {
      await plans.recordFailedGeneration(owner.patientId, owner.nutritionistId, {
        ...generationRow(parsed.data, contextSent),
        ...traceFields(owner),
        result: FAILED_RESULTS[reason],
      });
    } catch (error) {
      console.error('generación: no se pudo registrar la traza de la falla', error);
    }
  }

  // Una falla sin datos del proveedor (servicio caído, timeout del backend,
  // respuesta ilegible) no puede ir a ai_generation (DA-31). Queda como una
  // línea JSON en el log, para contarla junto con las trazas (RNF-11). Solo ids
  // internos: ningún dato del paciente.
  function logUntracedFailure(owner, reason, startedAt) {
    console.warn(
      JSON.stringify({
        event: 'ai_generation_untraced',
        reason,
        patientId: owner.patientId,
        ...traceFields(owner),
        durationMs: Date.now() - startedAt,
      }),
    );
  }

  async function requestProposal(owner, context) {
    const startedAt = Date.now();
    try {
      return await ia.postJson(path, context, { timeoutMs });
    } catch (error) {
      const reason = error.details?.reason;
      if (error.generation && FAILED_RESULTS[reason]) {
        await recordFailure(owner, reason, error.generation, context);
      } else if (error.code === 'IA_UNAVAILABLE') {
        logUntracedFailure(owner, reason, startedAt);
      }
      throw error;
    }
  }

  return { requestProposal, recordFailure };
}

module.exports = { createGenerationCall, generationRow, catalogTooLarge };
