-- Categorías de objetivo nuevas (T79; DA-64). Van en su propia migración: un
-- valor de enum recién agregado no se puede usar en la misma transacción, y la
-- siguiente lo usa en un CHECK.

-- AlterEnum
ALTER TYPE "goal_category" ADD VALUE 'maintain_weight';
ALTER TYPE "goal_category" ADD VALUE 'gain_weight';
ALTER TYPE "goal_category" ADD VALUE 'gain_muscle';
ALTER TYPE "goal_category" ADD VALUE 'sports_performance';
ALTER TYPE "goal_category" ADD VALUE 'improve_habits';
