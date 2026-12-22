const recipeGenerationService = require('../services/recipeGeneration.service');
const { serializeRecipe } = require('../serializers/recipe.serializer');

// La validación la hace el middleware validate en la ruta. El nutricionista sale del
// token (req.nutricionistaId), nunca del body.

async function generateRecipe(req, res, next) {
  try {
    const { id, planId } = req.validated.params;
    const proposal = await recipeGenerationService.generate(id, planId, req.nutricionistaId, req.validated.body);
    res.status(201).json(proposal);
  } catch (error) {
    next(error);
  }
}

async function addGeneratedRecipe(req, res, next) {
  try {
    const { id, planId } = req.validated.params;
    const recipe = await recipeGenerationService.add(id, planId, req.nutricionistaId, req.validated.body);
    res.status(201).json(serializeRecipe(recipe));
  } catch (error) {
    next(error);
  }
}

module.exports = { generateRecipe, addGeneratedRecipe };
