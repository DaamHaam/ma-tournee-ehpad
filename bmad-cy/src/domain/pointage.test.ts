import { describe, expect, it } from 'vitest'
import { plannedOn, weekdayLetter, type Day, type Entry } from './model'
import { capacity, definitiveSession, exportPeriod, isTreated, lastExportedDate, pointageDays, pointageView, removedCounts, withoutUnpointed } from './pointage'
import { exportPointage, exportTxt } from '../features/exports/exportTxt'

const entry = (id: string, session: Entry['session'], note = '', patch: Partial<Entry> = {}): Entry => ({ patient: { id, lastName: id, firstName: '', room: '', priority: '', demo: true }, session, note, ...patch })
const day = (date: string, entries: Entry[], patch: Partial<Day> = {}): Day => ({ date, entries: Object.fromEntries(entries.map(item => [item.patient.id, item])), order: entries.map(item => item.patient.id), mood: null, comment: '', ...patch })

describe('pointage définitif', () => {
  // Jeudi 10 septembre 2026.
  const thursday = day('2026-09-10', [
    entry('fictifc', 'B'),
    entry('fictifd', 'A', 'marche', { unpointed: true }),
    entry('fictife', 'A'),
    entry('fictiff', null, 'malade', { planned: true }),
    entry('fictifg', null, '', { planned: true, unpointed: true }),
    entry('fictifh', null, '', { planned: false }),
    entry('fictifi', null, ''),
  ])

  it('lit les jours de séance L, J, V', () => {
    expect(['2026-09-07', '2026-09-08', '2026-09-10', '2026-09-11'].map(weekdayLetter)).toEqual(['L', null, 'J', 'V'])
    expect(plannedOn('LV', '2026-09-11')).toBe(true)
    expect(plannedOn('LV', '2026-09-10')).toBe(false)
  })

  it('garde les jours avec une séance, du plus ancien au plus récent', () => {
    const days = [thursday, day('2026-08-03', [entry('fictifa', 'A')]), day('2026-08-04', [entry('fictifb', null, 'note')])]
    expect(pointageDays(days).map(item => item.date)).toEqual(['2026-08-03', '2026-09-10'])
  })

  it('compte comme traités les jours cochés et tous ceux d’avant décembre 2026', () => {
    expect(isTreated({ date: '2026-11-30' })).toBe(true)
    expect(isTreated({ date: '2026-12-01' })).toBe(false)
    expect(isTreated({ date: '2026-12-01', pointageDone: '2026-12-16' })).toBe(true)
  })

  it('met en haut les vus et les prévus non vus (rouge), en dessous les retirés, dépointés et non prévus', () => {
    // fictifi sans jours retenus : la fiche actuelle dit jeudi.
    const view = pointageView(thursday, new Map([['fictifi', { days: 'J' }]]))
    // Bleus, puis oranges, puis rouges ; un rouge compte dans le total.
    expect(view.top.map(row => `${row.id}:${row.kind}`)).toEqual(['fictife:A', 'fictifc:B', 'fictiff:red', 'fictifi:red'])
    expect(view.below.map(row => `${row.id}:${row.kind}`)).toEqual(['fictifd:removed', 'fictifg:done', 'fictifh:unplanned'])
    expect(pointageView(thursday, new Map()).below.map(row => row.id)).toContain('fictifi')
    expect([view.a, view.b, view.red, view.total]).toEqual([1, 1, 2, 4])
  })

  it('ignore un patient sorti de la tournée (archivé ou supprimé) dont l’entrée reste dans la journée', () => {
    const left = { ...thursday, order: thursday.order.filter(id => id !== 'fictiff') }
    expect(pointageView(left, new Map()).top.map(row => row.id)).not.toContain('fictiff')
  })

  it('compare les patients gardés à la capacité du jour (10 sans signe, un par signe, ± 1)', () => {
    expect([capacity(null), capacity(-2), capacity(1)]).toEqual([10, 8, 11])
    const seen = (count: number, mood: Day['mood']) => day('2026-09-10', Array.from({ length: count }, (_, index) => entry(`fictif${index}`, index % 2 ? 'B' : 'A')), { mood })
    expect(pointageView(seen(9, -2), new Map()).warning).toBe(false)
    expect(pointageView(seen(10, -2), new Map()).warning).toBe(true)
    expect(pointageView(seen(8, null), new Map()).warning).toBe(true)
    expect(pointageView(seen(11, null), new Map()).warning).toBe(false)
    // Les rouges comptent : 8 vus et 1 rouge font 9, dans la capacité de 10 ± 1.
    const withRed = { ...seen(8, null), entries: { ...seen(8, null).entries, fictifr: entry('fictifr', null, '', { planned: true }) }, order: [...seen(8, null).order, 'fictifr'] }
    expect(pointageView(withRed, new Map()).warning).toBe(false)
  })

  it('exporte sans signes H, séances retirées ni mot « pause » (patient en pause dans Pas vus, vu en pause parmi les vus)', () => {
    const withMood = { ...thursday, mood: 2 as const, comment: 'journée calme', entries: { ...thursday.entries, fictifh: { ...thursday.entries.fictifh, pause: 'hôpital' }, fictifi: { ...thursday.entries.fictifi, pause: '' }, fictife: { ...thursday.entries.fictife, pause: 'fatigue' } } }
    expect(exportTxt([withMood])).toBe('10/09/2026 ++\njournée calme\nfictifc Fictifd (marche) Fictife (pause : fatigue)\nPas vus : Fictiff (malade)\nPause : Fictifh (hôpital) Fictifi')
    expect(exportPointage([withMood])).toBe('10/09/2026\njournée calme\nfictifc Fictife\nPas vus : Fictifd (marche) Fictiff (malade) Fictifh (hôpital) Fictifi')
    expect(withoutUnpointed(thursday).entries.fictifd.session).toBeNull()
    expect(thursday.entries.fictifd.session).toBe('A')
  })

})

