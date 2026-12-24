-- Deja una base del backend (la operativa o `nutria_test`) en manos de su rol. Lo
-- incluye bases-y-roles.sql con `\set base <nombre>`; no se corre suelto.

SELECT format('ALTER DATABASE %I OWNER TO %I', :'base', :'backend_user') \gexec
-- Sin CONNECT a PUBLIC: los roles del corpus no pueden conectarse. El dueño conserva
-- sus permisos.
SELECT format('REVOKE CONNECT, TEMPORARY ON DATABASE %I FROM PUBLIC', :'base') \gexec

\connect :"base"
SELECT set_config('nutria.backend_user', :'backend_user', false) \gset

-- Los objetos que ya existían (un volumen creado cuando el backend usaba el rol
-- administrador) pasan al rol del backend, que corre las migraciones y tiene que
-- poder alterarlos. REASSIGN OWNED no sirve: el administrador es el superusuario de
-- arranque, dueño también de los objetos del sistema. Se omiten los objetos de
-- extensiones (citext): el dueño de una extensión no se cambia.
--
-- El esquema `public` también: en un volumen nuevo es de pg_database_owner, pero
-- `prisma migrate reset` lo borra y lo recrea, y si lo corrió el administrador quedó
-- suyo y sin permisos para otros roles.
SELECT format('ALTER SCHEMA public OWNER TO %I', :'backend_user') \gexec

DO $$
DECLARE
  destino text := current_setting('nutria.backend_user');
  objeto record;
BEGIN
  -- Tablas y vistas primero: las secuencias de una columna serial o identity se
  -- mueven con su tabla, y cambiarlas por separado da error.
  FOR objeto IN
    SELECT c.oid, c.relkind, c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND pg_get_userbyid(c.relowner) <> destino
      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass
                      AND d.objid = c.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER %s public.%I OWNER TO %I',
      CASE objeto.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW'
        WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END,
      objeto.relname, destino);
  END LOOP;

  FOR objeto IN
    SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S'
      AND pg_get_userbyid(c.relowner) <> destino
      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass
                      AND d.objid = c.oid AND d.deptype IN ('a', 'i', 'e'))
  LOOP
    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO %I', objeto.relname, destino);
  END LOOP;

  -- Enums y dominios (los arrays de cada tipo siguen al tipo).
  FOR objeto IN
    SELECT t.typname, t.typtype FROM pg_type t
    WHERE t.typnamespace = 'public'::regnamespace AND t.typtype IN ('e', 'd')
      AND pg_get_userbyid(t.typowner) <> destino
      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_type'::regclass
                      AND d.objid = t.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER %s public.%I OWNER TO %I',
      CASE objeto.typtype WHEN 'd' THEN 'DOMAIN' ELSE 'TYPE' END, objeto.typname, destino);
  END LOOP;

  FOR objeto IN
    SELECT p.oid::regprocedure AS firma FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND pg_get_userbyid(p.proowner) <> destino
      AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass
                      AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('ALTER ROUTINE %s OWNER TO %I', objeto.firma, destino);
  END LOOP;
END
$$;
