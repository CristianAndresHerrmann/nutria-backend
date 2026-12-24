const { rateLimit } = require('express-rate-limit');
const AppError = require('../utils/AppError');

const TOO_MANY_LOGIN_ATTEMPTS_MESSAGE = 'Demasiados intentos de inicio de sesión. Probá de nuevo en unos minutos.';
const GENERATION_RATE_LIMITED_CODE = 'GENERATION_RATE_LIMITED';

// Límite de intentos fallidos de login por IP: un login exitoso no cuenta, así
// que solo frena a quien prueba contraseñas. El contador vive en memoria del
// proceso; alcanza con la única instancia de staging, y se reinicia con cada
// deploy. La IP real llega por X-Forwarded-For porque app.js confía en Traefik
// (trust proxy); sin eso todas las requests compartirían la IP del proxy.
function createLoginRateLimiter({ windowMs, limit }) {
  return rateLimit({
    windowMs,
    limit,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // Pasa por errorHandler para que el 429 tenga el formato uniforme.
    handler(req, res, next) {
      next(new AppError(429, TOO_MANY_LOGIN_ATTEMPTS_MESSAGE));
    },
  });
}

// Límite de generaciones con IA por nutricionista (DA-53): cada una gasta la
// clave del proveedor. Va después de requireNutritionist, porque la clave es el
// nutricionista del token (nunca un dato del cliente), y antes del controlador,
// así una request bloqueada no llega al servicio de IA. Cuentan todas, también
// las que fallan: la llamada al proveedor pudo haberse cobrado igual. El
// contador vive en memoria, igual que el del login, y se reinicia con el
// contenedor. Cada tipo de generación usa su propia instancia.
function createGenerationRateLimiter({ windowMs, limit, message }) {
  return rateLimit({
    windowMs,
    limit,
    keyGenerator: (req) => req.nutricionistaId,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler(req, res, next) {
      const resetTime = req.rateLimit.resetTime;
      const retryAfterSeconds = resetTime
        ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
        : Math.ceil(windowMs / 1000);
      next(new AppError(429, message, { code: GENERATION_RATE_LIMITED_CODE, details: { retryAfterSeconds } }));
    },
  });
}

module.exports = {
  createLoginRateLimiter,
  createGenerationRateLimiter,
  TOO_MANY_LOGIN_ATTEMPTS_MESSAGE,
  GENERATION_RATE_LIMITED_CODE,
};
