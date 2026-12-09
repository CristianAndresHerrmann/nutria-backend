const { FindingSeverity, PlanModificationBaseline } = require('@prisma/client');

// Las modificaciones del profesional antes de aprobar (RF-41, T72, DA-62).
// Funciones puras, sin base: la generación guarda la propuesta como foto
// (proposalSnapshot) y la aprobación la compara con el plan aprobado
// (planModification). Fundamento en docs/decisiones/modificaciones-del-profesional.md
// (repo raíz).

// Los siete textos del plan, con los nombres de la API.
const PLAN_TEXT_FIELDS = [
  'situationalDiagnosis',
  'introduction',
  'objectives',
  'generalRecommendations',
  'contextualRecommendations',
  'clinicalRecommendations',
  'thematicRecommendations',
];

// Conteo de hallazgos por severidad y por tipo. Los hallazgos no se emparejan
// uno a uno: sus ids y la opción o el ítem al que apuntan cambian en cada
// guardado.
function findingCounts(findings) {
  const counts = { blocking: 0, warning: 0, byType: {} };
  for (const { severity, type } of findings) {
    if (severity === FindingSeverity.blocking) counts.blocking += 1;
    else counts.warning += 1;
    counts.byType[type] = (counts.byType[type] ?? 0) + 1;
  }
  counts.byType = Object.fromEntries(Object.entries(counts.byType).sort(([a], [b]) => a.localeCompare(b)));
  return counts;
}

// Un ítem con su referencia y su nombre: el de la copia del catálogo (DA-16) o,
// en una receta, el de la receta (que no se copia).
function snapshotItem(item, recipeNames) {
  return {
    type: item.type,
    foodId: item.foodId ?? null,
    foodName: item.foodName ?? null,
    foodGroupId: item.foodGroupId ?? null,
    foodGroupName: item.foodGroupName ?? null,
    recipeId: item.recipeId ?? null,
    recipeName: item.recipe?.name ?? item.recipeName ?? recipeNames.get(item.recipeId) ?? null,
    originalText: item.originalText ?? null,
  };
}

// La foto de un plan: sus textos, sus comidas, opciones e ítems (sin ids, que
// se regeneran en cada guardado) y el conteo de sus hallazgos. recipeNames
// (id → nombre) completa el nombre de las recetas cuando el ítem no lo trae.
function proposalSnapshot({ fields, meals, findings }, recipeNames = new Map()) {
  return {
    fields: Object.fromEntries(PLAN_TEXT_FIELDS.map((field) => [field, fields[field] ?? null])),
    meals: meals.map((meal) => ({
      mealType: meal.mealType,
      instructions: meal.instructions ?? null,
      options: meal.options.map((option) => ({
        order: option.order,
        description: option.description ?? null,
        items: option.items.map((item) => snapshotItem(item, recipeNames)),
      })),
    })),
    findings: findingCounts(findings),
  };
}

// La foto de un plan guardado, con sus hallazgos o con los que se pasan (los de
// la revalidación de la aprobación, que todavía no se escribieron).
function planSnapshot(plan, findings = plan.findings) {
  return proposalSnapshot({ fields: plan, meals: plan.meals, findings });
}

// Qué referencia el ítem: dos ítems con la misma firma son el mismo ítem.
function itemSignature(item) {
  return JSON.stringify([item.type, item.foodId ?? item.foodGroupId ?? item.recipeId ?? item.originalText]);
}

function itemEntry(item) {
  return { type: item.type, name: item.foodName ?? item.foodGroupName ?? item.recipeName ?? item.originalText };
}

const sameText = (a, b) => (a ?? '').trim() === (b ?? '').trim();

function countSignatures(items) {
  const counts = new Map();
  for (const item of items) {
    const signature = itemSignature(item);
    counts.set(signature, (counts.get(signature) ?? 0) + 1);
  }
  return counts;
}

function overlap(baseOption, finalOption) {
  const finalCounts = countSignatures(finalOption.items);
  let shared = 0;
  for (const [signature, count] of countSignatures(baseOption.items)) {
    shared += Math.min(count, finalCounts.get(signature) ?? 0);
  }
  return shared;
}

