// Piezas reutilizables del spec OpenAPI: se referencian desde los bloques
// @openapi de las rutas con $ref. Van como objeto JS y no como YAML suelto
// porque las comparten todas las rutas y así quedan requeribles y testeables.
//
// Los cuerpos de entrada se generan desde Zod en requestSchemas.js. Sus
// descripciones y ejemplos viven en requestAnnotations.json; las respuestas,
// los errores y los parámetros siguen definidos acá.

const { requestSchemas } = require('./requestSchemas');

const securitySchemes = {
  bearerAuth: {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description:
      'Token devuelto por `POST /auth/login`. Se manda como `Authorization: Bearer <token>` ' +
      'y expira a las 2 horas por defecto (`JWT_EXPIRES_IN`). Si la cuenta se desactiva o se restablece su contraseña, el ' +
      'token deja de servir en la siguiente request. Las rutas clínicas y de catálogo son de ' +
      'nutricionista y las de `/admin`, de administrador: con el otro rol responden 403.',
  },
};

// Campos de la respuesta de paciente. birthDate queda afuera porque se
// serializa como fecha-hora ISO; su entrada se genera desde Zod.
const sharedPatientFields = {
  firstName: { type: 'string', minLength: 1, example: 'Lucía' },
  lastName: { type: 'string', minLength: 1, example: 'Fernández' },
  phone: { type: 'string', nullable: true, maxLength: 50, example: '+54 342 555-0101' },
  email: { type: 'string', format: 'email', nullable: true, example: 'lucia.fernandez@example.com' },
  livesWith: { type: 'string', nullable: true, maxLength: 255, example: 'Pareja' },
  goal: { type: 'string', nullable: true, maxLength: 255, example: 'Bajar de peso' },
  referenceWeight: {
    type: 'number',
    nullable: true,
    exclusiveMinimum: 0,
    description: 'Peso de referencia subjetivo en kilogramos. Decimal(5,2) en la base.',
    example: 68.5,
  },
  guardianName: { type: 'string', nullable: true, maxLength: 255, example: 'María Gómez' },
  guardianRelationship: { type: 'string', nullable: true, maxLength: 255, example: 'Madre' },
  guardianContact: { type: 'string', nullable: true, maxLength: 255, example: '+54 342 555-0202' },
  attendsAccompanied: { type: 'boolean', nullable: true, example: true },
};

// Datos clínicos y contextuales (RF-04 a RF-14). Columnas de T14; el alta y la
// edición los aceptan desde T16, todos opcionales.
const nullableText = (example) => ({ type: 'string', nullable: true, maxLength: 2000, example });

const clinicalPatientFields = {
  medicalHistory: nullableText('Sin antecedentes relevantes.'),
  medication: nullableText(null),
  externalTreatment: nullableText(null),
  physicalActivity: nullableText('Camina 30 minutos, dos veces por semana'),
  smoking: nullableText('No fuma'),
  alcohol: nullableText('Ocasional, fines de semana'),
  mealSchedule: nullableText('Desayuno 7 h, almuerzo 13 h, cena 21 h'),
  sleepSchedule: nullableText('De 23 h a 6:30 h'),
  cooks: { type: 'boolean', nullable: true, example: true },
  likesCooking: { type: 'boolean', nullable: true, example: true },
  cookingTime: nullableText('30 minutos por día'),
  homeEquipment: nullableText('Horno, anafe y microondas'),
  usualShoppingPlace: nullableText('Supermercado y verdulería del barrio'),
  mealsOutsideHome: nullableText('Almuerzo de lunes a viernes'),
  outsideEquipment: nullableText('Heladera y microondas en la oficina'),
  occupation: nullableText('Administrativa'),
  workContext: nullableText('Oficina, de 8 a 16 h, horario regular'),
  intakePatterns: nullableText('Picoteo por la tarde'),
};

// Categorías en la respuesta de un alimento (T15).
const foodCategoriesField = {
  type: 'array',
  minItems: 1,
  uniqueItems: true,
  description: 'Categorías nutricionales (RF-25): una o más, sin repetir.',
  items: {
    type: 'string',
    enum: ['protein', 'carbohydrate', 'fiber', 'vegetable', 'healthy_fat', 'infusion', 'complementary'],
  },
  example: ['protein', 'healthy_fat'],
};

// Ítem del catálogo referenciado por una condición del paciente (T18).
function catalogRef(exampleName) {
  return {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', example: exampleName },
    },
  };
}

// Campos de la respuesta de una receta (T21).
const recipeInputProperties = {
  name: { type: 'string', minLength: 1, maxLength: 100, example: 'Ensalada de arroz y atún' },
  preparation: { type: 'string', nullable: true, maxLength: 5000, example: '1. Hervir el arroz.\n2. Mezclar con el atún.' },
  finalNote: { type: 'string', nullable: true, maxLength: 2000, example: 'Se conserva en heladera hasta el día siguiente.' },
  cookingMethod: { type: 'string', nullable: true, enum: ['oven', 'stovetop', 'microwave', 'no_cooking'] },
  timeMinutes: { type: 'integer', nullable: true, minimum: 1, maximum: 1440, example: 25 },
  purchasePlace: { type: 'string', nullable: true, maxLength: 200, example: 'Supermercado' },
  mealTypes: {
    type: 'array',
    minItems: 1,
    uniqueItems: true,
    description: 'Uno o más tipos de comida, sin repetir.',
    items: { type: 'string', enum: ['breakfast', 'lunch', 'afternoon_snack', 'dinner'] },
    example: ['lunch', 'dinner'],
  },
  ingredients: {
    type: 'array',
    minItems: 1,
    maxItems: 50,
    description:
      'Uno o más alimentos del catálogo, nunca texto libre, sin repetir un alimento. El orden es la ' +
      'posición en la lista. Un error en cualquier ingrediente se informa en `details.fields.ingredients`.',
    items: {
      type: 'object',
      required: ['foodId'],
      additionalProperties: false,
      properties: {
        foodId: {
          type: 'string',
          format: 'uuid',
          description: 'Alimento común o privado propio, vigente. Uno inexistente o privado de otro da 400.',
        },
        quantityDescription: { type: 'string', nullable: true, maxLength: 200, example: '1 taza cocida' },
      },
    },
  },
};

// Campos de la respuesta de una recomendación clínica (T22).
const recommendationInputProperties = {
  pathologyId: {
    type: 'string',
    format: 'uuid',
    description: 'Patología del catálogo. Una inexistente da 400 en `details.fields.pathologyId`.',
  },
  title: { type: 'string', minLength: 1, maxLength: 150, example: 'Ejemplo ficticio: recomendación de prueba' },
  text: { type: 'string', minLength: 1, maxLength: 5000, example: 'Texto de ejemplo ficticio.' },
};


// Plan alimentario (T37; RF-34, RF-36, RF-40, RF-43). Los textos tienen el mismo
// tope que la propuesta de la IA, así un borrador generado se puede volver a
// guardar tal cual.
const MEAL_TYPE_ENUM = ['breakfast', 'lunch', 'afternoon_snack', 'dinner'];

const planText = (description, example) => ({ type: 'string', nullable: true, maxLength: 10000, description, example });

