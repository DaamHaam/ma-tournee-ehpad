import { hasTestContent, type TestRecord, type TestType } from './tinetti'
import { hasFlexContent, type FlexInput } from './marcheEquilibre'
import { hasFormContent, type BilanForm } from './catalog'
export type SessionType = 'A' | 'B' | null
export type Mood = -3 | -2 | -1 | 0 | 1 | 2 | 3 | null
export interface Identity { id: string; lastName: string; firstName: string; room: string; priority: string; demo: boolean }
// sex : F, H ou vide ; sert seulement aux accords du texte rédigé par l’IA (envoyé sans nom).
export type Sex = '' | 'F' | 'H'
// alert : niveau d’alerte choisi dans la fiche (0 aucun, 1 « ! » attend une séance, 2 « !! » demande de l’équipe, 3 « !!! » urgence
// médicale connue), avec un motif court facultatif (alertReason) ; « ! » rouges devant le nom ; dans la journée, masqué une fois
// le patient vu ce jour-là (A ou B), et fond orange pour « !!! ». Remplace « Attend une séance » (waiting → 1).
// paused / pauseReason : séance en pause (hospitalisation…) avec un motif court facultatif ; patient grisé dans la tournée, sans A, B, note ni bilan.
// Prescription en cours : intitulé, durée et fin facultatifs. Dès que la date est connue, prescriptionEnd en découle (durée absente = 1 an) ;
// sans date, la fin se saisit à la main.
export type DurationUnit = 'weeks' | 'months' | 'years'
export const DURATION_UNITS: DurationUnit[] = ['weeks', 'months', 'years']
export const DEFAULT_PRESCRIPTION = { amount: 1, unit: 'years' as DurationUnit }
export type AlertLevel = 0 | 1 | 2 | 3
export const ALERT_LABEL: Record<AlertLevel, string> = { 0: 'Aucune alerte', 1: 'Attend une séance', 2: 'Demande de l’équipe', 3: 'Urgent' }
// Alerte visible dans la journée : pas une fois le patient vu ce jour-là (elle reste réglée pour les jours suivants).
export function dayAlert(level: AlertLevel | undefined, session: SessionType): AlertLevel { return session ? 0 : level ?? 0 }
export interface PatientCare { sex: Sex; coverage: string; days: string; ifd: string; pointed: boolean; billed: boolean; evalDates: string[]; transDates: string[]; nsDates: string[]; prescriptionLabel: string; prescriptionDate: string; prescriptionDuration: number | null; prescriptionUnit: DurationUnit; prescriptionEnd: string; doctor: string; rating: string; group: boolean; alert: AlertLevel; alertReason: string; paused: boolean; pauseReason: string; atcdKine: string; atcdOther: string }
export interface Patient extends Identity, PatientCare { archived: boolean; createdAt: string }
// Carnet des médecins : spécialité vide = médecin généraliste (valeur par défaut, non affichée).
export interface Doctor { id: string; name: string; specialty: string; phone: string; email: string; notes: string }
export function doctorKey(name: string): string { return name.trim().toLocaleLowerCase('fr') }
// Médecin du carnet désigné par le nom gardé dans la fiche (casse et espaces ignorés).
export function findDoctor(doctors: Doctor[], name: string): Doctor | undefined { return name.trim() ? doctors.find(doctor => doctorKey(doctor.name) === doctorKey(name)) : undefined }
export const COVERAGES = ['ALD', 'Mutuelle', '100% invalidité']
export const WEEKDAY_LETTERS = ['L', 'J', 'V'] as const
// Lettre de séance d’une date (lundi L, jeudi J, vendredi V) ; null les autres jours.
export function weekdayLetter(date: string): string | null { return ({ 1: 'L', 4: 'J', 5: 'V' } as Record<number, string>)[parseDate(date).getDay()] ?? null }
// Patient prévu ce jour-là d’après ses jours de séance (L, J, V de la fiche).
export function plannedOn(days: string, date: string): boolean { const letter = weekdayLetter(date); return letter !== null && days.toUpperCase().includes(letter) }
export function careDefaults(): PatientCare { return { sex: '', coverage: '', days: '', ifd: '', pointed: false, billed: false, evalDates: [], transDates: [], nsDates: [], prescriptionLabel: '', prescriptionDate: '', prescriptionDuration: null, prescriptionUnit: 'months', prescriptionEnd: '', doctor: '', rating: '', group: false, alert: 0, alertReason: '', paused: false, pauseReason: '', atcdKine: '', atcdOther: '' } }
// bilan : texte brut ; bilanHtml : même bilan mis en forme (gras, italique, souligné) ; bilanAt : heure de première saisie (ordre de l’onglet Bilans) ;
// bilanCopied : copié depuis la dernière modification ; bilanEditedAt (et editedAt d’un test) : heure de la dernière modification.
// bilanMeasures : tests standardisés reconnus dans le bilan libre par l’IA puis validés (mêmes clés que le bilan marche / équilibre).
// pointage : couleur choisie à la main dans le pointage définitif (A bleu, B orange, rouge prévu non vu), sans toucher la journée.
// ns : tests NS recopiés dans NetSoin (✓ du bouton NS de l’onglet Bilans), avec l’empreinte des valeurs recopiées.
// bilanForm : repères cochés du bilan (catalogue de l’organisateur de bilans, version notée) ; voir domain/catalog.ts.
// tests : tests standardisés du jour (un par type), avec cotations, texte dicté et état copié ; tests.mesures : tests rapides du jour.
// pause : motif de la pause (éventuellement vide) figé pour ce jour-là ; absente, le patient n’était pas en pause.
export interface Entry { patient: Identity; session: SessionType; note: string; pause?: string; bilan?: string; bilanHtml?: string; bilanAt?: string; bilanCopied?: boolean; bilanEditedAt?: string; bilanMeasures?: FlexInput; bilanForm?: BilanForm; ns?: NsValidations; tests?: Partial<Record<TestType, TestRecord>>; unpointed?: boolean; pointage?: 'A' | 'B' | 'red'; planned?: boolean }
// unpointed : séance retirée dans la vue Pointage seulement (la journée garde A ou B) ; pointageExportedAt : date locale du dernier export du pointage ;
// pointageDone : date locale où le jour a été coché « Traité » dans la vue Pointage.
export interface Day { date: string; entries: Record<string, Entry>; order: string[]; mood: Mood; comment: string; pointageExportedAt?: string; pointageDone?: string }
// Le quatrième repère, rouge, sépare les patients sans séance prévue ce jour-là.
export const SEPARATORS = ['separator:1', 'separator:2', 'separator:3', 'separator:4']
export const OFF_DAY_SEPARATOR = 'separator:4'
export function shortName(patient: Identity): string { return [patient.lastName, patient.firstName.trim() && `${patient.firstName.trim()[0]}.`].filter(Boolean).join(' ') }
export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
export function parseDate(value: string): Date { return new Date(`${value}T12:00:00`) }
export function validDate(value: string): boolean { return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parseDate(value).getTime()) && localDate(parseDate(value)) === value }
export function weekDate(date: string, weekday: number): string {
  const target = parseDate(date)
  target.setDate(target.getDate() - ((target.getDay() + 6) % 7) + weekday - 1)
  return localDate(target)
}
export function dateLabel(date: string): string { return parseDate(date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) }
export function fullName(patient: Identity): string { return [patient.lastName, patient.firstName].filter(Boolean).join(' ') }
export function moodSigns(mood: Mood): string { return mood === null || mood === 0 ? '' : (mood > 0 ? '+' : '-').repeat(Math.abs(mood)) }
// Snapshot minimal gardé dans les journées : l'identité seule, sans les données de prise en charge.
export function identityOf(patient: Identity): Identity { return { id: patient.id, lastName: patient.lastName, firstName: patient.firstName, room: patient.room, priority: patient.priority, demo: patient.demo } }
// Clé de rapprochement « nom + prénom » insensible à la casse, aux accents et aux espaces superflus.
export function identityKey(patient: Pick<Identity, 'lastName' | 'firstName'>): string {
  const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr').replace(/\s+/g, ' ').trim()
  return `${plain(patient.lastName)}|${plain(patient.firstName)}`
}
export function hasTrace(entry: Entry): boolean { return entry.session !== null || entry.note.trim() !== '' || (entry.bilan ?? '').trim() !== '' || hasFlexContent(entry.bilanMeasures ?? {}) || hasFormContent(entry.bilanForm) || Object.values(entry.tests ?? {}).some(hasTestContent) }
// Pause du jour : aujourd’hui et après, l’état actuel de la fiche ; une journée passée garde celui qu’elle a enregistré.
export function entryPause(entry: Pick<Entry, 'pause'>, patient: Pick<Patient, 'paused' | 'pauseReason'> | undefined, date: string, today: string): string | null {
  if (date >= today && patient) return patient.paused ? patient.pauseReason : null
  return entry.pause ?? null
}
// Range les éléments d’une journée selon un ordre modèle ; ceux que le modèle ignore gardent leur place relative, à la fin.
export function applyOrder(template: string[], current: string[]): string[] {
  const present = new Set(current)
  const ordered = template.filter(id => present.has(id))
  const placed = new Set(ordered)
  return [...ordered, ...current.filter(id => !placed.has(id))]
}
export function toggleSession(current: SessionType, next: Exclude<SessionType, null>): SessionType { return current === next ? null : next }
export function toggleLetter(value: string, letter: string): string {
  const letters = new Set(value.toUpperCase().split('').filter(char => (WEEKDAY_LETTERS as readonly string[]).includes(char)))
  if (letters.has(letter)) letters.delete(letter); else letters.add(letter)
  return WEEKDAY_LETTERS.filter(char => letters.has(char)).join('')
}
export function toggleDate(dates: string[], date: string): string[] { return dates.includes(date) ? dates.filter(value => value !== date) : [...dates, date].sort() }
export function lastFollowUp(care: Pick<PatientCare, 'evalDates' | 'transDates'>): string | null { return [...care.evalDates, ...care.transDates].sort().at(-1) ?? null }
function daysBetween(from: string, to: string): number { return Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / 86_400_000) }
// Semaines entières écoulées depuis la dernière éval ou trans, affichées dans le triangle.
export function weeksSince(last: string | null, today: string): number | null { return last ? Math.max(0, Math.floor(daysBetween(last, today) / 7)) : null }
// Date de la dernière séance A de chaque patient, strictement antérieure à la journée affichée : cocher A ce jour-là ne change pas le chiffre.
export function lastSessionsA(days: Pick<Day, 'date' | 'entries'>[], date: string): Map<string, string> {
  const last = new Map<string, string>()
  for (const day of days) {
    if (day.date >= date) continue
    for (const [id, entry] of Object.entries(day.entries)) if (entry.session === 'A' && day.date > (last.get(id) ?? '')) last.set(id, day.date)
  }
  return last
}
export function daysSince(last: string | undefined, date: string): number | null { return last ? daysBetween(last, date) : null }
// Jours écoulés depuis la dernière séance A antérieure à la journée affichée.
export function daysSinceLastA(days: Pick<Day, 'date' | 'entries'>[], id: string, date: string): number | null { return daysSince(lastSessionsA(days, date).get(id), date) }
export type FollowUpLevel = 'unknown' | 'recent' | 'month' | 'late' | 'overdue'
// Seuils NFR25 en jours : < 1 mois (30 j), 1 à 1,5 mois (45 j), 1,5 à 2 mois (60 j), au-delà.
export function followUpLevel(last: string | null, today: string): FollowUpLevel {
  if (!last) return 'unknown'
  const days = daysBetween(last, today)
  return days < 30 ? 'recent' : days < 45 ? 'month' : days <= 60 ? 'late' : 'overdue'
}
// Un patient actif est toujours affiché ; archivé ou supprimé, il ne reste visible que là où une trace existe déjà, jamais sur une journée future.
export function entryVisible(entry: Entry, patient: Pick<Patient, 'archived'> | undefined, date: string, today: string): boolean {
  if (patient && !patient.archived) return true
  return date <= today && hasTrace(entry)
}
// Bilans et tests d’une journée dans l’ordre où ils ont été commencés ; ceux sans heure (anciens) suivent l’ordre de la tournée.
export type NsTest = 'tinetti' | 'tug'
export type NsValidations = Partial<Record<NsTest, string>>
export type BilanKind = 'bilan' | TestType
// form : repères cochés d’un bilan libre (récapitulatif NetSoin).
export interface DayBilan { id: string; kind: BilanKind; patient: Identity; text: string; html?: string; record?: TestRecord; form?: BilanForm; ns?: NsValidations; copied: boolean; at?: string; editedAt?: string }
// Un bilan marche / équilibre ne se copie que par son compte rendu : sans formulaire rempli ni résultat retouché (dictée seule),
// il reste enregistré mais n’a rien à copier dans l’onglet Bilans.
function listedTest(kind: TestType, record: TestRecord): boolean {
  return kind === 'marcheEquilibre' ? hasFlexContent(record) || !!record.resultHtml?.trim() : kind === 'mesures' ? hasFlexContent(record) : hasTestContent(record)
}
export function dayBilans(day: Pick<Day, 'entries' | 'order'>): DayBilan[] {
  const rank = new Map(day.order.map((id, index) => [id, index]))
  const items: DayBilan[] = []
  for (const [id, entry] of Object.entries(day.entries)) {
    // Un bilan libre est listé dès qu’il a un texte ou des repères (tests NS à recopier sans texte rédigé).
    if ((entry.bilan ?? '').trim() || hasFormContent(entry.bilanForm)) items.push({ id, kind: 'bilan', patient: entry.patient, text: entry.bilan ?? '', html: entry.bilanHtml, form: entry.bilanForm, ns: entry.ns, copied: !!entry.bilanCopied, at: entry.bilanAt, editedAt: entry.bilanEditedAt ?? entry.bilanAt })
    for (const [kind, record] of Object.entries(entry.tests ?? {}) as [TestType, TestRecord][]) if (listedTest(kind, record)) items.push({ id, kind, patient: entry.patient, text: record.notes, html: record.notesHtml, record, ns: entry.ns, copied: !!record.copied, at: record.at || undefined, editedAt: record.editedAt ?? (record.at || undefined) })
  }
  return items.sort((x, y) => (x.at ?? '\uffff').localeCompare(y.at ?? '\uffff') || (rank.get(x.id) ?? Infinity) - (rank.get(y.id) ?? Infinity) || x.kind.localeCompare(y.kind))
}
// Bilans en cours de la journée, pour passer d’un patient à l’autre : tous ceux du jour pas encore copiés,
// sauf les tests rapides (terminés une fois validés). Sans limite de temps : un bilan reste en cours jusqu’à sa copie.
export function openBilans(day: Pick<Day, 'entries' | 'order'>): DayBilan[] {
  return dayBilans(day).filter(bilan => bilan.kind !== 'mesures' && !bilan.copied)
}
export function hasBilanOrTest(entry: Entry): boolean { return (entry.bilan ?? '').trim() !== '' || Object.values(entry.tests ?? {}).some(hasTestContent) }
// Fin de prescription : date + durée (1 an sans durée). En mois ou en années, le jour est ramené au dernier jour du mois s’il n’existe pas
// (31 janvier + 1 mois = 28 ou 29 février ; 29 février + 1 an = 28 février).
export function prescriptionEndDate(start: string, amount: number | null, unit: DurationUnit): string | null {
  if (!validDate(start)) return null
  if (amount === null) return prescriptionEndDate(start, DEFAULT_PRESCRIPTION.amount, DEFAULT_PRESCRIPTION.unit)
  if (!Number.isInteger(amount) || amount <= 0) return null
  if (unit === 'weeks') { const end = parseDate(start); end.setDate(end.getDate() + amount * 7); return localDate(end) }
  const [year, month, day] = start.split('-').map(Number)
  const total = month - 1 + (unit === 'years' ? amount * 12 : amount)
  const endYear = year + Math.floor(total / 12), endMonth = total % 12
  const lastDay = new Date(endYear, endMonth + 1, 0).getDate()
  return localDate(new Date(endYear, endMonth, Math.min(day, lastDay), 12))
}
// Fin calculée dès que la date de prescription est connue, sinon la fin saisie à la main.
export function effectivePrescriptionEnd(care: Pick<PatientCare, 'prescriptionDate' | 'prescriptionDuration' | 'prescriptionUnit' | 'prescriptionEnd'>): string {
  return prescriptionEndDate(care.prescriptionDate, care.prescriptionDuration, care.prescriptionUnit) ?? care.prescriptionEnd
}
// Surveillance : rouge une fois la fin dépassée, orange quand il reste moins d’un mois, jaune (`later`, tableau des patients
// seulement) quand il reste moins de 3 mois. Mois du calendrier (fin le jour même compris).
export type PrescriptionLevel = 'none' | 'ok' | 'later' | 'soon' | 'over'
export interface PrescriptionStatus { level: PrescriptionLevel; days: number | null }
function monthsLater(date: string, months: number): string {
  const day = parseDate(date)
  const target = new Date(day.getFullYear(), day.getMonth() + months, 1, 12)
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0, 12).getDate()
  return localDate(new Date(target.getFullYear(), target.getMonth(), Math.min(day.getDate(), lastDay), 12))
}
export function prescriptionStatus(end: string, today: string): PrescriptionStatus {
  if (!validDate(end)) return { level: 'none', days: null }
  const days = daysBetween(today, end)
  const level = days < 0 ? 'over' : end < monthsLater(today, 1) ? 'soon' : end < monthsLater(today, 3) ? 'later' : 'ok'
  return { level, days }
}
export function prescriptionText({ level, days }: PrescriptionStatus): string {
  if (level === 'none' || days === null) return ''
  return days < 0 ? `Terminée depuis ${-days} j` : days === 0 ? 'Fin aujourd’hui' : `Fin dans ${days} j`
}
