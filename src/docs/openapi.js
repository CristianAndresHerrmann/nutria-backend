const path = require('path');
const swaggerJsdoc = require('swagger-jsdoc');
const components = require('./components');
const { version } = require('../../package.json');

// swagger-jsdoc resuelve `apis` con glob, que no acepta separadores de Windows:
// con un path que trae "\" no matchea ningún archivo y el spec sale sin un solo
// endpoint, sin error ni advertencia. Absoluto desde __dirname para no depender
// del directorio desde el que se haya arrancado el proceso.
const routesGlob = path.join(__dirname, '..', 'routes', '*.routes.js').replace(/\\/g, '/');

// OpenAPI 3.0 y no 3.1 a propósito: casi todo el modelo de paciente es nullable
// y `nullable: true` solo existe en 3.0.
const openapiSpec = swaggerJsdoc({
  definition: {
    openapi: '3.0.3',
    info: {
      title: 'nutria-backend',
      version,
      description:
        'API REST de NutrIA: autenticación del nutricionista, gestión de sus pacientes y ' +
        'catálogos de alimentos y patologías, sus recetas y sus recomendaciones clínicas.\n\n' +
        'Todo acceso a datos de paciente se filtra por el nutricionista del token. El ' +
        '`nutritionistId` nunca se lee del cliente ni viaja en las respuestas.\n\n' +
        'Todo error usa el formato uniforme `{ error: { code, message, details? } }`: `code` es ' +
        'estable, `message` se puede mostrar al usuario y, en errores de validación, ' +
        '`details.fields` mapea cada campo inválido a su mensaje. Ninguna respuesta de error ' +
        'expone el stack ni el mensaje interno de un error inesperado.',
    },
    // El primero es relativo a propósito: hace que "Try it out" salga contra el
    // mismo origen que sirve esta página, así no cruza orígenes y no hace falta
    // sumar el dominio de la documentación al CORS. Funciona igual abriendo la UI
    // en swagger.local.nutria.com o en api.local.nutria.com, que son el mismo
    // contenedor. Los absolutos quedan como referencia para quien lea el spec
    // fuera de la UI.
    servers: [
      { url: '/', description: 'El mismo origen que sirve esta documentación' },
      { url: 'https://api.local.nutria.com', description: 'Stack local (Traefik)' },
      { url: 'http://localhost:3000', description: 'Backend sin proxy' },
    ],
    tags: [
      { name: 'Salud', description: 'Verificación de que el backend responde y de que alcanza al servicio de IA.' },
      { name: 'Autenticación', description: 'Login del nutricionista y emisión del JWT.' },
      { name: 'Pacientes', description: 'Alta, edición y consulta de los pacientes del nutricionista autenticado.' },
      {
        name: 'Catálogos',
        description:
          'Grupos de alimentos, alimentos y patologías. Grupos y patologías son comunes y de solo ' +
          'lectura. Un nutricionista ve los alimentos comunes y los suyos privados, y lo que da de ' +
          'alta queda privado. Ningún nutricionista edita ni da de baja ítems del catálogo.',
      },
      {
        name: 'Recetas',
        description:
          'Recetas propias del nutricionista autenticado, con ingredientes tomados del catálogo de ' +
          'alimentos. Se editan y se dan de baja lógicamente; no se borran.',
      },
      {
        name: 'Recomendaciones',
        description:
          'Recomendaciones clínicas estándar por patología (RF-30). Un nutricionista ve las comunes, ' +
          'de solo lectura, y las suyas privadas, que crea, edita y da de baja lógicamente. Las ' +
          'recomendaciones de hábitos de cada paciente no van acá (RF-31).',
      },
      {
        name: 'Planes',
        description:
          'Planes alimentarios de los pacientes: generación asistida por IA del borrador, lectura y ' +
          'edición. Todo borrador se valida con el motor de reglas determinístico al guardarlo y al ' +
          'abrirlo; la propuesta de la IA es siempre editable por el profesional.',
      },
    ],
    components,
  },
  apis: [routesGlob],
});

module.exports = openapiSpec;
