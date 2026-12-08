-- Bases y roles del Postgres del stack (T47; DA-55, punto 8; DA-57). Idempotente:
-- se puede correr cuantas veces haga falta, sobre un volumen nuevo o uno existente.
--
-- Lo corre el servicio `postgres-setup` del compose (`npm run db:bases` desde
-- `nutria/`, y deploy-staging.sh antes de cada despliegue) con el rol administrador
-- (POSTGRES_USER), que es el único superusuario. Variables que recibe por `-v`:
--
--   db_operativa          POSTGRES_DB, la base de la aplicación
--   backend_user          BACKEND_DB_USER, el rol con el que se conecta el backend
--   backend_password      BACKEND_DB_PASSWORD
--   rag_password          RAG_DB_PASSWORD, del rol `nutria_rag` (ingesta)
--   rag_lectura_password  RAG_DB_LECTURA_PASSWORD, del rol `nutria_rag_lectura`
--
-- Resultado:
--   - la base operativa es del rol del backend, que no es superusuario: así no puede
--     conectarse a `nutria_rag`;
--   - `nutria_rag` es del rol `nutria_rag`, y `nutria_rag_lectura` solo puede leerla;
--   - ninguna de las dos bases acepta conexiones de otros roles (sin CONNECT a PUBLIC).
--
-- Sin --single-transaction: CREATE DATABASE no corre dentro de una transacción.

\set ON_ERROR_STOP on

-- Cada chequeo arma un DO que falla con el mensaje: las variables de psql no se
-- expanden dentro de un bloque $$, pero sí en el SELECT que lo arma.
SELECT format('DO $f$ BEGIN RAISE EXCEPTION %L; END $f$',
  'BACKEND_DB_USER no puede ser el rol administrador ni un rol del corpus')
WHERE :'backend_user' IN (current_user, 'nutria_rag', 'nutria_rag_lectura') \gexec

SELECT format('DO $f$ BEGIN RAISE EXCEPTION %L; END $f$',
  'Faltan contraseñas: BACKEND_DB_PASSWORD, RAG_DB_PASSWORD y RAG_DB_LECTURA_PASSWORD')
WHERE '' IN (:'backend_password', :'rag_password', :'rag_lectura_password') \gexec

-- Roles. Se crean si faltan, y en cada corrida los atributos y la contraseña quedan
-- iguales al .env. CREATEDB del backend: lo necesitan la base sombra de
-- `prisma migrate dev` y `nutria_test`, que crea la suite de integración.
SELECT format('CREATE ROLE %I', :'backend_user')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'backend_user') \gexec
SELECT 'CREATE ROLE nutria_rag'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'nutria_rag') \gexec
SELECT 'CREATE ROLE nutria_rag_lectura'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'nutria_rag_lectura') \gexec

ALTER ROLE :"backend_user" LOGIN NOSUPERUSER CREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD :'backend_password';
ALTER ROLE nutria_rag LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD :'rag_password';
ALTER ROLE nutria_rag_lectura LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD :'rag_lectura_password';
-- Refuerzo, además de los permisos: la sesión del servicio arranca en solo lectura.
ALTER ROLE nutria_rag_lectura SET default_transaction_read_only = on;

-- Base operativa, y la de la suite de integración si ya existe (la crea Prisma con
-- el rol del backend; si la creó antes el administrador, pasa a ser del backend).
\set base :db_operativa
\ir base-del-backend.sql

\connect postgres
SELECT EXISTS (SELECT FROM pg_database WHERE datname = 'nutria_test') AS hay_nutria_test \gset
\if :hay_nutria_test
  \set base nutria_test
  \ir base-del-backend.sql
\endif

-- Base del corpus.
\connect postgres
SELECT 'CREATE DATABASE nutria_rag OWNER nutria_rag'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'nutria_rag') \gexec
ALTER DATABASE nutria_rag OWNER TO nutria_rag;
REVOKE CONNECT, TEMPORARY ON DATABASE nutria_rag FROM PUBLIC;
GRANT CONNECT ON DATABASE nutria_rag TO nutria_rag_lectura;

\connect nutria_rag
-- La extensión `vector` de la imagen no es trusted: la crea el superusuario.
CREATE EXTENSION IF NOT EXISTS vector;
-- En PG16 `public` es de pg_database_owner (el dueño de la base, `nutria_rag`) y
-- PUBLIC ya no tiene CREATE. Se deja explícito igual.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO nutria_rag_lectura;
-- Las tablas las crea el esquema versionado de nutria-ia con el rol `nutria_rag`:
-- las que cree después heredan el SELECT, y las que ya existen lo reciben acá.
ALTER DEFAULT PRIVILEGES FOR ROLE nutria_rag IN SCHEMA public
  GRANT SELECT ON TABLES TO nutria_rag_lectura;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO nutria_rag_lectura;
