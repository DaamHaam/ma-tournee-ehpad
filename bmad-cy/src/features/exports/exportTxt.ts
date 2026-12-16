import { moodSigns, parseDate, type Day, type Entry } from '../../domain/model'
import { withoutUnpointed } from '../../domain/pointage'
function compact(text: string): string { return text.trim().replace(/\s+/g, ' ').replace(/[()]/g, '') }
function firstWord(text: string): string { return compact(text).split(' ')[0].toLocaleLowerCase('fr') }
// Le nom s'exporte en entier, particule comprise (« Le Gall ») ; le prénom n'apparaît que pour les homonymes.
function fullLastName(text: string): string { return compact(text).toLocaleLowerCase('fr') }
const capital = (word: string) => word.charAt(0).toLocaleUpperCase('fr') + word.slice(1)
function exportName(entry: Entry, entries: Entry[]): string {
  const lastName = fullLastName(entry.patient.lastName)
  const firstName = firstWord(entry.patient.firstName)
  const homonyms = entries.filter(other => fullLastName(other.patient.lastName) === lastName)
  // A : chaque mot du nom prend une majuscule initiale, y compris après un tiret ou une apostrophe ; B : tout en minuscules.
  const cased = entry.session === 'B' ? lastName : lastName.replace(/(^|[\s'’-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toLocaleUpperCase('fr'))
  if (homonyms.length < 2) return cased
  // Homonymes : « Nom P. » ; prénom complet si l'initiale ne suffit pas ; identifiant en dernier recours.
  const initial = (other: Entry) => firstWord(other.patient.firstName).charAt(0)
  if (!firstName && homonyms.filter(other => !initial(other)).length === 1) return cased
  if (firstName && homonyms.filter(other => initial(other) === firstName.charAt(0)).length === 1) return `${cased} ${firstName.charAt(0).toLocaleUpperCase('fr')}.`
  if (firstName && homonyms.filter(other => firstWord(other.patient.firstName) === firstName).length === 1) return `${cased} ${capital(firstName)}`
  return `${cased}_${entry.patient.id.slice(0, 6)}`
}
// Seuls la séance, la note et la pause entrent dans le TXT ; le bilan reste dans l'application.
function exported(entry: Entry): boolean { return entry.session !== null || entry.note.trim() !== '' || entry.pause !== undefined }
// pauseLine : export de la journée, pause sur sa propre ligne et rappelée après un patient vu ; sinon (pointage définitif) le mot
// « pause » n’apparaît pas : un patient en pause non vu va dans « Pas vus » avec son motif, un patient vu reste parmi les vus.
export function exportTxt(days: Day[], { mood = true, pauseLine = true }: { mood?: boolean; pauseLine?: boolean } = {}): string {
  return [...days].sort((a, b) => a.date.localeCompare(b.date)).filter(day => Object.values(day.entries).some(exported) || (mood && day.mood !== null) || day.comment.trim()).map(day => {
    const entries = day.order.flatMap(id => day.entries[id] ? [day.entries[id]] : [])
    // Patient vu puis mis en pause le même jour : la pause suit la note entre parenthèses.
    const pauseNote = (entry: Entry) => entry.pause === undefined ? '' : ` (pause${compact(entry.pause) ? ` : ${compact(entry.pause)}` : ''})`
    const format = (entry: Entry) => `${exportName(entry, entries)}${entry.note.trim() ? ` (${compact(entry.note)})` : ''}${entry.session !== null && pauseLine ? pauseNote(entry) : ''}`
    // Pause : le motif entre parenthèses, la note éventuelle à la suite.
    const formatPaused = (entry: Entry) => [exportName(entry, entries), compact(entry.pause!) && `(${compact(entry.pause!)})`, entry.note.trim() && `(${compact(entry.note)})`].filter(Boolean).join(' ')
    const seen = entries.filter(entry => entry.session !== null).map(format).join(' ')
    const unseen = entries.filter(entry => entry.session === null && (entry.pause === undefined ? entry.note.trim() : !pauseLine)).map(entry => entry.pause === undefined ? format(entry) : formatPaused(entry)).join(' ')
    const paused = pauseLine ? entries.filter(entry => entry.session === null && entry.pause !== undefined).map(formatPaused).join(' ') : ''
    // Les signes du niveau H suivent la date sur la même ligne ; le commentaire général garde sa ligne.
    const heading = [parseDate(day.date).toLocaleDateString('fr-FR'), mood ? moodSigns(day.mood) : ''].filter(Boolean).join(' ')
    return [heading, compact(day.comment), seen, unseen ? `Pas vus : ${unseen}` : '', paused ? `Pause : ${paused}` : ''].filter(Boolean).join('\n')
  }).join('\n\n')
}
// Export du pointage définitif : format de l’export de la journée (commentaire, Pas vus), sans les signes H, sans le mot « pause »
// ni les séances retirées dans la vue Pointage.
export function exportPointage(days: Day[]): string { return exportTxt(days.map(withoutUnpointed), { mood: false, pauseLine: false }) }
