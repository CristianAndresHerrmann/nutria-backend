// Reglas clínicas por patología (T35; RF-43, RF-47): patología → alimento o grupo,
// con severidad y fuente bibliográfica. Cada fila tiene su ficha en
// docs/reglas-clinicas.md (R-05) del repo raíz, que es donde vive su origen. Lo que
// no está en esa matriz no se carga acá.
//
// Origen de toda la matriz: S (supuesto con fuente bibliográfica), DA-36, ampliada en
// DA-42 y DA-51 (T55). La entrevista de validación no se hizo; las reglas salen de las
// guías del corpus datos-rag/ y quedan pendientes de revisión con una nutricionista.
//
// - Severidad según la redacción de la fuente (DA-36): "exclusión", "descartar" o
//   "no usar" es prohibited (el hallazgo bloquea y el alimento no se ofrece a la
//   IA); "evitar", "limitar", "reducir" o "no se recomienda" es moderate (el
//   hallazgo advierte).
// - Celiaquía va por alimento, no por grupo: la taxonomía es neutra y las
//   variantes sin TACC comparten subgrupo con las que tienen gluten (DA-21).
//   Qué alimentos del catálogo contienen trigo, avena, cebada o centeno es un
//   criterio del desarrollador (origen V).
//
// El seed busca cada regla por patología y alimento o grupo, la pone al día y da
// de baja (active = false) las que salen de esta lista: no se borran porque los
// hallazgos las referencian. La fuente se muestra en el mensaje del hallazgo.

const SOURCES = {
  celiac: 'MSAL, GPC enfermedad celíaca (2016), pp. 35 y 43',
  celiacOats: 'MSAL, GPC enfermedad celíaca (2016), p. 43; ANMAT, Menú libre de gluten seguro (2023), p. 15',
  diabetesSugar: 'MSAL, GPC diabetes mellitus tipo 2 (2019), pp. 245 y 253',
  diabetesSweets: 'MSAL, GPC diabetes mellitus tipo 2 (2019), p. 251',
  hypertensionBroth: 'MSAL, GPC hipertensión arterial, versión breve (2026), p. 14',
  hypertensionSalt: 'MSAL, GPC hipertensión arterial, versión breve (2026), pp. 8 y 14',
  hypertensionColdCuts: 'MSAL, GAPA (2016), p. 26; MSAL, GPC hipertensión arterial, versión breve (2026), p. 14',
  hypertensionSauces:
    'MSAL, GPC hipertensión arterial, versión breve (2026), p. 14; MSAL, Manual de aplicación de las GAPA (2018), p. 18',
  hypertensionOlives:
    'MSAL, Manual de aplicación de las GAPA (2018), p. 48; MSAL, GPC hipertensión arterial, versión breve (2026), p. 14',
  diabetesProcessed: 'MSAL, GPC diabetes mellitus tipo 2 (2019), p. 251; MSAL, Manual de aplicación de las GAPA (2018), p. 18',
  diabetesChocolate: 'MSAL, GPC diabetes mellitus tipo 2 (2019), pp. 245 y 251; MSAL, GAPA (2016), p. 166',
  diabetesMargarine: 'MSAL, GPC diabetes mellitus tipo 2 (2019), p. 252',
};

// Los alimentos del catálogo con trigo, avena, cebada o centeno ("exclusión de
// cuatro cereales …, sus derivados y productos que los contengan de por vida").
// Los copos de maíz comunes suelen llevar extracto de malta de cebada; la variante
// apta es "Copos de maíz sin TACC" (DA-42).
const CONTAINS_TACC = [
  'Pan francés',
  'Pan integral',
  'Pan lactal blanco',
  'Pan lactal integral',
  'Pan de salvado',
  'Pan árabe',
  'Harina de trigo',
  'Harina integral',
  'Pan rallado',
  'Tapas de tarta',
  'Tapas de empanada',
  'Fideos secos',
  'Fideos integrales',
  'Fideos frescos',
  'Masa para lasaña',
  'Avena arrollada',
  'Salvado de avena',
  'Salvado de trigo',
  'Trigo burgol',
  'Cebada perlada',
  'Galletitas de agua',
  'Galletitas integrales',
  'Galletitas de salvado',
  'Galletitas dulces simples',
  'Bizcochos de grasa',
  'Granola',
  'Copos de maíz sin azúcar',
  'Malta',
];

