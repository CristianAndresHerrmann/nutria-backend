# Changelog — nutria-backend

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.0.0/) y [Semantic Versioning](https://semver.org/lang/es/).

## [Unreleased]

### Added

- **Origen de cada alimento** (T105; RNF-04). `GET /foods`, `GET /foods/:id` y `POST /foods` suman `own`: `true` si es privado del nutricionista autenticado, `false` si es común. El dueño sigue sin viajar.
- **Análisis estático en la CI** (T103; DA-74, modifica DA-24; RNF-13). `npm run lint` corre oxlint sobre `src` y `scripts`, y falla ante un error o un nombre sin definir. Los tres errores que encontró se resolvieron sin cambiar el comportamiento.
- **Plantilla de PR** (T103), en `.github/pull_request_template.md`.

### Changed

- **Las recetas del seed son comunes a todas las cuentas** (T90; DA-73, modifica DA-34; RF-27, RF-28, RNF-05). Sin migración ni cambios de API. **Requiere correr el seed** después de desplegar.
  - Las 45 privadas de `nutricionista@nutria.com` pasan a `COMMON_RECIPES`: 124 comunes para toda cuenta. Esa cuenta conserva las mismas 130.
  - *Galletas de arroz integral* pasa al catálogo común (234 alimentos). En una base ya cargada, el seed borra el privado de sus cuentas, así no queda repetido. El evaluador de pautas deja de tratarlo como una excepción.
  - Siguen privadas las 5 recetas de control, el ejemplo suelto de cada cuenta del seed y el Kéfir.
  - En `measure-generation`, la cantidad de recetas propias deja de ser comparable con las corridas anteriores.
  - Pruebas: las 45 pasan por los controles de las comunes. Contra Postgres, el seed sobre una base anterior al cambio no deja recetas ni alimentos repetidos, y una cuenta nueva recibe las 124 y ninguna de control, en el selector y en la generación.

### Fixed

- **La búsqueda de alimentos no distingue tildes** (T105; RNF-04). "mani" encuentra "Maní" en `GET /foods` y `GET /admin/foods`. La ñ se compara como n. Sin migración: el servicio compara los nombres (`src/utils/searchText.js`).
- **El nombre repetido de un alimento tampoco distingue tildes** (T105). "Kefir" responde `409` si ya existe "Kéfir", en el alta del nutricionista y en el alta, la edición y el pase al común del administrador. Los repetidos que ya existían no cambian.
  - Pruebas: búsqueda con y sin tilde, aislamiento entre nutricionistas y nombres repetidos, unitarias y contra Postgres.

## [0.0.4] - 2026-12-24

Incremento 4 (ver `docs/cierre-incremento-4.md` en el repo raíz).

### Added

- **El CD a staging falla si el RAG no está disponible** (T78; DA-55). Step "RAG disponible" de `cd-staging.yml`: lee `ia.rag` de `/health/ia` y falla si no viene informado, si está deshabilitado, si no responden la base del corpus o el modelo de embeddings, o si no hay fragmentos. El README suma la carga del corpus en la VM y qué reemplaza el seed.
- **Avisos de variedad del plan** (T84; R-07 a R-09, DA-72; RF-34, RF-44, RF-46). Migración `agrega_hallazgos_de_variedad_del_plan`. Son advertencias: no impiden aprobar.
  - `repeated_recipe` (ítem): la receta ya está en otra opción del plan, de la misma comida o de otra.
  - `identical_option` (opción): los mismos ítems que otra opción, sin importar el orden ni la descripción. No evalúa opciones con recetas, que ya avisa el anterior.
  - `few_options` (comida): menos de 3 opciones con ítems. Señala la comida con la columna nueva `finding.meal_id`, que viaja como `mealId` en `Finding`.
  - `finding_origin_chk` controla qué señala cada tipo.
  - Valen para la propuesta de la IA y para la edición manual. Un borrador anterior los suma al abrirlo; un plan aprobado conserva los suyos.
  - `measure-generation` cuenta los tres y compara las "Comidas con menos de 3 opciones", también contra corridas anteriores. "Sin ningún hallazgo" deja de ser comparable con ellas.
  - Pruebas: `planVariety.test.js` y `validatePlan.test.js` (disparan y no disparan); contra Postgres, el CHECK de cada tipo, y la edición que genera los tres avisos, los corrige y aprueba con avisos.
- **Generación de recetas con IA para un borrador** (T69; DA-70, DA-53; RF-39, RF-41, RF-43, RNF-05, RNF-07). Migración `agrega_generacion_de_recetas`. **Requiere** `nutria-ia` 0.3.0.
  - `POST /patients/:id/plans/:planId/recipes/generate` (`{ mealType }`) devuelve la propuesta con sus hallazgos y guarda solo la traza. Un plan ajeno da 404, y uno aprobado, `409 PLAN_APPROVED`.
  - `POST /patients/:id/plans/:planId/recipes` guarda la receta como la dejó el profesional: privada, con `origin` `ai_generated` y fuera del catálogo, salvo `saveToCatalog: true`. La revalida: con un bloqueo responde `409 RECIPE_HAS_BLOCKING_FINDINGS` y no guarda nada. Una propuesta se usa una sola vez (`409 RECIPE_PROPOSAL_ALREADY_USED`).
  - El borrador acepta una receta fuera del catálogo si se generó para ese plan.
  - `ai_generation` suma `type` (`plan` por defecto) y `recipe_id`. CHECK `ai_generation_recipe_chk` nuevo, y `ai_generation_plan_chk` exige el plan en toda generación de receta. La generación, la traza y la línea base de un plan filtran por `type = plan`.
  - Límite propio: `RECIPE_GENERATION_RATE_LIMIT_MAX` y `RECIPE_GENERATION_RATE_LIMIT_WINDOW_MS`, 20 por hora por defecto.
  - Lo común con la generación del plan pasa a `services/generationCall.js` y `domain/generacion/contextParts.js`, sin cambios en lo que se envía.
  - Pruebas: contexto sin datos identificatorios, catálogo permitido, hallazgos, propuestas inválidas, trazas de fallas y límite; contra Postgres, el plan que conserva su traza y su línea base, el aislamiento, los CHECK y dos incorporaciones simultáneas.
- **Pruebas E2E en los PR** (T75; DA-69). `.github/workflows/e2e.yml` corre en cada PR las pruebas de extremo a extremo del repo raíz, con este repo en el commit del PR: login, ficha del paciente con su primera consulta, receta propia, bloqueo por una alergia nueva, y generar una propuesta, corregir su bloqueo, aprobar, crear un plan nuevo y exportar a PDF. Sin secrets y con el proveedor de IA simulado. No forma parte de `ci.yml`, así que el despliegue a staging no lo espera.
- **Exportación del plan aprobado a PDF** (T64; DA-68, DA-54; RF-32, RF-49, RF-50, RF-52, RF-53; RNF-05, RNF-12). Sin migración.
  - `POST /patients/:id/plans/:planId/export` responde el PDF como descarga. Body opcional: `includeRecipes` e `includeNutritionist` (por defecto `true`) y `season` (`auto` por defecto, `autumn`, `winter`, `spring`, `summer` o `none`). Un plan ajeno responde 404, y un borrador, `409 PLAN_NOT_APPROVED`.
  - La primera exportación completa `first_exported_at`; las siguientes no lo cambian. Si el PDF no se pudo generar, no se registra.
  - Contenido, en A4 y con fuentes embebidas: carátula con la fecha de aprobación, método del plato, textos del plan, comidas con sus opciones, recomendaciones, frutas y verduras de estación y recetas con enlace desde cada opción. No incluye hallazgos, fuentes ni traza: la consulta (`findForExport`) no los trae.
  - Los códigos de fragmento y el aviso interno de recomendaciones omitidas se quitan solo en el PDF (`src/domain/exportacion/patientText.js`); el texto guardado no cambia.
  - `src/assets/plan/seasonalProduce.js`: listas de estación del Manual de la GAPA. La obra y la página quedan como comentario, no se imprimen.
  - `GET` de un plan suma `updatedAt` en cada receta, y el CORS expone `Content-Disposition`.
  - Dependencias: `pdfmake`, y `unpdf` solo para desarrollo.
  - Pruebas: los cortes de estación, la limpieza de textos y el servicio; sobre PDF reales, las secciones, los márgenes, los cortes de página y el tamaño del plan más grande de T41 (menos de 500 KB); en `app.int.test.js`, la fecha que no cambia, el 404 y el 409.
- **Recursos gráficos fijos del plan** (T70; DA-67; RF-33, RF-35). En `src/assets/plan/`, para el PDF de T64.
  - Ilustración del método del plato y carátula A4, dibujos propios en SVG.
  - `index.js` exporta los dos SVG y la posición de los campos de la carátula (nutricionista, paciente y fecha).
  - La carátula no lleva la marca de NutrIA. El nombre de la nutricionista la encabeza y es opcional.
- **HTTPS en el stack local** (T87). Traefik escucha en el 443 con un certificado de mkcert (`npm run certs` desde `nutria/`, en `traefik/certs/`, sin versionar) y redirige el 80 al 443, como en staging.
  - `CORS_ORIGIN` por defecto, el `servers` del spec y la redirección de `swagger.local.nutria.com` pasan a `https://`. Un `.env` con `CORS_ORIGIN=http://local.nutria.com` hay que actualizarlo.
  - `docker-compose.staging.yml` no monta el certificado local: la configuración resultante de staging no cambia.

- **Objetivos múltiples, estado fisiológico y población del paciente** (T79; DA-64). Migraciones `agrega_categorias_de_objetivo` y `agrega_objetivos_multiples_y_estado_fisiologico`.
  - `GoalCategory` suma `maintain_weight`, `gain_weight`, `gain_muscle`, `sports_performance` e `improve_habits`. `patient.goal_categories` (lista, por defecto vacía) reemplaza a `goal_category`: la migración copia el valor anterior y borra la columna. CHECK `patient_goal_categories_weight_chk`: a lo sumo una entre bajar, mantener y subir de peso.
  - `patient` suma `physiological_state` (`pregnancy` o `lactation`), `physiological_state_since` y `physiological_state_until`. CHECKs `patient_physiological_state_since_chk` (estado e inicio van juntos), `patient_physiological_state_until_chk` (el fin no es anterior al inicio y no va sin estado) y `patient_physiological_state_pregnancy_chk` (en embarazo, la fecha probable de parto es obligatoria).
  - Zod (`patient.schema.js`): `goalCategories` sin repetidos y con las de peso excluyentes; el estado con sus fechas, con error por campo. `calendarDate` en `common.schema.js`.
  - `src/utils/age.js`: `ageBand` (niñez hasta 9 años, adolescencia de 10 a 17, persona mayor desde 60, en constantes), `currentPhysiologicalState` y `populationAt`.
  - El contexto de la generación manda `goal_categories` y `population` (la franja y el estado vigentes a la fecha de la generación), nunca la fecha de nacimiento ni las del estado (RNF-07). Las pautas OBE (`componentes.js`) aplican si `goalCategories` incluye `lose_weight`; sin categorías, se cae al texto como antes. `recipePriority`, `adequacy-guidelines` y `measure-generation` usan la lista.
  - Seed: C1 a C8 con categorías según su objetivo, y cuatro casos ficticios nuevos: C9 (persona mayor que quiere subir de peso, con un rechazo y una intolerancia), C10 (embarazo), C11 (lactancia) y C12 (adolescente con rendimiento deportivo). Las fechas de nacimiento y del estado fisiológico de los casos son relativas al día en que corre el seed, así cada caso conserva su edad y su población (las del 10/12/2026) y las mediciones siguen siendo comparables. Una prueba lo verifica con tres fechas distintas.
  - Copia del contrato de IA (`src/schemas/fixtures/ia.openapi.json`) actualizada: `goal_categories` y `population`.
  - Pruebas: schema, `age.test.js`, `buildContext.test.js` (sin fechas en el contexto), `adequacy-guidelines.test.js`, los casos del seed contra la matriz de reglas y sus candidatas, y en `app.int.test.js` el alta con las categorías y el estado, los `400` por campo y los rechazos de los CHECK.

- **Modificaciones del profesional antes de aprobar y traza del plan** (T72; DA-62; RF-41, RF-42; RNF-05, RNF-11). Migración `agrega_modificaciones_del_profesional`.
  - La generación guarda en `ai_generation.proposal` (jsonb) la propuesta tal como se creó el borrador: los siete textos, las comidas, las opciones y los ítems resueltos con sus nombres, y el conteo de los hallazgos iniciales (`proposalSnapshot`). CHECK `ai_generation_proposal_chk`: solo en una generación exitosa.
  - La aprobación compara el plan con esa propuesta, o con el plan de origen si es una copia, y escribe una fila en `plan_modification` en la misma transacción: conservados, agregados, quitados y reemplazados, textos editados, citas quitadas, conteo de hallazgos de la línea base y de la aprobación, y el detalle por comida (`src/domain/trazabilidad/planModifications.js`). Un plan generado antes de T72 queda con línea base `unavailable`, sin conteos. El repositorio rechaza aprobar sin el registro. CHECK `plan_modification_baseline_chk` y `plan_modification_counts_chk`; `UNIQUE (plan_id)`.
  - `GET /patients/:id/plans/:planId/trace` devuelve la generación completa (contexto enviado, respuesta cruda, recuperación y propuesta) y el registro, con `modifiedItemRatio` = (quitados + reemplazados) / línea base. Un plan de otro nutricionista o de otro paciente responde 404.
  - Swagger: la ruta nueva y los esquemas `PlanTrace`, `PlanModificationItem` y `PlanFindingCounts`. La descripción de la aprobación menciona el registro.
  - Pruebas: la comparación en `planModifications.test.js`; la foto de la propuesta en `planGeneration.service.test.js`; el registro según cada línea base y la traza en `plan.service.test.js`; el filtro de las consultas nuevas en `plan.repository.test.js`; en `plan.repository.int.test.js`, el registro en la transacción, la línea base de una copia, los CHECK, el `UNIQUE` y el borrado en cascada; en `planGeneration.service.int.test.js`, generar y aprobar sin cambios contra Postgres; en `app.int.test.js`, el recorrido generar → editar → aprobar → traza, la copia sin cambios, el plan sin propuesta y el aislamiento de la ruta; el serializer y la validación de la ruta.

- **Aprobación, inmutabilidad y versionado del plan** (T63; DA-61; RF-41, RF-42, RF-44, RF-45, RF-46, RF-48, RF-53; RNF-05, RNF-11). Migración `agrega_aprobacion_y_versionado_del_plan`.
  - `plan_status` suma `approved` (sin estado de revisión ni de entregado, RF-48). `plan` suma `version`, `previous_plan_id`, `approved_at`, `missing_data_confirmed_at` y `first_exported_at` (este último lo completa T64). La migración numera los planes existentes de cada paciente por fecha de creación.
  - `version` numera los planes de cada paciente desde 1, generados o copiados, con `UNIQUE (patient_id, version)`. La fila del paciente se bloquea al calcularla, así dos generaciones simultáneas no repiten el número. Los borradores no se borran: quedan como historial.
  - La FK compuesta `(previous_plan_id, patient_id, nutritionist_id) → plan(id, patient_id, nutritionist_id)`, con `NO ACTION`, impide vincular un plan de otro paciente o de otro nutricionista. CHECK `plan_approval_chk` (`approved_at` si y solo si `status = approved`), `plan_missing_data_confirmation_chk`, `plan_first_export_chk`, `plan_version_chk` y `plan_previous_plan_chk`.
  - `POST /patients/:id/plans/:planId/approve` revalida el plan con las condiciones vigentes del paciente. Con un bloqueo responde `409 PLAN_HAS_BLOCKING_FINDINGS` (`details.blockingCount`) y guarda los hallazgos recién calculados; las advertencias no frenan. Sin patologías, alergias, intolerancias ni medicación exige `confirmMissingClinicalData: true` (si falta, `400` en el campo) y registra la fecha. Registra `approved_at`, y los hallazgos quedan como los del momento de la aprobación. Un plan ya aprobado responde `409 PLAN_APPROVED`; uno editado mientras se aprobaba, `409 PLAN_CHANGED`.
  - Un plan aprobado es inmutable: `PUT` responde `409 PLAN_APPROVED`, y `replaceDraft`, `replaceFindings` y `approve` filtran por `status = draft` en el repositorio. `GET` no lo revalida.
  - `POST /patients/:id/plans/:planId/copy` crea un borrador con la versión siguiente, vinculado al plan aprobado de origen, con los textos, comidas, opciones e ítems copiados (con las copias del catálogo de DA-16) y revalidado con las condiciones actuales. No copia las citas ni la traza de la generación. Un borrador no se copia, se edita: responde `409 PLAN_NOT_APPROVED`.
  - `GET /patients/:id/plans` devuelve `version`, `approvedAt`, `previousPlan` y `current` (el último aprobado), de la versión más nueva a la más antigua. El detalle suma `version`, `previousPlanId`, `previousPlan`, `approvedAt`, `missingDataConfirmedAt` y `firstExportedAt`.
  - Swagger: las dos operaciones nuevas, `PlanStatus`, `PlanVersion`, `PreviousPlan`, las respuestas `PlanApproved` y `PlanApprovalConflict`, y `ApprovePlanInput` generado del schema Zod.
  - Pruebas: en `plan.service.test.js`, aprobar con bloqueo, con solo advertencias, sin datos clínicos con y sin confirmación, un plan ya aprobado o editado, editar un aprobado, copiar un aprobado, el rechazo de copiar un borrador y el plan vigente; en `plan.repository.test.js`, el filtro de `approve` y `createCopy` y el cálculo de la versión; en `plan.repository.int.test.js`, la numeración (también concurrente), la inmutabilidad en el repositorio, los CHECK, la FK del vínculo, el aislamiento y el borrado en cascada; en `app.int.test.js`, el recorrido generar → copiar el borrador (409) → editar → aprobar → crear plan nuevo y el aislamiento de las rutas nuevas; en `app.test.js`, la validación de la entrada.

- **La sección de cada fragmento recuperado queda en la traza** (T51). `retrieval.fragments[].section`, que el servicio de IA manda desde su plantilla `plan_proposal_v12`, se acepta y se guarda en `ai_generation.retrieval`. Es opcional: una traza anterior no lo tiene. `measure-generation` la registra en los fragmentos de cada generación. La API no expone la recuperación, así que su contrato no cambia. Copia del contrato de IA (`src/schemas/fixtures/ia.openapi.json`) actualizada.
- **Pautas de preferencia de la GAPA en la evaluación** (T51). `adequacy-guidelines.js` suma PA-GEN-12 a 16, que se aplican a todos los pacientes y solo informan, sin umbral:
  - **PA-GEN-12:** de las grasas del plan, el % saludable (aceites, frutas oleosas, frutos secos y semillas) frente a grasas sólidas y mayonesa.
  - **PA-GEN-13:** de las carnes rojas, el % de cortes magros (CM-06).
  - **PA-GEN-14:** de los quesos, el % de blandos (CM-11, nuevo).
  - **PA-GEN-15:** el % de opciones con consumo opcional, en total y por tipo: grasas sólidas o mayonesa, azúcar y dulces, galletitas dulces y pastelería.
  - **PA-GEN-16:** el % de opciones con sal, caldo o fiambres, y el % de almuerzos y cenas con un condimento que reemplace la sal.

  `foodRatio` mide ahora qué parte de un componente es de otro (por ejemplo, de las grasas, las saludables). Prueba en `adequacy-guidelines.test.js`. Fuentes y criterios en `docs/pautas-de-adecuacion.md`.
- **Recetas candidatas ordenadas según lo que necesita el paciente** (T51, DA-60). `buildContext` ya no ordena las recetas por nombre: `src/domain/generacion/recipePriority.js` las agrupa por comida y, dentro de cada una, las ordena por tres niveles:
  1. las pautas de las patologías y del objetivo del paciente, restando las recetas con algo que una regla de su patología modera;
  2. sus preferencias (condiciones `preference` sobre un alimento o un grupo);
  3. las pautas generales (suma lo que la GAPA prefiere, resta lo que pide limitar) y la composición esperada de la comida (DA-29).

  A igual puntaje decide el azar (`Math.random`, inyectable). La IA elegía en buena parte por la posición en la lista; así, la posición dice cuánto le sirve la receta a ese paciente. No saca ni agrega recetas, y el contrato con `nutria-ia` no cambia. `planGeneration.service` le pasa la jerarquía completa de grupos y las reglas que moderan. Pruebas en `recipePriority.test.js` y `buildContext.test.js`.
- **Componentes de las pautas compartidos** (T51, DA-60). Qué cuenta para cada pauta pasa de `scripts/adequacy-guidelines.js` a `src/domain/pautas/componentes.js`, que usan la generación y la evaluación. Integral (CM-04) y descremado (CM-05) pasan a ser reglas (un cereal con fibra, salvo las excepciones; "descremado" en el nombre, más la Ricota), así cuentan también los alimentos propios de cada nutricionista. Sobre el catálogo del seed dan las mismas listas (prueba en `adequacy-guidelines.test.js`).
- **`measure-generation` cuenta los alimentos propios** (T51): cuántos ítems de alimentos propios de la cuenta de los casos tiene cada propuesta (`recipes.ownFoods`) y su columna en la tabla de recetas.
- **Catálogo del seed alineado con las pautas** (T51):
  - Alimento común *Queso fresco descremado*. Yogur natural y queso fresco pasan a descremados en 12 recetas comunes y 2 propias, con los mismos nombres.
  - La nutricionista 1 suma el alimento propio *Galletas de arroz integral*, junto al *Kéfir* que ya tenía, y tres recetas propias de desayuno y merienda sin TACC, dos de ellas con ese alimento. Los alimentos propios pasan a `PRIVATE_FOODS` de `private-recipes.js`.
  - Pescado graso: dos recetas comunes (caballa con papa y huevo; sardinas con papas) y dos propias (quinoa con caballa; caballa al horno con batata).
  - Condimentos en lugar de sal (PA-GEN-16, PA-HTA-02): cada receta común y propia de almuerzo y cena lleva una hierba o especia. Se sumaron en 60 que no tenían ninguna (37 comunes y 23 propias), con la que corresponde a la preparación y nombrada en su paso. Un test del seed lo exige. En la medición, las opciones de almuerzo y cena con condimento pasan de 13,6 % a 80,9 %.
  - El seed carga los alimentos propios antes que las recetas propias, para que estas puedan usarlos. Pruebas de las recetas del seed con los alimentos propios.
  - *Galletas de arroz integral* cuenta como integral por la regla de CM-04 y como sin gluten por la lista de PA-CEL-02. El evaluador no exige que esté en el catálogo (`ACCOUNT_FOODS`), porque otra cuenta no la ve.

- **`measure-generation` mide el RAG** (T51; DA-55). Por generación guarda:
  - la recuperación de la traza: estado, motivo, duración y fragmentos con su documento y página;
  - las citas del plan, leídas de `plan_citation`, y los dos textos que pueden citar;
  - cuántos textos de la IA tienen una marca de cita entre corchetes;
  - si una salida inválida se rechazó por sus citas. Repite sobre la respuesta cruda el control de existencia de `nutria-ia`.

  Una generación con la recuperación `unavailable` cuenta como falla de la corrida (DA-55, punto 5). Se agregan dos tablas:
  - **Recuperación y citas:** estados, P95 de la recuperación, fragmentos, rechazadas por citas con su intervalo, propuestas con citas y con marcas.
  - **Diagnóstico por etapa de cada pauta:** si llegó un fragmento de su página, si se citó, y el cumplimiento cuando llegó y cuando no. Las páginas de cada pauta están en `GUIDELINE_SOURCES` de `adequacy-guidelines.js`.

  `--compare` suma el intervalo de Newcombe de la diferencia sobre todos los casos en común, y los tokens de salida, el overhead y la recuperación como informativos. `--from <json>` compara dos corridas guardadas sin generar. Pruebas en `measure-generation.test.js`.

- **Traza de la recuperación y citas del plan** (T50; DA-55; RF-41, RNF-05, RNF-11). Migración `agrega_recuperacion_y_citas_del_plan`.
  - `ai_generation` guarda la recuperación que devuelve el servicio de IA tal como llega, en `retrieval` (jsonb): estado, motivo, versión del corpus, modelo, versión de la consulta, consultas, duración y fragmentos con sus oraciones. El estado se repite en `retrieval_status`. Se guarda también en las generaciones fallidas que llegaron al proveedor (DA-31), incluidas las rechazadas por citas inválidas. CHECK `ai_generation_retrieval_chk`: las dos columnas presentes o las dos null (generación anterior a T50 o servicio sin RAG).
  - Tabla `plan_citation`: cada cita del plan con el texto al que corresponde (`situational_diagnosis` o `contextual_recommendations`), la generación que la produjo, la obra, la página y las oraciones citadas. El texto citado lo arma el backend con `retrieval.fragments[].sentences` (`src/domain/generacion/citations.js`), sin consultar la base del corpus. CHECK `plan_citation_sentences_chk`.
  - `GET` y `PUT /patients/:id/plans/:planId` devuelven `citations` (las vigentes, con `field` en camelCase, obra, página y oraciones) y `generation.retrievalStatus`. El motivo, los fragmentos y el resto de la recuperación quedan en la base.
  - `PUT /patients/:id/plans/:planId` exige `citationIds`, las citas vigentes que se conservan. Una que no va se marca con `removed_at` y no se borra, así la traza conserva la cita original. Editar los textos no toca las citas. Una cita de otro plan, ajena o ya quitada da `400` en `details.fields.citationIds`.
  - Pruebas: `citations.test.js`; en `planGeneration.service.test.js`, la recuperación y las citas guardadas, el estado `unavailable` con su motivo y las fallas con su recuperación; en `plan.repository.int.test.js`, las citas colgadas de la traza, quitar una cita y editar el texto sin romper la traza, y los dos CHECK; en `app.int.test.js`, el recorrido por la API, lo que no viaja al cliente y el aislamiento de las citas entre nutricionistas.

- **El backend acepta las citas y la recuperación del RAG** (T49; DA-55; DA-58). `iaProposal.schema.js` valida `proposal.citations[]` (estricta: `field` solo `situational_diagnosis` o `contextual_recommendations`, `fragment_code` `F<n>`, de 1 a 5 oraciones sin repetir; opcional, `[]` por defecto) y `generation.retrieval` (opcional, para un servicio de IA anterior). Además comprueba que cada cita nombre un fragmento de `retrieval.fragments` y oraciones que existan: si no, la generación es una salida inválida (`503 IA_UNAVAILABLE`, `invalid_output`), con su traza.
  - `GET /health/ia` suma `ia.rag`, lo que informa el `/health` del servicio de IA (`null` si la versión no lo informa).
  - Contrato de IA regenerado (`src/schemas/fixtures/ia.openapi.json`, versión 0.2.0). La prueba de contrato ignora el tope de entero seguro que Zod pone en los enteros.
  - Pruebas en `planGeneration.service.test.js`: se acepta una respuesta con citas y recuperación; una cita con un código no enviado, una oración inexistente, un texto que no puede citar, oraciones repetidas, un código mal formado o sin recuperación es una salida inválida.

- **Base del corpus del RAG separada de la operativa** (T47; DA-55, punto 8; DA-57). `postgres/bases-y-roles.sql`, idempotente, crea en el mismo Postgres la base `nutria_rag` con la extensión `vector` y sus dos roles, sin `SUPERUSER`, `CREATEDB` ni `CREATEROLE`: `nutria_rag` (dueño, para la ingesta) y `nutria_rag_lectura` (solo `SELECT`, con la sesión en solo lectura). Ninguna base da `CONNECT` a `PUBLIC`.
  - Lo corre el servicio `postgres-setup` (perfil `tools`) con el administrador: `npm run db:bases` desde `nutria/`, al principio de `up`, `dev` y los comandos `db:*`, y `deploy-staging.sh` antes de cada despliegue, junto con el esquema de `nutria-ia` (servicio `ia-rag`).
  - `ia` recibe solo `RAG_DATABASE_URL`, con el rol de lectura, y espera a `postgres` en estado healthy.
  - El contenedor del backend ya no recibe `POSTGRES_PASSWORD` ni las contraseñas de los roles: `env_file` carga todo `.env`, y el compose las vacía en su `environment`.
  - Prueba `scripts/database-isolation.int.test.js`: el rol del backend no es superusuario, su contenedor no tiene esas contraseñas, y Postgres le niega la conexión a `nutria_rag`.
  - **Requiere** `BACKEND_DB_USER`, `BACKEND_DB_PASSWORD`, `RAG_DB_PASSWORD` y `RAG_DB_LECTURA_PASSWORD` en `.env`, también en la VM de staging **antes** de desplegar. Sin ellas, el compose no arranca.

- **Límite de generaciones de plan por nutricionista** (T73, DA-53). `POST /patients/:id/plans/generate` acepta 20 generaciones por hora por nutricionista, configurables con `PLAN_GENERATION_RATE_LIMIT_MAX` y `PLAN_GENERATION_RATE_LIMIT_WINDOW_MS`. Superado el límite, responde `429 GENERATION_RATE_LIMITED` con `details.retryAfterSeconds`, sin llamar a la IA. El contador es por nutricionista del token: otro nutricionista no se ve afectado. Un body inválido no consume cupo; una generación que falla sí. El contador vive en memoria, como el del login, y se reinicia con el contenedor. `measure-generation` aborta la corrida si recibe ese 429, con un mensaje que indica qué variable subir.
- **Matriz de reglas por patología ampliada con las guías del corpus** (T55, DA-51). Suma 11 reglas, todas `moderate` (advierten y no bloquean), cada una con su cita en `docs/reglas-clinicas.md`:
  - **Hipertensión:** Aceitunas (Manual GAPA p. 48, "limitar") y Mayonesa, Mostaza y Kétchup (la misma cita que la salsa de soja).
  - **Diabetes:** el grupo Fiambres y embutidos, Mayonesa, Kétchup, Mostaza, Salsa de soja y Chocolate (GPC DM2 p. 251, ultraprocesados), y Margarina (p. 252, grasas no saludables).
  - **Celiaquía:** no cambia; la lista de alimentos con TACC se revisó y está completa.
  - Las recetas candidatas no cambian. Por DA-43, a un paciente con diabetes o hipertensión no se le ofrecen a la IA los grupos que contienen lo que ahora se modera, por ejemplo "Carnes, pescados y huevos" en diabetes o "Frutas" en hipertensión. Sus subgrupos aptos sí se ofrecen.
  - Sin migración: **requiere volver a correr el seed**, también en staging.
- **`measure-generation` mide la validez nutricional de cada propuesta** (T58, DA-44). Sobre cada generación válida, con el catálogo del motor:
  - **Tipo de opción** por comida: con receta (y cuántas suman otros ítems) o armada.
  - **Recetas repetidas** en la misma propuesta, entre comidas y dentro de una comida.
  - **Factibilidad:** recetas que el caso no puede hacer con su equipamiento. El perfil sale de la ficha del paciente (T62). Las recetas que superan sus minutos por día se cuentan solo como dato ("Superan los minutos del paciente (dato)"), porque el tiempo es una referencia de la receta y puede cocinarla otra persona (DA-50).
  - **Cumplimiento de las pautas de adecuación de T57** por caso (`scripts/adequacy-guidelines.js`): PA-GEN, PA-DM2, PA-HTA, PA-CEL y PA-OBE, con los criterios CM-01 a CM-10.
  - **Categorías por comida y hallazgos por tipo y severidad.**
  - **Experimento de objetivo:** `--goal`, repetible y con un solo caso, cambia el objetivo del paciente antes de cada generación y restaura el original al terminar.
  - **N=10 por defecto** (antes 5).
  - **Caso C8 "Bajar de peso"** en el seed (ficticio, sin condiciones), para que la medición ejercite las pautas OBE. Requiere volver a correr el seed.
  - **Intervalos de Wilson al 95 %**, **armadas incompletas** (opciones armadas con hallazgo de composición) y **`--compare <JSON>`**, que compara con la corrida anterior sobre los casos en común y marca las diferencias que superan el ruido.
  - Sin cambios de API, esquema ni editor: las pautas no generan hallazgos (DA-41).
- **Categoría del objetivo del paciente** (T61, DA-49). Campo opcional `goalCategory` (`lose_weight` u `other`) en `POST/PUT /patients`, además del texto libre del objetivo. Migración `agrega_categoria_de_objetivo_al_paciente` (enum `goal_category`). Viaja a nutria-ia como `goal_category`. Solo hay categorías para los objetivos con pautas de adecuación documentadas (T57). `measure-generation` aplica las pautas OBE según la categoría (CM-08) y, en el experimento de objetivo, cambia también la categoría. C8 tiene `lose_weight` y los demás casos `other`. Requiere la versión de nutria-ia que declara el campo.
- **Equipamiento y minutos por día estructurados en la ficha del paciente** (T62, DA-48). Campos opcionales `hasOven`, `hasStovetop`, `hasMicrowave` y `cookingMinutesPerDay` (entero de 1 a 1440) en `POST/PUT /patients`. Migración `agrega_equipamiento_y_tiempo_de_cocina_al_paciente`, con el CHECK `patient_cooking_minutes_per_day_chk`. Un `false` saca las recetas de ese método de la generación y de `GET /recipes?patientId=`; `null` no filtra. Los minutos viajan a nutria-ia como `cooking.minutes_per_day` y no filtran. Los casos del seed traen los datos, y `measure-generation` arma con ellos el perfil de factibilidad. Requiere la versión de nutria-ia que declara los campos.
- **La IA recibe la composición esperada, lo que garantiza cada grupo y los ingredientes de las recetas** (T60, DA-47). El contexto de la generación suma `expected_composition` (desde `MEAL_COMPOSITION`, la configuración del motor), `catalog.food_groups[].categories` (con `groupCategories` del motor) y `candidate_recipes[].ingredients` (códigos de alimentos que ya viajan). Las opciones armadas incompletas bajan de 51 % a 8 %, con 17 % más de tokens de entrada. Requiere la versión de nutria-ia que declara los campos: se despliega primero nutria-ia.
- **El plan generado trae textos que no redacta la IA** (DA-43):
  - **Recomendaciones clínicas:** se copian las vigentes de las patologías del paciente, comunes y propias del nutricionista, desde el catálogo de Recomendaciones. Antes quedaban vacías. Si no entran todas en el tope del texto, se copian enteras las que caben y el texto avisa cuántas quedaron afuera.
  - **Texto de uso del plan,** al principio de las recomendaciones generales: las opciones de cada comida son alternativas (elegir una sola), y almuerzo y cena se arman con el método del plato (GPC DM2, p. 248).
  - El profesional puede editar los dos.
- **Recomendación común "Alimentación reducida en sodio" para Hipertensión** en el seed, con las indicaciones de la GPC HTA (p. 14) citadas textualmente, incluida la de preferir envasados sin el sello "exceso en sodio". Es la premisa del catálogo para panes, quesos, conservas y aceitunas (DA-43). Origen S, pendiente de T65. Reemplaza el ejemplo ficticio de esa patología. El seed da de baja las recomendaciones comunes que salen de su lista, como ya hacía con las reglas.
- **El CD a staging detecta el proveedor de IA simulado** (T74). `GET /health/ia` reenvía `ia.provider` e `ia.model` (`null` si la IA desplegada no los informa) y `cd-staging.yml` suma el step "Proveedor de IA real", que falla con `fake` o sin informar. No llama al proveedor. Requiere la versión de nutria-ia que los informa: se despliega primero nutria-ia.
- **Catálogo de recetas ampliado para probar la generación.** El seed carga 77 recetas comunes (suma 60) y 45 privadas nuevas de `nutricionista@nutria.com`: 40 elaboradas y 5 de control, que llevan a propósito un alimento alcanzado por una regla de diabetes o hipertensión. Son datos ficticios con origen V, sin validación profesional.
- `measure-generation` audita las recetas de cada generación frente a las candidatas de la traza: propias o comunes, de control, fuera de las candidatas o en una comida para la que no se ofrecen.
- Pruebas del filtro real de la generación con el catálogo real del seed para los casos C1 a C7 y las dos cuentas, y de integración contra Postgres: la generación de una cuenta no recibe las recetas privadas de otra, ni el plan ni la traza las contienen.

- **Hallazgo por receta fuera de su tipo de comida** (T54; R-06, DA-40). El motor advierte (`warning`) cuando un ítem de receta está en una comida que no figura entre los tipos de comida de la receta, tanto en la propuesta de la IA como en la edición manual. Migración `agrega_hallazgo_de_receta_fuera_de_su_comida`: valor `meal_type_mismatch` en `finding_type` y rama nueva en `finding_origin_chk` (señala un ítem).
- **Error controlado con un catálogo demasiado grande para la IA** (T54; DA-40). Si las recetas candidatas pasan de 200 (o los alimentos de 2000, o los grupos de 500), `POST /patients/:id/plans/generate` responde `422 GENERATION_CATALOG_TOO_LARGE` con `details: { kind, count, limit }`, sin llamar a la IA ni dejar traza. Antes respondía `500`.

### Changed

- **El backend se conecta con un rol propio, sin superusuario** (T47, DA-57): `BACKEND_DB_USER`, dueño de la base operativa y de sus objetos, con `CREATEDB` para la base sombra de `prisma migrate dev` y para `nutria_test`. `POSTGRES_USER` queda solo para `postgres-setup`, `psql` y pgAdmin. La primera corrida de `postgres-setup` pasa al rol nuevo la base, su esquema `public` y sus tablas, secuencias, tipos y funciones (los de extensiones no), sin borrar datos. La CI corre el mismo script y usa ese rol.

- **Galletitas dulces simples y Bizcochos de grasa pasan a `complementary`** (T56, DA-52). La GAPA los pone entre los alimentos de consumo opcional (pp. 106 y 167). Antes tenían `carbohydrate` y completaban el hidrato de una opción.
  - El ítem de grupo "Galletitas y cereales de desayuno" deja de garantizar el hidrato, en el motor (R-03, R-04) y en las categorías del grupo que recibe la IA. Las galletitas de agua, integrales, de salvado y sin TACC conservan `carbohydrate`.
  - Ninguna receta usa esos dos alimentos. Los planes guardados conservan su copia de las categorías.
  - Sin migración: **requiere volver a correr el seed**, también en staging.
- **`measure-generation`: el tiempo de la receta deja de contar como infactible** (DA-50). Solo el equipamiento hace infactible una receta; las que superan los minutos por día del paciente se informan como dato, y la columna "Sin dato" pasa a "Sin método de cocción".
- **La generación tampoco ofrece los grupos que contienen un alimento a moderar** (DA-43). Por ejemplo, "Carnes, pescados y huevos" no llega a un paciente hipertenso, porque incluye los fiambres, y el motor no advierte un ítem de grupo más amplio que la regla (DA-30).
  - El alimento moderado, sus recetas y los subgrupos aptos (Carnes, Aves, Pescados) se siguen enviando, y el motor advierte el alimento moderado.
  - Extiende DA-40, que solo cubría las reglas prohibitivas.
- **Los textos del plan admiten hasta 10000 caracteres** (antes 4000), en `PUT /plans/:id` y en el editor. Las recomendaciones generales suman el texto de uso, y las clínicas se copian del catálogo: así un borrador generado se sigue pudiendo guardar tal cual.
- **Correcciones del catálogo del seed por las pautas de adecuación** (DA-42). Son datos ficticios con origen V o S, sin validación profesional.
  - **Categorías:** ninguna fruta aporta `carbohydrate` (la banana lo pierde, porque no reemplaza al hidrato del plato), y las legumbres secas y en conserva lo suman. Alimento nuevo: Copos de maíz sin TACC. Ajo y queso rallado vuelven a `vegetable` y `protein`: como `complementary`, dejaban sin categoría a los ítems de grupo Lácteos, Quesos y "Bulbos, raíces y tallos", y "un lácteo y pan" advertía en el desayuno.
  - **Reglas:** Copos de maíz sin azúcar, `prohibited` en celiaquía, porque suelen llevar malta de cebada. Salsa de soja, `moderate` en hipertensión (GPC HTA p. 14; Manual GAPA p. 18).
  - **Recetas:** 5 recetas comunes ajustan ingredientes sin cambiar de nombre. Los dos licuados con banana suman avena arrollada, el yogur con banana suma copos sin TACC, los fideos con brócoli suman ricota, y el yogur con copos y mango usa los copos sin TACC.
  - **Pruebas:** `clinical-cases.rules.test.js` corre el motor con las categorías reales del seed. Controla que un lácteo, un queso, un bulbo y una legumbre como ítems de grupo completen la opción, y que la fruta no complete el hidrato.
  - **Cómo se aplica:** sin migración. Hay que volver a correr el seed, también en staging. Los planes guardados conservan su copia de categorías.
- **La generación ya no ofrece grupos amplios** (T54; DA-40). Un grupo cuyo subárbol contiene un alimento comprendido en una condición o en una regla prohibitiva del paciente (incluidos los dados de baja) no se envía a la IA: "Cereales y derivados" no llega a un paciente celíaco, ni "Carnes, pescados y huevos" con rechazo de "Pescados". Los alimentos aptos de esos grupos se siguen enviando, sin `group_code`. Requiere la versión de nutria-ia que admite `group_code` opcional: se despliega primero nutria-ia.
- **Las recetas con un ingrediente dado de baja no se ofrecen** ni a la IA ni en el selector del editor (`GET /recipes?patientId=`) (T54; DA-40). Sin `patientId`, la pantalla de Recetas las sigue mostrando para poder corregirlas.
- **`GET /recipes?patientId=` excluye las recetas alcanzadas por una regla prohibitiva de las patologías del paciente**, con el mismo criterio que la generación. Las reglas a moderar se siguen ofreciendo y advierten al guardar.
- **El objetivo del paciente viaja a nutria-ia** en el campo `goal` del contexto, con el filtro de datos identificatorios y el tope de los demás textos libres. Requiere la versión de nutria-ia que declara el campo: se despliega primero nutria-ia.
- El filtro por grupo de alimentos comparte la resolución de descendientes entre los servicios de nutricionista y administrador. Conserva el resultado vacío para grupos inexistentes y no carga grupos sin filtro. Pruebas de caracterización de filtros y propagación HTTP de errores, sin cambios en contratos ni reglas clínicas.

### Fixed

- **Redacción de los avisos de composición** (T84). Decían "proteína y hidrato" y ahora dicen "proteína e hidrato". Un borrador se corrige al abrirlo; un plan aprobado conserva el texto con el que se aprobó.
- **Pruebas inestables** (T85).
  - La prueba del límite de generaciones (`src/app.test.js`) fija su propio límite. Antes generaba tantos planes como dijera `PLAN_GENERATION_RATE_LIMIT_MAX`, y con el valor alto que se usa para medir superaba los 5 s y fallaba siempre.
  - La prueba del seed (`scripts/seed.int.test.js`) tiene un tope propio de 90 s, y de 30 s por cada corrida del seed. Con los 15 s de la suite fallaba a veces por tiempo.

### Removed

- `docker-compose.staging.yml` deja de pasarle `VITE_ENV_LABEL` al build del frontend, que ya no muestra el aviso de entorno de prueba.

### Security

- `glob` 14.0.8 y `minimatch` 11.0.11 por `overrides` (los trae `swagger-jsdoc`, que fija una versión vulnerable), por GHSA-3g3m-2fjr-6pw4, GHSA-g3hv-75wg-m249 y GHSA-c859-jr93-m5j4 (T64). Con esa versión de `glob`, `cross-spawn` deja de instalarse.
- Dependencias actualizadas para que `npm audit --audit-level=high` de la CI vuelva a pasar, después de advisories nuevos:
  - `cross-spawn` 7.1.2 (crítico, GHSA-ghv9-86vm-4v8m), dependencia transitiva de `swagger-jsdoc`. Dentro de su rango: solo cambia el lockfile.
  - `effect` 3.22.6 (alto, GHSA-7589-6fvf-x4pw), con un `overrides`. `@prisma/config` 6.19.3 fija la 3.21.0, y la salida que propone npm es bajar a Prisma 6.12. Es un cambio menor dentro de la 3.x. Sacar el override cuando se suba de Prisma, igual que el de `deepmerge-ts`.
  - `vite` 8.4.4 (crítico, GHSA-p4f5-76q4-ffq7), dependencia de `vitest`, solo de desarrollo, y `semver` 7.8.6 (moderado, GHSA-rfgr-cjwv-66j6), de `jsonwebtoken` (T85). Dentro de sus rangos: solo cambia el lockfile.
  - Siguen 3 advisories moderados de `glob` y `minimatch` (vía `swagger-jsdoc`). No frenan la CI, y la única salida de npm es bajar `swagger-jsdoc` a 6.2.8.

## [0.0.3] - 2026-11-01

Incremento 3 (ver `docs/cierre-incremento-3.md` en el repo raíz).

### Added

- Cierre del Incremento 3 (T42; RNF-08, RNF-13). Revisión completa en `docs/cierre-incremento-3.md` del repo raíz.
  - Suites en verde dentro de Docker y recorrido contra la API real: el admin crea una cuenta, la nutricionista genera con el proveedor real, edita y revalida, y el aislamiento del plan se verifica con los dos nutricionistas del seed.
  - README, sección "Staging": el `.env` de `nutria-ia` en la VM lleva el proveedor real (`AI_PROVIDER`, `AI_MODEL`, `AI_REASONING_LEVEL`, `AI_PROVIDER_TIMEOUT_SECONDS` y la clave). Sin `AI_PROVIDER`, el servicio arranca con el proveedor simulado y el smoke test del CD no lo detecta. Se suman a "Operación" la recarga del seed después de un despliegue que cambia catálogos, reglas o casos, y la consulta que confirma el proveedor usado.

- Curado del catálogo desde el panel del administrador (T25; RF-04, RF-24, RF-25, RNF-05; DA-37). Decisión completa en `docs/decisiones/curado-del-catalogo-por-el-administrador.md` del repo raíz.
  - Migración `agrega_alta_y_autor_de_alimentos`:
    - `food.created_at` y `food.created_by_id` (FK a `nutritionist`, `RESTRICT`).
    - En los privados existentes, `created_by_id` se completa con su dueño. Su `created_at` queda con la fecha de la migración, porque no hay un dato anterior.
    - El alta de un privado, por la API o por el seed, guarda al autor. Los comunes quedan sin autor.
  - Rutas nuevas, todas bajo `/admin` y solo para el administrador. Un nutricionista recibe `403`, y el test de 403 cruzados las cubre.
    - **Grupos:** `GET`, `POST /admin/food-groups` y `PUT /admin/food-groups/:id`, con grupo padre.
      - Un grupo dentro de sí mismo o de uno de sus subgrupos, a cualquier profundidad, da `400` en `details.fields.parentId`. Usa `wouldCreateCycle` de `src/utils/foodGroupTree.js`.
      - Un padre inexistente también da `400`.
    - **Patologías:** `GET`, `POST /admin/pathologies` y `PUT /admin/pathologies/:id`, con nombre y descripción.
    - **Alimentos:**
      - `GET /admin/foods` trae los comunes y los privados de todos, incluidas las bajas. Acepta `owner` (`common` o el id de un nutricionista), `search` y `groupId`.
      - `GET /admin/foods/:id`.
      - `POST /admin/foods` da de alta un común.
      - `PUT /admin/foods/:id` corrige el nombre, el grupo y las categorías, y con `active` da de baja o reactiva. Un `nutritionistId` en el body da `400`.
      - `POST /admin/foods/:id/promote` pasa un privado al común con el mismo id y conserva quién lo cargó. Acepta un `name` opcional para renombrarlo en la misma operación.
    - **Actividad:** `GET /admin/catalog-activity` lista qué alimento cargó cada nutricionista y cuándo, sigan privados o hayan pasado al común. Acepta `nutritionistId`. De la cuenta viajan solo el id y el nombre, y nada de pacientes ni de planes.
  - Nombre duplicado, sin distinguir mayúsculas: `409 CONFLICT` en `details.fields.name`.
    - Un privado no repite un común ni otro privado de su dueño.
    - Un común no repite otro común ni un privado vigente de otro nutricionista. El mensaje pide renombrar o dar de baja ese privado.
    - Al pasar un privado al común, tampoco puede repetir otro privado de su dueño, aunque esté dado de baja.
    - En la edición, el nombre se controla solo si cambia o si el alimento se reactiva.
    - Grupos y patologías tampoco repiten nombre.
    - Pasar al común uno que ya es común también da `409`.
  - Los planes conservan la copia del nombre y las categorías del alimento corregido (DA-16) hasta que se vuelve a guardar el borrador.
  - La respuesta de `/foods` para el nutricionista no cambia: no expone `createdAt` ni `createdById`.
  - Capas nuevas:
    - `foodAdmin.service`, el `adminCatalog.controller` y `adminCatalog.routes`.
    - Los schemas `foodGroup.schema` y `pathology.schema`, más los nuevos de `food.schema`.
    - En el OpenAPI: `AdminFood`, `CatalogActivityEntry`, `AdminFoodConflict`, `FoodGroupConflict` y `PathologyConflict`.
    - `foodGroup.service` y `pathology.service` suman el alta y la edición.
  - Pruebas:
    - Unitarias de ciclos, padre inexistente y nombre duplicado → `CONFLICT` al crear, al editar y al pasar al común.
    - Las consultas del repositorio, los serializadores y la validación de las rutas.
    - De punta a punta contra Postgres en `app.int.test.js`:
      - El admin corrige las categorías y el grupo de un privado, y el plan conserva su copia.
      - El ciclo de grupos da `400` y no cambia la base.
      - El paso al común: el choque, el renombre y la autora en la actividad.
      - Los duplicados al editar.

- Reglas clínicas por patología (T35; RF-43, RF-47; riesgos 2 y 15; DA-36). La matriz, sus fuentes y su origen (S, sin entrevista) están en la ficha R-05 de `docs/reglas-clinicas.md` del repo raíz.
  - `scripts/seed-data/clinical-rules.js`: 37 reglas, cada una con una fuente bibliográfica con páginas.
    - Celiaquía: 27 alimentos con trigo, avena, cebada o centeno, `prohibited`. La avena sin TACC, `moderate`.
    - Diabetes: azúcares y dulces, `moderate`.
    - Hipertensión: caldo en cubo, `prohibited`. Sal fina y el grupo Fiambres y embutidos, `moderate`.
  - El seed carga las reglas por patología y alimento o grupo, las pone al día y da de baja (`active = false`) las que salen de la matriz. No las borra, porque los hallazgos las referencian. No hay migración: el origen de cada regla queda en la documentación.
  - Motor de reglas: nuevo `src/domain/reglas/pathologyRule.js`. Un ítem comprendido en una regla vigente de una patología del paciente genera un hallazgo `pathology_rule` con `clinicalRuleId`. El criterio de "comprendido en" es el de la condición directa. El hallazgo es `blocking` si la regla es `prohibited` y `warning` si es `moderate`, y su mensaje nombra la patología y la fuente.
  - `validatePlan` recibe `rules`. `planValidation.service.loadInputs` carga las reglas con `clinicalRule.repository.findActiveForPathologies`, de las dos severidades, y la comparación de hallazgos en `revalidate` incluye `clinicalRuleId`.
  - `ruleScopes` pasa de `allowedCatalog.js` a `src/utils/recipeConditionFilter.js`, y la usan el motor y la generación.
  - La generación toma las reglas prohibitivas de las entradas del motor. Se quita `findActiveProhibitedForPathologies` y la dependencia de `clinicalRuleRepository` en `planGeneration.service`.
  - Pruebas:
    - `pathologyRule.test.js` y casos nuevos en `validatePlan.test.js`, con casos que disparan y que no.
    - El servicio de validación y la generación.
    - De punta a punta contra Postgres en `app.int.test.js`.
    - Los datos de la matriz en `clinical-rules.test.js`.
    - La carga y la baja en `seed.int.test.js`.
    - El resultado esperado de los casos C1–C7 de T41 contra la matriz, en `clinical-cases.rules.test.js`.

- Casos clínicos ficticios y medición de la generación (T41; Plan 5.6, Tabla 7 del IA2, riesgos 4, 10 y 17).
  - `scripts/seed-data/clinical-cases.js`: siete pacientes ficticios con la ficha completa, cargados por el seed en `nutricionista@nutria.com`: celiaquía, diabetes, hipertensión (no cocina), alergia al grupo Huevos, intolerancia a la leche, sin condiciones y rechazo del grupo Legumbres (menor). El resultado esperado de cada caso lo define la entrevista (T35). `clinical-cases.test.js` controla que referencien el catálogo y cubran los siete tipos; la integración del seed verifica que estén una sola vez después de volver a correrlo.
  - `scripts/measure-generation.js` (`npm run measure:generation` en la raíz): corre N generaciones por caso contra el stack levantado, en serie. Registra el tiempo total hasta la propuesta validada, la duración del proveedor y los tokens leídos de `ai_generation`, la validez de la salida, los hallazgos bloqueantes y el costo estimado. Resume P50, P95 y máximo por caso y en total contra las metas de 15 s y del 95 %. Registra también el tamaño de cada propuesta (cantidad de opciones y caracteres de los seis textos de la IA). `--label` agrega un sufijo al nombre del archivo, para distinguir las variantes de una prueba. El resultado queda en `docs/mediciones-de-generacion/` del repo raíz. Se corre solo a mano. Las funciones de cálculo tienen tests en `measure-generation.test.js`.
  - `scripts/seed.js` exporta `SEED_PASSWORD` y corre solo cuando se lo ejecuta directo.
  - Migración `agrega_tokens_de_razonamiento_a_generacion`: `ai_generation.reasoning_tokens` (nullable, dentro de `ai_generation_metrics_chk`), con los tokens de razonamiento que informa `nutria-ia` en `generation.reasoning_tokens`. El script de medición los resume en la columna "De razonamiento".

- Pruebas de la edición del borrador (T40; RF-29, RF-46). La edición usa el `PUT /patients/:id/plans/:planId` de T37 sin cambios de comportamiento. Las pruebas cubren los criterios de cierre:
  - Agregar un alimento contraindicado, o una receta con un ingrediente contraindicado, genera el bloqueo junto al ítem.
  - Reemplazar el alimento contraindicado o el ítem no reconocido levanta el bloqueo.
  - Una condición nueva del paciente aparece como bloqueo al reabrir el borrador, sin volver a guardarlo.

  Las cubren los tests unitarios de `plan.service.test.js` y un test de punta a punta contra Postgres en `app.int.test.js`. La descripción OpenAPI del `PUT` aclara que un ítem puede referenciar una receta común, además de una propia (DA-34).

- AUD-005: los cuerpos de request de OpenAPI se generan desde los schemas Zod de las rutas, conservando OpenAPI 3.0, los nombres de componentes, las descripciones y los ejemplos. El adaptador contempla los opcionales normalizados a null y los límites aplicados después de normalizar texto. Las reglas cruzadas siguen descritas explícitamente. Las respuestas, errores y parámetros conservan sus definiciones.

- AUD-004: test de contrato backend ↔ IA contra una copia versionada del OpenAPI de `nutria-ia`. Compara los enums de Prisma, los campos y límites de la propuesta Zod, y los topes del catálogo y textos de contexto enviados. Corre en la suite unitaria sin necesitar el servicio de IA ni el otro repo.

- Recetas básicas comunes (T30; RF-27, RF-28; DA-34, modifica DA-15), con el mismo criterio que las recomendaciones comunes. Origen, criterios y pendientes en `docs/recetas-basicas.md` y `docs/decisiones/recetas-comunes.md` del repo raíz.
  - Migración `recetas_comunes`: `recipe.nutritionist_id` pasa a nullable (null = común). La FK queda en `RESTRICT`, explícito en el schema.
  - `GET /recipes` devuelve las comunes y las propias, con los filtros por tipo de comida y por condiciones del paciente (RF-28) aplicados igual a las dos. `GET /recipes/:id` muestra una común; una privada de otro nutricionista sigue dando `404`.
  - `PUT /recipes/:id` sobre una común (editarla o darla de baja) responde `403` con "Las recetas comunes son de solo lectura". `POST /recipes` sigue creando recetas privadas del nutricionista del token.
  - La respuesta de una receta trae `own` (`false` en las comunes) en lugar del dueño.
  - Una receta común solo lleva alimentos comunes: `recipe.service.upsertCommon` (sin ruta HTTP) rechaza un ingrediente privado o inexistente con `400` en `details.fields.ingredients`.
  - El plan y la generación ven las recetas comunes como candidatas, porque leen el mismo listado.
  - Seed: 17 recetas básicas con origen V (`scripts/seed-data/recipes.js`): 7 de desayuno y merienda y 10 de almuerzo y cena, 6 sin cocción. Se cargan por el servicio, se ponen al día por nombre y no se borran (un plan puede referenciarlas). Las recetas privadas de ejemplo se siguen reemplazando por nutricionista. `scripts/seed.js` usa el cliente de Prisma de `src/lib/prisma`.
  - `scripts/seed-data/recipes.test.js`: controla los datos de las recetas (ingredientes del catálogo común sin repetir, sin sal, azúcar, dulces, caldo, salsa de soja ni fiambres, al menos 2 recetas y 2 sin cocción por tipo de comida, y la composición esperada de cada comida).
- Catálogo base de alimentos (T28; RF-24, RF-25; DA-21 y DA-32). El seed pasa de 15 grupos y 31 alimentos a 12 grupos raíz, 32 subgrupos y 231 alimentos comunes, todos con origen V (propuesta del desarrollador a partir de las GAPA, pendiente de validación con la nutricionista). Origen, criterios y pendientes en `docs/catalogo-de-alimentos.md` del repo raíz.
  - Categoría `complementary` en `food_category_type` (migración `agrega_categoria_complementary`) para los 38 alimentos sin aporte a la composición: azúcares, dulces, condimentos, grasas sólidas y agua. La composición esperada no la exige en ninguna comida.
  - `scripts/seed-data/catalogs.test.js`: prueba de los datos del seed (nombres únicos sin distinguir mayúsculas, grupos existentes y hoja, categorías válidas).
  - `scripts/seed.js` falla con un mensaje claro si un alimento o un grupo referencia un grupo que no existe, en vez de guardarlo sin grupo.
  - Kéfir, el alimento privado de ejemplo, pasa al grupo `Leches y yogures`.
- Rol administrador y gestión de cuentas de nutricionistas (T31; RNF-05, RNF-06). Requerimiento fuera del catálogo del IA1, que se informa en el IA3.
  - Migración `20261026143412_agrega_rol_estado_y_alta_a_nutricionista`: `nutritionist` suma `role` (enum `account_role`: `nutritionist` | `admin`, por defecto `nutritionist`), `active` (por defecto `true`) y `created_at`. Las cuentas existentes quedan como nutricionistas activas.
  - **Rutas de administración**, solo para administradores:
    - `GET /admin/nutritionists`: nombre, email, estado y fecha de alta de cada cuenta de nutricionista. No incluye administradores ni datos de pacientes.
    - `POST /admin/nutritionists`: alta con nombre, email y contraseña inicial. La cuenta nace activa. Un email repetido da `409 CONFLICT` en `details.fields.email`.
    - `PATCH /admin/nutritionists/:id` con `{ active }`: desactiva o reactiva la cuenta. El administrador no puede desactivarse a sí mismo (`403`).
    - `PUT /admin/nutritionists/:id/password`: restablece la contraseña, que define el administrador (`204`).
    - Solo operan sobre cuentas de nutricionista: el id de un administrador, uno inexistente o uno que no es UUID responden `404`. No hay `DELETE`, porque la baja es lógica.
  - **Acceso por rol:**
    - `requireAuth` lee rol y estado de la cuenta en cada request. Una cuenta desactivada, o que ya no existe, recibe `401` aunque su token no haya vencido.
    - El rol que autoriza es el de la base, no el del token.
    - Toda ruta protegida usa `requireNutritionist` o `requireAdmin`. El administrador recibe `403` en pacientes, condiciones, consultas, mediciones, recetas, recomendaciones y catálogos, y el nutricionista recibe `403` en `/admin/*`.
  - **Login:**
    - Una cuenta desactivada recibe el mismo `401` "Credenciales inválidas" que una contraseña incorrecta.
    - El JWT suma el claim `role`, y la respuesta suma `nutritionist.role`.
    - Rate limit con `express-rate-limit`: 10 intentos fallidos por IP cada 15 minutos, configurables con `LOGIN_RATE_LIMIT_MAX` y `LOGIN_RATE_LIMIT_WINDOW_MS`. Los exitosos no cuentan. Superado el límite, responde `429 TOO_MANY_REQUESTS`.
    - `app.js` confía en un salto de proxy (`trust proxy`) para contar por la IP real detrás de Traefik.
  - **Validación:** email sin espacios y en minúsculas, tanto en el alta como en el login. Contraseña de al menos 8 caracteres y hasta 72 bytes.
  - **Script del administrador:** `scripts/create-admin.js` (`npm run create-admin`; desde la raíz, `npm run db:create-admin`).
    - Crea la cuenta con `ADMIN_EMAIL`, `ADMIN_PASSWORD` y `ADMIN_NAME` (opcional) del entorno. El seed no crea administradores.
    - Es idempotente: si la cuenta ya existe, pone al día la contraseña y la reactiva.
    - Si el email ya es de una nutricionista, falla y no la toca. Nunca imprime la contraseña.
  - El seed no cambia: solo actualiza sus dos cuentas por email, así que no toca las creadas desde el panel ni la del administrador.
  - Documentado en Swagger:
    - Tag nuevo "Administración", con los schemas `NutritionistAccount`, `NutritionistAccountInput`, `NutritionistActiveInput` y `NutritionistPasswordInput`.
    - Respuestas `ForbiddenRole` (documentada en toda operación protegida), `ForbiddenAccountChange`, `DuplicateAccountEmail`, `NutritionistAccountNotFound` y `TooManyLoginAttempts`.
  - Tests:
    - `403` cruzados por rol, generados desde el spec: el administrador en cada operación clínica y de catálogo, y el nutricionista en cada operación de `/admin`, que no llega al servicio.
    - `401` sin token en `/admin`.
    - Token vigente de una cuenta desactivada → `401`, y el rol tomado de la base aunque el token diga otro.
    - Login de una cuenta inactiva con el mismo error que credenciales inválidas.
    - Email repetido → `409` en `details.fields.email`, también contra la cuenta del administrador.
    - El administrador no se desactiva a sí mismo.
    - Desactivar y reactivar; restablecer la contraseña (la nueva valida y la anterior no).
    - El listado sin hash de la contraseña; las escrituras del repositorio limitadas a cuentas de nutricionista.
    - Rate limit: `429` con el formato uniforme, y los exitosos no consumen el límite.
    - Script del administrador: alta, idempotencia, que no promueve a una nutricionista, y validación de las variables.
    - `openapi.test.js` exige el `403` en toda operación protegida y el `429` del login.
  - Decisión: `docs/decisiones/administrador-y-gestion-de-cuentas.md` en el repo raíz (DA-25, que modifica DA-07 y actualiza DA-04).
- Modelo de datos del Incremento 3: plan alimentario y validación (T32; RF-34, RF-36, RF-41, RF-43, RF-47; RNF-05, RNF-11). Migración `20261026173617_agrega_planes_validacion_y_generaciones_ia`. `schema.prisma` pasa a ser el modelo lógico vigente de los Incrementos 1 a 3. Todavía no hay endpoints.
  - **Plan** (`plan`):
    - Pertenece a un paciente y a su nutricionista. Una FK compuesta `(patient_id, nutritionist_id) → patient(id, nutritionist_id)` hace que la base rechace un plan con un nutricionista distinto al de su paciente. `patient` suma el único `(id, nutritionist_id)` que esa FK necesita.
    - Estado `draft`, el único por ahora: los estados de aprobación son del Incremento 4 (RF-48).
    - Textos de RF-34 (diagnóstico situacional, introducción y objetivos) y cuatro textos de recomendaciones del Anexo A (generales, contextuales, clínicas y temáticas). Las recomendaciones del catálogo se copian como texto (DA-16).
  - **Estructura del plan:**
    - `plan_meal`: una comida por tipo (enum `meal_type` existente), con la indicación de fraccionamiento en texto (`instructions`, RF-36).
    - `meal_option`: opción con orden y descripción.
    - `option_item`, de tipo `food`, `food_group`, `recipe` o `unrecognized`. El alimento guarda una copia de su nombre y categorías, y el grupo, de su nombre (DA-16). El ítem no reconocido guarda el texto original de la propuesta (DA-26).
  - **Validación:**
    - `clinical_rule`: patología, alimento o grupo, severidad (`prohibited` | `moderate`), fuente bibliográfica y `active` (RF-47). Catálogo común; las reglas se cargan en T35.
    - `finding`: plan, opción o ítem señalado, tipo (`direct_condition`, `pathology_rule`, `composition`, `unrecognized_item`), severidad (`blocking` | `warning`), regla o condición que lo origina, y mensaje.
  - **Trazabilidad** (`ai_generation`):
    - Por cada generación: el plan, el contexto enviado (jsonb, sin datos identificatorios), el proveedor y el modelo, la versión de plantilla, la respuesta cruda, la duración, los tokens cuando el proveedor los informa, el resultado de la llamada y el de la validación de la propuesta.
    - `recipe.origin_plan_id`: el plan para el que se generó la receta (diferido por DA-19).
  - **Restricciones `CHECK`:**
    - `option_item_type_chk`: cada ítem referencia exactamente lo que su tipo indica.
    - `clinical_rule_target_chk` y `clinical_rule_source_chk`: un alimento o un grupo, y una fuente no vacía.
    - `finding_origin_chk`: lo que señala cada tipo de hallazgo.
    - `ai_generation_metrics_chk`, `ai_generation_response_chk` y `ai_generation_validation_chk`.
  - **Borrado:**
    - Lo del plan se borra con él, y el plan con su paciente.
    - Los hallazgos se borran con la condición que los origina, porque se recalculan.
    - Alimentos, grupos, recetas y reglas en uso no se pueden borrar (`RESTRICT`).
  - `src/schemas/plan.schema.js` (`optionItemSchema`) valida en la aplicación la misma regla que `option_item_type_chk`. El cliente nunca manda la copia del catálogo: la arma el backend. Todavía no está montado en ninguna ruta.
  - `src/repositories/plan.repository.js`: corta cualquier consulta sin nutricionista, igual que `patient.repository`.
  - **Tests:**
    - `plan.schema.test.js`: combinaciones válidas e inválidas por tipo de ítem, y la copia del catálogo rechazada.
    - `plan.repository.test.js`: el where de cada consulta lleva el nutricionista, y con un nutricionista vacío ninguna operación llega a Prisma.
    - Los `CHECK` y la FK compuesta se verificaron a mano contra Postgres, hasta que existan las pruebas de integración.
  - Decisión: `docs/decisiones/ajustes-al-modelo-del-anexo-a-incremento-3.md` en el repo raíz (DA-26 y DA-27; completa DA-19).
- Composición esperada por tipo de comida (T27; RF-25, RF-26, RF-44), en `src/domain/reglas/mealComposition.js`, la carpeta del motor de reglas. Es configuración versionada, sin tabla ni pantalla de edición (Tabla 3 del registro de decisiones del Inc. 2). Genera advertencias, no bloquea la aprobación.
  - **Almuerzo y cena:** `vegetable`, `protein` y `carbohydrate` (RF-26).
  - **Desayuno y merienda:** `protein` (el lácteo) y `carbohydrate` (pan o cereales). Es un supuesto tomado del *Manual para la aplicación de las Guías Alimentarias para la Población Argentina*, que la entrevista de validación tiene que confirmar. No se exige fruta ni frutas secas.
  - Un tipo de comida con composición `null` no genera advertencias.
  - `missingCategories(mealType, items)`: función pura que recibe los ítems de una opción con sus categorías y devuelve las esperadas que faltan. No depende del modelo de plan; la usa el motor de reglas (T34) para los hallazgos `composition`.
  - Cómo se derivan las categorías de un ítem receta o grupo se define junto con el motor (T34).
  - `mealComposition.test.js`: opción completa, categoría faltante, tipo de comida sin composición definida, desayuno y merienda, y la integridad de la configuración (una entrada por tipo de comida, con categorías válidas).
  - Decisión: `docs/decisiones/composicion-esperada-por-tipo-de-comida.md` en el repo raíz (DA-29).
- Motor de reglas v1 (T34; RF-37, RF-43, RF-44, RF-46), en `src/domain/reglas/`. Son funciones puras, (plan, condiciones del paciente, catálogo) → hallazgos, sin endpoint propio. Las reglas por patología llegan con T35.
  - **Condición directa** (`direct_condition`, bloqueo):
    - Dispara cuando el alimento del ítem, un ingrediente de su receta o su grupo está comprendido en una alergia, intolerancia o rechazo del paciente, por alimento o por grupo con sus subgrupos.
    - Genera un hallazgo por cada par de ítem y condición. En una receta, el mensaje nombra los ingredientes alcanzados.
    - Las preferencias y las patologías no disparan. Un ítem de grupo más amplio que la condición ("una fruta" con alergia a la banana) tampoco.
  - **Ítem no reconocido** (`unrecognized_item`, bloqueo): no se puede validar hasta que se lo reemplaza por algo del catálogo.
  - **Composición** (`composition`, advertencia sobre la opción). Usa la configuración de T27, que no cambia. Las categorías de cada ítem salen así:
    - Alimento: la copia del ítem.
    - Receta: la unión de las categorías de sus ingredientes.
    - Grupo: la intersección de las categorías de los alimentos vigentes del grupo y sus subgrupos.
    - No reconocido: ninguna.
  - `validationResult(findings)` resume el resultado como `no_findings`, `warnings` o `blocking`, para `ai_generation.validation_result`.
  - **Catálogo de entrada:** alimentos comunes y privados del nutricionista, incluidos los dados de baja, más los grupos y sus recetas. Un alimento o una receta que falta en el catálogo corta con un error, en vez de saltear el ítem.
  - **Revalidación:** `planValidation.service.revalidate(planId, nutritionistId)` carga las entradas y reemplaza los hallazgos del plan en una transacción (`plan.repository.replaceFindings`), sin acumularlos. Un plan ajeno da `404`. Lo llamarán la generación y el editor después de cada guardado.
  - `food.repository.findAllVisible`: todo lo que ve el nutricionista, con los dados de baja.
  - `recipeConditionFilter.js` expone el criterio por condición (`conditionScopes`, `scopeCoversFood`), que comparten el filtro de recetas (RF-28) y el motor (DA-23). El filtro de recetas se comporta igual que antes.
  - **Pruebas por regla**, de casos que disparan y que no:
    - Alimento directo, grupo y subgrupo, ingrediente de receta y alimento privado.
    - Preferencia y patología, que no disparan.
    - Ítem no reconocido.
    - Opción con y sin composición completa.
    - Categorías por tipo de ítem.
    - Forma de cada hallazgo según `finding_origin_chk`, y orden determinístico.
    - El servicio, con repositorios fake.
  - La escritura de los tres tipos de hallazgo se verificó a mano contra Postgres (`finding_origin_chk`), dentro de una transacción revertida, hasta que existan las pruebas de integración.
  - Decisión: `docs/decisiones/motor-de-reglas-v1.md` en el repo raíz (DA-30; modifica DA-26 y completa DA-29). Se activa el skill `reglas-clinicas-deterministicas`.
- Generación asistida del plan, lectura y edición del borrador (T37; RF-34, RF-37, RF-38, RF-41, RF-43, RF-46; RNF-02, RNF-05, RNF-07, RNF-11). Todas las rutas piden rol nutricionista, y un paciente o un plan de otro nutricionista (o un plan de otro paciente) dan `404`.
  - **`POST /patients/:id/plans/generate`** (body opcional `{ mealTypes }`, por defecto las cuatro comidas) → `201` con el borrador:
    1. Arma el contexto mínimo y anonimizado (`src/domain/generacion/buildContext.js`) por lista blanca. Viajan las condiciones (tipo y nombre, sin observaciones), el contexto de cocina, las comidas fuera del hogar, el trabajo y los hábitos. No viajan nombre, contacto, fecha de nacimiento, datos del responsable, antecedentes, medicación ni ids. En los textos libres, los emails, los teléfonos (7 o más dígitos) y cada palabra del nombre y apellido del paciente y de su responsable (sin distinguir mayúsculas ni acentos) se reemplazan por `[dato omitido]`; no detecta nombres de terceros. Los textos vacíos se omiten y los de más de 500 caracteres se truncan al tope del contrato, después del filtro.
    2. Catálogo permitido (`allowedCatalog.js`): alimentos vigentes, comunes y privados del nutricionista, sin los comprendidos en alergias, intolerancias y rechazos (RF-37) ni en reglas `prohibited` vigentes de las patologías del paciente. Las reglas `moderate` no excluyen. Se envían los grupos con algún alimento permitido. Recetas candidatas: disponibles, con alguno de los tipos de comida pedidos y sin ingredientes comprendidos (RF-28); si el paciente no cocina, solo las `no_cooking` (RF-38). El tiempo y el gusto por cocinar los evalúa el modelo con `time_minutes` y el contexto de cocina. Todo viaja con códigos cortos (`G1`, `A1`, `R1`).
    3. Llama a `POST /plan-proposals` de nutria-ia con un tope propio, `IA_GENERATION_TIMEOUT_MS` (30000 por defecto; tiene que superar el `AI_PROVIDER_TIMEOUT_SECONDS` del servicio).
    4. Valida la respuesta contra el contrato con Zod (`src/schemas/iaProposal.schema.js`). La resuelve a ítems (`resolveProposal.js`): un código válido da un ítem `food`, `food_group` o `recipe` con la copia del catálogo; el texto libre o un código inexistente, un ítem `unrecognized`.
    5. Corre el motor de reglas sobre el plan en memoria y guarda en una sola transacción el borrador, sus ítems, sus hallazgos y la traza `ai_generation` (`success`, con `validation_result`).
  - **Errores de la IA:** todos responden `503 IA_UNAVAILABLE` con `details.reason` y no crean ningún plan (RNF-02):
    - `unreachable` y `timeout` (servicio caído o lento): no escriben en la base. Dejan en el log una línea JSON `{ event: 'ai_generation_untraced', reason, patientId, durationMs }`, para contarlas junto con las trazas (RNF-11).
    - `provider_timeout`, `provider_error` e `invalid_output` (incluye una respuesta `200` fuera del contrato o con comidas distintas de las pedidas): dejan la traza en `ai_generation` sin plan, con el resultado `timeout`, `provider_error` o `invalid_response`. Si la traza no se puede escribir, queda en el log y el cliente recibe igual el `503`.
    - Un `422` del servicio es una solicitud mal armada por el backend: responde `500`.
  - **`GET /patients/:id/plans`**: resumen de los planes del paciente (id, estado, fechas), del más reciente al más antiguo.
  - **`GET /patients/:id/plans/:planId`**: revalida el borrador antes de responder, así los hallazgos reflejan las condiciones actuales del paciente (RF-46). Si los hallazgos no cambiaron, no se reescriben y conservan sus ids. Incluye en `generation` el resumen de la generación que lo originó (proveedor, modelo, plantilla, resultado de la validación). El contexto enviado y la respuesta cruda no viajan.
  - **`PUT /patients/:id/plans/:planId`**: reemplazo completo del borrador (textos, comidas, opciones e ítems), guardado y revalidado en una sola transacción. Los ids de comidas, opciones, ítems y hallazgos se regeneran en cada guardado. Se admiten comidas sin opciones y opciones sin ítems (guardado parcial). Cada ítem referencia un alimento visible, un grupo, una receta propia o un texto no reconocido; la copia del catálogo la arma el backend. Un alimento o una receta dados de baja que ya estaban en el plan se conservan, pero no se pueden agregar. Un error en un ítem responde `400` en `details.fields.meals`, con la opción y el ítem en el mensaje.
  - **Lectura del plan:** los hallazgos salen en el orden del plan (comida, opción e ítem; el no reconocido primero dentro de su ítem; la composición al final de su opción), en vez del orden de la base, que con el mismo `detected_at` quedaba librado al UUID. Un ítem de receta trae `recipe: { id, name, availableInCatalog }`, la receta vigente.
  - **Migración** `20261026225010_agrega_traza_de_generaciones_sin_plan`: `ai_generation.plan_id` pasa a nullable, y se agregan `patient_id` y `nutritionist_id` con una FK compuesta a `patient(id, nutritionist_id)`, igual que `plan`. El `CHECK` `ai_generation_plan_chk` exige plan si y solo si `result = 'success'`. Las columnas nuevas se completan desde el plan antes del `NOT NULL`.
  - `clinicalRule.repository.findActiveProhibitedForPathologies`: reglas vigentes `prohibited` de las patologías dadas. T35 carga las reglas.
  - **Tests:**
    - `buildContext.test.js`: el contexto no contiene ningún campo identificatorio, observación ni id interno de un paciente con todos los datos cargados, ni los datos identificatorios escritos en sus textos libres, y solo tiene los campos del contrato.
    - `planGeneration.service.test.js`: generación de punta a punta con un cliente de IA que responde como el proveedor simulado, sobre el motor real. Crea plan, ítems, hallazgos y traza en una sola escritura. Paciente ajeno → `404` sin llamar a la IA. Cada falla → `503` sin crear el plan, con la traza que corresponde.
    - `allowedCatalog.test.js`, `resolveProposal.test.js`, `plan.service.test.js` (aislamiento, revalidación al abrir, edición, guardado parcial y referencias inválidas), `planValidation.service.test.js` (abrir sin cambios no reescribe), `plan.serializer.test.js` (orden de los hallazgos), `plan.repository.test.js`, `plan.schema.test.js`, `ia.client.test.js` y `clinicalRule.repository.test.js`.
    - El `CHECK` nuevo y la FK compuesta se verificaron a mano contra Postgres, dentro de una transacción revertida, hasta que existan las pruebas de integración.
  - Documentados en Swagger, bajo el tag "Planes".
  - Decisión: `docs/decisiones/traza-de-generaciones-sin-plan.md` en el repo raíz (DA-31; modifica DA-27).

### Changed

- `src/middlewares/auth.js` exporta `requireAuth`, `requireRole`, `requireNutritionist`, `requireAdmin` y el factory `createRequireAuth`, en lugar de exportar solo `requireAuth` (T31). `nutritionist.repository` pasa al patrón factory de los demás repositorios.
- T37:
  - `planValidation.service` expone `loadInputs` y `computeFindings`, para que la generación y la edición escriban el plan y sus hallazgos en una misma transacción. `revalidate` pasa a `revalidate(patientId, planId, nutritionistId)`, filtra también por paciente y devuelve el plan con los hallazgos nuevos.
  - `plan.repository`: `findByIdForNutritionist`, `create` y `updateForNutritionist` (de T32, sin uso) se reemplazan por `findByIdForPatient`, `createGenerated`, `recordFailedGeneration` y `replaceDraft`. `findAllForPatient` devuelve solo el resumen.
  - `ia.client` suma `postJson` y exporta `iaUnavailable`. El `reason` de `IA_UNAVAILABLE` suma `provider_timeout`, `provider_error` e `invalid_output`.
  - `validatePlan.js` exporta `MEAL_LABELS`.

### Fixed

- AUD-015: `replaceFindings` bloquea la fila del borrador con `SELECT FOR UPDATE`, filtrando por plan, nutricionista y estado `draft`, antes de borrar e insertar hallazgos. Dos revalidaciones del mismo plan ya no acumulan duplicados; planes distintos siguen ejecutándose en paralelo y `updatedAt` se conserva. La prueba contra Postgres reprodujo dos hallazgos antes de la corrección y verifica un solo juego después, además del rollback ante una FK inválida. El esquema actual sigue teniendo únicamente el estado `draft`; el flujo de aprobación pertenece al Incremento 4.

- AUD-013: el README describe los orígenes CORS por defecto y el uso de un servidor relativo por Swagger. El comentario de cobertura referencia el compose normal y la limpieza previa al montaje, sin mencionar un `docker-compose.test.yml` inexistente. El comentario del cliente de recetas ya se había actualizado con AUD-008.

- AUD-010: la imagen instala desde el lockfile con `npm ci` y construye y ejecuta como `node` (UID/GID 1000). Los archivos de la aplicación pertenecen a ese usuario para permitir las escrituras de Prisma y Vitest. Se conserva la imagen compartida para runtime y pruebas. El comando raíz de cobertura limpia el reporte generado anterior y recrea el directorio con el usuario del host antes de montarlo; se documentan los permisos necesarios para montajes en Linux.

- AUD-008: `PATCH /recipes/:id` acepta únicamente `{ availableInCatalog }` y cambia la disponibilidad de una receta propia sin reemplazar sus datos, ingredientes ni tipos de comida. Una fila desactualizada del listado ya no sobrescribe una edición posterior. Mantiene el PUT completo, el 403 de recetas comunes y el 404 de privadas ajenas. OpenAPI deriva el nuevo cuerpo del schema Zod. El estado de recomendaciones sigue en su formulario de edición completa; no hay una acción equivalente desde su listado.

- AUD-016: restablecer la contraseña invalida todos los JWT anteriores de esa cuenta en la siguiente request, sin esperar su vencimiento. `nutritionist.token_version` (migración `agrega_version_de_tokens`) se incrementa atómicamente junto con el hash y se compara con el claim `tokenVersion` al autorizar. Evita la ambigüedad de cambios dentro del mismo segundo; los tokens previos al cambio de formato siguen válidos como versión cero hasta el primer restablecimiento. Las rotaciones de `create-admin` y del seed aplican la misma revocación. La respuesta pública de la cuenta no agrega campos. Decisión DA-35 en el repo raíz.

- AUD-009: el backend rechaza al arrancar un `JWT_SECRET` ausente, vacío o compuesto solo por espacios, salvo con `NODE_ENV=test`. Conserva la clave configurada sin recortarla. El ejemplo de `IA_TIMEOUT_MS` se alinea con el default de 3000 ms; los valores explícitos conservan prioridad.

## [0.0.2] - 2026-10-25

Incremento 2 (ver `docs/cierre-incremento-2.md` en el repo raíz).

### Added

- Modelo de datos del Incremento 2 (T14), en la migración `20261014203321_agrega_datos_clinicos_consultas_y_catalogos`. `schema.prisma` pasa a ser el modelo lógico vigente de los Incrementos 1 y 2. Lo que se agrega:
  - **Paciente**, con todas las columnas nuevas opcionales (RNF-03, RNF-09): antecedentes y medicación (RF-04); tratamiento externo (RF-05); hábitos en cinco campos (actividad física, tabaco, alcohol, horarios de comida y de sueño, RF-06); contexto de cocina, con `cooks` agregado al Anexo A (RF-08); comidas y equipamiento fuera del hogar (RF-09); ocupación y contexto laboral (RF-10); patrones de ingesta (RF-14).
  - **Pacientes y consultas**: `pathology`, `patient_condition`, `consultation`, `measurement` (antropometría y laboratorio en una sola tabla, con `detail` para precisar el tipo) y `prescribed_habit` (consulta que lo establece y consulta que lo evalúa).
  - **Catálogos**: `food_group` (jerárquico), `food`, `food_category`, `recipe` (con `nutritionist_id`, RNF-05), `recipe_ingredient`, `recipe_meal_type` y `clinical_recommendation`. Alimentos, grupos, patologías y recomendaciones son comunes a todos los nutricionistas (desde T15, los alimentos y desde T22, las recomendaciones pueden ser también privadas). `recipe.plan_origen_id` llega en el Incremento 3.
  - Valores de enum en inglés (`pathology`, `follow_up`, `skinfold`, `afternoon_snack`, etc.).
  - Restricciones `CHECK` en el SQL de la migración: alimento y grupo excluyentes en una condición; `pathology_id` si y solo si el tipo es `pathology`; las condiciones que no son patología referencian un alimento o un grupo; `detail` obligatorio para `skinfold`, `circumference` y `other`; `value > 0`; un hábito no se evalúa en la misma consulta que lo pauta; un grupo no es su propio padre; `time_minutes > 0`.
  - Correspondencia completa con el Anexo A y el porqué de cada ajuste: `docs/decisiones/ajustes-al-modelo-del-anexo-a-incremento-2.md` y `docs/decisiones/catalogos-comunes-entre-nutricionistas.md` en el repo raíz.
- `src/schemas/patientCondition.schema.js` y `src/schemas/measurement.schema.js`, con sus tests: validan en la aplicación las mismas reglas que los `CHECK`, para que los endpoints de esos módulos respondan `400` con el campo puntual. Todavía no están montados en ninguna ruta.
- Seed (`scripts/seed.js` + `scripts/seed-data/catalogs.js`), solo con datos ficticios: 15 grupos de alimentos en dos niveles, 31 alimentos con sus categorías y las patologías de los casos de prueba (celiaquía, diabetes, hipertensión), cargados con `upsert` por nombre. Los pacientes existentes ahora tienen condiciones, consultas con mediciones y laboratorio, hábitos pautados y evaluados, y mediciones cargadas fuera de una consulta. Cada nutricionista tiene una receta propia. No se cargan recomendaciones clínicas, porque serían contenido clínico real (desde T22, solo ejemplos identificados como ficticios).

- Catálogos (T15; RF-04 patologías, RF-24, RF-25). Todas las rutas piden token.
  - **Grupos y patologías:** `GET /food-groups`, `GET /food-groups/:id`, `GET /pathologies` y `GET /pathologies/:id`. Son comunes a todos los nutricionistas y de solo lectura.
  - **Alimentos:** `GET /foods`, `GET /foods/:id` y `POST /foods`.
    - El nutricionista ve los alimentos comunes y los suyos privados. Los privados de otro nunca aparecen, y pedir uno por id da `404`, igual que uno inexistente.
    - `POST /foods` crea siempre un alimento privado, con el dueño tomado del token. Un `nutritionistId` en el body da `400`.
    - Una o más categorías nutricionales, sin repetir. Un array vacío, un valor desconocido o un repetido dan `400` en `details.fields.categories`. Un grupo inexistente da `400` en `foodGroupId`.
    - **Nombre:** no puede repetir uno común ni uno propio, sin distinguir mayúsculas ("leche" choca con "Leche"). Responde `409 CONFLICT` con el campo en `details.fields.name`.
      - Dos nutricionistas sí pueden tener cada uno su privado con el mismo nombre.
      - Los espacios de más se normalizan antes de guardar.
      - No ignora acentos: "Cafe" y "Café" son nombres distintos.
    - `GET /foods` acepta `search` (parte del nombre) y `groupId`, que incluye los subgrupos. Solo devuelve los vigentes.
  - **Nadie edita ni da de baja desde la cuenta de un nutricionista:**
    - No hay `PUT` ni `DELETE`, ni alta de grupos o patologías.
    - Esas operaciones, y la baja lógica (`active = false`), son del rol administrador, que se implementa en una tarea aparte. Hasta entonces, el catálogo común se corrige por seed o por migración.
    - La base tampoco deja borrar un alimento en uso: las FK de condiciones e ingredientes son `RESTRICT`.
  - **Jerarquía sin ciclos:** `src/utils/foodGroupTree.js` (`wouldCreateCycle`, `descendantIds`) deja lista la regla para el alta y la edición de grupos del administrador. Hoy la usa el filtro por grupo.
  - El repositorio de alimentos corta cualquier consulta o alta sin nutricionista, como `patient.repository`. Con el filtro vacío, Prisma devolvería los privados de todos.
  - Documentados en Swagger, bajo el tag "Catálogos".
- Migración `20261015180000_agrega_alimentos_privados_y_nombres_sin_mayusculas`:
  - Agrega `food.nutritionist_id` (FK a `nutritionist`, nullable): `NULL` es común y con valor es privado de ese nutricionista.
  - El único de `food.name` pasa a ser `(nutritionist_id, name)`. El servicio chequea el cruce con los comunes, porque Postgres trata los `NULL` como distintos.
  - `name` pasa a `citext` en `food`, `food_group` y `pathology`. La extensión se crea a mano al principio del `migration.sql`, y Prisma no la detecta como drift.
  - **Si el backend está levantado mientras se aplica esta migración o se corre `npm run db:reset`, hay que reiniciarlo** (`docker restart nutria-backend-1`). Prisma cachea los tipos de la base y, hasta reiniciar, responde `500` ("cache lookup failed for type…"). `npm run up` no tiene el problema, porque migra antes de arrancar.
- Seed:
  - Los alimentos comunes se cargan buscando por nombre entre los comunes, porque ya no hay un único por nombre solo.
  - Se agrega un alimento privado de ejemplo ("Kéfir") para `nutricionista@nutria.com`, para verificar a mano que el otro nutricionista no lo ve.
- Tests de T15:
  - Categorías válidas.
  - Jerarquía sin ciclos.
  - Nombre duplicado → `CONFLICT`, también entre un privado y un común.
  - Aislamiento de los alimentos privados en servicio, repositorio y rutas.
  - Que el servicio no exponga edición ni borrado.
  - De punta a punta:
    - `401` sin token en las 7 rutas.
    - El nutricionista del token llega hasta el servicio.
    - `404` en las rutas de edición y borrado, que no existen.
- Pendientes:
  - Para el Incremento 3, la composición esperada por tipo de comida (RF-26) se recortó de T15. La consume el motor de reglas, y desayuno y merienda dependen de la entrevista de validación.
  - El ítem del plan del Incremento 3 tiene que guardar una copia del alimento (nombre y categorías) además de su id, para que una corrección posterior del catálogo no altere un plan ya emitido.

- Datos clínicos y contextuales del paciente (T16; RF-04 antecedentes y medicación, RF-05, RF-06, RF-08, RF-09, RF-10, RF-14; RNF-03, RNF-09). No hay endpoints nuevos.
  - `POST /patients` y `PUT /patients/:id` aceptan las 18 columnas de T14, todas opcionales: 16 de texto (hasta 2000 caracteres) y 2 booleanas (`cooks`, `likesCooking`). Vacíos y `null` se guardan como `null`, igual que el resto de la ficha.
  - Un valor inválido responde `400 VALIDATION_ERROR` con el mensaje en su campo de `details.fields`: "No puede superar los 2000 caracteres", "Debe ser texto" o "Debe ser sí o no".
  - `GET /patients/:id` agrega `missingClinicalData` (RF-45, la parte que corresponde a la ficha). Es `true` cuando el paciente no tiene registrada ninguna patología, alergia, intolerancia ni medicación. Rechazos y preferencias no cuentan.
    - La regla vive en `src/utils/missingClinicalData.js`, para reusarla en el editor del plan (Incremento 4).
    - El conteo de condiciones (`countConditionsForNutritionist` en `patient.repository`) filtra también por el nutricionista del paciente.
    - Lee las condiciones de `patient_condition`, así que cuando T18 habilite su carga el aviso no cambia.
  - En OpenAPI, `PatientInput` documenta los campos nuevos, y el detalle responde con el schema nuevo `PatientDetail` (`Patient` + `missingClinicalData`).
  - Tests:
    - Guardado parcial: alta con algunos datos clínicos y edición que los completa sin perder lo anterior.
    - Formato de error por campo en el schema y de punta a punta.
    - Aislamiento: editar los datos clínicos de un paciente ajeno da `404` y no escribe nada; el conteo de condiciones lleva el nutricionista.
    - La regla de RF-45.
  - Seed: Lucía Fernández pasa a tener la ficha completa, con los 18 campos clínicos y una condición de cada tipo, como caso de referencia sin aviso. Jorge Ibarra (sin datos) y Tomás Gómez (solo un rechazo y una preferencia) muestran el aviso.
  - Decisión: `docs/decisiones/aviso-de-datos-clinicos-faltantes.md` en el repo raíz.
- Tests de fechas (T17). La validación no cambia: `pastOrTodayDate` ya rechazaba las fechas inexistentes.
  - `src/schemas/common.schema.test.js` prueba el helper que usan todas las fechas de la API: fechas inexistentes (30/02, 29/02 en año no bisiesto, 31/04, mes 13, día 00), bisiestos válidos, formato, futura y hoy, y que el resultado quede en medianoche UTC.
  - `app.test.js` prueba de punta a punta que `POST /patients` con `birthDate: "2023-02-30"` responde `400 VALIDATION_ERROR` con "La fecha de nacimiento no es válida" en `details.fields.birthDate`.
- Condiciones alimentarias del paciente (T18; RF-04 patologías, RF-07; RNF-05). Sin migración: la tabla y sus `CHECK` son de T14.
  - `GET` y `POST /patients/:id/conditions`, `PUT` y `DELETE /patients/:id/conditions/:conditionId`. Todas piden token y filtran por el nutricionista del token.
  - Tipos: `pathology`, `allergy`, `intolerance`, `rejection` y `preference`. Las reglas las valida `patientConditionSchema` (T14), ahora montado en las rutas:
    - Una `pathology` exige `pathologyId` y no lleva alimentos.
    - Los demás tipos exigen exactamente uno entre `foodId` y `foodGroupId`. Una intolerancia no necesita una patología asociada (RF-07).
    - Cualquier otra combinación responde `400 VALIDATION_ERROR` con el campo en `details.fields`.
  - El destino tiene que existir en el catálogo. Si no, responde `400 VALIDATION_ERROR` en su campo:
    - Un alimento privado de otro nutricionista cuenta como inexistente.
    - Un alimento dado de baja no se puede elegir. Una condición que ya lo tenía se puede seguir editando.
  - Condición repetida (mismo tipo y mismo alimento, grupo o patología) → `409 CONFLICT`, con el campo del destino en `details.fields`. Alergia e intolerancia al mismo alimento no son repetidas. El chequeo es del servicio, sin índice único: ver la decisión abajo.
  - Paciente o condición de otro nutricionista, inexistentes o con un id que no es UUID → `404`. Una condición de otro paciente también da `404`.
  - `PUT` reemplaza la condición completa, como `PUT /patients/:id`. Si no se manda `registeredAt`, se conserva la fecha de registro original; en el alta la pone la base (fecha del día).
  - `DELETE` responde `204` sin cuerpo.
  - La respuesta trae `pathology`, `food` y `foodGroup` como `{ id, name }` (o `null`), para mostrar el nombre sin otra consulta. No incluye el dueño de un alimento privado.
  - El repositorio (`patientCondition.repository`) filtra cada consulta por el paciente y por su nutricionista, y corta cualquier operación sin nutricionista, como `patient.repository`.
  - No se define ninguna regla clínica derivada de una patología: es del Incremento 3.
  - Documentado en Swagger bajo "Pacientes", con los schemas `PatientConditionInput` y `PatientCondition`.
  - Tests:
    - Combinaciones inválidas → `VALIDATION_ERROR` con detalle por campo, en el schema y de punta a punta.
    - Destino inexistente, privado ajeno o dado de baja → `400`.
    - Duplicado → `CONFLICT`, también al editar. La propia condición no cuenta como duplicado.
    - Aislamiento en servicio, repositorio y rutas: paciente ajeno → `404` sin escribir nada, y el nutricionista del token llega hasta el servicio.
    - `401` sin token en las 4 rutas.
  - Decisión: `docs/decisiones/condiciones-repetidas-controladas-en-el-servicio.md` en el repo raíz.
- Consultas del paciente y hábitos pautados (T19; RF-13, RF-18, RF-22 registro; RNF-05, RNF-09). Sin migración: las tablas son de T14.
  - `GET` y `POST /patients/:id/consultations`, `GET` y `PUT /patients/:id/consultations/:consultationId`. Todas piden token y filtran por el nutricionista del token.
  - El listado va de la consulta más reciente a la más antigua (por fecha y, en el mismo día, por alta).
  - Campos:
    - `date` (`AAAA-MM-DD`, no futura) y `type` (`first` | `follow_up`) son obligatorios.
    - `observations` (RF-18), `motivation`, `decisionOrigin`, `perceivedObstacle` y `mainHabit` (RF-13) son opcionales. Un texto vacío se guarda como `null`.
    - Una consulta sin mediciones ni hábitos se guarda sin errores (RNF-09).
  - Hábitos pautados (RF-22): el `POST` acepta `habits: [{ description }]`, de 0 a 20. Los redacta el profesional, sin catálogo, y nacen `pending`. La consulta y sus hábitos se crean en una sola transacción.
    - Un error en cualquier hábito viene en `details.fields.habits`, porque el detalle por campo usa solo el primer nivel de la ruta del error.
  - `PUT` reemplaza los campos de la consulta, como `PUT /patients/:id`: un opcional omitido queda en `null`. No toca los hábitos: mandar `habits` responde `400`. Se editan con la evaluación del Incremento 5.
  - Guardar o editar una consulta mueve `updatedAt` del paciente en la misma transacción. Así la "última actualización" de la ficha y el orden del listado reflejan la consulta. Ver la decisión abajo.
  - Paciente o consulta de otro nutricionista, inexistentes o con un id que no es UUID → `404`. Una consulta de otro paciente también da `404`.
  - La respuesta trae los hábitos como `habits: [{ id, description, compliance }]`. No trae mediciones (T20) ni la evaluación de hábitos (Incremento 5).
  - No se valida nada entre consultas (cuántas `first` puede haber, orden de las fechas): la tarea no lo define.
  - El repositorio (`consultation.repository`) filtra cada consulta por el paciente y por su nutricionista, y corta cualquier operación sin nutricionista.
  - Documentado en Swagger bajo "Pacientes", con los schemas `ConsultationInput`, `ConsultationCreateInput`, `Consultation` y `PrescribedHabit`.
  - Tests:
    - Fecha faltante, con otro formato, inexistente o futura, y tipo faltante o inválido → `VALIDATION_ERROR` en su campo, en el schema y de punta a punta.
    - Hábito sin descripción → `details.fields.habits`. `habits` en el `PUT` → `400`.
    - Alta de una primera y un seguimiento con hábitos, que el historial devuelve en orden y pendientes.
    - Aislamiento en servicio, repositorio y rutas: paciente ajeno → `404` sin escribir ni tocar al paciente, consulta de otro paciente → `404`, y el nutricionista del token llega hasta el servicio.
    - `401` sin token en las 4 rutas.
  - Decisión: `docs/decisiones/ultima-actualizacion-del-paciente-incluye-consultas.md` en el repo raíz.
- Mediciones antropométricas y valores de laboratorio (T20; RF-11, RF-12; RNF-05, RNF-09). Sin migración: la tabla y sus `CHECK` son de T14.
  - `GET` y `POST /patients/:id/measurements`, `PUT` y `DELETE /patients/:id/measurements/:measurementId`. Todas piden token y filtran por el nutricionista del token.
  - Campos: `type`, `value` (decimal, mayor a cero), `date` (`AAAA-MM-DD`, no futura), y opcionales `detail`, `unit` y `consultationId`. Una medición puede cargarse fuera de una consulta.
  - Validaciones, todas técnicas y sin umbrales clínicos. `measurementSchema` (T14) queda montado en las rutas:
    - `detail` es obligatorio para `skinfold`, `circumference` y `other`.
    - `value` mayor a cero y tipo válido.
    - Unidad fija por tipo: peso en `kg`, talla en `cm`, pliegue en `mm`, circunferencia en `cm`, y colesterol, triglicéridos y glucemia en `mg/dL`. Si no se manda, se completa. Otra unidad responde `400` en `details.fields.unit` ("La unidad de la glucemia es mg/dL").
    - En `other` la unidad es opcional y se elige de una lista: `%`, `g/dL`, `mg/dL`, `mg/L`, `µg/dL`, `ng/mL`, `pg/mL`, `mmol/L`, `mEq/L`, `UI/L`, `µUI/mL`. Una que no esté responde `400` ("Elegí una unidad de la lista"). Para agregar una, se suma a `OTHER_UNITS` del schema y del frontend.
    - Las unidades no distinguen mayúsculas y se guardan escritas como en la lista.
    - Ningún tipo es obligatorio, así que un paciente sin laboratorio es válido (RF-12).
  - Un `consultationId` inexistente, de otro paciente o de otro nutricionista responde `400` en `details.fields.consultationId`.
  - **IMC** (RF-11): se calcula al leer y no se guarda (`src/utils/bmi.js`).
    - Cada medición trae `bmi`. En un peso es un número con un decimal; en un peso sin talla, o en cualquier otro tipo, es `null`.
    - Se usa la talla más reciente con fecha igual o anterior a la del peso. Si hay dos tallas del mismo día, se desempata por id.
    - No se clasifica. Ver la decisión abajo.
  - El listado va de la más reciente a la más antigua. En el mismo día se ordena por tipo y por id, porque la tabla no tiene fecha de alta.
  - `value` viaja como número, no como el string del `Decimal`.
  - `PUT` reemplaza la medición completa. `DELETE` responde `204`.
  - Paciente o medición de otro nutricionista, inexistentes o con un id que no es UUID → `404`. Una medición de otro paciente también da `404`.
  - Dar de alta, editar o borrar una medición mueve `updatedAt` del paciente en la misma transacción, como las consultas.
  - **Mediciones de la consulta:** `POST /patients/:id/consultations` acepta `measurements: [{ type, value, detail?, unit? }]`, de 0 a 30.
    - Se crean en la misma transacción que la consulta, con su fecha y su id.
    - Mandar `date` o `consultationId` en una de ellas da `400`.
    - Un error en cualquiera viene en `details.fields.measurements`.
    - El `PUT` de la consulta no las acepta: después del alta se editan por `/measurements`.
  - El repositorio (`measurement.repository`) filtra cada consulta por el paciente y por su nutricionista, y corta cualquier operación sin nutricionista.
  - Documentado en Swagger bajo "Pacientes":
    - Schemas nuevos `MeasurementInput`, `ConsultationMeasurementInput` y `Measurement`.
    - `measurements` en `ConsultationCreateInput`.
  - Tests:
    - IMC con peso y talla, sin talla, con una talla de una fecha anterior, con una talla posterior que no cuenta, la más reciente de varias y el desempate.
    - Detalle obligatorio, valor en cero, unidad que no corresponde al tipo (fija o fuera de la lista de `other`) y tipo inválido → `VALIDATION_ERROR` en su campo, en el schema y de punta a punta.
    - Mediciones dentro de la consulta: se crean en la misma transacción y rechazan `date`. El `PUT` con `measurements` da `400`.
    - Aislamiento en servicio, repositorio y rutas:
      - Paciente ajeno → `404`, sin escribir ni tocar al paciente.
      - Medición de otro paciente → `404`.
      - Consulta de otro paciente → `400`.
      - El nutricionista del token llega hasta el servicio.
    - `401` sin token en las 4 rutas.
  - Decisión: `docs/decisiones/imc-calculado-con-la-talla-mas-reciente.md` en el repo raíz.

- Catálogo de recetas (T21; RF-27, RF-28; RNF-05). Sin migración: las tablas son de T14.
  - `GET` y `POST /recipes`, `GET` y `PUT /recipes/:id`. Todas piden token y filtran por el nutricionista del token.
  - Campos: `name`, `mealTypes` (uno o más de `breakfast`, `lunch`, `afternoon_snack`, `dinner`, sin repetir) e `ingredients` (uno o más, hasta 50) son obligatorios. Opcionales: `preparation`, `finalNote`, `cookingMethod`, `timeMinutes` (entero, de 1 a 1440) y `purchasePlace`.
  - **Ingredientes:** cada uno es `{ foodId, quantityDescription? }`, nunca texto libre, porque el Incremento 3 valida sobre datos estructurados.
    - El orden es la posición en la lista. El cliente no manda `order`.
    - Un alimento no se repite en la misma receta. Si se incorpora en tandas, se indica en la preparación.
    - El alimento tiene que ser común o privado propio, y vigente. Uno inexistente o privado de otro nutricionista responde `400` en `details.fields.ingredients`, igual que uno dado de baja. Un alimento dado de baja que ya estaba en la receta se puede conservar al editarla.
  - `origin` es siempre `professional`; `ai_generated` llega con RF-39 (Incremento 3). Mandar `origin` o `nutritionistId` en el body da `400`.
  - **Baja lógica:** no hay `DELETE`.
    - `PUT` con `availableInCatalog: false` da de baja la receta, y con `true` la reactiva. Si no se manda, se conserva el valor que tenía.
    - `GET /recipes` devuelve solo las disponibles. Con `includeUnavailable=true` trae también las dadas de baja. `GET /recipes/:id` las devuelve siempre.
  - `PUT` reemplaza la receta completa: los opcionales omitidos quedan en `null`, y los ingredientes y tipos de comida se reemplazan en la misma transacción.
  - `GET /recipes?mealType=` filtra por tipo de comida. Una receta con varios tipos aparece en cada uno.
  - **Filtro por condiciones del paciente (RF-28):** `GET /recipes?patientId=` deja afuera las recetas con algún ingrediente comprendido en una alergia, intolerancia o rechazo del paciente.
    - Cuenta tanto el alimento como su grupo, incluidos los subgrupos: rechazar "Carnes, pescados y huevos" excluye lo de "Pescados".
    - Las preferencias no excluyen. Lo que se deriva de una patología son reglas clínicas del Incremento 3 (REGLA_CLINICA).
    - Función pura en `src/utils/recipeConditionFilter.js`, que usa `descendantIds` de `foodGroupTree`.
    - Un paciente de otro nutricionista o inexistente responde `404`.
  - Receta de otro nutricionista, inexistente o con un id que no es UUID → `404`.
  - El repositorio (`recipe.repository`) lleva el nutricionista en el where de cada consulta y corta cualquier operación sin él. Una edición de una receta ajena afecta 0 filas y no toca sus ingredientes.
  - La respuesta aplana `mealTypes` a la lista de valores, trae los ingredientes en orden con su alimento (`{ id, name, active, foodGroupId }`), y no expone `nutritionistId`.
  - Documentado en Swagger, con el tag nuevo "Recetas" y los schemas `RecipeInput`, `RecipeUpdateInput` y `Recipe`.
  - Tests:
    - Receta con tres ingredientes y dos tipos de comida creada y editada (reorden, cantidades, tipos).
    - Receta de otro nutricionista → `404` al leerla y al editarla, en servicio y de punta a punta. Aislamiento en el repositorio.
    - Baja lógica y reactivación, filtro por tipo de comida, alimento ajeno o dado de baja.
    - Validaciones del schema: sin tipos, sin ingredientes, alimento repetido, ingrediente en texto libre, `order` u `origin` en el body, tiempo inválido.
    - RF-28: alimento directo, grupo, subgrupo, condición sobre un subgrupo que no alcanza al padre, varias condiciones combinadas, paciente sin condiciones, preferencias y patologías que no excluyen, paciente ajeno.
    - `401` sin token en las 4 rutas, y `DELETE` inexistente.

- Catálogo de recomendaciones clínicas por patología (T22; RF-30, RF-31; RNF-08).
  - Migración `20261024190253_agrega_recomendaciones_privadas`: agrega `clinical_recommendation.nutritionist_id` (FK a `nutritionist`, nullable, `RESTRICT`, con índice). `NULL` es común; con valor, privada de ese nutricionista.
  - `GET` y `POST /clinical-recommendations`, `GET` y `PUT /clinical-recommendations/:id`. Todas piden token.
  - Campos: `pathologyId`, `title` (hasta 150, sin espacios de más) y `text` (hasta 5000, conserva los saltos de línea), todos obligatorios. Una patología inexistente responde `400` en `details.fields.pathologyId`.
  - **Visibilidad:** el nutricionista ve las comunes y las suyas. Una privada de otro, una inexistente o un id que no es UUID → `404`.
  - **Alta y edición:** `POST` crea siempre una privada, con el dueño del token; un `nutritionistId` en el body da `400`. `PUT` reemplaza la recomendación propia. Editar una común → `403 FORBIDDEN` ("Las recomendaciones comunes son de solo lectura").
  - **Baja lógica:** no hay `DELETE`. `PUT` con `active: false` la da de baja y con `true` la reactiva; si no se manda, conserva el valor. `GET /clinical-recommendations` devuelve solo las vigentes; con `includeInactive=true`, también las dadas de baja. `GET /clinical-recommendations/:id` las devuelve siempre.
  - `GET /clinical-recommendations?pathologyId=` filtra por patología. El listado viene ordenado por patología y título, con la patología (`{ id, name }`) en cada ítem.
  - La respuesta no expone `nutritionistId`: trae `own` (`true` si es privada del nutricionista del token).
  - El repositorio (`recommendation.repository`) limita cada lectura a comunes y propias, lleva el dueño en el where de la edición y corta cualquier operación sin nutricionista.
  - Separación de RF-31: las recomendaciones de hábitos de cada paciente son los hábitos pautados (T19) y el texto del plan (Incremento 3), no esta entidad.
  - Seed: una recomendación común por patología y dos privadas de `nutricionista@nutria.com` (una dada de baja), todas con título y texto identificados como ficticios. El contenido real lo carga la nutricionista.
  - Documentado en Swagger, con el tag nuevo "Recomendaciones" y los schemas `ClinicalRecommendationInput`, `ClinicalRecommendationUpdateInput` y `ClinicalRecommendation`.
  - Tests:
    - Privada de otro nutricionista → `404` al leerla y al editarla; común → `403` al editarla y no se modifica. Aislamiento en el repositorio, incluido el corte sin nutricionista.
    - Alta con el dueño del token, edición, baja lógica y reactivación, `active` omitido que se conserva, filtro por patología y por vigencia, patología inexistente.
    - Validaciones del schema: obligatorios, solo espacios, largo máximo, normalización del título, `nutritionistId` o `active` en el alta, query.
    - `401` sin token en las 4 rutas, id no UUID, `DELETE` inexistente, y que la respuesta no exponga el dueño.
  - Decisión: `docs/decisiones/recomendaciones-privadas-por-nutricionista.md` en el repo raíz.

- Cierre del Incremento 2 (T23; RNF-01, RNF-05, RNF-08, RNF-13). Revisión completa en `docs/cierre-incremento-2.md` del repo raíz.
  - Tests:
    - Todas las operaciones del spec documentan el `400`.
    - Mensajes por defecto de Zod en castellano: clave no admitida, obligatorio ausente, tipo inválido, prioridad del mensaje propio del schema.
    - De punta a punta: un parámetro de query desconocido responde "Campo no admitido", y un obligatorio que no viene en el body responde "Este campo es obligatorio" en su campo.
- Integración continua con GitHub Actions (T12; RNF-06, RNF-13), en `.github/workflows/ci.yml`. Corre en cada PR hacia `development` o `master`, en cada push a `development` y a mano (`workflow_dispatch`). Sobre un Postgres `pgvector/pgvector:pg16` vacío: `npm ci`, `prisma validate`, `prisma generate`, `prisma migrate deploy` (las migraciones aplican desde cero), el seed (corre sobre una base recién migrada, DA-24), los tests unitarios, `npm audit --audit-level=high` y `docker build` sin push. Sin secrets: las credenciales de la base son efímeras y están en el workflow. El job `ci` es el check obligatorio del ruleset de `development` y `master`.
- Servicio `ia-test` en `docker-compose.yml`, bajo el perfil `tools`: construye la etapa `test` de `nutria-ia` para que `npm run test:ia` corra `pytest` dentro del contenedor.
- Staging en una VM de OCI Always Free con CD desde la rama `staging` (T-; RNF-06, RNF-13). Cómo se opera: README, sección "Staging".
  - `docker-compose.staging.yml`, que se suma al compose normal: HTTPS con Let's Encrypt en Traefik (el 80 redirige al 443), frontend como build estático, sin pgAdmin, sin puerto de Postgres publicado, servicio de IA sin ruta pública y `restart: unless-stopped`. El compose local no cambia.
  - `.github/workflows/cd-staging.yml`: en cada push a `staging` (o a mano) corre el CI y, si pasa, entra por SSH a la VM y despliega; después verifica `/health` y `/health/ia` por HTTPS. Secrets y variables en el Environment `staging`.
  - `scripts/deploy-staging.sh`: lo que ejecuta la clave de despliegue como forced command. Acepta solo `backend`, `frontend` o `ia`, deja el repo igual a `origin/staging` y rebuildea ese servicio (el backend, todo el stack), con un lock para no pisar dos despliegues.
  - El CI también corre en los PR hacia `staging` y se puede reutilizar desde otro workflow (`workflow_call`).
  - Seed: la contraseña de los nutricionistas sale de `SEED_PASSWORD`. Sin la variable se usa la de desarrollo, salvo con `NODE_ENV=production`, donde el seed falla. Solo se imprime cuando es la de desarrollo.

### Changed

- Dependencias actualizadas para que `npm audit --audit-level=high` de la CI pase (T12): `express` 5.3.0, `zod` 4.6.7, `vitest` y `@vitest/coverage-v8` 5.0.5, y transitivas (`body-parser`, `proxy-addr`, `fast-uri`, `source-map-js`, `vite`), todo dentro de los rangos de `package.json`. `deepmerge-ts` pasa a 8.0.2 con un `overrides`: `@prisma/config` 6.19.3 fija la 7.1.5 (vulnerable) y la única salida de npm era subir a Prisma 7, que rompe compatibilidad. Prisma solo usa `deepmerge` simple, que no cambia en la 8. Sacar el override cuando se suba de Prisma.
- Los errores de validación que un schema no personaliza responden en castellano (T23). Antes salía el mensaje por defecto de Zod, en inglés:
  - Una clave no admitida en la query o en el body (por ejemplo, `nutritionistId`) pasa de `Unrecognized key: "page"` a `Campo no admitido: "page"`. Sigue sin `details.fields`, como antes.
  - Un obligatorio que no viene pasa de `Invalid input: expected string, received undefined` a `Este campo es obligatorio`.
  - Un valor de otro tipo responde, según el tipo esperado, "Debe ser texto", "Debe ser un número", "Debe ser sí o no", "Debe ser una lista" o "Debe ser un objeto".
  - El resto de los casos sale del locale de Zod en castellano.
  - Se configura una sola vez, en `common.schema.js`. El mensaje propio de cada schema sigue teniendo prioridad, así que ningún mensaje existente cambia.

- `GET /patients` y `GET /patients/:id` devuelven también las columnas nuevas del paciente (T14), en `null` cuando no hay dato, porque el serializer expone el registro completo. Desde T16, `POST` y `PUT` también las aceptan.
- `PUT /patients/:id` sigue reemplazando el objeto completo, y ahora eso incluye los datos clínicos: un campo clínico que no se manda queda en `null`. El formulario del frontend manda siempre todos los campos.
- `optionalField` y el parseo de fechas `AAAA-MM-DD` (`pastOrTodayDate`) pasan de `patient.schema.js` a `common.schema.js`, para reutilizarlos. Los mensajes de `birthDate` no cambian.
- `touchPatient` (mover `updatedAt` del paciente) pasa de `consultation.repository` a `src/repositories/touchPatient.js`, para reusarlo en `measurement.repository` (T20).
- `measurement.schema.js` (T14) se separa en `measurementSchema` (con fecha y consulta) y `consultationMeasurementSchema` (sin ellas), y suma la unidad por tipo: fija en todos salvo `other`, que la elige de una lista (T20).

### Fixed

- Traefik pasa de `v3.1` a `v3.7` (T-): con Docker Engine 29+, el de la VM de staging, `v3.1` no veía ningún contenedor y respondía 404 a todo, aunque los servicios estuvieran arriba.
- Swagger (T23): 15 operaciones GET y DELETE no documentaban el `400`, que igual devuelven ante un parámetro de query desconocido, porque todas las rutas validan la query.
  - Ahora lo documentan con la respuesta nueva `UnknownQueryParam`.
  - La descripción de `ValidationError` decía que un parámetro de ruta inválido da `400`, pero en todas las rutas da `404`. Ahora lo dice así.
  - `ValidationError` suma un ejemplo de campo no admitido.
- Antes, cualquier cambio en `prisma/` (el schema, una migración nueva o un `migration.sql` editado) hacía que la imagen del backend reinstalara todas las dependencias, y cada `test:backend`, `db:*` o `up` tardaba unos 5 minutos. Pasaba porque el `Dockerfile` copiaba `prisma/` antes del `npm install`. Ahora instala primero y genera el cliente después, en un `RUN npx prisma generate` propio. Así, un cambio de schema solo repite ese paso (segundos), y `npm install` corre únicamente cuando cambian `package.json` o `package-lock.json`, como ya decía el README de la raíz.

## [0.0.1] - 2026-09-30

Incremento 1: tareas T1 a T8 y las de soporte (ver `docs/cierre-incremento-1.md` en el repo raíz).

### Added

- `GET /health/ia` (T7), público: prueba de comunicación backend → servicio de IA. El backend pide el `/health` de `nutria-ia` por la red interna y devuelve `{ status, service, ia: { status, service, latencyMs }, timestamp }`. Si el servicio de IA está caído, no responde dentro de `IA_TIMEOUT_MS` (variable nueva, 3000 ms por defecto) o responde con error, el backend contesta `503` con `code: IA_UNAVAILABLE` y el motivo en `details.reason` (`timeout`, `unreachable`, `bad_status`, `bad_body`), sin colgar la request ni caerse. Toda llamada del backend a la IA pasa por `src/clients/ia.client.js`, que es donde se va a adjuntar el identity token en el Incremento 3.
- Middleware `validate` (`src/middlewares/validate.js`, T7): cada endpoint declara en la ruta los schemas Zod de `params`, `query` y `body`, y el controlador lee los datos ya parseados de `req.validated`. Las rutas sin parámetros de query rechazan uno desconocido con `400`. En `/patients/:id` un id que no es UUID sigue respondiendo `404`, igual que un paciente inexistente o de otro nutricionista.
- `process.on('unhandledRejection')` en `src/server.js`: una promesa rechazada fuera de una request se loguea en vez de terminar el proceso.
- Tests de T7: `errorHandler` (formato, 500 sin stack ni mensaje interno, JSON inválido, errores de Prisma, `headersSent`), `validate`, cliente de IA (timeout, caído, status y cuerpo inválidos), `health.service`, y `src/app.test.js`, que levanta la app real en un puerto efímero sin base y verifica de punta a punta que cada fallo (ruta inexistente, JSON inválido, validación, sin token, id inválido, IA caída) responde con el formato uniforme y sin stack.
- Documentación interactiva de la API con Swagger, en `http://swagger.local.nutria.com` (host nuevo, hay que agregarlo al archivo `hosts`; también accesible como `/docs` de `api.local.nutria.com`). Una sola UI con un selector que ofrece **dos definiciones**: la de este backend y la de `nutria-ia`. Los specs no se fusionan — cada servicio sigue siendo dueño del suyo y no hay nada que sincronizar a mano — y ambos siguen teniendo su documentación propia. El spec del backend lo genera `swagger-jsdoc` a partir de los bloques `@openapi` de `src/routes/*.routes.js`, con los componentes reutilizables (schemas `Patient`, `PatientInput`, `LoginRequest`/`LoginResponse`, `Health`, `IaHealth`, `Error`; respuestas de 400/401/404/500/503; esquema `bearerAuth`) en `src/docs/components.js`, y se sirve crudo en `/docs.json`. Cubre los siete endpoints implementados: `GET /health`, `GET /health/ia`, `POST /auth/login`, y los cuatro de `/patients`. Quedan documentadas las asimetrías reales del contrato en vez de una versión idealizada: `birthDate` entra como `AAAA-MM-DD` y sale como fecha-hora ISO, `age` es calculada y no una columna, y un id que no es UUID da `404` y no `400`.
- `GET /docs/ia.json` y reenvío en `/docs/ia/*`: todo lo que la documentación necesita del servicio de IA pasa por el backend. El spec se pide por la red interna de Docker (`IA_SERVICE_URL`) y se devuelve con un campo `servers` relativo apuntando al reenvío — FastAPI no declara `servers`, y sin eso el "Try it out" de IA le pegaría al `/health` del backend devolviendo `200` con los datos equivocados. Las llamadas que dispara la UI se reenvían con su status y su cuerpo intactos, para que un `422` de validación de FastAPI llegue con su forma original en vez de traducido al formato de error del backend. Con el servicio caído se responde `502` explícito (timeout de 3 s para el spec, 30 s para las llamadas) y la definición del backend se sigue viendo. Existe solo en desarrollo, porque todo el router de documentación se monta únicamente cuando `NODE_ENV` no es `production`.
- Los `servers` del spec del backend arrancan con una URL relativa (`/`). Junto con el reenvío de IA, eso hace que **todo lo que dispara la documentación salga contra el mismo origen que la sirve**, así que no hizo falta sumar el dominio de la documentación a ningún `CORS_ORIGIN` ni agregarle CORS a `nutria-ia`: ese servicio no lo llama ningún navegador y no tiene por qué saber que esta documentación existe. Las URLs absolutas quedan como opciones adicionales del selector, para quien lea el spec fuera de la UI.
- `POST /patients` y `PUT /patients/:id`, protegidos por `requireAuth`. Schema Zod compartido entre alta y edición (`src/schemas/patient.schema.js`): solo `firstName`/`lastName` obligatorios, resto admite guardado parcial (vacíos normalizados a `null`), y exige los cuatro datos del adulto responsable (`guardianName`, `guardianRelationship`, `guardianContact`, `attendsAccompanied`) cuando `birthDate` indica un paciente menor de 18 (`src/utils/age.js`, comparación en UTC). `nutritionistId` sale siempre de `req.nutricionistaId`, nunca del body (schema `.strict()`, lo rechaza si viene). Al editar, `dataCompletedAt` se setea solo en la transición de ficha incompleta a completa; se conserva en cualquier otra transición.
- `src/serializers/patient.serializer.js`: aplica a las cuatro rutas de pacientes. Omite `nutritionistId` de la respuesta (es siempre el del propio nutricionista autenticado), castea `referenceWeight` a `number` (Prisma lo devuelve como string por ser `Decimal`) y agrega `age` calculada a partir de `birthDate` (`null` si no hay fecha cargada).
- `GET /patients` ahora ordena por `updatedAt desc`.
- Endpoint de salud (`/health`) con su controlador y servicio.
- Prisma como ORM: `prisma/schema.prisma`, migraciones y `scripts/seed.js` para datos de prueba (nutricionista + pacientes ficticios).
- `POST /auth/login`: valida credenciales contra el hash bcrypt del nutricionista y devuelve un JWT. Validación del body con Zod (`src/schemas/auth.schema.js`); credenciales inválidas (email inexistente o contraseña incorrecta) devuelven siempre el mismo `401` genérico, sin revelar cuál de las dos falló (comparación contra un hash dummy incluso cuando el email no existe, para no filtrar por timing).
- Middleware `requireAuth`: exige `Authorization: Bearer <token>` en las rutas protegidas e inyecta `req.nutricionistaId` a partir del token verificado (nunca de un id recibido del cliente).
- `GET /patients` y `GET /patients/:id`, protegidos por `requireAuth`, con capa de servicio propia (`src/services/patient.service.js`): filtran siempre por el nutricionista autenticado; un paciente de otro nutricionista (o un id con formato inválido) responde `404`, indistinguible de "no existe".
- CORS (`cors`) habilitado para que el frontend (`local.nutria.com` en Docker, `localhost:5173` en dev sin Docker) pueda llamar a la API desde otro origen; orígenes configurables por `CORS_ORIGIN`.
- Tests del spec (`src/docs/openapi.test.js`, `src/routes/docs.routes.test.js`): las fallas de `swagger-jsdoc` son silenciosas (un bloque YAML mal indentado borra la operación del spec sin error, un `$ref` con typo rompe la UI recién al abrirla), así que se verifica que estén exactamente las siete operaciones esperadas, que las cuatro de `/patients` exijan token y documenten el `401`, que el alta figure como `201`, y que ningún `$ref` quede colgado. También que la documentación no se monte con `NODE_ENV=production` (ni sus rutas ni el reenvío), que el spec de IA se pida por la red interna y se le pise el `servers` con el relativo, y que el reenvío conserve ruta, body y status de error del servicio de IA y devuelva `502` si no responde.
- Suite de tests con Vitest (`src/services/*.test.js`, `src/schemas/*.test.js`, `src/serializers/*.test.js`, `src/utils/*.test.js`, `src/middlewares/auth.test.js`): login con credenciales válidas/inválidas sin fuga de cuál falló, aislamiento por nutricionista en alta/edición/lectura de pacientes (un id real de otro nutricionista nunca aplica el cambio ni devuelve datos), validación del responsable para menores, transición de `dataCompletedAt`, y el middleware de auth (sin token, token inválido/expirado, inyección correcta de `nutricionistaId`). Repositorios fake en memoria, no tocan Postgres. `npm run test:coverage` genera reporte de cobertura.

### Changed

- **Cambio de contrato (T7):** el formato de error pasa de `{ error, fields? }` a `{ error: { code, message, details? } }` en toda la API, incluidos el `404` de ruta inexistente (que antes era `{ error, path }`) y el `400` de login (que antes no traía detalle por campo). `code` es estable (`VALIDATION_ERROR`, `INVALID_JSON`, `UNAUTHORIZED`, `NOT_FOUND`, `CONFLICT`, `INTERNAL_ERROR`, `IA_UNAVAILABLE`, etc.) y el mapa campo → mensaje de los errores de validación pasa a `details.fields`. Ver `docs/decisiones/formato-de-error-uniforme.md` en el repo raíz.
- `errorHandler` centralizado: un error no reconocido responde `500` con el mensaje fijo "Error interno del servidor" (el detalle y el stack solo van al log), un body que no es JSON responde `400 INVALID_JSON` en vez de filtrar el mensaje del parser, una violación de unicidad de Prisma (`P2002`) responde `409`, un registro inexistente (`P2025`) `404`, y la base caída `503`.
- Mensajes de error en castellano: `Not found` → `Paciente no encontrado` / `Ruta no encontrada`.
- `AppError` recibe `{ code, details }` como tercer argumento (antes, `fields`); el código por defecto sale del status.
- Spec OpenAPI actualizado: schema `Error` con la forma nueva, respuestas `InternalError` e `IaUnavailable`, schema `IaHealth`, y el `400` de login referenciando `ValidationError`. Se elimina `NotFoundError`.
- Se actualizan las credenciales de prueba sembradas por `scripts/seed.js` (ver el script para los valores vigentes).
- `requireAuth` rechaza con `401` un token bien firmado que no trae `sub`: antes dejaba `req.nutricionistaId` vacío.
- `patient.repository` corta con un error (`500`) cualquier consulta que llegue sin `nutritionistId`. Prisma ignora los filtros `undefined`, así que un error de cableado (una ruta sin `requireAuth`) habría devuelto o editado pacientes de cualquier nutricionista.
- Tests de seguridad agregados: las cuatro rutas de pacientes responden `401` sin token y no llegan al servicio; cada ruta pasa al servicio el nutricionista del token; un `nutritionistId` en el body se rechaza en alta y edición; la respuesta no expone `nutritionistId`; un token firmado con otro secreto o sin `sub` se rechaza; el repositorio no consulta a Prisma con `nutritionistId` vacío. Verificado que sacar `requireAuth` de una ruta hace fallar la suite.
- `scripts/seed.js` crea dos nutricionistas, cada uno con pacientes propios (el segundo con dos pacientes nuevos), para verificar a mano el aislamiento entre nutricionistas. Cada ejecución reemplaza los pacientes de ambos.
- `docker-compose.yml` y variables de entorno actualizadas para levantar Postgres (`pgvector/pgvector:pg16`) junto al resto del stack.
- `postgres` con healthcheck (`pg_isready`); `backend` espera a que esté `service_healthy` antes de arrancar, en vez de solo a que el contenedor exista.
- El `CMD` del contenedor del backend corre `prisma migrate deploy` antes de levantar el server: el stack queda con las migraciones al día al hacer `up`, sin un paso manual aparte.

### Fixed

- El `Dockerfile` no copiaba `prisma/` a la imagen: `prisma generate` no tenía el schema contra el que generar, así que el cliente de Prisma nunca se generaba dentro del contenedor.
- `birthDate` aceptaba fechas inexistentes (`2023-02-30` se guardaba como `2023-03-02`, por el desborde de días de `Date`) y fechas futuras (que daban edad negativa y podían disparar la exigencia de datos del adulto responsable). Ambos casos ahora responden `400` en `details.fields.birthDate`.

## Versiones

Cada incremento cerrado es una versión. Al cerrar el incremento en curso, el contenido de "Unreleased" pasa a una entrada `## [X.Y.Z] - AAAA-MM-DD` nueva, arriba de la anterior, y "Unreleased" queda vacío para lo que siga. Las versiones siguen el versionado semántico.
