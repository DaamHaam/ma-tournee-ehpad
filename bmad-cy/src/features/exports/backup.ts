import { careDefaults, DURATION_UNITS, effectivePrescriptionEnd, validDate, type Day, type Doctor, type Patient } from '../../domain/model'
import type { OrderTemplate, Setting } from '../../storage/database'
import type { BackupData } from '../../storage/repository'

// Format public de sauvegarde complète : ne changer qu'en incrémentant BACKUP_VERSION.
export const BACKUP_FORMAT = 'ma-tournee-sauvegarde'
export const BACKUP_VERSION = 1
export interface Backup extends BackupData { format: typeof BACKUP_FORMAT; version: number; createdAt: string }

export function buildBackup(data: BackupData, createdAt: string): string {
  const backup: Backup = { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt, ...data }
  return JSON.stringify(backup)
}

const INVALID = 'Ce fichier n’est pas une sauvegarde Ma tournée valide.'
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isString = (value: unknown): value is string => typeof value === 'string'
const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString)

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const PATIENT_TEXT = ['sex', 'firstName', 'room', 'priority', 'createdAt', 'coverage', 'days', 'ifd', 'prescriptionLabel', 'prescriptionDate', 'prescriptionEnd', 'doctor', 'rating', 'pauseReason', 'atcdKine', 'atcdOther', 'alertReason'] as const
const PATIENT_FLAGS = ['demo', 'archived', 'pointed', 'billed', 'group', 'paused'] as const

