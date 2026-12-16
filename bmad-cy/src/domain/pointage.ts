import { localDate, plannedOn, type Day, type Entry, type Mood, type Patient } from './model'

// Vue « Pointage » (pointage définitif) : relire jour par jour le pré-pointage fait d’après les jours L, J, V des fiches.
// En haut, les patients vus (A bleu, B orange) et, en rouge, ceux prévus mais pas vus, à dépointer.
// Toucher un patient le fait descendre dans la liste « non pointés » (entry.unpointed) : séance retirée du pointage définitif,
// ou prévu non vu déjà dépointé. Dans « non pointés », toucher n’importe quel patient (même jamais pointé ce jour-là) propose de
// le remonter en bleu (A), orange (B) ou rouge (prévu non vu) : entry.pointage. Rien d’autre ne change (journée, export
// habituel, fiche) : seul le pointage définitif et son export suivent ces corrections.

export function hasSession(day: Pick<Day, 'entries'>): boolean { return Object.values(day.entries).some(entry => entry.session !== null) }

// Jours où au moins une séance a été cochée, du plus ancien au plus récent (on pointe dans l’ordre du calendrier).
export function pointageDays<T extends Pick<Day, 'date' | 'entries'>>(days: T[]): T[] {
  return days.filter(hasSession).sort((a, b) => a.date.localeCompare(b.date))
}

// Jours traités (case « Traité » de la carte, day.pointageDone) : masqués à l’ouverture suivante de la vue. Jusqu’au 30/11/2026,
// le pointage s’est fait autrement : ces jours comptent comme traités.
export const TREATED_BEFORE = '2026-12-01'
export function isTreated(day: Pick<Day, 'date' | 'pointageDone'>): boolean { return day.date < TREATED_BEFORE || !!day.pointageDone }

// Prévu ce jour-là : jours retenus dans la journée, sinon (journées plus anciennes) jours actuels de la fiche.
export function isPlanned(entry: Pick<Entry, 'planned'>, date: string, patient?: Pick<Patient, 'days'>): boolean {
  return entry.planned ?? (patient ? plannedOn(patient.days ?? '', date) : false)
}

export type ChipKind = 'A' | 'B' | 'red'
export type BelowKind = 'removed' | 'done' | 'unplanned'
export interface PointageRow<K> { id: string; entry: Entry; kind: K }
export interface PointageView { top: PointageRow<ChipKind>[]; below: PointageRow<BelowKind>[]; a: number; b: number; red: number; total: number; capacity: number; warning: boolean }

// Capacité du jour selon le niveau H : 10 patients sans signe, un de plus ou de moins par signe, à ±1 près.
export const BASE_CAPACITY = 10
export function capacity(mood: Mood): number { return BASE_CAPACITY + (mood ?? 0) }

// Patients du jour dans l’ordre de la tournée, comme l’export : un patient archivé ou supprimé sorti de la tournée
// (son entrée reste dans la journée) n’y figure plus et ne doit pas apparaître en rouge.
function ordered(day: Pick<Day, 'entries' | 'order'>): { id: string; entry: Entry }[] {
  return day.order.flatMap(id => day.entries[id] ? [{ id, entry: day.entries[id] }] : [])
}

export function pointageView(day: Pick<Day, 'date' | 'entries' | 'order' | 'mood'>, patients: Map<string, Pick<Patient, 'days'>>): PointageView {
  const top: PointageRow<ChipKind>[] = []
  const below: PointageRow<BelowKind>[] = []
  for (const { id, entry } of ordered(day)) {
    // Couleur choisie à la main : elle l’emporte sur la séance de la journée et sur le prévu.
    if (entry.pointage && !entry.unpointed) { top.push({ id, entry, kind: entry.pointage }); continue }
    if (entry.session !== null) {
      if (entry.unpointed) below.push({ id, entry, kind: 'removed' }); else top.push({ id, entry, kind: entry.session })
    } else if (isPlanned(entry, day.date, patients.get(id))) {
      if (entry.unpointed) below.push({ id, entry, kind: 'done' }); else top.push({ id, entry, kind: 'red' })
    } else below.push({ id, entry, kind: 'unplanned' })
  }
  // Bleus, puis oranges, puis rouges ; l’ordre de la tournée est gardé dans chaque couleur.
  top.sort((x, y) => KIND_RANK[x.kind] - KIND_RANK[y.kind])
  const a = top.filter(row => row.kind === 'A').length
  const b = top.filter(row => row.kind === 'B').length
  const red = top.length - a - b
  // Un rouge compte tant qu’il n’est pas descendu dans « Non pointés ».
  const total = top.length
  const expected = capacity(day.mood)
  return { top, below, a, b, red, total, capacity: expected, warning: Math.abs(total - expected) > 1 }
}
const KIND_RANK: Record<ChipKind, number> = { A: 0, B: 1, red: 2 }

// Séance retenue par le pointage définitif : retirée → aucune ; couleur choisie à la main → A, B ou aucune (rouge) ; sinon la journée.
export function definitiveSession(entry: Pick<Entry, 'session' | 'unpointed' | 'pointage'>): Entry['session'] {
  if (entry.unpointed) return null
  if (entry.pointage) return entry.pointage === 'red' ? null : entry.pointage
  return entry.session
}
// Journée telle que l’export définitif la voit : une séance retirée redevient « non vue » (le patient passe dans « Pas vus », avec
// sa note et le motif de sa pause) ; une couleur remontée à la main donne sa séance.
export function withoutUnpointed(day: Day): Day {
  const entries = Object.fromEntries(Object.entries(day.entries).map(([id, entry]) => [id, { ...entry, session: definitiveSession(entry) }]))
  return { ...day, entries }
}

// Dernier jour déjà exporté (export définitif, ⇪), ou '' s’il n’y en a pas : la période de pointage suivante commence après.
export function lastExportedDate(days: Pick<Day, 'date' | 'pointageExportedAt'>[]): string {
  return days.reduce((last, day) => day.pointageExportedAt && day.date > last ? day.date : last, '')
}

// Suivi des retraits (remplace le post-it à bâtons) : depuis le dernier jour exporté, nombre de jours où chaque patient vu en B
// (orange) a été descendu dans « Non pointés ». Les A retirés ne comptent pas. Exporter la période remet donc les compteurs à zéro,
// qu’on facture 2 ou 3 mois, et pointer en plusieurs fois ne les efface pas.
export function removedCounts(days: Pick<Day, 'date' | 'entries'>[], after: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (const day of days) {
    if (day.date <= after) continue
    for (const [id, entry] of Object.entries(day.entries)) if (entry.unpointed && entry.session === 'B') counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

// Période proposée pour l’export, en mois entiers : du mois qui suit le dernier jour exporté à la fin du mois précédent (3 mois si
// l’on en a sauté un) ; sans export, ou s’il n’y a rien de nouveau, les deux mois entiers précédents (en décembre : octobre et novembre).
export function exportPeriod(today: string, lastExported: string): { start: string; end: string } {
  const [year, month] = today.split('-').map(Number)
  const end = localDate(new Date(year, month - 1, 0))
  const twoMonths = localDate(new Date(year, month - 3, 1))
  if (!lastExported) return { start: twoMonths, end }
  const [y, m] = lastExported.split('-').map(Number)
  const start = localDate(new Date(y, m, 1))
  return start <= end ? { start, end } : { start: twoMonths, end }
}