// Empareja las opciones de una comida. Primero, de forma voraz, por la mayor
// cantidad de ítems en común, con la cercanía de posición como desempate: así,
// quitar la primera opción no desalinea las demás. Las que quedan se emparejan
// en orden, como una opción reescrita. Las que sobran de un lado son opciones
// agregadas o quitadas.
function matchOptions(baseOptions, finalOptions) {
  const candidates = [];
  baseOptions.forEach((base, baseIndex) => {
    finalOptions.forEach((final, finalIndex) => {
      const shared = overlap(base, final);
      if (shared > 0) candidates.push({ baseIndex, finalIndex, shared });
    });
  });
  candidates.sort(
    (a, b) =>
      b.shared - a.shared ||
      Math.abs(a.baseIndex - a.finalIndex) - Math.abs(b.baseIndex - b.finalIndex) ||
      a.baseIndex - b.baseIndex,
  );

  const usedBase = new Set();
  const usedFinal = new Set();
  const pairs = [];
  for (const { baseIndex, finalIndex } of candidates) {
    if (usedBase.has(baseIndex) || usedFinal.has(finalIndex)) continue;
    usedBase.add(baseIndex);
    usedFinal.add(finalIndex);
    pairs.push([baseIndex, finalIndex]);
  }

  const restBase = baseOptions.map((_, index) => index).filter((index) => !usedBase.has(index));
  const restFinal = finalOptions.map((_, index) => index).filter((index) => !usedFinal.has(index));
  const paired = Math.min(restBase.length, restFinal.length);
  for (let index = 0; index < paired; index += 1) pairs.push([restBase[index], restFinal[index]]);

  return {
    pairs: pairs.map(([baseIndex, finalIndex]) => [baseOptions[baseIndex], finalOptions[finalIndex]]),
    removed: restBase.slice(paired).map((index) => baseOptions[index]),
    added: restFinal.slice(paired).map((index) => finalOptions[index]),
  };
}

// Diferencia de multiconjuntos entre los ítems de dos opciones emparejadas. Un
// quitado y un agregado de la misma opción cuentan como un reemplazo, en orden.
function diffItems(baseItems, finalItems) {
  const remaining = countSignatures(finalItems);
  let kept = 0;
  const removed = [];
  for (const item of baseItems) {
    const signature = itemSignature(item);
    if ((remaining.get(signature) ?? 0) > 0) {
      remaining.set(signature, remaining.get(signature) - 1);
      kept += 1;
    } else {
      removed.push(item);
    }
  }
  const added = finalItems.filter((item) => {
    const signature = itemSignature(item);
    if ((remaining.get(signature) ?? 0) === 0) return false;
    remaining.set(signature, remaining.get(signature) - 1);
    return true;
  });

  const replacedCount = Math.min(removed.length, added.length);
  return {
    kept,
    replaced: removed.slice(0, replacedCount).map((from, index) => ({ from: itemEntry(from), to: itemEntry(added[index]) })),
    removed: removed.slice(replacedCount).map(itemEntry),
    added: added.slice(replacedCount).map(itemEntry),
  };
}

function emptyMealChange(mealType, status) {
  return {
    mealType,
    status,
    instructionsEdited: false,
    optionsAdded: 0,
    optionsRemoved: 0,
    optionDescriptionsEdited: 0,
    added: [],
    removed: [],
    replaced: [],
  };
}

function hasChanges(change) {
  return (
    change.status !== 'kept' ||
    change.instructionsEdited ||
    change.optionsAdded + change.optionsRemoved + change.optionDescriptionsEdited > 0 ||
    change.added.length + change.removed.length + change.replaced.length > 0
  );
}