function checkPatient(value: unknown): Patient {
  if (!isObject(value) || !isString(value.id) || !isString(value.lastName)) throw new Error(INVALID)
  // Niveau d’alerte (après la v0.42) : une ancienne sauvegarde porte « Attend une séance » (waiting), repris en « ! ».
  const { waiting, ...rest } = value as Record<string, unknown> & { waiting?: unknown }
  const patient = { ...careDefaults(), firstName: '', room: '', priority: '', demo: false, archived: false, createdAt: '', alert: waiting === true ? 1 : 0, ...rest } as Patient
  if (![0, 1, 2, 3].includes(patient.alert)) throw new Error(INVALID)
  if (!isStringList(patient.evalDates) || !isStringList(patient.transDates) || !isStringList(patient.nsDates)) throw new Error(INVALID)
  if (PATIENT_TEXT.some(key => !isString(patient[key])) || PATIENT_FLAGS.some(key => !isBoolean(patient[key]))) throw new Error(INVALID)
  // Prescription (ajoutée après la v0.18) : absente des anciennes sauvegardes, complétée par les valeurs vides.
  if (patient.prescriptionDate && !validDate(patient.prescriptionDate)) throw new Error(INVALID)
  if (patient.prescriptionDuration !== null && !(Number.isInteger(patient.prescriptionDuration) && patient.prescriptionDuration > 0)) throw new Error(INVALID)
  if (!DURATION_UNITS.includes(patient.prescriptionUnit)) throw new Error(INVALID)
  // Fin recalculée depuis la date : une sauvegarde antérieure à la règle « date seule = 1 an » peut porter une fin vide ou périmée.
  return { ...patient, prescriptionEnd: effectivePrescriptionEnd(patient) }
}
// Identité retenue par une journée : le nom est exigé, les autres champs anciens ou absents sont complétés.
function checkSnapshot(value: unknown, id: string): Day['entries'][string]['patient'] {
  if (!isObject(value) || !isString(value.lastName)) throw new Error(INVALID)
  const snapshot = { id, firstName: '', room: '', priority: '', demo: false, ...value }
  if (!isString(snapshot.id) || !isString(snapshot.firstName) || !isString(snapshot.room) || !isString(snapshot.priority)) throw new Error(INVALID)
  return snapshot as Day['entries'][string]['patient']
}
// Test standardisé : cotations numériques et texte ; heure et état copié facultatifs ; choix et champs d’un bilan flexible facultatifs.
function checkTest(value: unknown): boolean {
  return isObject(value) && isObject(value.scores) && Object.values(value.scores).every(score => typeof score === 'number') && isString(value.notes)
    && (value.choices === undefined || isStringList(value.choices))
    && (value.values === undefined || (isObject(value.values) && Object.values(value.values).every(isString)))
    && (value.notesHtml === undefined || isString(value.notesHtml)) && (value.editedAt === undefined || isString(value.editedAt)) && (value.resultHtml === undefined || isString(value.resultHtml))
    && (value.aiObservations === undefined || isString(value.aiObservations)) && (value.aiSource === undefined || isString(value.aiSource))
    && (value.aiFilled === undefined || isStringList(value.aiFilled)) && (value.aiChecks === undefined || (Array.isArray(value.aiChecks) && value.aiChecks.every(check => isObject(check) && isString(check.row) && isString(check.reason)))) && (value.at === undefined || isString(value.at)) && (value.copied === undefined || isBoolean(value.copied))
}
function checkDay(value: unknown): Day {
  if (!isObject(value) || !isString(value.date) || !validDate(value.date) || !isObject(value.entries) || !isStringList(value.order)) throw new Error(INVALID)
  const entries: Day['entries'] = {}
  for (const [id, entry] of Object.entries(value.entries)) {
    if (!isObject(entry) || !isString(entry.note) || (entry.bilan !== undefined && !isString(entry.bilan)) || (entry.bilanHtml !== undefined && !isString(entry.bilanHtml)) || (entry.bilanAt !== undefined && !isString(entry.bilanAt)) || (entry.bilanCopied !== undefined && !isBoolean(entry.bilanCopied)) || (entry.bilanEditedAt !== undefined && !isString(entry.bilanEditedAt)) || (entry.pause !== undefined && !isString(entry.pause)) || (entry.unpointed !== undefined && !isBoolean(entry.unpointed)) || (entry.planned !== undefined && !isBoolean(entry.planned)) || !['A', 'B', null].includes(entry.session as string | null)) throw new Error(INVALID)
    if (entry.tests !== undefined && !(isObject(entry.tests) && Object.values(entry.tests).every(checkTest))) throw new Error(INVALID)
    // Mesures reconnues dans le bilan libre (après la v0.30) : choix et champs comme un bilan flexible.
    if (entry.bilanMeasures !== undefined && !(isObject(entry.bilanMeasures) && (entry.bilanMeasures.choices === undefined || isStringList(entry.bilanMeasures.choices)) && (entry.bilanMeasures.values === undefined || (isObject(entry.bilanMeasures.values) && Object.values(entry.bilanMeasures.values).every(isString))))) throw new Error(INVALID)
    // Repères cochés du bilan (après la v0.37) : absents des anciennes sauvegardes.
    if (entry.bilanForm !== undefined && !(isObject(entry.bilanForm) && typeof entry.bilanForm.version === 'number' && isStringList(entry.bilanForm.choices) && isObject(entry.bilanForm.values) && Object.values(entry.bilanForm.values).every(isString) && (entry.bilanForm.preset === undefined || isString(entry.bilanForm.preset)))) throw new Error(INVALID)
    if (entry.pointage !== undefined && !['A', 'B', 'red'].includes(entry.pointage as string)) throw new Error(INVALID)
    // Tests NS recopiés (après la v0.42) : empreintes en texte.
    if (entry.ns !== undefined && !(isObject(entry.ns) && Object.values(entry.ns).every(isString))) throw new Error(INVALID)
    entries[id] = { ...entry, patient: checkSnapshot(entry.patient, id) } as Day['entries'][string]
  }
  const day = { mood: null, comment: '', ...value, entries } as Day
  if (!isString(day.comment) || (day.pointageExportedAt !== undefined && !isString(day.pointageExportedAt)) || (day.pointageDone !== undefined && !isString(day.pointageDone)) || !(day.mood === null || [-3, -2, -1, 0, 1, 2, 3].includes(day.mood))) throw new Error(INVALID)
  return day
}
// Carnet des médecins (après la v0.34) : absent des anciennes sauvegardes ; champs facultatifs complétés à vide.
const DOCTOR_TEXT = ['name', 'specialty', 'phone', 'email', 'notes'] as const
function checkDoctor(value: unknown): Doctor {
  if (!isObject(value) || !isString(value.id)) throw new Error(INVALID)
  const doctor = { name: '', specialty: '', phone: '', email: '', notes: '', ...value } as Doctor
  if (DOCTOR_TEXT.some(key => !isString(doctor[key])) || !doctor.name.trim()) throw new Error(INVALID)
  return doctor
}
function checkOrder(value: unknown): OrderTemplate {
  if (!isObject(value) || typeof value.weekday !== 'number' || !isStringList(value.order)) throw new Error(INVALID)
  return value as unknown as OrderTemplate
}

export function parseBackup(text: string): Backup {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { throw new Error(INVALID) }
  if (!isObject(raw) || raw.format !== BACKUP_FORMAT || typeof raw.version !== 'number') throw new Error(INVALID)
  if (raw.version > BACKUP_VERSION) throw new Error('Cette sauvegarde vient d’une version plus récente de l’application. Mettez l’application à jour.')
  if (!Array.isArray(raw.patients) || !Array.isArray(raw.days) || !Array.isArray(raw.orders) || !Array.isArray(raw.settings) || (raw.doctors !== undefined && !Array.isArray(raw.doctors))) throw new Error(INVALID)
  return {
    format: BACKUP_FORMAT, version: raw.version, createdAt: isString(raw.createdAt) ? raw.createdAt : '',
    patients: raw.patients.map(checkPatient),
    days: raw.days.map(checkDay),
    orders: raw.orders.map(checkOrder),
    settings: raw.settings.filter((item): item is Setting => isObject(item) && isString(item.key) && isString(item.value)),
    doctors: (raw.doctors ?? []).map(checkDoctor),
  }
}
