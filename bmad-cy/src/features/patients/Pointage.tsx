import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { moodSigns, parseDate, shortName, type Day, type Patient } from '../../domain/model'
import { exportPeriod, isTreated, lastExportedDate, pointageDays, pointageView, removedCounts, TREATED_BEFORE, type BelowKind, type ChipKind } from '../../domain/pointage'
import { useSave } from '../../app/SaveContext'
import { useToday } from '../../app/useToday'
import { db } from '../../storage/database'
import { repository } from '../../storage/repository'
import { exportPointage } from '../exports/exportTxt'
import { copyText } from '../exports/clipboard'
import { downloadFile } from '../exports/saveFile'

const dayLabel = (date: string) => parseDate(date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const shortDate = (date: string) => parseDate(date).toLocaleDateString('fr-FR')

const CHIP_LABEL: Record<ChipKind, string> = { A: 'séance A', B: 'séance B', red: 'prévu non vu, à dépointer' }
const BELOW_LABEL: Record<BelowKind, string> = { removed: 'retiré du pointage', done: 'dépointé', unplanned: 'non prévu' }
const chipClass: Record<ChipKind, string> = { A: 'a', B: 'b', red: 'red' }

// Vue Pointage (pointage définitif) : une journée par écran, du plus ancien au plus récent, que l’on fait glisser (ou flèches ‹ ›).
// En haut, A en bleu, puis B en orange, puis en rouge les patients prévus (L, J, V) mais pas vus, à dépointer ; toucher un patient
// le descend dans « Non pointés », d’où il se remonte. Totaux A, B, ✕ (rouges), total et total visé selon les signes H (10 ± 1 sans
// signe). La case « Traité » masque le jour à l’ouverture suivante (pas tout de suite, pour continuer à le voir).
export function Pointage() {
  const allDays = useLiveQuery(() => db.days.toArray(), [])
  const patients = useLiveQuery(async () => new Map((await db.patients.toArray()).map(patient => [patient.id, patient])), [])
  if (!allDays || !patients) return null
  return <>
    <PointageExport days={allDays} />
    <PointageDays allDays={allDays} patients={patients} />
  </>
}

function PointageDays({ allDays, patients }: { allDays: Day[]; patients: Map<string, Patient> }) {
  const today = useToday()
  const { run } = useSave()
  // Jours déjà traités à l’ouverture de la vue : masqués jusqu’à la prochaine visite ; un jour coché pendant la visite reste affiché.
  const [hiddenAtOpen] = useState(() => new Set(allDays.filter(isTreated).map(day => day.date)))
  const [showTreated, setShowTreated] = useState(false)
  // Patient de « non pointés » touché : choix de la couleur pour le remonter (une ligne de trois boutons sous la journée).
  const [choosing, setChoosing] = useState('')
  const [index, setIndex] = useState(0)
  const strip = useRef<HTMLDivElement>(null)
  const all = useMemo(() => pointageDays(allDays), [allDays])
  const days = useMemo(() => showTreated ? all : all.filter(day => !hiddenAtOpen.has(day.date)), [all, showTreated, hiddenAtOpen])
  const hiddenCount = all.length - all.filter(day => !hiddenAtOpen.has(day.date)).length
  // Compteur de retraits : depuis le dernier jour exporté (période de pointage en cours).
  const counts = useMemo(() => removedCounts(allDays, lastExportedDate(allDays)), [allDays])
  const go = (target: number, behavior: ScrollBehavior = 'smooth') => {
    const element = strip.current
    if (element) element.scrollTo({ left: target * element.clientWidth, behavior })
  }
  // Afficher les jours traités : ils viennent avant ; on reste sur le premier jour non traité.
  const firstOpen = days.findIndex(day => !hiddenAtOpen.has(day.date))
  useEffect(() => { go(showTreated ? Math.max(firstOpen, 0) : 0, 'instant') }, [showTreated]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!all.length) return <div className="empty-state"><h2>Aucune séance pointée</h2></div>
  const current = Math.min(index, Math.max(days.length - 1, 0))
  const removed = (id: string) => counts.get(id) ? <span className="pointage-removed" title={`Retiré ${counts.get(id)} fois depuis le dernier export`} aria-hidden="true">{counts.get(id)}</span> : null
  const removedLabel = (id: string) => counts.get(id) ? `, retiré ${counts.get(id)} fois depuis le dernier export` : ''
  const unpoint = (date: string, id: string) => void run(() => repository.unpoint(date, id))
  const repoint = (date: string, id: string, kind: ChipKind) => { setChoosing(''); void run(() => repository.repoint(date, id, kind)) }
  const setDone = (date: string, done: boolean) => void run(() => repository.setPointageDone(date, done ? today : null))
  const toggle = hiddenCount > 0 && <button type="button" className="link-button pointage-toggle" onClick={() => setShowTreated(!showTreated)}>{showTreated ? 'Masquer les jours traités' : hiddenCount > 1 ? `Voir les ${hiddenCount} jours traités` : 'Voir le jour traité'}</button>
  if (!days.length) return <div className="empty-state"><h2>Tous les jours sont traités</h2>{toggle}</div>
  return <>
    <div className="pointage-nav">
      <button type="button" aria-label="Jour précédent" disabled={current === 0} onClick={() => go(current - 1)}>‹</button>
      <span>{current + 1} / {days.length}</span>
      <button type="button" aria-label="Jour suivant" disabled={current >= days.length - 1} onClick={() => go(current + 1)}>›</button>
    </div>
    <div ref={strip} className="pointage-strip" onScroll={event => setIndex(Math.round(event.currentTarget.scrollLeft / Math.max(event.currentTarget.clientWidth, 1)))}>
      {days.map(day => {
        const view = pointageView(day, patients)
        const signs = moodSigns(day.mood)
        const early = day.date < TREATED_BEFORE
        return <div key={day.date} className="pointage-slide">
          <article className="pointage-day card" aria-label={dayLabel(day.date)}>
            <header>
              <h3>{dayLabel(day.date)}{signs && <span className="pointage-mood"> {signs}</span>}{day.pointageExportedAt && <span className="pointage-exported" title={`Exporté le ${shortDate(day.pointageExportedAt)}`}> ⇪<span className="sr-only"> (exporté le {shortDate(day.pointageExportedAt)})</span></span>}</h3>
              <label className="pointage-done" title={early ? 'Pointé avant décembre 2026' : undefined}><input type="checkbox" checked={isTreated(day)} disabled={early} onChange={event => setDone(day.date, event.target.checked)} /> Traité</label>
            </header>
            <p className={`pointage-count${view.warning ? ' warning' : ''}`}>
              <span>{view.a} A · {view.b} B{view.red > 0 && <> · {view.red} ✕</>}</span>
              <span className="pointage-total" aria-label={`Total ${view.total}`}>= {view.total}</span>
              <span className="pointage-target" title={`Total visé ${view.capacity} ± 1`}>visé <strong>{view.capacity}</strong></span>
            </p>
            {!!view.top.length && <ul className="pointage-chips">{view.top.map(({ id, entry, kind }) => <li key={id}>
              <button type="button" className={`pointage-chip ${chipClass[kind]}`} aria-label={`${shortName(entry.patient)}, ${CHIP_LABEL[kind]}${removedLabel(id)}`} onClick={() => unpoint(day.date, id)}>
                <span className="pointage-name">{shortName(entry.patient)}{removed(id)}</span>
                {(entry.note.trim() || entry.pause !== undefined) && <span className="pointage-note">{[entry.pause !== undefined && `Pause${entry.pause ? ` : ${entry.pause}` : ''}`, entry.note.trim()].filter(Boolean).join(' · ')}</span>}
              </button>
            </li>)}</ul>}
            {!!view.below.length && <div className="pointage-below"><span className="pointage-below-title">Non pointés</span>
              <ul>{view.below.map(({ id, entry, kind }) => <li key={id} className={kind}>
                <button type="button" aria-expanded={choosing === `${day.date}:${id}`} aria-label={`${shortName(entry.patient)}, ${BELOW_LABEL[kind]}${removedLabel(id)}, remonter`} onClick={() => setChoosing(choosing === `${day.date}:${id}` ? '' : `${day.date}:${id}`)}>{shortName(entry.patient)}{removed(id)}{kind === 'removed' && <span className="pointage-was"> ({entry.session})</span>}{kind === 'done' && <span className="pointage-was"> ✓</span>}</button>
              </li>)}</ul>
              {view.below.filter(({ id }) => choosing === `${day.date}:${id}`).map(({ id, entry }) => <div key={id} className="pointage-choice" role="group" aria-label={`Remonter ${shortName(entry.patient)}`}>
                <span>{shortName(entry.patient)} :</span>
                {(['A', 'B', 'red'] as const).map(choice => <button key={choice} type="button" className={`pointage-chip ${chipClass[choice]}`} onClick={() => repoint(day.date, id, choice)}>{choice === 'A' ? 'Bleu (A)' : choice === 'B' ? 'Orange (B)' : 'Rouge'}</button>)}
              </div>)}
            </div>}
          </article>
        </div>
      })}
    </div>
    {toggle}
  </>
}

// Export du pointage définitif sur une période : format de l’export de la journée sans les signes H ni les séances retirées.
// Copier, télécharger ou partager marque les jours exportés (⇪), pour voir plus tard où l’on s’était arrêté.
// Période par défaut : du lendemain du dernier jour exporté à la fin du mois précédent ; sinon les deux mois entiers précédents.
function PointageExport({ days }: { days: Day[] }) {
  const today = useToday()
  const { run } = useSave()
  const [period] = useState(() => exportPeriod(today, lastExportedDate(days)))
  const [start, setStart] = useState(period.start)
  const [end, setEnd] = useState(period.end)
  const [message, setMessage] = useState('')
  const [copied, setCopied] = useState(false)
  const valid = !!start && !!end && start <= end
  const inRange = useMemo(() => valid ? days.filter(day => day.date >= start && day.date <= end) : [], [days, start, end, valid])
  const text = useMemo(() => exportPointage(inRange), [inRange])
  const file = useMemo(() => text ? new File([text], `pointage-${start}-${end}.txt`, { type: 'text/plain;charset=utf-8' }) : null, [text, start, end])
  const markExported = () => run(() => repository.markPointageExported(pointageDays(inRange).map(day => day.date), today))
  const copy = async () => {
    if (!await copyText(text)) { setMessage('Copie impossible.'); return }
    setCopied(true); window.setTimeout(() => setCopied(false), 1500)
    await markExported()
  }
  const download = async () => { if (!file) return; downloadFile(file); await markExported() }
  const share = async () => {
    if (!file || !navigator.share) return
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ title: 'Pointage', files: [file] })
      else await navigator.share({ title: 'Pointage', text })
      await markExported()
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return
      setMessage('Partage impossible.')
    }
  }
  return <details className="card pointage-export">
    <summary>Exporter le pointage définitif</summary>
    <div className="date-range"><label>Du <input type="date" value={start} onChange={event => { setStart(event.target.value); setMessage('') }} /></label><label>Au <input type="date" value={end} onChange={event => { setEnd(event.target.value); setMessage('') }} /></label></div>
    {!valid ? <p className="field-error" role="status">La date de début doit précéder ou être égale à la date de fin.</p> : !text ? <p className="save-hint" role="status">Rien à exporter sur cette période.</p> : <>
      <pre className="pointage-preview">{text}</pre>
      <div className="action-row"><button className={copied ? 'copied' : ''} onClick={() => void copy()}>{copied ? 'Copié ✓' : 'Copier'}</button><button onClick={() => void download()}>Télécharger .txt</button>{typeof navigator.share === 'function' && <button className="primary" onClick={() => void share()}>Partager</button>}</div>
    </>}
    {message && <p className="field-error" role="status">{message}</p>}
  </details>
}