function diffMeal(baseMeal, finalMeal) {
  if (!finalMeal) {
    const change = emptyMealChange(baseMeal.mealType, 'removed');
    change.optionsRemoved = baseMeal.options.length;
    change.removed = baseMeal.options.flatMap((option) => option.items.map(itemEntry));
    return { change, kept: 0 };
  }
  if (!baseMeal) {
    const change = emptyMealChange(finalMeal.mealType, 'added');
    change.optionsAdded = finalMeal.options.length;
    change.added = finalMeal.options.flatMap((option) => option.items.map(itemEntry));
    return { change, kept: 0 };
  }

  const change = emptyMealChange(baseMeal.mealType, 'kept');
  change.instructionsEdited = !sameText(baseMeal.instructions, finalMeal.instructions);
  const { pairs, removed, added } = matchOptions(baseMeal.options, finalMeal.options);
  change.optionsRemoved = removed.length;
  change.optionsAdded = added.length;

  let kept = 0;
  for (const [baseOption, finalOption] of pairs) {
    if (!sameText(baseOption.description, finalOption.description)) change.optionDescriptionsEdited += 1;
    const diff = diffItems(baseOption.items, finalOption.items);
    kept += diff.kept;
    change.replaced.push(...diff.replaced);
    change.removed.push(...diff.removed);
    change.added.push(...diff.added);
  }
  change.removed.push(...removed.flatMap((option) => option.items.map(itemEntry)));
  change.added.push(...added.flatMap((option) => option.items.map(itemEntry)));
  return { change, kept };
}

const itemCount = (snapshot) =>
  snapshot.meals.reduce((total, meal) => total + meal.options.reduce((sum, option) => sum + option.items.length, 0), 0);

// La diferencia entre dos fotos: conteos de ítems, textos editados y el detalle
// por comida (solo las comidas con algún cambio). Cada ítem de la línea base se
// conservó, se quitó o se reemplazó.
function diffSnapshots(baseline, approved) {
  const finalByType = new Map(approved.meals.map((meal) => [meal.mealType, meal]));
  const baseTypes = new Set(baseline.meals.map(({ mealType }) => mealType));
  const changes = [];
  let kept = 0;

  for (const baseMeal of baseline.meals) {
    const result = diffMeal(baseMeal, finalByType.get(baseMeal.mealType));
    kept += result.kept;
    changes.push(result.change);
  }
  for (const finalMeal of approved.meals.filter(({ mealType }) => !baseTypes.has(mealType))) {
    changes.push(diffMeal(null, finalMeal).change);
  }

  const counts = { replaced: 0, removed: 0, added: 0 };
  for (const change of changes) {
    counts.replaced += change.replaced.length;
    counts.removed += change.removed.length;
    counts.added += change.added.length;
  }

  return {
    baselineItemCount: itemCount(baseline),
    keptItemCount: kept,
    addedItemCount: counts.added,
    removedItemCount: counts.removed,
    replacedItemCount: counts.replaced,
    editedTextFields: PLAN_TEXT_FIELDS.filter((field) => !sameText(baseline.fields[field], approved.fields[field])),
    summary: { meals: changes.filter(hasChanges) },
  };
}

// El registro de la aprobación, listo para plan_modification. baseline es la
// foto contra la que se compara (la propuesta de la generación o el plan de
// origen), o null si no hay; approved, la foto del plan que se aprueba, con los
// hallazgos de la aprobación.
function planModification({ baseline, baselineType, aiGenerationId = null, approved, removedCitationCount = 0 }) {
  if (!baseline) {
    return {
      baseline: PlanModificationBaseline.unavailable,
      aiGenerationId: null,
      editedTextFields: [],
      removedCitationCount,
      findings: { baseline: null, approved: approved.findings },
    };
  }
  return {
    baseline: baselineType,
    aiGenerationId: baselineType === PlanModificationBaseline.ai_generation ? aiGenerationId : null,
    ...diffSnapshots(baseline, approved),
    removedCitationCount,
    findings: { baseline: baseline.findings, approved: approved.findings },
  };
}

// Proporción de ítems de la línea base que no llegaron igual a la aprobación:
// los quitados y los reemplazados. Los agregados se informan aparte. null sin
// línea base; 0 si la línea base no tenía ítems.
function modifiedItemRatio({ baselineItemCount, removedItemCount, replacedItemCount }) {
  if (baselineItemCount === null || baselineItemCount === undefined) return null;
  if (baselineItemCount === 0) return 0;
  return (removedItemCount + replacedItemCount) / baselineItemCount;
}

module.exports = {
  PLAN_TEXT_FIELDS,
  findingCounts,
  proposalSnapshot,
  planSnapshot,
  planModification,
  modifiedItemRatio,
};
