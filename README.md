# nutria-backend

Backend principal de **NutrIA**: API REST en Node.js + Express con Prisma sobre
PostgreSQL. Es el repo donde viven la lógica de negocio y el motor determinístico
de reglas clínicas, y además contiene el `docker-compose.yml` que levanta el stack
completo del proyecto.

El contrato de la API (endpoints, parámetros, formas de request y respuesta) se
consulta en la documentación interactiva: https://swagger.local.nutria.com con el
stack levantado. Qué cambió en cada iteración se registra en
[`CHANGELOG.md`](CHANGELOG.md). Ninguna de las dos cosas va en este README.

## Estructura de carpetas raíz del proyecto

Este repositorio es uno de los tres repos que componen NutrIA (`nutria-frontend`, `nutria-backend`, `nutria-ia`). Para que el `docker-compose.yml` de este repositorio pueda levantar el stack completo, los tres repositorios deben clonarse como carpetas **hermanas**, dentro de una misma carpeta raíz local:

```
nutria/
├── nutria-backend/   (este repositorio)
├── nutria-frontend/
└── nutria-ia/
```

El `docker-compose.yml` construye el frontend y el servicio de IA a partir de rutas relativas (`../nutria-frontend`, `../nutria-ia`), por lo que no funcionará si los repos se clonan en ubicaciones dispersas o con otros nombres de carpeta.

## Estructura interna del repositorio

Organizado por capas:

- `src/routes/` — definición de endpoints y su mapeo a controladores.
- `src/controllers/` — reciben la request y delegan en los servicios.
- `src/services/` — lógica de negocio.
- `src/repositories/` — acceso a datos vía Prisma.
- `src/schemas/` — schemas Zod de validación de entrada.
- `src/serializers/` — forma de las respuestas de la API.
- `src/middlewares/` — autenticación, manejo de errores, 404 y demás transversales.
- `src/docs/` — spec OpenAPI: se genera con `swagger-jsdoc` a partir de los bloques `@openapi` de `src/routes/`, más los componentes reutilizables (schemas, respuestas de error, esquema de seguridad).
- `src/assets/plan/` — recursos gráficos fijos del PDF del plan (SVG).
- `src/lib/`, `src/utils/`, `src/config/` — cliente de Prisma, helpers y configuración/variables de entorno.
- `src/app.js` — configuración de la app de Express (middlewares y rutas).
- `src/server.js` — punto de entrada, levanta el servidor HTTP.
- `prisma/schema.prisma` — modelo de datos, y `prisma/migrations/` — historial de migraciones generado por el CLI.
- `scripts/seed.js` — carga de datos ficticios ejecutada por `prisma db seed`.
- `scripts/create-admin.js` — crea o pone al día la cuenta de administrador a partir de `ADMIN_EMAIL` y `ADMIN_PASSWORD` (ver "Variables de entorno").
- `Dockerfile` — imagen del backend.
- `docker-compose.staging.yml` — cambios del compose para staging (ver "Staging").
- `scripts/deploy-staging.sh` — despliegue en la VM de staging; lo ejecuta `cd-staging.yml` por SSH.
- `.github/workflows/ci.yml` — integración continua (ver "Integración continua"); `cd-staging.yml` — despliegue a staging (ver "Staging").
- `postgres/bases-y-roles.sql` — roles y bases del Postgres (ver "Bases y roles de Postgres"); lo corre el servicio `postgres-setup`.
- `docker-compose.yml` — orquesta el stack (proxy, frontend, backend, ia, postgres, pgadmin; más `psql`, `postgres-setup`, `ia-test`, `ia-rag` e `ia-corpus` bajo el perfil `tools`). El proyecto se nombra explícitamente `nutria` (campo `name:`) para que las imágenes y contenedores se llamen `nutria-frontend`, `nutria-backend`, `nutria-ia`, etc., en lugar de heredar el nombre de esta carpeta.

## Variables de entorno

