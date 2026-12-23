-- Generación de recetas con IA (T69, RF-39; DA-70). ai_generation suma el tipo de
-- generación y la receta que el profesional incorporó. Las filas existentes son
-- todas de plan: las cubre el valor por defecto.

-- CreateEnum
CREATE TYPE "ai_generation_type" AS ENUM ('plan', 'recipe');

-- AlterTable
ALTER TABLE "ai_generation" ADD COLUMN     "recipe_id" UUID,
ADD COLUMN     "type" "ai_generation_type" NOT NULL DEFAULT 'plan';

-- CreateIndex
CREATE UNIQUE INDEX "ai_generation_recipe_id_key" ON "ai_generation"("recipe_id");

-- AddForeignKey
ALTER TABLE "ai_generation" ADD CONSTRAINT "ai_generation_recipe_id_fkey" FOREIGN KEY ("recipe_id") REFERENCES "recipe"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Restricciones que Prisma no expresa.

-- AiGeneration: una generación de plan tiene plan solo si salió bien (DA-31). Una de
-- receta cuelga siempre del borrador desde el que se pidió, también si falla.
ALTER TABLE "ai_generation" DROP CONSTRAINT "ai_generation_plan_chk";
ALTER TABLE "ai_generation" ADD CONSTRAINT "ai_generation_plan_chk"
  CHECK (
    CASE "type"
      WHEN 'plan' THEN ("result" = 'success') = ("plan_id" IS NOT NULL)
      ELSE "plan_id" IS NOT NULL
    END
  );

-- AiGeneration: la receta incorporada, solo en una generación de receta exitosa.
ALTER TABLE "ai_generation" ADD CONSTRAINT "ai_generation_recipe_chk"
  CHECK ("recipe_id" IS NULL OR ("type" = 'recipe' AND "result" = 'success'));
