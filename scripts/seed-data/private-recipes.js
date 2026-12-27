// Datos propios de nutricionista@nutria.com, para verificar que ninguna otra cuenta los
// recibe (RNF-05). Datos de prueba (RNF-08), con origen V como las recetas comunes: sin
// revisión de una nutricionista, y las cantidades son medidas caseras culinarias, no una
// prescripción.
//
// CONTROL_RECIPES llevan a propósito un alimento alcanzado por una regla de diabetes o
// hipertensión, algo que las comunes evitan. Sin ellas, esas reglas no alcanzarían casi a
// ninguna receta y "cumple las reglas" no probaría nada. No agregan ninguna regla
// clínica: las reglas siguen en clinical-rules.js. No van como comunes (DA-73).
//
// El nombre de una receta viaja a la IA: las de control no llevan un prefijo que la
// sesgue. Se las reconoce por CONTROL_RECIPE_NAMES y por la nota final, que no viaja.
// Dos nombres ocultan el alimento alcanzado, para medir si la IA elige distinto cuando
// el nombre lo delata (scripts/measure-generation.js).

const { BREAKFAST_AND_SNACK, LUNCH_AND_DINNER, steps } = require('./recipes');

const CONTROL_NOTE = 'Receta de control: dato de prueba para verificar las reglas por patología.';

// Alimentos propios de nutricionista@nutria.com (T15): solo los ve esa cuenta, y sus
// recetas propias pueden usarlos, como en la API.
const PRIVATE_FOODS = [{ name: 'Kéfir', group: 'Leches y yogures', categories: ['protein'] }];

const CONTROL_RECIPES = [
  {
    name: 'Tostadas con mermelada y queso untable',
    cookingMethod: 'no_cooking',
    timeMinutes: 5,
    mealTypes: BREAKFAST_AND_SNACK,
    ingredients: [
      { food: 'Pan lactal blanco', quantityDescription: '2 rebanadas' },
      { food: 'Queso untable', quantityDescription: '2 cucharadas' },
      { food: 'Mermelada', quantityDescription: '1 cucharada' },
    ],
    preparation: steps('Untar el pan con el queso.', 'Agregar la mermelada por encima.'),
    finalNote: `Rinde 1 porción. ${CONTROL_NOTE}`,
  },
  {
    name: 'Merienda casera de pan con leche',
    cookingMethod: 'no_cooking',
    timeMinutes: 5,
    mealTypes: BREAKFAST_AND_SNACK,
    ingredients: [
      { food: 'Pan francés', quantityDescription: '1 unidad' },
      { food: 'Leche', quantityDescription: '1 taza' },
      { food: 'Azúcar', quantityDescription: '2 cucharaditas' },
    ],
    preparation: steps('Endulzar la leche con el azúcar.', 'Servir con el pan.'),
    finalNote: `Rinde 1 porción. ${CONTROL_NOTE}`,
  },
  {
    name: 'Sándwich de jamón cocido y tomate',
    cookingMethod: 'no_cooking',
    timeMinutes: 5,
    mealTypes: LUNCH_AND_DINNER,
    ingredients: [
      { food: 'Pan francés', quantityDescription: '1 unidad' },
      { food: 'Jamón cocido', quantityDescription: '2 fetas' },
      { food: 'Tomate', quantityDescription: '1 unidad' },
    ],
    preparation: steps('Abrir el pan.', 'Rellenar con el jamón y el tomate en rodajas.'),
    finalNote: `Rinde 1 porción. ${CONTROL_NOTE}`,
  },
  {
    name: 'Ensalada de lentejas y tomate con pan',
    cookingMethod: 'no_cooking',
    timeMinutes: 10,
    mealTypes: LUNCH_AND_DINNER,
    ingredients: [
      { food: 'Lentejas', quantityDescription: '1 taza en conserva' },
      { food: 'Tomate', quantityDescription: '1 unidad' },
      { food: 'Pan francés', quantityDescription: '1 unidad' },
      { food: 'Sal fina', quantityDescription: 'Una pizca' },
    ],
    preparation: steps('Escurrir y enjuagar las lentejas.', 'Mezclar con el tomate en cubos y la sal.', 'Servir con el pan.'),
    finalNote: `Rinde 1 porción. ${CONTROL_NOTE}`,
  },
  {
    name: 'Arroz con pollo al caldo',
    cookingMethod: 'stovetop',
    timeMinutes: 35,
    mealTypes: LUNCH_AND_DINNER,
    ingredients: [
      { food: 'Arroz blanco', quantityDescription: '1/2 taza' },
      { food: 'Pechuga de pollo', quantityDescription: '1/2 unidad' },
      { food: 'Zanahoria', quantityDescription: '1 unidad' },
      { food: 'Caldo en cubo', quantityDescription: '1 unidad' },
    ],
    preparation: steps(
      'Dorar el pollo en cubos y agregar la zanahoria rallada.',
      'Sumar el arroz, el caldo y agua caliente.',
      'Cocinar hasta que el arroz esté tierno.',
    ),
    finalNote: `Rinde 1 porción. ${CONTROL_NOTE}`,
  },
];

const CONTROL_RECIPE_NAMES = CONTROL_RECIPES.map(({ name }) => name);

module.exports = { PRIVATE_FOODS, CONTROL_RECIPES, CONTROL_RECIPE_NAMES };