El backend requiere un `JWT_SECRET` con contenido al arrancar: si falta, está vacío o contiene solo espacios, termina con un error de configuración antes de escuchar conexiones. La excepción es `NODE_ENV=test`; no se agrega una clave por defecto.

Cada repositorio tiene su propio `.env.example`, sin valores reales. Antes de ejecutar, copiar a `.env`:

```bash
cp .env.example .env
cp ../nutria-frontend/.env.example ../nutria-frontend/.env
cp ../nutria-ia/.env.example ../nutria-ia/.env
```

Completar `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `BACKEND_DB_USER`, `BACKEND_DB_PASSWORD`, `RAG_DB_PASSWORD`, `RAG_DB_LECTURA_PASSWORD` y `JWT_SECRET` con valores propios del entorno local. Las contraseñas de la base van dentro de URLs de conexión: solo letras, dígitos, `-` y `_`. Qué es cada rol: "Bases y roles de Postgres". Si no se define `CORS_ORIGIN`, el backend permite `https://local.nutria.com` y `http://localhost:5173`; solo hace falta configurarlo si el frontend corre en otro origen. Swagger usa el mismo origen que sirve la documentación, así que no necesita sumar su dominio al CORS. `IA_SERVICE_URL` es el hostname interno de Docker con el que el backend alcanza al servicio de IA; ningún navegador lo usa. `IA_TIMEOUT_MS` (opcional: por defecto 3000, igual que en `.env.example`) es cuánto espera el backend al servicio de IA antes de darlo por no disponible. `IA_GENERATION_TIMEOUT_MS` (opcional: si no se define vale 30000) es lo mismo para la generación de un plan, que tarda más; tiene que superar el `AI_PROVIDER_TIMEOUT_SECONDS` de nutria-ia (25 s por defecto). Ninguno de los `.env` se versiona (están excluidos en el `.gitignore` de cada repo); solo se versiona el `.env.example` correspondiente.

`LOGIN_RATE_LIMIT_MAX` y `LOGIN_RATE_LIMIT_WINDOW_MS` son opcionales: cuántos intentos de login fallidos se aceptan por IP y en qué ventana (por defecto, 10 cada 15 minutos).

`PLAN_GENERATION_RATE_LIMIT_MAX` y `PLAN_GENERATION_RATE_LIMIT_WINDOW_MS` son opcionales: cuántas generaciones de plan con IA se aceptan por nutricionista y en qué ventana (por defecto, 20 por hora). `RECIPE_GENERATION_RATE_LIMIT_MAX` y `RECIPE_GENERATION_RATE_LIMIT_WINDOW_MS` son lo mismo para las recetas generadas con IA, con su propio contador. Los contadores (login y generaciones) viven en la memoria del backend: se reinician cada vez que se reinicia o se vuelve a crear su contenedor. `npm run measure:generation` genera todo con una sola cuenta, así que antes de medir hay que subir `PLAN_GENERATION_RATE_LIMIT_MAX` en `.env` (por ejemplo a 200) y correr `npm run up` para que el backend lo tome; los tests del backend usan ese mismo valor, así que conviene no dejarlo en un número enorme.

Cuentas: el seed crea dos nutricionistas de prueba, cuyas credenciales están en
`scripts/seed.js` (no se documentan acá ni en el changelog). Las demás cuentas de
nutricionista las da de alta el administrador desde la aplicación (`/admin`). La cuenta
de administrador no sale del seed: se crea con `npm run create-admin` (desde `nutria/`,
`npm run db:create-admin`), que lee `ADMIN_EMAIL`, `ADMIN_PASSWORD` (al menos 8
caracteres) y, si se define, `ADMIN_NAME` del `.env`. Es idempotente: volver a correrlo
pone al día la contraseña y reactiva la cuenta. Si el email ya es de una nutricionista,
falla y no la toca.

## Cómo ejecutar (sin Docker)

```bash
npm install
npm run dev
```

