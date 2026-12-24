-- Modificaciones del profesional antes de aprobar (T72; DA-62; RF-41, RNF-11).

-- CreateEnum
CREATE TYPE "plan_modification_baseline" AS ENUM ('ai_generation', 'previous_plan', 'unavailable');

-- AlterTable
ALTER TABLE "ai_generation" ADD COLUMN     "proposal" JSONB;

-- CreateTable
CREATE TABLE "plan_modification" (
    "id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "baseline" "plan_modification_baseline" NOT NULL,
    "ai_generation_id" UUID,
    "baseline_item_count" INTEGER,
    "kept_item_count" INTEGER,
    "added_item_count" INTEGER,
    "removed_item_count" INTEGER,
    "replaced_item_count" INTEGER,
    "edited_text_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "removed_citation_count" INTEGER NOT NULL DEFAULT 0,
    "findings" JSONB NOT NULL,
    "summary" JSONB,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plan_modification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "plan_modification_plan_id_key" ON "plan_modification"("plan_id");

-- CreateIndex
CREATE INDEX "plan_modification_ai_generation_id_idx" ON "plan_modification"("ai_generation_id");

-- AddForeignKey
ALTER TABLE "plan_modification" ADD CONSTRAINT "plan_modification_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_modification" ADD CONSTRAINT "plan_modification_ai_generation_id_fkey" FOREIGN KEY ("ai_generation_id") REFERENCES "ai_generation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CHECK (a mano; Prisma no los expresa). Un CHECK que evalúa NULL pasa: cada
-- condición usa IS [NOT] NULL.

-- AiGeneration: la propuesta resuelta solo existe si la generación salió bien
-- (sin propuesta no hay plan). Es null en las anteriores a T72.
ALTER TABLE "ai_generation" ADD CONSTRAINT "ai_generation_proposal_chk"
  CHECK ("proposal" IS NULL OR "result" = 'success');

-- PlanModification: la generación solo cuando se comparó contra su propuesta.
ALTER TABLE "plan_modification" ADD CONSTRAINT "plan_modification_baseline_chk"
  CHECK (("baseline" = 'ai_generation') = ("ai_generation_id" IS NOT NULL));

-- PlanModification: sin línea base no hay conteos ni detalle; con línea base
-- están todos, no son negativos, y cada ítem de la línea base se conservó, se
-- quitó o se reemplazó.
ALTER TABLE "plan_modification" ADD CONSTRAINT "plan_modification_counts_chk"
  CHECK (
    "removed_citation_count" >= 0
    AND "edited_text_fields" IS NOT NULL
    AND CASE
      WHEN "baseline" = 'unavailable' THEN
        "baseline_item_count" IS NULL AND "kept_item_count" IS NULL AND "added_item_count" IS NULL
        AND "removed_item_count" IS NULL AND "replaced_item_count" IS NULL AND "summary" IS NULL
      ELSE
        "baseline_item_count" IS NOT NULL AND "kept_item_count" IS NOT NULL AND "added_item_count" IS NOT NULL
        AND "removed_item_count" IS NOT NULL AND "replaced_item_count" IS NOT NULL AND "summary" IS NOT NULL
        AND "kept_item_count" >= 0 AND "added_item_count" >= 0
        AND "removed_item_count" >= 0 AND "replaced_item_count" >= 0
        AND "kept_item_count" + "removed_item_count" + "replaced_item_count" = "baseline_item_count"
    END
  );
