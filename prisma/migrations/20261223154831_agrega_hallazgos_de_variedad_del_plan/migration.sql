-- Hallazgos de variedad del plan (R-07 a R-09, T84; DA-72): receta repetida, opción
-- idéntica y comida con pocas opciones.

-- AlterEnum
ALTER TYPE "finding_type" ADD VALUE 'repeated_recipe';
ALTER TYPE "finding_type" ADD VALUE 'identical_option';
ALTER TYPE "finding_type" ADD VALUE 'few_options';

-- AlterTable: el de pocas opciones señala la comida, que puede no tener ninguna.
ALTER TABLE "finding" ADD COLUMN     "meal_id" UUID;

-- CreateIndex
CREATE INDEX "finding_meal_id_idx" ON "finding"("meal_id");

-- AddForeignKey
ALTER TABLE "finding" ADD CONSTRAINT "finding_meal_id_fkey" FOREIGN KEY ("meal_id") REFERENCES "plan_meal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Finding: meal_id va solo en few_options. Postgres no deja usar un valor de enum
-- recién agregado dentro de la misma transacción, así que las ramas nuevas comparan
-- el tipo como texto.
ALTER TABLE "finding" DROP CONSTRAINT "finding_origin_chk";
ALTER TABLE "finding" ADD CONSTRAINT "finding_origin_chk"
  CHECK (
    ("type" = 'direct_condition'
      AND "option_item_id" IS NOT NULL AND "patient_condition_id" IS NOT NULL
      AND "clinical_rule_id" IS NULL AND "option_id" IS NULL AND "meal_id" IS NULL)
    OR ("type" = 'pathology_rule'
      AND "option_item_id" IS NOT NULL AND "clinical_rule_id" IS NOT NULL
      AND "patient_condition_id" IS NULL AND "option_id" IS NULL AND "meal_id" IS NULL)
    OR ("type"::text IN ('composition', 'identical_option')
      AND "option_id" IS NOT NULL
      AND "option_item_id" IS NULL AND "clinical_rule_id" IS NULL AND "patient_condition_id" IS NULL
      AND "meal_id" IS NULL)
    OR ("type"::text IN ('unrecognized_item', 'meal_type_mismatch', 'repeated_recipe')
      AND "option_item_id" IS NOT NULL
      AND "clinical_rule_id" IS NULL AND "patient_condition_id" IS NULL AND "option_id" IS NULL
      AND "meal_id" IS NULL)
    OR ("type"::text = 'few_options'
      AND "meal_id" IS NOT NULL
      AND "option_id" IS NULL AND "option_item_id" IS NULL
      AND "clinical_rule_id" IS NULL AND "patient_condition_id" IS NULL)
  );