const planTextProperties = {
  situationalDiagnosis: planText('Diagnóstico situacional.', 'Texto de ejemplo ficticio.'),
  introduction: planText('Introducción dirigida al paciente.', 'Texto de ejemplo ficticio.'),
  objectives: planText('Objetivos del plan.', 'Texto de ejemplo ficticio.'),
  generalRecommendations: planText('Recomendaciones generales.', 'Texto de ejemplo ficticio.'),
  contextualRecommendations: planText('Recomendaciones contextuales.', 'Texto de ejemplo ficticio.'),
  clinicalRecommendations: planText(
    'Recomendaciones clínicas. No las redacta la IA: el profesional copia las del catálogo (DA-16, DA-28). ' +
      'Un plan generado nace con `null`.',
    null,
  ),
  thematicRecommendations: planText('Recomendaciones temáticas.', 'Texto de ejemplo ficticio.'),
};

const schemas = {
  ...requestSchemas,
  Health: {
    type: 'object',
    properties: {
      status: { type: 'string', example: 'ok' },
      service: { type: 'string', example: 'nutria-backend' },
      timestamp: { type: 'string', format: 'date-time', example: '2026-09-17T14:03:11.204Z' },
    },
  },

  LoginResponse: {
    type: 'object',
    properties: {
      token: {
        type: 'string',
        description:
          'JWT firmado con HS256. El id de la cuenta viaja en el claim `sub`, su rol en `role` y ' +
          'la versión interna de revocación en `tokenVersion`.',
        example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
      },
      nutritionist: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'Camila Ríos' },
          email: { type: 'string', format: 'email', example: 'nutricionista@nutria.com' },
          role: {
            type: 'string',
            enum: ['nutritionist', 'admin'],
            description: 'El frontend lleva al administrador a `/admin` y al nutricionista a su inicio.',
          },
        },
      },
    },
  },

  NutritionistAccount: {
    type: 'object',
    description: 'Cuenta de nutricionista vista desde el panel del administrador. Nunca trae datos de pacientes.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', example: 'Lic. Ejemplo Ficticio' },
      email: { type: 'string', format: 'email', example: 'ejemplo@nutria.test' },
      active: { type: 'boolean', example: true, description: 'Con `false` la cuenta no inicia sesión.' },
      createdAt: { type: 'string', format: 'date-time', example: '2026-10-26T14:03:11.204Z' },
    },
  },

  Patient: {
    type: 'object',
    description:
      'Paciente tal como lo devuelve la API. `nutritionistId` no viaja: es siempre el del ' +
      'nutricionista autenticado.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      ...sharedPatientFields,
      ...clinicalPatientFields,
      birthDate: {
        type: 'string',
        format: 'date-time',
        nullable: true,
        description:
          'Columna `date` en la base, serializada a fecha-hora ISO en UTC. Ojo con la ' +
          'asimetría: entra como `AAAA-MM-DD` y sale con hora.',
        example: '1992-03-14T00:00:00.000Z',
      },
      age: {
        type: 'integer',
        nullable: true,
        description:
          'Edad calculada por el servidor a partir de `birthDate`. No es una columna: es ' +
          '`null` cuando no hay fecha de nacimiento cargada.',
        example: 34,
      },
      registrationComplete: { type: 'boolean', example: true },
      dataCompletedAt: {
        type: 'string',
        format: 'date-time',
        nullable: true,
        description: 'Momento en que el registro se marcó completo por primera vez.',
      },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },

  PatientDetail: {
    description: 'Paciente con los datos que solo se calculan en el detalle (`GET /patients/{id}`).',
    allOf: [
      { $ref: '#/components/schemas/Patient' },
      {
        type: 'object',
        properties: {
          missingClinicalData: {
            type: 'boolean',
            description:
              'Aviso de RF-45: `true` cuando el paciente no tiene registrada ninguna patología, ' +
              'alergia, intolerancia ni medicación. Rechazos y preferencias no cuentan. No bloquea ' +
              'nada: la ficha lo muestra como advertencia.',
            example: false,
          },
        },
      },
    ],
  },

  // Catálogos (T15). Grupos y patologías son comunes y de solo lectura; un
  // alimento es común o privado del nutricionista que lo cargó.
  FoodGroup: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', example: 'Aves' },
      description: { type: 'string', nullable: true, example: null },
      parentId: { type: 'string', format: 'uuid', nullable: true, description: '`null` en un grupo raíz.' },
    },
  },

  Food: {
    type: 'object',
    description:
      'Alimento común o privado del nutricionista autenticado. El dueño de un privado no viaja: ' +
      'el único privado que un nutricionista ve es suyo. En su lugar va `own`.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', example: 'Caballa' },
      active: { type: 'boolean', description: 'Vigente. El listado solo devuelve vigentes.', example: true },
      own: {
        type: 'boolean',
        description: '`true` si es privado del nutricionista autenticado; `false` si es común.',
      },
      foodGroupId: { type: 'string', format: 'uuid' },
      foodGroup: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'Pescados' },
          parentId: { type: 'string', format: 'uuid', nullable: true },
        },
      },
      categories: foodCategoriesField,
    },
  },

  Pathology: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', example: 'Celiaquía' },
      description: { type: 'string', nullable: true },
    },
  },

  // Panel del administrador (T25): el alimento con su dueño y quién lo cargó.
  AdminFood: {
    type: 'object',
    description:
      'Alimento visto desde el panel del administrador: común o privado de cualquier ' +
      'nutricionista, vigente o dado de baja. De las cuentas viajan solo el id y el nombre.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', example: 'Kéfir' },
      active: { type: 'boolean', example: true },
      foodGroupId: { type: 'string', format: 'uuid' },
      foodGroup: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'Leches y yogures' },
          parentId: { type: 'string', format: 'uuid', nullable: true },
        },
      },
      categories: foodCategoriesField,
      common: { type: 'boolean', description: '`true` si lo ven todos los nutricionistas.', example: false },
      owner: {
        allOf: [{ $ref: '#/components/schemas/AccountRef' }],
        nullable: true,
        description: 'Dueño de un privado; `null` en un común.',
      },
      createdBy: {
        allOf: [{ $ref: '#/components/schemas/AccountRef' }],
        nullable: true,
        description:
          'Nutricionista que lo cargó. Se conserva al pasarlo al común; `null` en los que ' +
          'cargaron el seed o el administrador.',
      },
      createdAt: { type: 'string', format: 'date-time', example: '2026-10-27T13:20:05.118Z' },
    },
  },

  AccountRef: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', example: 'Lic. Ejemplo Ficticio' },
    },
  },

  CatalogActivityEntry: {
    type: 'object',
    description: 'Un alimento que cargó un nutricionista. Nada de pacientes ni de planes.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string', example: 'Kéfir' },
      active: { type: 'boolean', example: true },
      common: {
        type: 'boolean',
        description: '`true` si el administrador ya lo pasó al catálogo común.',
        example: false,
      },
      createdBy: { $ref: '#/components/schemas/AccountRef' },
      createdAt: { type: 'string', format: 'date-time', example: '2026-10-27T13:20:05.118Z' },
    },
  },

  // Recetas (T21; RF-27). Básicas comunes (T30) y propias de cada nutricionista.
  Recipe: {
    type: 'object',
    description: 'Receta básica común o propia del nutricionista autenticado. El dueño no viaja: va `own`.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: recipeInputProperties.name,
      preparation: recipeInputProperties.preparation,
      finalNote: recipeInputProperties.finalNote,
      cookingMethod: recipeInputProperties.cookingMethod,
      timeMinutes: recipeInputProperties.timeMinutes,
      purchasePlace: recipeInputProperties.purchasePlace,
      origin: {
        type: 'string',
        enum: ['professional', 'ai_generated'],
        description: '`ai_generated` si se incorporó desde una propuesta de la IA para un plan (RF-39).',
      },
      availableInCatalog: { type: 'boolean', description: 'Disponible en el catálogo (baja lógica).' },
      own: {
        type: 'boolean',
        description: '`true` si es propia del nutricionista autenticado (la puede editar); `false` si es una receta básica común.',
      },
      mealTypes: recipeInputProperties.mealTypes,
      ingredients: {
        type: 'array',
        description: 'En el orden de la receta.',
        items: {
          type: 'object',
          properties: {
            order: { type: 'integer', minimum: 1, example: 1 },
            quantityDescription: { type: 'string', nullable: true, example: '1 taza cocida' },
            food: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                name: { type: 'string', example: 'Arroz blanco' },
                active: { type: 'boolean', description: 'false si el alimento se dio de baja después.' },
                foodGroupId: { type: 'string', format: 'uuid' },
              },
            },
          },
        },
      },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },

  // Receta propuesta por la IA para un borrador (T69; RF-39). Todavía no existe.
  RecipeProposal: {
    type: 'object',
    description:
      'Propuesta de receta, sin guardar. No está validada clínicamente: el profesional la revisa, la ' +
      'edita y la incorpora, o la descarta.',
    properties: {
      generationId: { type: 'string', format: 'uuid', description: 'Identifica la propuesta al incorporarla.' },
      recipe: {
        type: 'object',
        properties: {
          name: { type: 'string', example: 'Merluza al horno con zapallito' },
          preparation: { type: 'string', example: '1. Cortar el zapallito.\n2. Hornear todo 30 minutos.' },
          cookingMethod: { type: 'string', enum: ['oven', 'stovetop', 'microwave', 'no_cooking'] },
          timeMinutes: { type: 'integer', example: 40 },
          mealTypes: recipeInputProperties.mealTypes,
          ingredients: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                quantityDescription: { type: 'string', example: '1 filet' },
                food: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    name: { type: 'string', example: 'Merluza' },
                    active: { type: 'boolean', example: true },
                  },
                },
              },
            },
          },
        },
      },
      findings: { type: 'array', items: { $ref: '#/components/schemas/RecipeFinding' } },
    },
  },

  RecipeFinding: {
    type: 'object',
    description:
      'Hallazgo del motor de reglas sobre una receta sin guardar: un ingrediente comprendido en una ' +
      'condición del paciente o en una regla de sus patologías, o una comida para la que no se indica (R-06).',
    properties: {
      type: { type: 'string', enum: ['direct_condition', 'pathology_rule', 'meal_type_mismatch'] },
      severity: { type: 'string', enum: ['blocking', 'warning'] },
      message: { type: 'string', example: 'Receta Tarta, ingrediente Leche: alergia del paciente (Leche)' },
    },
  },

  // Recomendaciones clínicas (T22; RF-30). Comunes o privadas del nutricionista.
  ClinicalRecommendation: {
    type: 'object',
    description: 'Recomendación común o privada del nutricionista autenticado. El dueño no viaja.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      pathologyId: recommendationInputProperties.pathologyId,
      pathology: catalogRef('Celiaquía'),
      title: recommendationInputProperties.title,
      text: recommendationInputProperties.text,
      active: { type: 'boolean', description: 'Vigente (baja lógica).', example: true },
      own: {
        type: 'boolean',
        description: '`true` si es privada del nutricionista autenticado (la puede editar); `false` si es común.',
      },
    },
  },

  // Condiciones del paciente (T18; RF-04 patologías, RF-07).
  PatientCondition: {
    type: 'object',
    description: 'Condición registrada, con el nombre de lo que referencia. Solo uno de los tres destinos viene con valor.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      patientId: { type: 'string', format: 'uuid' },
      type: { type: 'string', enum: ['pathology', 'allergy', 'intolerance', 'rejection', 'preference'] },
      pathologyId: { type: 'string', format: 'uuid', nullable: true },
      pathology: { ...catalogRef('Celiaquía'), nullable: true },
      foodId: { type: 'string', format: 'uuid', nullable: true },
      food: { ...catalogRef('Leche'), nullable: true },
      foodGroupId: { type: 'string', format: 'uuid', nullable: true },
      foodGroup: { ...catalogRef('Lácteos'), nullable: true },
      registeredAt: { type: 'string', format: 'date-time', example: '2026-10-19T00:00:00.000Z' },
      observations: { type: 'string', nullable: true, example: null },
    },
  },

  // Consultas y hábitos pautados (T19; RF-13, RF-18, RF-22 registro).
  PrescribedHabit: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      description: { type: 'string', example: 'Caminar 30 minutos tres veces por semana' },
      compliance: {
        type: 'string',
        enum: ['pending', 'met', 'partial', 'not_met'],
        example: 'pending',
        description: 'Al registrarse es siempre `pending`. La evaluación llega en el Incremento 5.',
      },
    },
  },

  Consultation: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      patientId: { type: 'string', format: 'uuid' },
      date: { type: 'string', format: 'date-time', example: '2026-10-19T00:00:00.000Z' },
      type: { type: 'string', enum: ['first', 'follow_up'] },
      motivation: { type: 'string', nullable: true, example: 'Sentirse con más energía' },
      decisionOrigin: { type: 'string', nullable: true, example: 'Propia' },
      perceivedObstacle: { type: 'string', nullable: true, example: null },
      mainHabit: { type: 'string', nullable: true, example: 'Picoteo por la tarde' },
      observations: { type: 'string', nullable: true, example: null },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
      habits: { type: 'array', items: { $ref: '#/components/schemas/PrescribedHabit' } },
    },
  },

  // Mediciones y laboratorio (T20; RF-11, RF-12).
  Measurement: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      patientId: { type: 'string', format: 'uuid' },
      consultationId: { type: 'string', format: 'uuid', nullable: true },
      type: { type: 'string', example: 'weight' },
      detail: { type: 'string', nullable: true, example: null },
      value: { type: 'number', example: 68.4 },
      unit: { type: 'string', nullable: true, example: 'kg' },
      date: { type: 'string', format: 'date-time', example: '2026-10-19T00:00:00.000Z' },
      bmi: {
        type: 'number',
        nullable: true,
        example: 25.1,
        description:
          'IMC (RF-11), calculado y no guardado, con un decimal. Solo en un `weight`, con la talla más ' +
          'reciente de fecha igual o anterior a la del peso; sin esa talla, o en otro tipo, `null`. No ' +
          'se clasifica.',
      },
    },
  },

  PlanSummary: {
    type: 'object',
    description: 'Plan en el historial del paciente, de la versión más nueva a la más antigua.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      patientId: { type: 'string', format: 'uuid' },
      status: { $ref: '#/components/schemas/PlanStatus' },
      version: { $ref: '#/components/schemas/PlanVersion' },
      approvedAt: { type: 'string', format: 'date-time', nullable: true },
      previousPlan: { $ref: '#/components/schemas/PreviousPlan' },
      current: {
        type: 'boolean',
        description: 'Plan vigente: el último aprobado del paciente. A lo sumo uno lo es.',
      },
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
    },
  },

  PlanStatus: {
    type: 'string',
    enum: ['draft', 'approved'],
    description:
      '`draft`: borrador, editable y validado en cada guardado. `approved`: aprobado, inmutable (RF-42, ' +
      'RF-48). No hay estado de revisión ni de entregado.',
  },

  PlanVersion: {
    type: 'integer',
    minimum: 1,
    example: 3,
    description:
      'Número del plan entre los del paciente, desde 1, en el orden en que se crearon (generados o ' +
      'copiados). Los planes no se borran, así que la numeración no tiene huecos.',
  },

  PreviousPlan: {
    type: 'object',
    nullable: true,
    description: 'El plan aprobado del que se copió este (RF-42), o `null` si salió de una generación.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      version: { $ref: '#/components/schemas/PlanVersion' },
    },
  },

  Finding: {
    type: 'object',
    description:
      'Hallazgo del motor de reglas (RF-43, RF-44). Se recalculan en cada guardado y al abrir el ' +
      'borrador (RF-46): no se marcan como resueltos, dejan de existir cuando se corrige lo que los produjo. ' +
      'Los de ítem traen `optionItemId`; `composition` e `identical_option`, `optionId`; `few_options`, `mealId`. ' +
      '`meal_type_mismatch` advierte una receta en una comida que no está entre sus tipos de comida (R-06); ' +
      '`repeated_recipe`, una receta que ya está en otra opción (R-07); `identical_option`, una opción con los ' +
      'mismos ítems que otra (R-08); `few_options`, una comida con menos de 3 opciones (R-09).',
    properties: {
      id: { type: 'string', format: 'uuid' },
      planId: { type: 'string', format: 'uuid' },
      mealId: { type: 'string', format: 'uuid', nullable: true },
      optionId: { type: 'string', format: 'uuid', nullable: true },
      optionItemId: { type: 'string', format: 'uuid', nullable: true },
      type: {
        type: 'string',
        enum: [
          'direct_condition',
          'pathology_rule',
          'composition',
          'unrecognized_item',
          'meal_type_mismatch',
          'repeated_recipe',
          'identical_option',
          'few_options',
        ],
      },
      severity: { type: 'string', enum: ['blocking', 'warning'] },
      clinicalRuleId: { type: 'string', format: 'uuid', nullable: true },
      patientConditionId: { type: 'string', format: 'uuid', nullable: true },
      message: { type: 'string', example: 'Opción 1 del almuerzo: falta verdura' },
      detectedAt: { type: 'string', format: 'date-time' },
    },
  },

  Plan: {
    type: 'object',
    description:
      'Plan alimentario del paciente, por tipo de comida con opciones intercambiables (RF-34), sin ' +
      'cantidades (RF-35). El dueño no viaja.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      patientId: { type: 'string', format: 'uuid' },
      status: { $ref: '#/components/schemas/PlanStatus' },
      version: { $ref: '#/components/schemas/PlanVersion' },
      previousPlanId: { type: 'string', format: 'uuid', nullable: true },
      previousPlan: { $ref: '#/components/schemas/PreviousPlan' },
      approvedAt: {
        type: 'string',
        format: 'date-time',
        nullable: true,
        description: 'Fecha de aprobación (RF-53). Presente si y solo si el plan está aprobado.',
      },
      missingDataConfirmedAt: {
        type: 'string',
        format: 'date-time',
        nullable: true,
        description:
          'Si se aprobó confirmando que el paciente no tiene patologías, alergias, intolerancias ni ' +
          'medicación registradas (RF-45), la fecha de esa confirmación.',
      },
      firstExportedAt: {
        type: 'string',
        format: 'date-time',
        nullable: true,
        description: 'Fecha de la primera exportación del plan aprobado (RF-53).',
      },
      ...planTextProperties,
      createdAt: { type: 'string', format: 'date-time' },
      updatedAt: { type: 'string', format: 'date-time' },
      meals: {
        type: 'array',
        description: 'En el orden de las comidas (desayuno a cena).',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            planId: { type: 'string', format: 'uuid' },
            mealType: { type: 'string', enum: MEAL_TYPE_ENUM },
            instructions: { type: 'string', nullable: true },
            options: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', format: 'uuid' },
                  planMealId: { type: 'string', format: 'uuid' },
                  order: { type: 'integer', minimum: 1 },
                  description: { type: 'string', nullable: true },
                  items: {
                    type: 'array',
                    items: {
                      type: 'object',
                      description:
                        'Ítem con la referencia de su tipo y la copia del catálogo tomada al guardar (DA-16): ' +
                        '`foodName` y `foodCategories` en un alimento, `foodGroupName` en un grupo. Las ' +
                        'referencias y copias que no corresponden al tipo vienen en `null` (o `[]`).',
                      properties: {
                        id: { type: 'string', format: 'uuid' },
                        optionId: { type: 'string', format: 'uuid' },
                        order: { type: 'integer', minimum: 1 },
                        type: { type: 'string', enum: ['food', 'food_group', 'recipe', 'unrecognized'] },
                        foodId: { type: 'string', format: 'uuid', nullable: true },
                        foodName: { type: 'string', nullable: true, example: 'Pollo' },
                        foodCategories: {
                          type: 'array',
                          items: {
                            type: 'string',
                            enum: ['protein', 'carbohydrate', 'fiber', 'vegetable', 'healthy_fat', 'infusion', 'complementary'],
                          },
                        },
                        foodGroupId: { type: 'string', format: 'uuid', nullable: true },
                        foodGroupName: { type: 'string', nullable: true },
                        recipeId: { type: 'string', format: 'uuid', nullable: true },
                        recipe: {
                          type: 'object',
                          nullable: true,
                          description:
                            'Solo en un ítem `recipe`: la receta vigente (no se copia). `availableInCatalog` ' +
                            'es `false` si se dio de baja después de agregarla.',
                          properties: {
                            id: { type: 'string', format: 'uuid' },
                            name: { type: 'string', example: 'Tarta de verduras' },
                            availableInCatalog: { type: 'boolean' },
                            updatedAt: { type: 'string', format: 'date-time' },
                          },
                        },
                        originalText: { type: 'string', nullable: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      findings: {
        type: 'array',
        description:
          'En el orden del plan: por comida, opción e ítem; dentro de un ítem, el no reconocido primero; ' +
          'la composición al final de su opción. En un plan aprobado, los del momento de la aprobación.',
        items: { $ref: '#/components/schemas/Finding' },
      },
      citations: {
        type: 'array',
        description:
          'Citas vigentes de los textos del plan (T50, DA-55), en el orden de la respuesta de la IA. El texto ' +
          'citado se arma con las oraciones que recuperó el servicio de IA. Se conservan aunque se edite el ' +
          'texto; una cita quitada (al no mandarla en `citationIds` del PUT) queda en la trazabilidad y no viaja.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            field: {
              type: 'string',
              enum: ['situationalDiagnosis', 'contextualRecommendations'],
              description: 'El texto del plan al que corresponde la cita.',
            },
            title: { type: 'string', example: 'Guías alimentarias ficticias' },
            organization: { type: 'string', example: 'Organismo ficticio' },
            year: { type: 'integer', example: 2020 },
            page: { type: 'integer', example: 12, description: 'Página del PDF de la obra.' },
            sentences: { type: 'array', items: { type: 'string' }, description: 'Las oraciones citadas.' },
          },
        },
      },
      generation: {
        type: 'object',
        nullable: true,
        description:
          'Resumen de la generación que originó el plan (RF-41), o `null`. El contexto enviado, la ' +
          'respuesta cruda y la recuperación del corpus quedan en la trazabilidad y no viajan.',
        properties: {
          provider: { type: 'string', example: 'fake' },
          model: { type: 'string', example: 'fake-deterministic' },
          templateVersion: { type: 'string', example: 'plan_proposal_v4' },
          validationResult: {
            type: 'string',
            enum: ['no_findings', 'warnings', 'blocking'],
            description: 'Resultado de validar la propuesta tal como llegó, antes de cualquier edición.',
          },
          retrievalStatus: {
            type: 'string',
            nullable: true,
            enum: ['ok', 'empty', 'disabled', 'unavailable'],
            description:
              'Cómo terminó la recuperación del corpus (DA-55): `unavailable` si falló y la propuesta se ' +
              'generó sin bibliografía, `empty` si no hubo fragmentos que aplicaran. `null` en un plan ' +
              'generado antes de T50.',
          },
          generatedAt: { type: 'string', format: 'date-time' },
        },
      },
    },
  },

  PlanModificationItem: {
    type: 'object',
    description: 'Un ítem en el detalle de las modificaciones, con el nombre que tenía en el plan.',
    properties: {
      type: { type: 'string', enum: ['food', 'food_group', 'recipe', 'unrecognized'] },
      name: { type: 'string', nullable: true, example: 'Manzana' },
    },
  },

  PlanFindingCounts: {
    type: 'object',
    description: 'Conteo de hallazgos por severidad y por tipo.',
    properties: {
      blocking: { type: 'integer', example: 0 },
      warning: { type: 'integer', example: 1 },
      byType: {
        type: 'object',
        additionalProperties: { type: 'integer' },
        example: { composition: 1 },
      },
    },
  },

  PlanTrace: {
    type: 'object',
    description:
      'Trazabilidad del plan (RF-41, RNF-11). No es parte del plan: el editor no la usa. Datos ficticios en ' +
      'los ejemplos (RNF-08).',
    properties: {
      planId: { type: 'string', format: 'uuid' },
      status: { $ref: '#/components/schemas/PlanStatus' },
      generation: {
        type: 'object',
        nullable: true,
        description: 'La generación asistida que produjo el plan, o `null` si el plan se copió de otro (RF-42).',
        properties: {
          id: { type: 'string', format: 'uuid' },
          provider: { type: 'string', example: 'fake' },
          model: { type: 'string', example: 'fake-deterministic' },
          templateVersion: { type: 'string', example: 'plan_proposal_v13' },
          contextSent: {
            type: 'object',
            description: 'El contexto anonimizado que se envió al servicio de IA, sin datos identificatorios (RNF-07).',
          },
          rawResponse: { type: 'string', nullable: true, description: 'La respuesta cruda del proveedor.' },
          durationMs: { type: 'integer', example: 9200 },
          inputTokens: { type: 'integer', nullable: true },
          outputTokens: { type: 'integer', nullable: true },
          reasoningTokens: { type: 'integer', nullable: true },
          result: { type: 'string', enum: ['success'] },
          validationResult: {
            type: 'string',
            enum: ['no_findings', 'warnings', 'blocking'],
            description: 'Resultado de validar la propuesta tal como llegó, antes de cualquier edición.',
          },
          retrievalStatus: { type: 'string', nullable: true, enum: ['ok', 'empty', 'disabled', 'unavailable'] },
          retrieval: {
            type: 'object',
            nullable: true,
            description: 'Lo que el servicio de IA recuperó del corpus y envió en el prompt (DA-55).',
          },
          proposal: {
            type: 'object',
            nullable: true,
            description:
              'La propuesta tal como se creó el borrador: los siete textos, las comidas con sus opciones e ' +
              'ítems, y el conteo de los hallazgos iniciales. Es la línea base de `modification` (DA-62). ' +
              '`null` en un plan generado antes de T72.',
          },
          generatedAt: { type: 'string', format: 'date-time' },
        },
      },
      modification: {
        type: 'object',
        nullable: true,
        description:
          'Lo que cambió el profesional antes de aprobar (RF-41, DA-62), registrado en la aprobación. `null` ' +
          'mientras el plan es un borrador. Cada ítem de la línea base se conservó, se quitó o se reemplazó ' +
          '(un quitado y un agregado en la misma opción); los ítems se comparan por lo que referencian.',
        properties: {
          baseline: {
            type: 'string',
            enum: ['ai_generation', 'previous_plan', 'unavailable'],
            description:
              'Contra qué se comparó: la propuesta de la generación, el plan de origen de una copia (RF-42), o ' +
              'nada (`unavailable`, un plan generado antes de T72: los conteos y el detalle son `null`).',
          },
          aiGenerationId: { type: 'string', format: 'uuid', nullable: true },
          baselineItemCount: { type: 'integer', nullable: true, example: 32 },
          keptItemCount: { type: 'integer', nullable: true, example: 28 },
          addedItemCount: { type: 'integer', nullable: true, example: 1 },
          removedItemCount: { type: 'integer', nullable: true, example: 1 },
          replacedItemCount: { type: 'integer', nullable: true, example: 3 },
          modifiedItemRatio: {
            type: 'number',
            nullable: true,
            example: 0.125,
            description:
              'Proporción de ítems de la línea base que no llegaron igual a la aprobación: (quitados + ' +
              'reemplazados) / línea base. Los agregados se cuentan aparte.',
          },
          editedTextFields: {
            type: 'array',
            items: { type: 'string' },
            example: ['introduction'],
            description: 'Los textos del plan que cambiaron (sin contar espacios en los extremos).',
          },
          removedCitationCount: { type: 'integer', example: 0, description: 'Citas que el profesional quitó (T50).' },
          findings: {
            type: 'object',
            description: 'Hallazgos de la línea base (`null` sin línea base) y de la aprobación.',
            properties: {
              baseline: { allOf: [{ $ref: '#/components/schemas/PlanFindingCounts' }], nullable: true },
              approved: { $ref: '#/components/schemas/PlanFindingCounts' },
            },
          },
          summary: {
            type: 'object',
            nullable: true,
            description: 'Detalle por comida, solo de las comidas con algún cambio.',
            properties: {
              meals: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    mealType: { type: 'string', enum: MEAL_TYPE_ENUM },
                    status: { type: 'string', enum: ['kept', 'added', 'removed'] },
                    instructionsEdited: { type: 'boolean' },
                    optionsAdded: { type: 'integer' },
                    optionsRemoved: { type: 'integer' },
                    optionDescriptionsEdited: { type: 'integer' },
                    added: { type: 'array', items: { $ref: '#/components/schemas/PlanModificationItem' } },
                    removed: { type: 'array', items: { $ref: '#/components/schemas/PlanModificationItem' } },
                    replaced: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          from: { $ref: '#/components/schemas/PlanModificationItem' },
                          to: { $ref: '#/components/schemas/PlanModificationItem' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          recordedAt: { type: 'string', format: 'date-time' },
        },
      },
    },
  },

  IaHealth: {
    type: 'object',
    properties: {
      status: { type: 'string', example: 'ok' },
      service: { type: 'string', example: 'nutria-backend' },
      ia: {
        type: 'object',
        description: 'Lo que respondió el `/health` del servicio de IA, más la latencia medida por el backend.',
        properties: {
          status: { type: 'string', example: 'ok' },
          service: { type: 'string', example: 'nutria-ia' },
          provider: {
            type: 'string',
            nullable: true,
            example: 'openai',
            description:
              'Proveedor configurado en el servicio de IA (`AI_PROVIDER`). `fake` es el simulado: el smoke ' +
              'test del CD falla con ese valor o con `null` (versión de la IA que no lo informa).',
          },
          model: { type: 'string', nullable: true, example: 'gpt-6-luna', description: 'Modelo configurado (`AI_MODEL`).' },
          rag: {
            type: 'object',
            nullable: true,
            description:
              'Estado del RAG del servicio de IA (T49): si está habilitado, la base del corpus, el modelo de ' +
              'embeddings, la versión del corpus y la cantidad de fragmentos. `null` si la versión de la IA no lo ' +
              'informa. La IA responde aunque el RAG no esté disponible: genera sin bibliografía.',
            properties: {
              enabled: { type: 'boolean', example: true },
              database: { type: 'string', enum: ['ok', 'unavailable'], example: 'ok' },
              model: { type: 'string', enum: ['ok', 'unavailable'], example: 'ok' },
              corpus_version: { type: 'string', nullable: true, example: 'corpus-v2' },
              fragments: { type: 'integer', nullable: true, example: 1597 },
            },
          },
          latencyMs: { type: 'integer', example: 12 },
        },
      },
      timestamp: { type: 'string', format: 'date-time', example: '2026-09-23T14:03:11.204Z' },
    },
  },

  Error: {
    type: 'object',
    required: ['error'],
    description:
      'Formato uniforme de toda respuesta de error de la API, incluida una ruta inexistente. ' +
      '`message` es un texto en castellano pensado para mostrarse al usuario; `code` es estable ' +
      'y es lo que conviene usar para decidir qué hacer. Una respuesta de error nunca incluye ' +
      'el stack ni el mensaje interno de un error inesperado.',
    properties: {
      error: {
        type: 'object',
        required: ['code', 'message'],
        properties: {
          code: {
            type: 'string',
            description:
              '`VALIDATION_ERROR`, `INVALID_JSON`, `BAD_REQUEST` (400); `UNAUTHORIZED` (401); ' +
              '`FORBIDDEN` (403); `NOT_FOUND` (404); `CONFLICT`, `PLAN_APPROVED`, `PLAN_NOT_APPROVED`, ' +
              '`PLAN_HAS_BLOCKING_FINDINGS`, `PLAN_CHANGED`, `RECIPE_HAS_BLOCKING_FINDINGS`, ' +
              '`RECIPE_PROPOSAL_ALREADY_USED` (409); `PAYLOAD_TOO_LARGE` (413); ' +
              '`TOO_MANY_REQUESTS`, `GENERATION_RATE_LIMITED` (429); `INTERNAL_ERROR` ' +
              '(500); `BAD_GATEWAY` (502); `IA_UNAVAILABLE`, `SERVICE_UNAVAILABLE` (503).',
            example: 'UNAUTHORIZED',
          },
          message: { type: 'string', example: 'Credenciales inválidas' },
          details: {
            type: 'object',
            description:
              'Opcional. En errores de validación (y en un 409 por valor duplicado) trae `fields`; ' +
              'en `IA_UNAVAILABLE` trae `reason`; en `GENERATION_RATE_LIMITED` trae `retryAfterSeconds`; ' +
              'en `PLAN_HAS_BLOCKING_FINDINGS` trae `blockingCount`; en `RECIPE_HAS_BLOCKING_FINDINGS` ' +
              'trae `findings`.',
            properties: {
              fields: {
                type: 'object',
                additionalProperties: { type: 'string' },
                description: 'Mapa de nombre de campo a su mensaje de error, para mostrarlo junto al input.',
              },
              reason: {
                type: 'string',
                enum: [
                  'timeout',
                  'unreachable',
                  'bad_status',
                  'bad_body',
                  'provider_timeout',
                  'provider_error',
                  'invalid_output',
                ],
                description:
                  'Por qué no se pudo usar el servicio de IA. Los tres últimos solo en la generación del plan.',
              },
              retryAfterSeconds: {
                type: 'integer',
                description: 'Segundos que faltan para que el nutricionista pueda volver a generar.',
              },
              blockingCount: {
                type: 'integer',
                description: 'Cantidad de hallazgos bloqueantes que impiden aprobar el plan.',
              },
            },
          },
        },
      },
    },
  },
};

function errorExample(code, message, details) {
  return { error: details ? { code, message, details } : { code, message } };
}

// 404 de un ítem de catálogo: inexistente, con un id que no es UUID o, en un
// alimento, privado de otro nutricionista.
function notFoundResponse(message) {
  return {
    description: `${message}: no existe un ítem visible con ese id, o el id no es un UUID.`,
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('NOT_FOUND', message),
      },
    },
  };
}

const PRIVATE_NAME_CONFLICT_MESSAGE =
  'Otro nutricionista tiene un alimento privado vigente con ese nombre: renombralo o dalo de baja';

// 403 por rol: lo responde requireRole antes de llegar al controlador.
const forbiddenRoleExample = errorExample('FORBIDDEN', 'No tenés permiso para acceder a este recurso');

const responses = {
  ForbiddenRole: {
    description:
      'La cuenta del token no tiene el rol de la ruta: un administrador en una ruta clínica o ' +
      'de catálogo, o un nutricionista en `/admin`.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: forbiddenRoleExample,
      },
    },
  },

  ForbiddenAccountChange: {
    description:
      'La cuenta del token no es de administrador, o el administrador intenta desactivar su ' +
      'propia cuenta.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          rol: { summary: 'El token no es de un administrador', value: forbiddenRoleExample },
          propia: {
            summary: 'El administrador intenta desactivarse a sí mismo',
            value: errorExample('FORBIDDEN', 'No podés desactivar tu propia cuenta'),
          },
        },
      },
    },
  },

  TooManyLoginAttempts: {
    description:
      'Se superó el límite de intentos de login fallidos desde la misma IP (10 cada 15 minutos ' +
      'por defecto). Los exitosos no cuentan. El header `RateLimit` indica cuándo se libera.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample(
          'TOO_MANY_REQUESTS',
          'Demasiados intentos de inicio de sesión. Probá de nuevo en unos minutos.',
        ),
      },
    },
  },

  GenerationRateLimited: {
    description:
      'El nutricionista superó su límite de generaciones con IA del período (20 por hora por ' +
      'defecto). No se llamó a la IA ni se creó nada. `details.retryAfterSeconds` indica cuándo ' +
      'puede volver a generar.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample(
          'GENERATION_RATE_LIMITED',
          'Alcanzaste el límite de generaciones de planes. Probá de nuevo más tarde.',
          { retryAfterSeconds: 1800 },
        ),
      },
    },
  },

  DuplicateAccountEmail: {
    description: 'Ya existe una cuenta (de nutricionista o de administrador) con ese email.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('CONFLICT', 'Ya existe una cuenta con ese email', {
          fields: { email: 'Ya existe una cuenta con ese email' },
        }),
      },
    },
  },

  NutritionistAccountNotFound: {
    description:
      'No hay una cuenta de nutricionista con ese id: no existe, es de un administrador o el id ' +
      'no es un UUID.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('NOT_FOUND', 'Cuenta no encontrada'),
      },
    },
  },

  UnauthorizedError: {
    description: 'Falta el token, está mal formado, es inválido, expiró o la cuenta está desactivada.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          sinToken: {
            summary: 'Sin header Authorization o con un esquema distinto de Bearer',
            value: errorExample('UNAUTHORIZED', 'No autenticado'),
          },
          tokenInvalido: {
            summary: 'El token no verifica contra JWT_SECRET, ya expiró o la cuenta está desactivada',
            value: errorExample('UNAUTHORIZED', 'Token inválido o expirado'),
          },
        },
      },
    },
  },

  ValidationError: {
    description:
      'La request no cumple el schema (body o parámetros de query), o el body no es JSON válido. ' +
      'Un campo o un parámetro de query desconocido también da 400. Un parámetro de ruta inválido ' +
      'da 404, no 400.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          campos: {
            summary: 'Campos inválidos',
            value: errorExample('VALIDATION_ERROR', 'El nombre es obligatorio', {
              fields: {
                firstName: 'El nombre es obligatorio',
                guardianName: 'Dato del adulto responsable obligatorio: el paciente es menor de edad',
              },
            }),
          },
          jsonInvalido: {
            summary: 'El body no se puede parsear como JSON',
            value: errorExample('INVALID_JSON', 'El cuerpo de la solicitud no es JSON válido'),
          },
          campoNoAdmitido: {
            summary: 'Un campo que el schema no admite, como nutritionistId',
            value: errorExample('VALIDATION_ERROR', 'Campo no admitido: "nutritionistId"'),
          },
        },
      },
    },
  },

  UnknownQueryParam: {
    description: 'La ruta no recibe parámetros de query: mandar uno da 400.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('VALIDATION_ERROR', 'Campo no admitido: "page"'),
      },
    },
  },

  PatientNotFound: {
    description:
      'No hay un paciente con ese id para el nutricionista autenticado. Es la misma respuesta ' +
      'para un id inexistente, un id de otro nutricionista y un id que no es un UUID: la API no ' +
      'permite distinguir los tres casos.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('NOT_FOUND', 'Paciente no encontrado'),
      },
    },
  },

  ConflictError: {
    description:
      'Ya existe un alimento con ese nombre entre los comunes o los propios, sin distinguir ' +
      'mayúsculas ni tildes.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('CONFLICT', 'Ya existe un alimento con ese nombre', {
          fields: { name: 'Ya existe un alimento con ese nombre' },
        }),
      },
    },
  },

  AdminFoodConflict: {
    description:
      'El nombre choca, sin distinguir mayúsculas ni tildes. Un privado no repite un común ni otro privado ' +
      'del mismo nutricionista. Un común (alta, edición o un privado que pasa al común) no repite ' +
      'otro común ni un privado vigente de otro nutricionista. También responde 409 pasar al ' +
      'común un alimento que ya es común.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          nombre: {
            summary: 'Ya hay un común, o un privado del mismo dueño, con ese nombre',
            value: errorExample('CONFLICT', 'Ya existe un alimento con ese nombre', {
              fields: { name: 'Ya existe un alimento con ese nombre' },
            }),
          },
          privadoDeOtro: {
            summary: 'Otro nutricionista tiene un privado vigente con ese nombre',
            value: errorExample('CONFLICT', PRIVATE_NAME_CONFLICT_MESSAGE, {
              fields: { name: PRIVATE_NAME_CONFLICT_MESSAGE },
            }),
          },
          yaComun: {
            summary: 'El alimento ya es común',
            value: errorExample('CONFLICT', 'El alimento ya es común'),
          },
        },
      },
    },
  },

  FoodGroupConflict: {
    description: 'Ya existe un grupo con ese nombre, sin distinguir mayúsculas.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('CONFLICT', 'Ya existe un grupo con ese nombre', {
          fields: { name: 'Ya existe un grupo con ese nombre' },
        }),
      },
    },
  },

  PathologyConflict: {
    description: 'Ya existe una patología con ese nombre, sin distinguir mayúsculas.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('CONFLICT', 'Ya existe una patología con ese nombre', {
          fields: { name: 'Ya existe una patología con ese nombre' },
        }),
      },
    },
  },

  FoodGroupNotFound: notFoundResponse('Grupo de alimentos no encontrado'),
  FoodNotFound: notFoundResponse('Alimento no encontrado'),
  PathologyNotFound: notFoundResponse('Patología no encontrada'),
  RecipeNotFound: notFoundResponse('Receta no encontrada'),
  RecommendationNotFound: notFoundResponse('Recomendación no encontrada'),

  CommonRecommendationReadOnly: {
    description:
      'La recomendación es común: ningún nutricionista la edita ni la da de baja. También ' +
      'responde 403 un token de administrador.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          comun: {
            summary: 'La recomendación es común',
            value: errorExample('FORBIDDEN', 'Las recomendaciones comunes son de solo lectura'),
          },
          rol: { summary: 'El token no es de un nutricionista', value: forbiddenRoleExample },
        },
      },
    },
  },

  CommonRecipeReadOnly: {
    description:
      'La receta es una básica común: ningún nutricionista la edita ni la da de baja. También ' +
      'responde 403 un token de administrador.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          comun: {
            summary: 'La receta es común',
            value: errorExample('FORBIDDEN', 'Las recetas comunes son de solo lectura'),
          },
          rol: { summary: 'El token no es de un nutricionista', value: forbiddenRoleExample },
        },
      },
    },
  },

  PatientConditionNotFound: {
    description:
      'El paciente o la condición no existen para el nutricionista autenticado: inexistentes, de ' +
      'otro nutricionista, una condición de otro paciente o un id que no es UUID. La API no ' +
      'distingue los casos.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          condicion: { summary: 'Condición', value: errorExample('NOT_FOUND', 'Condición no encontrada') },
          paciente: { summary: 'Paciente', value: errorExample('NOT_FOUND', 'Paciente no encontrado') },
        },
      },
    },
  },

  PatientConditionConflict: {
    description:
      'El paciente ya tiene una condición del mismo tipo con el mismo alimento, grupo o patología. ' +
      'El campo del destino viene en `details.fields`.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('CONFLICT', 'El paciente ya tiene registrada esta condición', {
          fields: { foodId: 'El paciente ya tiene registrada esta condición' },
        }),
      },
    },
  },

  ConsultationNotFound: {
    description:
      'El paciente o la consulta no existen para el nutricionista autenticado: inexistentes, de ' +
      'otro nutricionista, una consulta de otro paciente o un id que no es UUID. La API no ' +
      'distingue los casos.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          consulta: { summary: 'Consulta', value: errorExample('NOT_FOUND', 'Consulta no encontrada') },
          paciente: { summary: 'Paciente', value: errorExample('NOT_FOUND', 'Paciente no encontrado') },
        },
      },
    },
  },

  MeasurementNotFound: {
    description:
      'El paciente o la medición no existen para el nutricionista autenticado: inexistentes, de ' +
      'otro nutricionista, una medición de otro paciente o un id que no es UUID. La API no ' +
      'distingue los casos.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          medicion: { summary: 'Medición', value: errorExample('NOT_FOUND', 'Medición no encontrada') },
          paciente: { summary: 'Paciente', value: errorExample('NOT_FOUND', 'Paciente no encontrado') },
        },
      },
    },
  },

  InternalError: {
    description:
      'Error inesperado del servidor. El mensaje es siempre el mismo: el detalle queda en el log ' +
      'del backend y nunca viaja en la respuesta.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('INTERNAL_ERROR', 'Error interno del servidor'),
      },
    },
  },

  IaUnavailable: {
    description: 'El servicio de IA está caído, no respondió a tiempo o respondió con error.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('IA_UNAVAILABLE', 'El servicio de IA no está disponible', { reason: 'timeout' }),
      },
    },
  },

  PlanGenerationUnavailable: {
    description:
      'La generación no se pudo completar y no se creó ningún plan (RNF-02). Es recuperable: se puede ' +
      'reintentar. `reason`: `unreachable` (servicio caído), `timeout` (no respondió dentro de ' +
      '`IA_GENERATION_TIMEOUT_MS`), `provider_timeout` y `provider_error` (falla del proveedor de IA), ' +
      '`invalid_output` (la propuesta no respeta el contrato), `bad_status` / `bad_body` (respuesta ' +
      'inesperada del servicio).',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('IA_UNAVAILABLE', 'El servicio de IA no está disponible', { reason: 'provider_timeout' }),
      },
    },
  },

  RecipeGenerationUnavailable: {
    description:
      'La receta no se pudo generar y no se creó nada. Es recuperable: se puede reintentar. `reason`: los ' +
      'mismos valores que en la generación de un plan.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('IA_UNAVAILABLE', 'El servicio de IA no está disponible', { reason: 'provider_timeout' }),
      },
    },
  },

  PlanOrRecipeProposalNotFound: {
    description:
      'El paciente, el plan o la propuesta no existen para el nutricionista autenticado. Una propuesta de ' +
      'otro plan cuenta como inexistente.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample('NOT_FOUND', 'La propuesta de receta no existe'),
      },
    },
  },

  GeneratedRecipeConflict: {
    description:
      'No se guardó ninguna receta. `RECIPE_HAS_BLOCKING_FINDINGS`: la receta editada tiene un ingrediente ' +
      'que el paciente no puede consumir. `RECIPE_PROPOSAL_ALREADY_USED`: la propuesta ya se incorporó. ' +
      '`PLAN_APPROVED`: el plan está aprobado (RF-42).',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          bloqueos: {
            summary: 'Con bloqueos',
            value: errorExample(
              'RECIPE_HAS_BLOCKING_FINDINGS',
              'La receta tiene ingredientes que el paciente no puede consumir. Cambialos para incorporarla.',
              {
                findings: [
                  {
                    type: 'direct_condition',
                    severity: 'blocking',
                    message: 'Receta Tarta, ingrediente Leche: alergia del paciente (Leche)',
                  },
                ],
              },
            ),
          },
          usada: {
            summary: 'Ya incorporada',
            value: errorExample('RECIPE_PROPOSAL_ALREADY_USED', 'Esta propuesta ya se incorporó como receta.'),
          },
          aprobado: {
            summary: 'Plan aprobado',
            value: errorExample(
              'PLAN_APPROVED',
              'El plan está aprobado y no se puede modificar. Creá un plan nuevo a partir de este.',
            ),
          },
        },
      },
    },
  },

  GenerationCatalogTooLarge: {
    description:
      'El catálogo permitido para el paciente supera un tope del contrato del servicio de IA (DA-40): ' +
      'no se llama a la IA ni se crea ningún plan. `kind`: `recipes` (200 recetas candidatas), `foods` ' +
      '(2000 alimentos) o `groups` (500 grupos). Se resuelve pidiendo menos comidas o dando de baja ' +
      'recetas o alimentos propios.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample(
          'GENERATION_CATALOG_TOO_LARGE',
          'Hay 214 recetas candidatas para este paciente y la generación admite hasta 200. Generá menos comidas a la vez o da de baja recetas propias que no uses.',
          { kind: 'recipes', count: 214, limit: 200 },
        ),
      },
    },
  },

  PlanApproved: {
    description: 'El plan está aprobado y no se puede modificar (RF-42). No se cambió nada.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample(
          'PLAN_APPROVED',
          'El plan está aprobado y no se puede modificar. Creá un plan nuevo a partir de este.',
        ),
      },
    },
  },

  PlanExportNotApproved: {
    description: 'El plan es un borrador: solo se exporta uno aprobado (RF-49). No se registró nada.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample(
          'PLAN_NOT_APPROVED',
          'Solo se exporta un plan aprobado. Aprobá el borrador para exportarlo.',
        ),
      },
    },
  },

  PlanNotApproved: {
    description:
      'El plan de origen es un borrador: solo se crea un plan nuevo a partir de uno aprobado (RF-42, ' +
      'DA-61). Un borrador se edita directamente. No se creó nada.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        example: errorExample(
          'PLAN_NOT_APPROVED',
          'Solo se crea un plan nuevo a partir de uno aprobado. Un borrador se edita directamente.',
        ),
      },
    },
  },

  PlanApprovalConflict: {
    description:
      'El plan no se aprobó. `PLAN_APPROVED`: ya estaba aprobado. `PLAN_HAS_BLOCKING_FINDINGS`: la ' +
      'revalidación con las condiciones vigentes del paciente encontró bloqueos (RF-46); los hallazgos ' +
      'recién calculados quedan guardados en el borrador. `PLAN_CHANGED`: el borrador se editó mientras ' +
      'se aprobaba.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          aprobado: {
            summary: 'Ya aprobado',
            value: errorExample(
              'PLAN_APPROVED',
              'El plan está aprobado y no se puede modificar. Creá un plan nuevo a partir de este.',
            ),
          },
          bloqueos: {
            summary: 'Con bloqueos',
            value: errorExample('PLAN_HAS_BLOCKING_FINDINGS', 'El plan tiene 2 bloqueos. Corregilos antes de aprobar.', {
              blockingCount: 2,
            }),
          },
          cambiado: {
            summary: 'Editado mientras se aprobaba',
            value: errorExample('PLAN_CHANGED', 'El plan cambió mientras se aprobaba. Revisalo y volvé a aprobarlo.'),
          },
        },
      },
    },
  },

  PlanNotFound: {
    description:
      'El paciente o el plan no existen para el nutricionista autenticado: inexistentes, de otro ' +
      'nutricionista, un plan de otro paciente o un id que no es UUID. La API no distingue los casos.',
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/Error' },
        examples: {
          plan: { summary: 'Plan', value: errorExample('NOT_FOUND', 'Plan no encontrado') },
          paciente: { summary: 'Paciente', value: errorExample('NOT_FOUND', 'Paciente no encontrado') },
        },
      },
    },
  },
};

