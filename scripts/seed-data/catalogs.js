// Catálogos comunes a todos los nutricionistas (T14, ampliado en T28). Datos de
// prueba (RNF-08), sin reglas ni contenido clínico. La taxonomía de grupos es
// neutra a propósito: qué grupo restringe cada patología lo define el motor de
// reglas, no el nombre del grupo (DA-21).
//
// Origen del catálogo de T28: propuesta del desarrollador a partir de los grupos de
// las Guías Alimentarias para la Población Argentina (GAPA). No la revisó una
// nutricionista. Las categorías se contrastaron con la GAPA y su Manual (T56, DA-52):
// lo que esas fuentes respaldan tiene origen S y el resto sigue V, con su pregunta
// para la entrevista. La tabla de categorías con su fuente, los criterios y los
// pendientes están en docs/catalogo-de-alimentos.md (repo raíz). Categoría
// `complementary`: DA-32. Galletitas dulces simples y Bizcochos de grasa son
// `complementary` porque la GAPA los pone entre los alimentos de consumo opcional
// (DA-52).
// Correcciones de DA-42: ninguna fruta aporta `carbohydrate` (no reemplaza al hidrato
// del plato) y las legumbres secas sí. Ajo y queso rallado conservan `vegetable` y
// `protein` aunque se usen como condimento: con `complementary`, los ítems de grupo
// Lácteos, Quesos y "Bulbos, raíces y tallos" se quedan sin categoría, porque un
// grupo aporta solo las que comparten todos sus alimentos (DA-30).
//
// El seed hace upsert por nombre y no borra: renombrar un grupo o un alimento deja el
// anterior en las bases ya cargadas y rompe las referencias por nombre del seed
// (condiciones, recetas). Un nombre repetido se fusiona sin aviso, por eso
// catalogs.test.js controla la unicidad.

// Padres antes que hijos: el seed los recorre en orden. Los alimentos se asignan
// siempre a un grupo hoja (un raíz sin subgrupos es hoja).
const FOOD_GROUPS = [
  { name: 'Cereales y derivados' },
  { name: 'Panificados y harinas', parent: 'Cereales y derivados' },
  { name: 'Pastas', parent: 'Cereales y derivados' },
  { name: 'Arroz y granos', parent: 'Cereales y derivados' },
  { name: 'Galletitas y cereales de desayuno', parent: 'Cereales y derivados' },
  { name: 'Lácteos' },
  { name: 'Leches y yogures', parent: 'Lácteos' },
  { name: 'Quesos', parent: 'Lácteos' },
  { name: 'Carnes, pescados y huevos' },
  { name: 'Carnes', parent: 'Carnes, pescados y huevos' },
  { name: 'Aves', parent: 'Carnes, pescados y huevos' },
  { name: 'Pescados', parent: 'Carnes, pescados y huevos' },
  { name: 'Mariscos', parent: 'Carnes, pescados y huevos' },
  { name: 'Huevos', parent: 'Carnes, pescados y huevos' },
  { name: 'Fiambres y embutidos', parent: 'Carnes, pescados y huevos' },
  { name: 'Legumbres' },
  { name: 'Legumbres secas y en conserva', parent: 'Legumbres' },
  { name: 'Derivados de legumbres', parent: 'Legumbres' },
  { name: 'Verduras' },
  { name: 'Verduras de hoja', parent: 'Verduras' },
  { name: 'Hortalizas de fruto', parent: 'Verduras' },
  { name: 'Bulbos, raíces y tallos', parent: 'Verduras' },
  { name: 'Coles, flores y hongos', parent: 'Verduras' },
  { name: 'Tubérculos y choclo', parent: 'Verduras' },
  { name: 'Frutas' },
  { name: 'Frutas frescas', parent: 'Frutas' },
  { name: 'Frutas desecadas', parent: 'Frutas' },
  { name: 'Frutas oleosas', parent: 'Frutas' },
  { name: 'Frutos secos y semillas' },
  { name: 'Frutos secos', parent: 'Frutos secos y semillas' },
  { name: 'Maní y derivados', parent: 'Frutos secos y semillas' },
  { name: 'Semillas', parent: 'Frutos secos y semillas' },
  { name: 'Grasas y aceites' },
  { name: 'Aceites', parent: 'Grasas y aceites' },
  { name: 'Grasas sólidas y cremas', parent: 'Grasas y aceites' },
  { name: 'Azúcares y dulces' },
  { name: 'Azúcares y edulcorantes', parent: 'Azúcares y dulces' },
  { name: 'Dulces y confituras', parent: 'Azúcares y dulces' },
  { name: 'Condimentos y aderezos' },
  { name: 'Sal, especias y hierbas', parent: 'Condimentos y aderezos' },
  { name: 'Salsas y aderezos', parent: 'Condimentos y aderezos' },
  { name: 'Ingredientes de repostería', parent: 'Condimentos y aderezos' },
  { name: 'Infusiones' },
  { name: 'Bebidas' },
];

