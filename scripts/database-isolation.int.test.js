const { PrismaClient } = require('@prisma/client');
const { prisma } = require('../src/test/integration');

// El backend no se conecta a la base del corpus del RAG (T47; DA-55, punto 8;
// DA-57). Lo garantiza Postgres, no la configuración: el rol del backend no es
// superusuario y `nutria_rag` no da CONNECT a PUBLIC (postgres/bases-y-roles.sql).
// Los roles del corpus contra la base operativa se prueban en nutria-ia.

it('el rol del backend no es superusuario ni puede crear roles', async () => {
  const [role] = await prisma.$queryRaw`
    SELECT rolsuper, rolcreaterole FROM pg_roles WHERE rolname = current_user`;
  expect(role).toEqual({ rolsuper: false, rolcreaterole: false });
});

it('el contenedor del backend no recibe las contraseñas del administrador ni de los roles del corpus', () => {
  // docker-compose.yml las vacía: env_file carga todo .env, y con ellas el backend
  // podría conectarse como superusuario o como dueño de nutria_rag.
  for (const name of ['POSTGRES_PASSWORD', 'RAG_DB_PASSWORD', 'RAG_DB_LECTURA_PASSWORD', 'BACKEND_DB_PASSWORD']) {
    expect(process.env[name] || '', name).toBe('');
  }
});

it('el rol del backend no puede conectarse a la base del corpus', async () => {
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = '/nutria_rag';
  const corpus = new PrismaClient({ datasourceUrl: url.toString() });
  try {
    // La base existe y Postgres rechaza al rol por permisos. Una base inexistente
    // daría "does not exist", y no probaría nada.
    await expect(corpus.$queryRaw`SELECT 1`).rejects.toThrow(
      /permission denied for database "nutria_rag"[\s\S]*CONNECT privilege/,
    );
  } finally {
    await corpus.$disconnect();
  }
});
