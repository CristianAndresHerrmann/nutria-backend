const foodRepository = require('../repositories/food.repository');
const foodGroupRepository = require('../repositories/foodGroup.repository');
const AppError = require('../utils/AppError');
const { groupFilterIds } = require('../utils/foodGroupTree');
const { matchesSearch, sameName } = require('../utils/searchText');

const FOOD_NOT_FOUND_MESSAGE = 'Alimento no encontrado';
const DUPLICATE_NAME_MESSAGE = 'Ya existe un alimento con ese nombre';
const GROUP_NOT_FOUND_MESSAGE = 'El grupo de alimentos no existe';

// Un nutricionista ve los alimentos comunes y los suyos privados; el alta crea
// siempre uno privado. No edita ni da de baja: si un alimento quedó mal cargado,
// lo corrige el administrador (T25, foodAdmin.service). No hay borrado físico: lo
// impiden las FK de condiciones e ingredientes, y la baja es lógica (active = false).
function createFoodService({ foodRepository: repository, foodGroupRepository: groups }) {
  return {
    // Filtrar por un grupo incluye sus subgrupos. Un grupo inexistente es un
    // filtro que no matchea nada, no un error. La búsqueda por nombre no distingue
    // mayúsculas ni tildes: si "mani" no encontrara "Maní", una alergia podría
    // quedar sin registrar (T105).
    async list(nutritionistId, { search = null, groupId = null } = {}) {
      const groupIds = groupId ? groupFilterIds(await groups.findAll(), groupId) : undefined;
      if (groupIds?.length === 0) return [];

      const foods = await repository.findVisible(nutritionistId, { groupIds });
      return foods.filter((food) => matchesSearch(food.name, search));
    },

    // Un privado de otro nutricionista da el mismo 404 que uno inexistente.
    async get(id, nutritionistId) {
      const food = await repository.findVisibleById(id, nutritionistId);
      if (!food) throw new AppError(404, FOOD_NOT_FOUND_MESSAGE);
      return food;
    },

    async create(nutritionistId, data) {
      // Sin este chequeo, un grupo inexistente llegaría a la base como violación
      // de FK y terminaría en un 500.
      if (!(await groups.findById(data.foodGroupId))) {
        throw new AppError(400, GROUP_NOT_FOUND_MESSAGE, {
          code: 'VALIDATION_ERROR',
          details: { fields: { foodGroupId: GROUP_NOT_FOUND_MESSAGE } },
        });
      }

      // El nombre no puede repetir uno común ni uno propio, sin distinguir
      // mayúsculas ni tildes. Los privados de otros nutricionistas no cuentan: no los ve.
      const existing = await repository.findVisibleNames(nutritionistId);
      if (existing.some((food) => sameName(food.name, data.name))) {
        throw new AppError(409, DUPLICATE_NAME_MESSAGE, { details: { fields: { name: DUPLICATE_NAME_MESSAGE } } });
      }

      return repository.createPrivate(nutritionistId, data);
    },
  };
}

module.exports = createFoodService({ foodRepository, foodGroupRepository });
module.exports.createFoodService = createFoodService;
module.exports.FOOD_NOT_FOUND_MESSAGE = FOOD_NOT_FOUND_MESSAGE;
module.exports.DUPLICATE_NAME_MESSAGE = DUPLICATE_NAME_MESSAGE;
module.exports.GROUP_NOT_FOUND_MESSAGE = GROUP_NOT_FOUND_MESSAGE;