describe('pointage corrigé à la main', () => {
  it('une couleur choisie remonte le patient et décide de l’export définitif, sans toucher la journée', () => {
    const entry = (patch: Partial<Entry>): Entry => ({ patient: { id: 'p', lastName: 'Fictif', firstName: 'Paul', room: '', priority: '', demo: true }, session: null, note: '', ...patch })
    const day = { date: '2026-11-23', mood: null, comment: '', order: ['p1', 'p2', 'p3'], entries: { p1: entry({ session: 'A', pointage: 'B' }), p2: entry({ pointage: 'A' }), p3: entry({ session: 'B', pointage: 'red' }) } }
    const view = pointageView(day, new Map())
    expect(view.top.map(row => [row.id, row.kind])).toEqual([['p2', 'A'], ['p1', 'B'], ['p3', 'red']])
    expect([view.a, view.b]).toEqual([1, 1])
    expect(Object.values(withoutUnpointed(day).entries).map(item => item.session)).toEqual(['B', 'A', null])
    expect(definitiveSession({ session: 'A', unpointed: true, pointage: 'B' })).toBeNull()
  })
})

describe('suivi des retraits du pointage', () => {
  const days = [
    day('2026-09-28', [entry('fictifa', 'B', '', { unpointed: true })], { pointageExportedAt: '2026-10-02' }),
    day('2026-10-01', [entry('fictifa', 'B', '', { unpointed: true }), entry('fictifb', 'A', '', { unpointed: true })]),
    day('2026-10-05', [entry('fictifa', 'B', '', { unpointed: true }), entry('fictifb', 'B')]),
  ]
  it('compte les B retirés depuis le dernier jour exporté, pas les A', () => {
    expect(lastExportedDate(days)).toBe('2026-09-28')
    const counts = removedCounts(days, lastExportedDate(days))
    expect(counts.get('fictifa')).toBe(2)
    expect(counts.has('fictifb')).toBe(false)
    expect(removedCounts(days, '').get('fictifa')).toBe(3)
  })
  it('propose l’export du mois qui suit le dernier export à la fin du mois précédent, sinon les deux mois entiers précédents', () => {
    expect(exportPeriod('2026-12-16', '')).toEqual({ start: '2026-10-01', end: '2026-11-30' })
    expect(exportPeriod('2027-02-03', '2026-11-27')).toEqual({ start: '2026-12-01', end: '2027-01-31' })
    expect(exportPeriod('2027-02-03', '2026-10-30')).toEqual({ start: '2026-11-01', end: '2027-01-31' })
    expect(exportPeriod('2027-02-03', '2026-11-30')).toEqual({ start: '2026-12-01', end: '2027-01-31' })
    expect(exportPeriod('2027-01-10', '2026-12-30')).toEqual({ start: '2026-11-01', end: '2026-12-31' })
    expect(exportPeriod('2027-01-10', '2026-12-31')).toEqual({ start: '2026-11-01', end: '2026-12-31' })
  })
})
