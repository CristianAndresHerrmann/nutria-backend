-- Objetivo con selección múltiple y estado fisiológico del paciente (T79; DA-64).

-- CreateEnum
CREATE TYPE "physiological_state" AS ENUM ('pregnancy', 'lactation');

-- AlterTable. La categoría única pasa a la lista: la que había queda como la
-- única de la lista, y sin dato queda la lista vacía.
ALTER TABLE "patient" ADD COLUMN     "goal_categories" "goal_category"[] DEFAULT ARRAY[]::"goal_category"[],
ADD COLUMN     "physiological_state" "physiological_state",
ADD COLUMN     "physiological_state_since" DATE,
ADD COLUMN     "physiological_state_until" DATE;

UPDATE "patient" SET "goal_categories" = ARRAY["goal_category"] WHERE "goal_category" IS NOT NULL;

ALTER TABLE "patient" DROP COLUMN "goal_category";

-- Bajar, mantener y subir de peso se excluyen entre sí (también en Zod).
ALTER TABLE "patient" ADD CONSTRAINT "patient_goal_categories_weight_chk" CHECK (
  (('lose_weight' = ANY ("goal_categories"))::int
    + ('maintain_weight' = ANY ("goal_categories"))::int
    + ('gain_weight' = ANY ("goal_categories"))::int) <= 1
);

-- El estado y su inicio van juntos.
ALTER TABLE "patient" ADD CONSTRAINT "patient_physiological_state_since_chk" CHECK (
  ("physiological_state" IS NULL) = ("physiological_state_since" IS NULL)
);

-- El fin, solo con un estado y no antes del inicio.
ALTER TABLE "patient" ADD CONSTRAINT "patient_physiological_state_until_chk" CHECK (
  "physiological_state_until" IS NULL
  OR ("physiological_state" IS NOT NULL AND "physiological_state_until" >= "physiological_state_since")
);

-- El embarazo lleva la fecha probable de parto.
ALTER TABLE "patient" ADD CONSTRAINT "patient_physiological_state_pregnancy_chk" CHECK (
  "physiological_state" IS DISTINCT FROM 'pregnancy' OR "physiological_state_until" IS NOT NULL
);
