const express = require('express');
const {
  createLoginRateLimiter,
  createGenerationRateLimiter,
  TOO_MANY_LOGIN_ATTEMPTS_MESSAGE,
} = require('./rateLimit');
const errorHandler = require('./errorHandler');
const AppError = require('../utils/AppError');

// App mínima con el limitador real y el errorHandler real: el login de verdad
// usa una instancia con el límite de la configuración, y su contador no se
// puede reiniciar entre tests. Un body con ok: true simula un login exitoso.
// En /generate, el header x-nutricionista hace de requireNutritionist y
// callIa representa la llamada al servicio de IA.
const GENERATION_LIMITED_MESSAGE = 'Alcanzaste el límite de generaciones.';
const callIa = vi.fn();
let server;
let baseUrl;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.post('/login', createLoginRateLimiter({ windowMs: 60_000, limit: 2 }), (req, res, next) => {
    if (req.body.ok) return res.status(200).json({ token: 'x' });
    next(new AppError(401, 'Credenciales inválidas'));
  });
  app.post(
    '/generate',
    (req, res, next) => {
      req.nutricionistaId = req.headers['x-nutricionista'];
      next();
    },
    createGenerationRateLimiter({ windowMs: 60_000, limit: 2, message: GENERATION_LIMITED_MESSAGE }),
    (req, res) => {
      callIa(req.nutricionistaId);
      res.status(201).json({ id: 'plan' });
    },
  );
  app.use(errorHandler);

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function login(ok) {
  const response = await fetch(`${baseUrl}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ok }),
  });
  return { status: response.status, json: await response.json() };
}

describe('rate limit del login', () => {
  it('los logins exitosos no consumen el límite; superados los fallidos, responde 429 con el formato uniforme', async () => {
    expect((await login(true)).status).toBe(200);
    expect((await login(true)).status).toBe(200);
    expect((await login(true)).status).toBe(200);

    expect((await login(false)).status).toBe(401);
    expect((await login(false)).status).toBe(401);

    const blocked = await login(false);
    expect(blocked.status).toBe(429);
    expect(blocked.json).toEqual({ error: { code: 'TOO_MANY_REQUESTS', message: TOO_MANY_LOGIN_ATTEMPTS_MESSAGE } });

    // Bloqueado, ni siquiera la contraseña correcta pasa hasta que vence la ventana.
    expect((await login(true)).status).toBe(429);
  });
});

async function generate(nutricionistaId) {
  const response = await fetch(`${baseUrl}/generate`, {
    method: 'POST',
    headers: { 'x-nutricionista': nutricionistaId },
  });
  return { status: response.status, json: await response.json() };
}

describe('rate limit de las generaciones', () => {
  it('superado el límite del nutricionista responde 429 propio sin llamar a la IA, y otro nutricionista no se ve afectado', async () => {
    expect((await generate('nutri-a')).status).toBe(201);
    expect((await generate('nutri-a')).status).toBe(201);

    const blocked = await generate('nutri-a');
    expect(blocked.status).toBe(429);
    expect(blocked.json).toEqual({
      error: {
        code: 'GENERATION_RATE_LIMITED',
        message: GENERATION_LIMITED_MESSAGE,
        details: { retryAfterSeconds: expect.any(Number) },
      },
    });
    expect(blocked.json.error.details.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.json.error.details.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(callIa.mock.calls.filter(([id]) => id === 'nutri-a')).toHaveLength(2);

    expect((await generate('nutri-b')).status).toBe(201);
    expect(callIa).toHaveBeenLastCalledWith('nutri-b');
  });
});