const parameters = {
  NutritionistId: {
    name: 'id',
    in: 'path',
    required: true,
    description: 'Id de la cuenta de nutricionista. Un valor que no sea un UUID devuelve 404, no 400.',
    schema: { type: 'string', format: 'uuid' },
  },
  CatalogId: {
    name: 'id',
    in: 'path',
    required: true,
    description: 'Id del ítem del catálogo. Un valor que no sea un UUID devuelve 404, no 400.',
    schema: { type: 'string', format: 'uuid' },
  },
  PatientId: {
    name: 'id',
    in: 'path',
    required: true,
    description: 'Id del paciente. Un valor que no sea un UUID devuelve 404, no 400.',
    schema: { type: 'string', format: 'uuid' },
  },
  ConditionId: {
    name: 'conditionId',
    in: 'path',
    required: true,
    description: 'Id de la condición. Un valor que no sea un UUID devuelve 404, no 400.',
    schema: { type: 'string', format: 'uuid' },
  },
  ConsultationId: {
    name: 'consultationId',
    in: 'path',
    required: true,
    description: 'Id de la consulta. Un valor que no sea un UUID devuelve 404, no 400.',
    schema: { type: 'string', format: 'uuid' },
  },
  MeasurementId: {
    name: 'measurementId',
    in: 'path',
    required: true,
    description: 'Id de la medición. Un valor que no sea un UUID devuelve 404, no 400.',
    schema: { type: 'string', format: 'uuid' },
  },
  PlanId: {
    name: 'planId',
    in: 'path',
    required: true,
    description: 'Id del plan. Un valor que no sea un UUID devuelve 404, no 400.',
    schema: { type: 'string', format: 'uuid' },
  },
  RecipeId: {
    name: 'id',
    in: 'path',
    required: true,
    description: 'Id de la receta. Un valor que no sea un UUID devuelve 404, no 400.',
    schema: { type: 'string', format: 'uuid' },
  },
};

module.exports = { securitySchemes, schemas, responses, parameters };
