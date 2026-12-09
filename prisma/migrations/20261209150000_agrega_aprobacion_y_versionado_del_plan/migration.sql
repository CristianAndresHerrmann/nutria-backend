-- Aprobación, versión y vínculo entre planes (T63; DA-61; RF-42, RF-45, RF-48, RF-53).

-- AlterEnum
ALTER TYPE "plan_status" ADD VALUE 'approved';

-- DropIndex: lo cubre el índice único (patient_id, version).
DROP INDEX "plan_patient_id_idx";

-- AlterTable. version se agrega nullable, se numeran los planes existentes de
-- cada paciente en el orden en que se crearon y recién después pasa a NOT NULL.
ALTER TABLE "plan" ADD COLUMN     "approved_at" TIMESTAMP(3),
ADD COLUMN     "first_exported_at" TIMESTAMP(3),
ADD COLUMN     "missing_data_confirmed_at" TIMESTAMP(3),
ADD COLUMN     "previous_plan_id" UUID,
ADD COLUMN     "version" INTEGER;

UPDATE "plan" AS p
SET "version" = numbered."version"
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "patient_id" ORDER BY "created_at", "id") AS "version"
  FROM "plan"
) AS numbered
WHERE p."id" = numbered."id";

ALTER TABLE "plan" ALTER COLUMN "version" SET NOT NULL;

-- CreateIndex
CREATE INDEX "plan_previous_plan_id_idx" ON "plan"("previous_plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "plan_patient_id_version_key" ON "plan"("patient_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "plan_id_patient_id_nutritionist_id_key" ON "plan"("id", "patient_id", "nutritionist_id");

-- AddForeignKey
ALTER TABLE "plan" ADD CONSTRAINT "plan_previous_plan_id_patient_id_nutritionist_id_fkey" FOREIGN KEY ("previous_plan_id", "patient_id", "nutritionist_id") REFERENCES "plan"("id", "patient_id", "nutritionist_id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- CHECK (a mano; Prisma no los expresa). Postgres no deja usar un valor de enum
-- recién agregado dentro de la misma transacción, así que el estado se compara
-- como texto. Un CHECK que evalúa NULL pasa: cada condición usa IS [NOT] NULL.
ALTER TABLE "plan" ADD CONSTRAINT "plan_approval_chk"
  CHECK (("status"::text = 'approved') = ("approved_at" IS NOT NULL));
ALTER TABLE "plan" ADD CONSTRAINT "plan_missing_data_confirmation_chk"
  CHECK ("missing_data_confirmed_at" IS NULL OR "approved_at" IS NOT NULL);
ALTER TABLE "plan" ADD CONSTRAINT "plan_first_export_chk"
  CHECK ("first_exported_at" IS NULL OR "approved_at" IS NOT NULL);
ALTER TABLE "plan" ADD CONSTRAINT "plan_version_chk" CHECK ("version" > 0);
ALTER TABLE "plan" ADD CONSTRAINT "plan_previous_plan_chk"
  CHECK ("previous_plan_id" IS NULL OR "previous_plan_id" <> "id");