const FOODS = [
  // Cereales y derivados
  { name: 'Pan francés', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Pan integral', group: 'Panificados y harinas', categories: ['carbohydrate', 'fiber'] },
  { name: 'Pan lactal blanco', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Pan lactal integral', group: 'Panificados y harinas', categories: ['carbohydrate', 'fiber'] },
  { name: 'Pan de salvado', group: 'Panificados y harinas', categories: ['carbohydrate', 'fiber'] },
  { name: 'Pan árabe', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Pan sin TACC', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Harina de trigo', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Harina integral', group: 'Panificados y harinas', categories: ['carbohydrate', 'fiber'] },
  { name: 'Harina de arroz', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Almidón de maíz', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Fécula de mandioca', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Premezcla sin TACC', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Pan rallado', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Tapas de tarta', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Tapas de empanada', group: 'Panificados y harinas', categories: ['carbohydrate'] },
  { name: 'Fideos secos', group: 'Pastas', categories: ['carbohydrate'] },
  { name: 'Fideos integrales', group: 'Pastas', categories: ['carbohydrate', 'fiber'] },
  { name: 'Fideos frescos', group: 'Pastas', categories: ['carbohydrate'] },
  { name: 'Fideos de arroz', group: 'Pastas', categories: ['carbohydrate'] },
  { name: 'Fideos sin TACC', group: 'Pastas', categories: ['carbohydrate'] },
  { name: 'Masa para lasaña', group: 'Pastas', categories: ['carbohydrate'] },
  { name: 'Arroz blanco', group: 'Arroz y granos', categories: ['carbohydrate'] },
  { name: 'Arroz integral', group: 'Arroz y granos', categories: ['carbohydrate', 'fiber'] },
  { name: 'Arroz parboil', group: 'Arroz y granos', categories: ['carbohydrate'] },
  { name: 'Avena arrollada', group: 'Arroz y granos', categories: ['carbohydrate', 'fiber'] },
  { name: 'Avena sin TACC', group: 'Arroz y granos', categories: ['carbohydrate', 'fiber'] },
  { name: 'Salvado de avena', group: 'Arroz y granos', categories: ['fiber'] },
  { name: 'Salvado de trigo', group: 'Arroz y granos', categories: ['fiber'] },
  { name: 'Harina de maíz (polenta)', group: 'Arroz y granos', categories: ['carbohydrate'] },
  { name: 'Quinoa', group: 'Arroz y granos', categories: ['carbohydrate', 'fiber'] },
  { name: 'Trigo burgol', group: 'Arroz y granos', categories: ['carbohydrate', 'fiber'] },
  { name: 'Cebada perlada', group: 'Arroz y granos', categories: ['carbohydrate', 'fiber'] },
  { name: 'Amaranto', group: 'Arroz y granos', categories: ['carbohydrate', 'fiber'] },
  { name: 'Galletitas de agua', group: 'Galletitas y cereales de desayuno', categories: ['carbohydrate'] },
  { name: 'Galletitas integrales', group: 'Galletitas y cereales de desayuno', categories: ['carbohydrate', 'fiber'] },
  { name: 'Galletitas de salvado', group: 'Galletitas y cereales de desayuno', categories: ['carbohydrate', 'fiber'] },
  { name: 'Galletitas dulces simples', group: 'Galletitas y cereales de desayuno', categories: ['complementary'] },
  { name: 'Galletitas sin TACC', group: 'Galletitas y cereales de desayuno', categories: ['carbohydrate'] },
  { name: 'Tostadas de arroz', group: 'Galletitas y cereales de desayuno', categories: ['carbohydrate'] },
  { name: 'Galletas de arroz integral', group: 'Galletitas y cereales de desayuno', categories: ['carbohydrate', 'fiber'] },
  { name: 'Bizcochos de grasa', group: 'Galletitas y cereales de desayuno', categories: ['complementary'] },
  { name: 'Copos de maíz sin azúcar', group: 'Galletitas y cereales de desayuno', categories: ['carbohydrate'] },
  { name: 'Copos de maíz sin TACC', group: 'Galletitas y cereales de desayuno', categories: ['carbohydrate'] },
  { name: 'Granola', group: 'Galletitas y cereales de desayuno', categories: ['carbohydrate', 'fiber'] },
  // Lácteos
  { name: 'Leche', group: 'Leches y yogures', categories: ['protein'] },
  { name: 'Leche descremada', group: 'Leches y yogures', categories: ['protein'] },
  { name: 'Leche parcialmente descremada', group: 'Leches y yogures', categories: ['protein'] },
  { name: 'Leche deslactosada', group: 'Leches y yogures', categories: ['protein'] },
  { name: 'Leche en polvo', group: 'Leches y yogures', categories: ['protein'] },
  { name: 'Yogur natural', group: 'Leches y yogures', categories: ['protein'] },
  { name: 'Yogur descremado', group: 'Leches y yogures', categories: ['protein'] },
  { name: 'Yogur bebible', group: 'Leches y yogures', categories: ['protein'] },
  { name: 'Yogur griego', group: 'Leches y yogures', categories: ['protein'] },
  { name: 'Queso fresco', group: 'Quesos', categories: ['protein'] },
  // T51: la versión descremada, para las recetas que preferían descremados (GAPA p. 27).
  { name: 'Queso fresco descremado', group: 'Quesos', categories: ['protein'] },
  { name: 'Queso untable', group: 'Quesos', categories: ['protein'] },
  { name: 'Queso untable descremado', group: 'Quesos', categories: ['protein'] },
  { name: 'Ricota', group: 'Quesos', categories: ['protein'] },
  { name: 'Ricota descremada', group: 'Quesos', categories: ['protein'] },
  { name: 'Queso port salut', group: 'Quesos', categories: ['protein'] },
  { name: 'Mozzarella', group: 'Quesos', categories: ['protein'] },
  { name: 'Queso de máquina', group: 'Quesos', categories: ['protein'] },
  { name: 'Queso rallado', group: 'Quesos', categories: ['protein'] },
  { name: 'Queso de cabra', group: 'Quesos', categories: ['protein'] },
  // Carnes, pescados y huevos
  { name: 'Carne vacuna magra', group: 'Carnes', categories: ['protein'] },
  { name: 'Carne picada magra', group: 'Carnes', categories: ['protein'] },
  { name: 'Carne picada común', group: 'Carnes', categories: ['protein'] },
  { name: 'Asado', group: 'Carnes', categories: ['protein'] },
  { name: 'Vacío', group: 'Carnes', categories: ['protein'] },
  { name: 'Matambre', group: 'Carnes', categories: ['protein'] },
  { name: 'Hígado vacuno', group: 'Carnes', categories: ['protein'] },
  { name: 'Lomo de cerdo', group: 'Carnes', categories: ['protein'] },
  { name: 'Bondiola de cerdo', group: 'Carnes', categories: ['protein'] },
  { name: 'Carne de cordero', group: 'Carnes', categories: ['protein'] },
  { name: 'Pechuga de pollo', group: 'Aves', categories: ['protein'] },
  { name: 'Pata y muslo de pollo', group: 'Aves', categories: ['protein'] },
  { name: 'Pollo entero', group: 'Aves', categories: ['protein'] },
  { name: 'Pechuga de pavo', group: 'Aves', categories: ['protein'] },
  { name: 'Hígado de pollo', group: 'Aves', categories: ['protein'] },
  { name: 'Merluza', group: 'Pescados', categories: ['protein'] },
  { name: 'Abadejo', group: 'Pescados', categories: ['protein'] },
  { name: 'Atún al natural', group: 'Pescados', categories: ['protein'] },
  { name: 'Atún en aceite', group: 'Pescados', categories: ['protein', 'healthy_fat'] },
  { name: 'Caballa', group: 'Pescados', categories: ['protein', 'healthy_fat'] },
  { name: 'Salmón', group: 'Pescados', categories: ['protein', 'healthy_fat'] },
  { name: 'Sardinas en lata', group: 'Pescados', categories: ['protein', 'healthy_fat'] },
  { name: 'Pejerrey', group: 'Pescados', categories: ['protein'] },
  { name: 'Surubí', group: 'Pescados', categories: ['protein'] },
  { name: 'Calamar', group: 'Mariscos', categories: ['protein'] },
  { name: 'Langostinos', group: 'Mariscos', categories: ['protein'] },
  { name: 'Mejillones', group: 'Mariscos', categories: ['protein'] },
  { name: 'Huevo', group: 'Huevos', categories: ['protein'] },
  { name: 'Clara de huevo', group: 'Huevos', categories: ['protein'] },
  { name: 'Jamón cocido', group: 'Fiambres y embutidos', categories: ['protein'] },
  { name: 'Jamón crudo', group: 'Fiambres y embutidos', categories: ['protein'] },
  { name: 'Paleta cocida', group: 'Fiambres y embutidos', categories: ['protein'] },
  { name: 'Fiambre de pavo', group: 'Fiambres y embutidos', categories: ['protein'] },
  { name: 'Salame', group: 'Fiambres y embutidos', categories: ['protein'] },
  { name: 'Chorizo', group: 'Fiambres y embutidos', categories: ['protein'] },
  { name: 'Salchichas', group: 'Fiambres y embutidos', categories: ['protein'] },
  { name: 'Morcilla', group: 'Fiambres y embutidos', categories: ['protein'] },
  // Legumbres
  { name: 'Lentejas', group: 'Legumbres secas y en conserva', categories: ['protein', 'carbohydrate', 'fiber'] },
  { name: 'Garbanzos', group: 'Legumbres secas y en conserva', categories: ['protein', 'carbohydrate', 'fiber'] },
  { name: 'Porotos negros', group: 'Legumbres secas y en conserva', categories: ['protein', 'carbohydrate', 'fiber'] },
  { name: 'Porotos alubia', group: 'Legumbres secas y en conserva', categories: ['protein', 'carbohydrate', 'fiber'] },
  { name: 'Porotos colorados', group: 'Legumbres secas y en conserva', categories: ['protein', 'carbohydrate', 'fiber'] },
  { name: 'Arvejas secas', group: 'Legumbres secas y en conserva', categories: ['protein', 'carbohydrate', 'fiber'] },
  { name: 'Poroto de soja', group: 'Legumbres secas y en conserva', categories: ['protein', 'carbohydrate', 'fiber'] },
  { name: 'Tofu', group: 'Derivados de legumbres', categories: ['protein'] },
  { name: 'Soja texturizada', group: 'Derivados de legumbres', categories: ['protein', 'fiber'] },
  { name: 'Bebida de soja', group: 'Derivados de legumbres', categories: ['protein'] },
  { name: 'Harina de garbanzo', group: 'Derivados de legumbres', categories: ['protein', 'fiber'] },
  // Verduras
  { name: 'Lechuga', group: 'Verduras de hoja', categories: ['vegetable'] },
  { name: 'Acelga', group: 'Verduras de hoja', categories: ['vegetable'] },
  { name: 'Espinaca', group: 'Verduras de hoja', categories: ['vegetable'] },
  { name: 'Rúcula', group: 'Verduras de hoja', categories: ['vegetable'] },
  { name: 'Radicheta', group: 'Verduras de hoja', categories: ['vegetable'] },
  { name: 'Repollo', group: 'Verduras de hoja', categories: ['vegetable'] },
  { name: 'Repollo colorado', group: 'Verduras de hoja', categories: ['vegetable'] },
  { name: 'Tomate', group: 'Hortalizas de fruto', categories: ['vegetable'] },
  { name: 'Tomate en conserva', group: 'Hortalizas de fruto', categories: ['vegetable'] },
  { name: 'Zapallo', group: 'Hortalizas de fruto', categories: ['vegetable'] },
  { name: 'Zapallito', group: 'Hortalizas de fruto', categories: ['vegetable'] },
  { name: 'Zucchini', group: 'Hortalizas de fruto', categories: ['vegetable'] },
  { name: 'Berenjena', group: 'Hortalizas de fruto', categories: ['vegetable'] },
  { name: 'Morrón', group: 'Hortalizas de fruto', categories: ['vegetable'] },
  { name: 'Pepino', group: 'Hortalizas de fruto', categories: ['vegetable'] },
  { name: 'Chauchas', group: 'Hortalizas de fruto', categories: ['vegetable'] },
  { name: 'Arvejas frescas', group: 'Hortalizas de fruto', categories: ['vegetable'] },
  { name: 'Zanahoria', group: 'Bulbos, raíces y tallos', categories: ['vegetable', 'fiber'] },
  { name: 'Cebolla', group: 'Bulbos, raíces y tallos', categories: ['vegetable'] },
  { name: 'Cebolla de verdeo', group: 'Bulbos, raíces y tallos', categories: ['vegetable'] },
  { name: 'Puerro', group: 'Bulbos, raíces y tallos', categories: ['vegetable'] },
  { name: 'Ajo', group: 'Bulbos, raíces y tallos', categories: ['vegetable'] },
  { name: 'Remolacha', group: 'Bulbos, raíces y tallos', categories: ['vegetable'] },
  { name: 'Apio', group: 'Bulbos, raíces y tallos', categories: ['vegetable'] },
  { name: 'Rabanito', group: 'Bulbos, raíces y tallos', categories: ['vegetable'] },
  { name: 'Brócoli', group: 'Coles, flores y hongos', categories: ['vegetable'] },
  { name: 'Coliflor', group: 'Coles, flores y hongos', categories: ['vegetable'] },
  { name: 'Repollitos de Bruselas', group: 'Coles, flores y hongos', categories: ['vegetable'] },
  { name: 'Alcaucil', group: 'Coles, flores y hongos', categories: ['vegetable'] },
  { name: 'Espárragos', group: 'Coles, flores y hongos', categories: ['vegetable'] },
  { name: 'Champiñones', group: 'Coles, flores y hongos', categories: ['vegetable'] },
  { name: 'Papa', group: 'Tubérculos y choclo', categories: ['carbohydrate'] },
  { name: 'Batata', group: 'Tubérculos y choclo', categories: ['carbohydrate'] },
  { name: 'Mandioca', group: 'Tubérculos y choclo', categories: ['carbohydrate'] },
  { name: 'Choclo', group: 'Tubérculos y choclo', categories: ['carbohydrate'] },
  // Frutas
  { name: 'Manzana', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Banana', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Naranja', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Mandarina', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Pomelo', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Limón', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Pera', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Durazno', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Ciruela', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Damasco', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Frutilla', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Arándanos', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Uva', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Kiwi', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Ananá', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Mango', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Melón', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Sandía', group: 'Frutas frescas', categories: ['fiber'] },
  { name: 'Pasas de uva', group: 'Frutas desecadas', categories: ['fiber'] },
  { name: 'Ciruelas pasas', group: 'Frutas desecadas', categories: ['fiber'] },
  { name: 'Orejones', group: 'Frutas desecadas', categories: ['fiber'] },
  { name: 'Dátiles', group: 'Frutas desecadas', categories: ['fiber'] },
  { name: 'Palta', group: 'Frutas oleosas', categories: ['healthy_fat'] },
  { name: 'Aceitunas', group: 'Frutas oleosas', categories: ['healthy_fat'] },
  // Frutos secos y semillas
  { name: 'Nueces', group: 'Frutos secos', categories: ['healthy_fat'] },
  { name: 'Almendras', group: 'Frutos secos', categories: ['healthy_fat'] },
  { name: 'Avellanas', group: 'Frutos secos', categories: ['healthy_fat'] },
  { name: 'Castañas de cajú', group: 'Frutos secos', categories: ['healthy_fat'] },
  { name: 'Pistachos', group: 'Frutos secos', categories: ['healthy_fat'] },
  { name: 'Maní sin sal', group: 'Maní y derivados', categories: ['healthy_fat'] },
  { name: 'Pasta de maní', group: 'Maní y derivados', categories: ['healthy_fat'] },
  { name: 'Semillas de chía', group: 'Semillas', categories: ['healthy_fat', 'fiber'] },
  { name: 'Semillas de lino', group: 'Semillas', categories: ['healthy_fat', 'fiber'] },
  { name: 'Semillas de girasol', group: 'Semillas', categories: ['healthy_fat'] },
  { name: 'Semillas de sésamo', group: 'Semillas', categories: ['healthy_fat'] },
  { name: 'Semillas de zapallo', group: 'Semillas', categories: ['healthy_fat'] },
  // Grasas y aceites
  { name: 'Aceite de oliva', group: 'Aceites', categories: ['healthy_fat'] },
  { name: 'Aceite de girasol', group: 'Aceites', categories: ['healthy_fat'] },
  { name: 'Aceite de canola', group: 'Aceites', categories: ['healthy_fat'] },
  { name: 'Aceite de girasol alto oleico', group: 'Aceites', categories: ['healthy_fat'] },
  { name: 'Aceite de maíz', group: 'Aceites', categories: ['healthy_fat'] },
  { name: 'Manteca', group: 'Grasas sólidas y cremas', categories: ['complementary'] },
  { name: 'Crema de leche', group: 'Grasas sólidas y cremas', categories: ['complementary'] },
  { name: 'Margarina', group: 'Grasas sólidas y cremas', categories: ['complementary'] },
  // Azúcares y dulces
  { name: 'Azúcar', group: 'Azúcares y edulcorantes', categories: ['complementary'] },
  { name: 'Azúcar mascabo', group: 'Azúcares y edulcorantes', categories: ['complementary'] },
  { name: 'Miel', group: 'Azúcares y edulcorantes', categories: ['complementary'] },
  { name: 'Edulcorante', group: 'Azúcares y edulcorantes', categories: ['complementary'] },
  { name: 'Mermelada', group: 'Dulces y confituras', categories: ['complementary'] },
  { name: 'Mermelada reducida en azúcar', group: 'Dulces y confituras', categories: ['complementary'] },
  { name: 'Dulce de leche', group: 'Dulces y confituras', categories: ['complementary'] },
  { name: 'Dulce de membrillo', group: 'Dulces y confituras', categories: ['complementary'] },
  { name: 'Dulce de batata', group: 'Dulces y confituras', categories: ['complementary'] },
  { name: 'Chocolate', group: 'Dulces y confituras', categories: ['complementary'] },
  { name: 'Cacao amargo en polvo', group: 'Dulces y confituras', categories: ['complementary'] },
  // Condimentos y aderezos
  { name: 'Sal fina', group: 'Sal, especias y hierbas', categories: ['complementary'] },
  { name: 'Sal con bajo contenido de sodio', group: 'Sal, especias y hierbas', categories: ['complementary'] },
  { name: 'Pimienta', group: 'Sal, especias y hierbas', categories: ['complementary'] },
  { name: 'Orégano', group: 'Sal, especias y hierbas', categories: ['complementary'] },
  { name: 'Pimentón', group: 'Sal, especias y hierbas', categories: ['complementary'] },
  { name: 'Comino', group: 'Sal, especias y hierbas', categories: ['complementary'] },
  { name: 'Ají molido', group: 'Sal, especias y hierbas', categories: ['complementary'] },
  { name: 'Nuez moscada', group: 'Sal, especias y hierbas', categories: ['complementary'] },
  { name: 'Perejil', group: 'Sal, especias y hierbas', categories: ['complementary'] },
  { name: 'Albahaca', group: 'Sal, especias y hierbas', categories: ['complementary'] },
  { name: 'Laurel', group: 'Sal, especias y hierbas', categories: ['complementary'] },
  { name: 'Mayonesa', group: 'Salsas y aderezos', categories: ['complementary'] },
  { name: 'Mostaza', group: 'Salsas y aderezos', categories: ['complementary'] },
  { name: 'Kétchup', group: 'Salsas y aderezos', categories: ['complementary'] },
  { name: 'Salsa de soja', group: 'Salsas y aderezos', categories: ['complementary'] },
  { name: 'Vinagre', group: 'Salsas y aderezos', categories: ['complementary'] },
  { name: 'Caldo en cubo', group: 'Salsas y aderezos', categories: ['complementary'] },
  { name: 'Polvo de hornear', group: 'Ingredientes de repostería', categories: ['complementary'] },
  { name: 'Levadura', group: 'Ingredientes de repostería', categories: ['complementary'] },
  { name: 'Esencia de vainilla', group: 'Ingredientes de repostería', categories: ['complementary'] },
  { name: 'Gelatina sin sabor', group: 'Ingredientes de repostería', categories: ['complementary'] },
  // Infusiones
  { name: 'Té', group: 'Infusiones', categories: ['infusion'] },
  { name: 'Mate', group: 'Infusiones', categories: ['infusion'] },
  { name: 'Café', group: 'Infusiones', categories: ['infusion'] },
  { name: 'Mate cocido', group: 'Infusiones', categories: ['infusion'] },
  { name: 'Té de hierbas', group: 'Infusiones', categories: ['infusion'] },
  { name: 'Café descafeinado', group: 'Infusiones', categories: ['infusion'] },
  { name: 'Malta', group: 'Infusiones', categories: ['infusion'] },
  // Bebidas
  { name: 'Agua', group: 'Bebidas', categories: ['complementary'] },
  { name: 'Agua mineral', group: 'Bebidas', categories: ['complementary'] },
  { name: 'Soda', group: 'Bebidas', categories: ['complementary'] },
];

// Las patologías de los casos de prueba del Plan de Proyecto.
const PATHOLOGY_DESCRIPTION = 'Dato de prueba: patología de los casos de prueba del Plan de Proyecto.';

const PATHOLOGIES = [
  { name: 'Celiaquía', description: PATHOLOGY_DESCRIPTION },
  { name: 'Diabetes', description: PATHOLOGY_DESCRIPTION },
  { name: 'Hipertensión', description: PATHOLOGY_DESCRIPTION },
];

// Recomendaciones clínicas comunes (T22). La generación las copia al plan de un
// paciente con esa patología (DA-43). Celiaquía y Diabetes tienen textos de
// ejemplo, identificados como ficticios en el título y en el texto: el contenido
// real lo carga la nutricionista. Hipertensión tiene las indicaciones de la GPC,
// citadas textualmente y con su fuente: origen S, pendiente de T65.
const RECOMMENDATION_TEXT =
  'Texto de ejemplo ficticio (RNF-08): no es una recomendación clínica. El contenido real lo carga la nutricionista.';

// GPC HTA, versión breve (2026), p. 14: "Reducir el uso de sal y el consumo de
// alimentos con alto contenido de sodio", la indicación sobre los envasados y los
// puntos 1 a 6 de "Para reducir el consumo de sal se aconseja" (el 7 es para niños y
// adolescentes). Los envasados del catálogo se consideran sin el sello "exceso en
// sodio" (premisa del proyecto, DA-43): este texto le pide al paciente elegirlos así.
// Las aceitunas quedan fuera de la premisa y se moderan en hipertensión (DA-51).
const HYPERTENSION_SODIUM_TEXT = [
  'Reducir el uso de sal y el consumo de alimentos con alto contenido de sodio. Observar la cantidad de sodio ' +
    'que aportan los alimentos envasados y preferir los que no estén rotulados como "exceso en sodio". ' +
    'Para reducir el consumo de sal se aconseja:',
  '1. Preferir alimentos naturales frescos o mínimamente procesados.',
  '2. Cocinar sin sal. Si fuera necesario agregarle un poco al finalizar la preparación.',
  '3. Evitar el salero en la mesa. En su reemplazo se puede utilizar pimentero para dar sabor y aroma a los platos. ' +
    'Luego de algunas semanas sin consumir sal, la preferencia por el sabor salado se reduce y se comienza a disfrutar ' +
    'el sabor natural de los alimentos.',
  '4. Utilizar en su reemplazo: jugo de limón, vinagre, cebolla, ajo, hierbas aromáticas y especias: Orégano, ' +
    'Perejil (fresco o seco), Laurel, Pimentón (dulce o ahumado), Ají molido, Pimienta (negra o blanca), Ajo (fresco ' +
    'o deshidratado), Cebolla deshidratada, Comino, Romero, Tomillo, Nuez moscada, Albahaca, Coriandro (semilla ' +
    'molida), Hinojo, Cúrcuma, Jengibre (fresco o seco), Curry, Salvia, Estragón, entre otros.',
  '5. No usar saborizantes en polvo o caldos deshidratados como condimentos.',
  '6. Deshabituar el paladar al sabor salado.',
  'Fuente: MSAL, GPC hipertensión arterial, versión breve (2026), p. 14.',
].join('\n');

const RECOMMENDATIONS = [
  ...['Celiaquía', 'Diabetes'].map((name) => ({
    pathology: name,
    title: `Ejemplo ficticio: recomendación común para ${name}`,
    text: RECOMMENDATION_TEXT,
  })),
  { pathology: 'Hipertensión', title: 'Alimentación reducida en sodio', text: HYPERTENSION_SODIUM_TEXT },
];

module.exports = { FOOD_GROUPS, FOODS, PATHOLOGIES, RECOMMENDATIONS, RECOMMENDATION_TEXT };
