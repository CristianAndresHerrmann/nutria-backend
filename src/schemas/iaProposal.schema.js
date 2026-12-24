const { z } = require('zod');
const { CookingMethod, MealType } = require('@prisma/client');

// Respuesta de POST /plan-proposals de nutria-ia (contrato de T33, DA-28). El
// servicio ya valida la salida del proveedor, pero el backend no confía en eso:
// lo que no respeta el contrato no llega a la base. Mismos topes que los modelos
// Pydantic de app/schemas/plan_proposal.py; la propuesta es estricta como allá
// (extra="forbid"). Pydantic serializa los opcionales ausentes como null.
const code = z.string().min(1).max(16).regex(/^[A-Za-z0-9_-]+$/);
const proposalText = z.string().trim().min(1).max(4000);
const shortText = z.string().trim().min(1).max(500).nullish();

const proposalItemSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('food'), code }),
  z.strictObject({ type: z.literal('food_group'), code }),
  z.strictObject({ type: z.literal('recipe'), code }),
  z.strictObject({ type: z.literal('free_text'), text: z.string().trim().min(1).max(200) }),
]);

const proposedMealSchema = z.strictObject({
  meal_type: z.enum(Object.values(MealType)),
  instructions: shortText,
  options: z
    .array(z.strictObject({ description: shortText, items: z.array(proposalItemSchema).min(1).max(15) }))
    .min(1)
    .max(10),
});

// Cita de una afirmación clínica (T49, DA-55): el fragmento enviado en el prompt y
// los números de sus oraciones. Solo los dos textos que pueden tener afirmaciones
// clínicas citan.
const fragmentCode = z.string().regex(/^F\d+$/);

const citationSchema = z.strictObject({
  field: z.enum(['situational_diagnosis', 'contextual_recommendations']),
  fragment_code: fragmentCode,
  sentences: z
    .array(z.int().min(1))
    .min(1)
    .max(5)
    .refine((sentences) => new Set(sentences).size === sentences.length, 'Oraciones repetidas'),
});

const planProposalSchema = z.strictObject({
  situational_diagnosis: proposalText,
  introduction: proposalText,
  objectives: proposalText,
  general_recommendations: proposalText,
  contextual_recommendations: proposalText,
  thematic_recommendations: proposalText,
  meals: z.array(proposedMealSchema).min(1).max(4),
  citations: z.array(citationSchema).max(20).default([]),
});

// Lo que la IA recuperó del corpus y envió en el prompt (T49). Opcional: un
// servicio de IA anterior a T49 no lo manda.
const retrievedFragmentSchema = z.object({
  code: fragmentCode,
  fragment_id: z.string().min(1),
  document_id: z.string().min(1),
  title: z.string().min(1),
  organization: z.string().min(1),
  year: z.int(),
  page: z.int(),
  // Sección de la guía de la que sale; desde plan_proposal_v12 va en el prompt (T51).
  section: z.string().nullish(),
  url: z.string().min(1),
  score: z.number(),
  sentences: z.array(z.string()).min(1),
});

const retrievalInfoSchema = z.object({
  status: z.enum(['ok', 'empty', 'disabled', 'unavailable']),
  reason: z.enum(['database', 'timeout', 'model']).nullish(),
  corpus_version: z.string().nullish(),
  embedding_model: z.string().min(1),
  query_version: z.string().min(1),
  queries: z.array(z.string()).default([]),
  duration_ms: z.int().nonnegative(),
  fragments: z.array(retrievedFragmentSchema).max(10).default([]),
});

// Datos de la llamada al proveedor que se registran en ai_generation (RF-41,
// RNF-11). raw_response es null solo si el proveedor no respondió.
const generationInfoSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  template_version: z.string().min(1),
  duration_ms: z.number().int().nonnegative(),
  input_tokens: z.number().int().nonnegative().nullish(),
  // Incluye los de razonamiento, que además vienen aparte.
  output_tokens: z.number().int().nonnegative().nullish(),
  reasoning_tokens: z.number().int().nonnegative().nullish(),
  raw_response: z.string().nullish(),
  retrieval: retrievalInfoSchema.optional(),
});

// Una propuesta usable siempre trae la respuesta cruda (ai_generation_response_chk).
// Cada cita nombra un fragmento enviado y oraciones que existen: la IA ya lo
// valida, y el backend lo vuelve a comprobar porque arma el texto citado con esas
// oraciones.
const planProposalResponseSchema = z
  .object({
    proposal: planProposalSchema,
    generation: generationInfoSchema.extend({ raw_response: z.string() }),
  })
  .superRefine(({ proposal, generation }, ctx) => {
    const fragments = new Map((generation.retrieval?.fragments ?? []).map((f) => [f.code, f]));
    proposal.citations.forEach((citation, index) => {
      const fragment = fragments.get(citation.fragment_code);
      if (!fragment) {
        ctx.addIssue({ code: 'custom', path: ['proposal', 'citations', index, 'fragment_code'], message: 'Código de fragmento no enviado' });
        return;
      }
      citation.sentences.forEach((sentence, position) => {
        if (sentence > fragment.sentences.length) {
          ctx.addIssue({
            code: 'custom',
            path: ['proposal', 'citations', index, 'sentences', position],
            message: 'Oración inexistente en el fragmento',
          });
        }
      });
    });
  });

// Respuesta de POST /recipe-proposals (T69, DA-70), con el mismo criterio. Que los
// códigos y el método sean de los enviados lo controla resolveRecipeProposal.
const recipeProposalSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  preparation: z.string().trim().min(1).max(5000),
  cooking_method: z.enum(Object.values(CookingMethod)),
  time_minutes: z.int().positive().max(1440),
  meal_types: z.array(z.enum(Object.values(MealType))).min(1).max(4),
  ingredients: z
    .array(z.strictObject({ code, quantity_description: z.string().trim().min(1).max(200) }))
    .min(1)
    .max(50),
});

const recipeProposalResponseSchema = z.object({
  proposal: recipeProposalSchema,
  generation: generationInfoSchema.omit({ retrieval: true }).extend({ raw_response: z.string() }),
});

module.exports = { planProposalResponseSchema, recipeProposalResponseSchema, generationInfoSchema };