const onFoods = (pathology, foods, severity, source) => foods.map((food) => ({ pathology, food, severity, source }));

const CLINICAL_RULES = [
  ...onFoods('Celiaquía', CONTAINS_TACC, 'prohibited', SOURCES.celiac),
  // "En Argentina no se recomienda que los pacientes consuman alimentos con avena
  // por el peligro de contaminación cruzada", aunque sea apta.
  ...onFoods('Celiaquía', ['Avena sin TACC'], 'moderate', SOURCES.celiacOats),

  ...onFoods('Diabetes', ['Azúcar', 'Azúcar mascabo'], 'moderate', SOURCES.diabetesSugar),
  ...onFoods('Diabetes', ['Mermelada', 'Dulce de leche', 'Galletitas dulces simples', 'Bizcochos de grasa'], 'moderate', SOURCES.diabetesSweets),
  // T55 (DA-51). "Evitar los productos alimenticios procesados y ultraprocesados con
  // altas cantidades de grasas, azúcares y/o sal: … embutidos y chacinados …, fiambres,
  // … aderezos tales como mayonesa, kétchup, mostaza, salsa golf, salsa de soja". Solo
  // los que el Manual de las GAPA (p. 18) también clasifica como ultraprocesados: la
  // manteca y las achuras de la misma lista no van, y las galletitas saladas tampoco.
  { pathology: 'Diabetes', foodGroup: 'Fiambres y embutidos', severity: 'moderate', source: SOURCES.diabetesProcessed },
  ...onFoods('Diabetes', ['Mayonesa', 'Kétchup', 'Mostaza', 'Salsa de soja'], 'moderate', SOURCES.diabetesProcessed),
  // "Golosinas" (pp. 245 y 251); las GAPA (Tabla 74) nombran los chocolates entre los
  // ultraprocesados. Que el chocolate del catálogo sea una golosina es V.
  ...onFoods('Diabetes', ['Chocolate'], 'moderate', SOURCES.diabetesChocolate),
  // Como grasa no saludable, no como ultraprocesado: "Para reducir la ingesta de grasas
  // saturadas evitar: … Margarinas y productos elaborados con grasas trans".
  ...onFoods('Diabetes', ['Margarina'], 'moderate', SOURCES.diabetesMargarine),

  // "No usar saborizantes en polvo o caldos deshidratados como condimentos".
  ...onFoods('Hipertensión', ['Caldo en cubo'], 'prohibited', SOURCES.hypertensionBroth),
  ...onFoods('Hipertensión', ['Sal fina'], 'moderate', SOURCES.hypertensionSalt),
  { pathology: 'Hipertensión', foodGroup: 'Fiambres y embutidos', severity: 'moderate', source: SOURCES.hypertensionColdCuts },
  // "Reducir el uso de sal y el consumo de alimentos con alto contenido de sodio"; el
  // Manual nombra la salsa de soja entre los aderezos a "limitar o evitar" (DA-42).
  ...onFoods('Hipertensión', ['Salsa de soja'], 'moderate', SOURCES.hypertensionSauces),
  // T55 (DA-51): los demás aderezos de la misma lista del Manual ("Aderezos: mayonesa,
  // salsa golf, mostaza, kétchup, salsa de soja", "limitar o evitar"). Que sean altos en
  // sodio es V, como la salsa de soja.
  ...onFoods('Hipertensión', ['Mayonesa', 'Mostaza', 'Kétchup'], 'moderate', SOURCES.hypertensionSauces),
  // "Verduras enlatadas y en conservas … aportan cantidades altas de sodio … Se
  // recomienda limitar su consumo … Ejemplo de conservas: pickles, morrones, aceitunas".
  // Deja de valer para ellas la premisa de DA-43 (envasados sin "exceso en sodio"). El
  // tomate en conserva y el pescado en lata siguen sin regla (DA-51).
  ...onFoods('Hipertensión', ['Aceitunas'], 'moderate', SOURCES.hypertensionOlives),
];

module.exports = { CLINICAL_RULES, SOURCES };