El servidor queda disponible en `http://localhost:3000`. Verificar que está corriendo con:

```bash
curl http://localhost:3000/health
```

## Cómo ejecutar todo el stack con Docker Compose

Con los tres repos clonados como hermanos y los `.env` completados:

```bash
npm run docker:up
# equivalente a: docker compose up --build
```

Esto levanta seis servicios: `proxy` (Traefik), `frontend`, `backend`, `ia`, `postgres` y `pgadmin`. El proxy resuelve peticiones por nombre de dominio en lugar de exponer un puerto distinto por servicio.

| Servicio   | Acceso                  | Descripción |
|------------|-------------------------|-------------|
| `frontend` | https://local.nutria.com     | React + Vite |
| `backend`  | https://api.local.nutria.com | API principal (este repo) |
| `ia`       | https://ia.local.nutria.com  | Servicio de IA (`/docs` para su Swagger propio, generado por FastAPI) |
| documentación | https://swagger.local.nutria.com | Swagger UI con los endpoints del `backend` y los del `ia` en un mismo lugar, con un selector arriba a la derecha para cambiar de servicio. La sirve el contenedor del `backend`, no es un servicio aparte, y no se monta cuando `NODE_ENV=production`. |
| `postgres` | localhost:5433 → 5432 en el contenedor | Imagen `pgvector/pgvector:pg16`, con la base operativa y la del corpus del RAG (ver "Bases y roles de Postgres"). No pasa por el proxy porque no es HTTP. |
| `pgadmin`  | https://db.local.nutria.com  | pgAdmin 4, sin login, con el servidor `NutrIA (local)` ya registrado a partir de las credenciales de `.env`. |

> El puerto host de `postgres` se publica en **5433** (no 5432) para no chocar con una instalación local de Postgres que ya pudiera estar corriendo en la máquina. La comunicación entre contenedores (`backend` → `postgres`) sigue usando el puerto interno 5432 y no se ve afectada.

### Bases y roles de Postgres

El Postgres del stack tiene dos bases, cada una con sus roles (DA-55, punto 8; DA-57):

| Rol | Variables | Base | Lo usa |
|---|---|---|---|
| `POSTGRES_USER` (superusuario) | `POSTGRES_USER`, `POSTGRES_PASSWORD` | todas | Solo `postgres-setup`, `psql` (`npm run db:shell`) y pgAdmin |
| `BACKEND_DB_USER` (por ejemplo `nutria_app`) | `BACKEND_DB_USER`, `BACKEND_DB_PASSWORD` | `POSTGRES_DB` (y `nutria_test`), de la que es dueño | El backend: la app, las migraciones, el seed y los tests |
| `nutria_rag` | `RAG_DB_PASSWORD` | `nutria_rag`, de la que es dueño | `nutria-ia`: esquema e ingesta (`RAG_INGEST_DATABASE_URL`) |
| `nutria_rag_lectura` | `RAG_DB_LECTURA_PASSWORD` | `nutria_rag`, solo `SELECT` | El servicio `ia` en marcha (`RAG_DATABASE_URL`) |

Ninguna base da `CONNECT` a `PUBLIC`, y solo el administrador es superusuario: el
backend no puede conectarse a `nutria_rag`, ni los roles del corpus a la base
operativa. El compose le pasa a `ia` solo la URL de lectura; la de la ingesta la
reciben `ia-rag` e `ia-test`. El backend carga todo `.env` (`env_file`), así que el
compose le vacía `POSTGRES_PASSWORD` y las contraseñas de los roles: solo conserva
su `DATABASE_URL`.

`postgres/bases-y-roles.sql` crea los roles, la base `nutria_rag`, sus permisos y la
extensión `vector`, y pasa la base operativa y sus objetos al rol del backend. Es
idempotente, y en cada corrida deja las contraseñas iguales al `.env`. Lo corre el
servicio `postgres-setup` con el administrador: `npm run db:bases` desde `nutria/`,
también al principio de `npm run up` y de los comandos `db:*`, y `deploy-staging.sh`
antes de cada despliegue. Las tablas de `nutria_rag` no son de Prisma: las crea el
esquema versionado de `nutria-ia` (`npm run rag:esquema`).

