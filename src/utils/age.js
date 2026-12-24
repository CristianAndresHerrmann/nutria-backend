// birthDate es una columna @db.Date: Prisma la entrega como Date en medianoche
// UTC. Comparar en UTC evita que un cumpleaños se corra un día según la zona
// horaria del proceso que corre el cálculo.
function calculateAge(birthDate, now = new Date()) {
  if (!birthDate) return null;

  const birth = new Date(birthDate);
  let age = now.getUTCFullYear() - birth.getUTCFullYear();

  const beforeBirthdayThisYear =
    now.getUTCMonth() < birth.getUTCMonth() ||
    (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate());

  if (beforeBirthdayThisYear) age -= 1;

  return age;
}

function isMinor(birthDate, now = new Date()) {
  const age = calculateAge(birthDate, now);
  return age !== null && age < 18;
}

// Franjas de edad de la población (T79, DA-64). La adultez no es una franja: no
// cambia la consulta. El corte de persona mayor es el de la Convención
// Interamericana sobre los Derechos de las Personas Mayores (Ley 27.360) y de los
// manuales del MSAL; se confirma con la nutricionista (T65).
const CHILD_MAX_AGE = 9;
const ADOLESCENT_MAX_AGE = 17;
const OLDER_ADULT_MIN_AGE = 60;

function ageBand(birthDate, now = new Date()) {
  const age = calculateAge(birthDate, now);
  if (age === null) return null;
  if (age <= CHILD_MAX_AGE) return 'child';
  if (age <= ADOLESCENT_MAX_AGE) return 'adolescent';
  if (age >= OLDER_ADULT_MIN_AGE) return 'older_adult';
  return null;
}

// El estado fisiológico vigente en `now`: desde el inicio hasta el fin, que en la
// lactancia puede faltar (mientras dure). Las fechas son @db.Date (medianoche UTC).
function currentPhysiologicalState(patient, now = new Date()) {
  const { physiologicalState: state, physiologicalStateSince: since, physiologicalStateUntil: until } = patient;
  if (!state || !since) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (new Date(since).getTime() > today) return null;
  if (until && new Date(until).getTime() < today) return null;
  return state;
}

// La población del paciente en `now`, para la IA y el RAG (T79): la franja de edad
// y el estado fisiológico vigente, como categorías. Nunca las fechas (RNF-07).
function populationAt(patient, now = new Date()) {
  return [ageBand(patient.birthDate, now), currentPhysiologicalState(patient, now)].filter(Boolean);
}

module.exports = {
  calculateAge,
  isMinor,
  ageBand,
  currentPhysiologicalState,
  populationAt,
  CHILD_MAX_AGE,
  ADOLESCENT_MAX_AGE,
  OLDER_ADULT_MIN_AGE,
};
