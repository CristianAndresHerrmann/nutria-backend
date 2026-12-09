-- CreateEnum
CREATE TYPE "retrieval_status" AS ENUM ('ok', 'empty', 'disabled', 'unavailable');

-- CreateEnum
CREATE TYPE "plan_citation_field" AS ENUM ('situational_diagnosis', 'contextual_recommendations');

-- AlterTable
ALTER TABLE "ai_generation" ADD COLUMN     "retrieval" JSONB,
ADD COLUMN     "retrieval_status" "retrieval_status";

-- CreateTable
CREATE TABLE "plan_citation" (
    "id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "ai_generation_id" UUID NOT NULL,
    "field" "plan_citation_field" NOT NULL,
    "position" INTEGER NOT NULL,
    "fragment_code" TEXT NOT NULL,
    "fragment_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "organization" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "page" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "sentence_numbers" INTEGER[],
    "sentences" TEXT[],
    "removed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plan_citation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "plan_citation_ai_generation_id_idx" ON "plan_citation"("ai_generation_id");

-- CreateIndex
CREATE UNIQUE INDEX "plan_citation_plan_id_position_key" ON "plan_citation"("plan_id", "position");

-- AddForeignKey
ALTER TABLE "plan_citation" ADD CONSTRAINT "plan_citation_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_citation" ADD CONSTRAINT "plan_citation_ai_generation_id_fkey" FOREIGN KEY ("ai_generation_id") REFERENCES "ai_generation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AiGeneration: la recuperación y su estado van juntos. Las dos son null en las
-- generaciones anteriores a T50 o de un servicio sin RAG.
ALTER TABLE "ai_generation" ADD CONSTRAINT "ai_generation_retrieval_chk"
  CHECK (("retrieval" IS NULL) = ("retrieval_status" IS NULL));

-- PlanCitation: entre una y cinco oraciones (contrato de DA-55), una por número
-- citado, y la posición no negativa.
ALTER TABLE "plan_citation" ADD CONSTRAINT "plan_citation_sentences_chk"
  CHECK (
    cardinality("sentence_numbers") BETWEEN 1 AND 5
    AND cardinality("sentences") = cardinality("sentence_numbers")
    AND "position" >= 0
  );