### Configurar los virtual hosts

Los dominios `local.nutria.com`, `api.local.nutria.com`, `ia.local.nutria.com`, `swagger.local.nutria.com` y `db.local.nutria.com` no existen en DNS público: hay que resolverlos a `127.0.0.1` a mano, una sola vez por máquina de desarrollo.

**Windows** — editar `C:\Windows\System32\drivers\etc\hosts` con un editor abierto como administrador y agregar:

```
127.0.0.1 local.nutria.com
127.0.0.1 api.local.nutria.com
127.0.0.1 ia.local.nutria.com
127.0.0.1 swagger.local.nutria.com
127.0.0.1 db.local.nutria.com
```

**Linux/macOS** — agregar las mismas líneas a `/etc/hosts` (`sudo nano /etc/hosts`).

Con eso, y el stack levantado, `https://local.nutria.com` sirve el frontend, que a su vez llama a `https://api.local.nutria.com` (configurado en `VITE_API_URL`).

### Certificado HTTPS local

El stack local responde por HTTPS, y lo que entra por HTTP se redirige. El certificado lo genera [mkcert](https://github.com/FiloSottile/mkcert), una sola vez por máquina, con `npm run certs` desde `nutria/` (instalación y detalle en el README de esa carpeta, paso 4). Queda en `traefik/certs/`, que no se versiona, y Traefik lo toma de `traefik/tls.yml`. Sin certificado el stack levanta igual, pero el navegador avisa que la conexión no es segura y el frontend no puede llamar a la API.

Para bajar el stack: `npm run docker:down` (equivalente a `docker compose down`).

## Scripts disponibles

| Script | Comando | Descripción |
|--------|---------|-------------|
| `npm run dev` | `node --watch src/server.js` | Levanta el backend localmente, sin Docker. |
| `npm run start` | `node src/server.js` | Arranca el server sin watch (es lo que corre en el contenedor). |
| `npm run docker:up` | `docker compose up --build` | Levanta el stack completo. |
| `npm run docker:down` | `docker compose down` | Detiene y elimina los contenedores del stack. |
| `npm run migrate` | `prisma migrate dev` | Aplica `prisma/schema.prisma` a la base, creando una migración si hay cambios pendientes. Requiere Postgres corriendo (`docker compose up -d postgres`) y `DATABASE_URL` apuntando a `localhost:5433`. |
| `npm run migrate:deploy` | `prisma migrate deploy` | Aplica migraciones ya generadas, sin crear nuevas (uso en CI/producción). |
| `npm run seed` | `prisma db seed` | Ejecuta `scripts/seed.js` (datos ficticios). |
| `npm run create-admin` | `node scripts/create-admin.js` | Crea o pone al día la cuenta de administrador con `ADMIN_EMAIL` y `ADMIN_PASSWORD`. |
| `npm run studio` | `prisma studio` | Abre Prisma Studio para inspeccionar los datos. |
| `npm run lint` | `oxlint src scripts …` | Análisis estático. Desde `nutria/`: `npm run lint:backend` (Docker). |
| `npm run test` | `vitest run` | Corre la suite de tests una vez. |
| `npm run test:integration` | `node scripts/run-integration-tests.js` | Recrea solo `nutria_test` con las migraciones, sin seed, y ejecuta `*.int.test.js` en serie contra Postgres real. Desde `nutria/`: `npm run test:backend:integration` (Docker). |
| `npm run test:watch` | `vitest` | Modo watch, para iterar mientras se escribe un test. |
| `npm run test:coverage` | `vitest run --coverage` | Tests + reporte de cobertura (terminal, `coverage/index.html` y `coverage/lcov.info`). |

### Correrlos dentro del contenedor

Invocados con el Node del host, los scripts de arriba sirven para iterar. La
ejecución que vale como verificación es la que corre dentro del contenedor, con
los mismos scripts lanzados por Compose. `--build` rebuildea con cache antes de
ejecutar, así que un test o un cambio de código nuevo se toma sin ningún paso
manual previo:

```bash
# Tests
docker compose run --build --rm --no-deps backend npm run test

# Tests + cobertura (limpiar el reporte anterior y crear la carpeta con el usuario del host)
node -e "const fs = require('node:fs'); fs.rmSync('coverage', { recursive: true, force: true }); fs.mkdirSync('coverage', { recursive: true })"
docker compose run --build --rm --no-deps -v ./coverage:/app/coverage backend npm run test:coverage

# Migraciones: aplicar las pendientes
docker compose up -d --wait postgres
docker compose run --build --rm --no-deps backend npx prisma migrate deploy

# Migraciones: generar una nueva (el -v deja el archivo generado en ./prisma del host)
docker compose run --build --rm --no-deps -v ./prisma:/app/prisma backend npx prisma migrate dev --name <verbo_entidad_cambio>

# Seed
docker compose run --build --rm --no-deps backend npm run seed

# Cuenta de administrador (lee ADMIN_EMAIL y ADMIN_PASSWORD del .env)
docker compose run --build --rm --no-deps backend npm run create-admin
```

`docker compose up` deja además las migraciones al día por sí solo: el `CMD` de la
imagen del backend corre `prisma migrate deploy` antes de levantar el server, así
que un pull que trae una migración nueva no necesita ningún paso aparte.

La imagen instala las dependencias con `npm ci` y ejecuta como `node` (UID/GID
1000), tanto durante el build como al arrancar o ejecutar pruebas y Prisma.
Conserva las dependencias de desarrollo porque la misma imagen ejecuta las suites
y la cobertura. En Linux, los directorios del host montados para migraciones y
cobertura deben ser escribibles por ese UID; Docker no cambia sus permisos al
montarlos. El comando raíz `npm run test:backend:coverage` limpia el reporte
generado anterior y recrea la carpeta con el usuario del host antes del montaje.
Si en Linux un reporte anterior de root impide limpiarlo, hay que corregir su
propietario primero.

## Integración continua

`.github/workflows/ci.yml` corre en cada PR hacia `development`, `staging` o `master`, en cada
push a `development` y a mano desde la pestaña Actions (`workflow_dispatch`). El job
se llama `ci` y es el check obligatorio del ruleset de `development`, `staging` y `master`: un
PR no se puede mergear con ese check en rojo.

No usa secrets ni variables de GitHub. Levanta un Postgres `pgvector/pgvector:pg16`
vacío como servicio, con credenciales efímeras escritas en el workflow, y
`JWT_SECRET` para los tests lo fija `vitest.config.js`. Antes de migrar corre
`postgres/bases-y-roles.sql` con el administrador, y todo lo demás usa el rol del
backend, como en local.

Cada paso, y cómo reproducirlo en local (desde esta carpeta, con el stack de
Compose; o con el script equivalente desde la carpeta raíz `nutria/`):

| Paso de la CI | En local |
|---|---|
| `npm ci` | Lo hace el build de la imagen (`docker compose build backend`). |
| `npm run lint` | `npm run lint:backend` desde `nutria/`. |
| Roles y bases (`postgres/bases-y-roles.sql`) | `npm run db:bases` desde `nutria/`. |
| `npx prisma validate` | `docker compose run --build --rm --no-deps backend npx prisma validate` |
| `npx prisma migrate deploy` sobre base vacía | `npm run db:reset` desde `nutria/`. **Borra la base local**: aplica todas las migraciones desde cero y corre el seed. |
| `npm run seed` | Incluido en `db:reset`; sobre una base existente, `npm run db:seed` desde `nutria/`. |
| `npm test` | `npm run test:backend` desde `nutria/`. |
| `npm audit --audit-level=high` | `docker compose run --build --rm --no-deps backend npm audit --audit-level=high` |
| `docker build` (sin push) | `docker compose build backend` |
| Integración contra Postgres dentro de la imagen | `npm run test:backend:integration` desde `nutria/`. |

Las pruebas de extremo a extremo corren aparte, en `.github/workflows/e2e.yml`, también en
cada PR. Viven en el repo raíz (`e2e/`), y en local se corren con `npm run test:e2e` desde
`nutria/`.

La integración deriva una conexión a `nutria_test` desde `DATABASE_URL`, o acepta
`TEST_DATABASE_URL` si apunta a esa misma base y al schema `public`. El runner
valida el destino antes de ejecutar `prisma migrate reset --force --skip-seed`.
Cada test limpia las tablas y crea sus fixtures ficticias; el seed se verifica en
una prueba aparte. `scripts/database-isolation.int.test.js` verifica que el rol de
`DATABASE_URL` no es superusuario y que Postgres le niega la conexión a
`nutria_rag`. La suite unitaria sigue sin necesitar Postgres.

La suite unitaria incluye `src/schemas/iaProposal.contract.test.js` (AUD-004):
compara los enums de Prisma y las restricciones de la propuesta Zod con la copia
versionada del OpenAPI de IA en `src/schemas/fixtures/ia.openapi.json`, además de
los topes del catálogo y los textos de contexto enviados. Ante un cambio
intencional del contrato, ejecutar `npm run contract:ia:update` desde `nutria/`
y revisar las pruebas de ambos repos; el test no actualiza la copia solo.

Los cuerpos de entrada de OpenAPI se generan al cargar la documentación desde
los validadores Zod (`src/docs/requestSchemas.js`, AUD-005). Al agregar uno,
registrarlo en ese módulo y referenciar su nombre desde la ruta. Las descripciones,
ejemplos, formatos de presentación y restricciones personalizadas no inferibles
viven en `requestAnnotations.json`; los tipos, campos, enums y límites se derivan
de Zod. Los topes de texto describen el valor después de normalizar espacios.
Las reglas cruzadas, las fechas no futuras y el límite de contraseña en bytes se
documentan en texto y se verifican con los tests de los validadores. Las respuestas,
errores y parámetros siguen en `src/docs/components.js`.

## Staging

Staging corre en una VM de OCI (Always Free, ARM) con este mismo compose más
`docker-compose.staging.yml`, que cambia solo lo que no puede quedar igual en un
servidor público: HTTPS con Let's Encrypt, frontend como build estático, sin pgAdmin,
sin puerto de Postgres publicado y sin ruta pública al servicio de IA. Frontend en
`https://<APP_HOST>` y backend en `https://api.<APP_HOST>`. Solo datos ficticios.

En la VM conviene un alias para no repetir los dos `-f` (agregarlo a `~/.bashrc`):

```bash
alias dcs='docker compose -f ~/nutria/nutria-backend/docker-compose.yml -f ~/nutria/nutria-backend/docker-compose.staging.yml'
```

### Cómo se despliega

Un push a `staging` en cualquiera de los tres repos dispara su `cd-staging.yml`
(también se puede correr a mano con `workflow_dispatch`):

1. Corre el `ci.yml` del repo; si falla, no se despliega.
2. Entra por SSH a la VM con la clave de despliegue. Esa clave solo puede ejecutar
   `scripts/deploy-staging.sh`, que recibe el servicio (`backend`, `frontend` o `ia`),
   deja el repo igual a `origin/staging`, corre `postgres-setup` (roles y bases) y el
   esquema de la base del corpus (`ia-rag`), y rebuildea ese servicio. El del backend
   levanta todo el stack, porque el compose y Traefik viven en este repo. Un lock
   evita dos despliegues a la vez.
3. Smoke test por HTTPS: `/health` y `/health/ia` del backend, la página del frontend.
   Los CD del backend y de la IA fallan además si corre el proveedor simulado o si el RAG
   no está disponible.

Las migraciones las aplica el `CMD` de la imagen al arrancar, igual que en local.

Configuración en GitHub (Environment `staging` de cada repo, restringido a la rama
`staging`):

| Nombre | Tipo | Valor |
|---|---|---|
| `STAGING_SSH_KEY` | secret | Clave privada de despliegue (ed25519, sin passphrase). |
| `STAGING_SSH_KNOWN_HOSTS` | secret | `<IP> ssh-ed25519 AAAA…`, la clave de host de la VM. |
| `STAGING_HOST` | variable | IP pública de la VM. |
| `STAGING_SSH_USER` | variable | `ubuntu` |
| `STAGING_DOMAIN` | variable | El mismo valor que `APP_HOST`. |

### Preparar la VM (una sola vez)

1. Clonar los tres repos en `~/nutria/` en la rama `staging`. El frontend va en la
   carpeta `nutria-frontend`, aunque el repo de GitHub se llame `nutria-frontned`.
   El clon tiene que incluir `scripts/deploy-staging.sh`: el primer despliegue por CD
   necesita encontrarlo, y recién desde ahí se actualiza solo. Si los repos se
   clonaron antes de que el script llegara a `staging`, hacer `git pull` en los tres
   antes del primer despliegue.
2. Crear los `.env` (no se versionan):
   - `nutria-backend/.env` a partir de `.env.example`, con `NODE_ENV=production`
     (oculta Swagger), `JWT_SECRET`, `POSTGRES_PASSWORD`, `BACKEND_DB_USER`,
     `BACKEND_DB_PASSWORD`, `RAG_DB_PASSWORD` y `RAG_DB_LECTURA_PASSWORD` propios de
     staging,
     `CORS_ORIGIN=https://<APP_HOST>`, y las variables de la sección "Solo staging":
     `APP_HOST`, `ACME_EMAIL`, `SEED_PASSWORD`, `ADMIN_EMAIL` y `ADMIN_PASSWORD`.
   - `nutria-ia/.env` a partir de su `.env.example`, con el proveedor real (DA-12):
     `AI_PROVIDER=openai`, `AI_MODEL=gpt-6-luna`, `AI_REASONING_LEVEL=low`,
     `AI_PROVIDER_TIMEOUT_SECONDS=25` y `OPENAI_API_KEY`. Si falta el modelo o la clave,
     el servicio no arranca y el smoke test falla. Si falta `AI_PROVIDER`, arranca con el
     proveedor simulado y el CD queda en rojo en el step "Proveedor de IA real".
   - `nutria-frontend/.env` copiado de su `.env.example`: en staging no se usa, pero el
     compose lo exige.
3. Primer arranque, seed y cuenta de administrador:
   ```bash
   dcs run --rm postgres-setup
   dcs run --build --rm ia-rag python -m app.rag.esquema
   dcs up -d --build
   dcs run --rm backend npm run seed
   dcs run --rm backend npm run create-admin
   ```
   Con el administrador, las cuentas de las nutricionistas se dan de alta desde
   `https://<APP_HOST>/admin`. Ni un redeploy (`deploy-staging.sh`) ni el seed las
   tocan: el deploy no borra volúmenes y el seed solo actualiza sus dos cuentas.
4. Habilitar la clave de despliegue: agregar a `~/.ssh/authorized_keys` una línea con
   la clave pública y la restricción, todo en una línea:
   ```
   restrict,command="bash /home/ubuntu/nutria/nutria-backend/scripts/deploy-staging.sh" ssh-ed25519 AAAA… github-actions-deploy
   ```
   `restrict` le quita la terminal y los reenvíos; `command=` hace que, pida lo que
   pida, solo corra el script de despliegue.

**VM preparada antes de T47.** Antes de que llegue a `staging` la versión con la
base del corpus, agregar al `nutria-backend/.env` de la VM `BACKEND_DB_USER`,
`BACKEND_DB_PASSWORD`, `RAG_DB_PASSWORD` y `RAG_DB_LECTURA_PASSWORD`. Sin ellas, el
compose corta con "definir … en .env" y el despliegue falla sin tocar lo que corre. El
primer pase necesita un orden entre los repos: ver
`nutria/docs/despliegue-a-staging-incremento-4.md`.

### Cargar el corpus del RAG

La base `nutria_rag` la crea cada despliegue, pero vacía: los documentos se cargan a mano,
una vez por versión del corpus. No están en git ni en la imagen. Se copia solo el corpus
procesado, no los PDF.

1. En la máquina que tiene `datos-rag/`, desde `nutria/` (`<vm>` es el acceso SSH
   personal; la clave de despliegue no sirve):
   ```bash
   ssh <vm> 'mkdir -p ~/nutria/datos-rag/corpus-v4'
   scp -r datos-rag/corpus-v4/procesado <vm>:nutria/datos-rag/corpus-v4/
   ```
2. En la VM, con la versión de `nutria-ia` que usa ese corpus ya desplegada:
   ```bash
   dcs run --build --rm -v ~/nutria/datos-rag:/datos-rag:ro ia-rag python -m app.rag.ingesta
   ```
   Verifica el SHA-256 de cada archivo y reemplaza la versión anterior en una transacción.
   Repetirla deja el mismo resultado.
3. Comprobar: `curl -s https://api.<APP_HOST>/health/ia` informa en `ia.rag` la versión y
   la cantidad de fragmentos.

Los despliegues siguientes conservan la base: no hay que repetirlo.

### Operación

| Para | En la VM |
|---|---|
| Ver el estado | `dcs ps` |
| Ver logs | `dcs logs -f backend` (o `frontend`, `ia`, `proxy`) |
| Recargar el seed | `dcs run --rm backend npm run seed`. También después de desplegar un cambio en catálogos, reglas, recetas comunes o casos clínicos: el despliegue migra, pero no corre el seed. **Borra y recrea** los pacientes (con sus planes) y las recetas de sus dos cuentas, y deja el catálogo, las reglas y las recomendaciones comunes como en el seed: respaldar antes si alguien cargó algo ahí. Las cuentas creadas desde el panel no se tocan |
| Ver qué proveedor de IA está configurado | `curl -s https://api.<dominio>/health/ia`: `ia.provider` y `ia.model`. No llama al proveedor. `fake` significa que falta `AI_PROVIDER` en `nutria-ia/.env` |
| Confirmar qué proveedor de IA generó | `dcs exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select provider, model, result, duration_ms from ai_generation order by generated_at desc limit 3"'`. `fake` significa que falta `AI_PROVIDER` en `nutria-ia/.env` |
| Respaldar la base antes de un despliegue con migraciones | `dcs exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > ~/backups/nutria-$(date +%F).dump` |
| Crear el administrador o cambiar su contraseña | Actualizar `ADMIN_EMAIL`/`ADMIN_PASSWORD` en el `.env` y correr `dcs run --rm backend npm run create-admin` |
| Desplegar a mano | `bash ~/nutria/nutria-backend/scripts/deploy-staging.sh backend` |
| Ver el espacio que ocupa Docker | `docker system df`; liberar cache de builds con `docker builder prune` |

Antes de una sesión con la nutricionista: confirmar que la VM está *Running* en la
consola de OCI, recargar el seed y hacer login una vez. Al darle su cuenta, recordarle
que cargue solo pacientes ficticios (RNF-08).

## Stack

- Node.js + Express
- Prisma
- PostgreSQL (`pgvector/pgvector:pg16`)
- Vitest
- Docker / Docker Compose

## Repositorios relacionados

- `nutria-frontend` — interfaz web (React + Vite).
- `nutria-ia` — servicio de generación asistida (Python + FastAPI).
