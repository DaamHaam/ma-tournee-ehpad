// Bouton « Contexte » du bilan libre : quelques mots d’introduction tirés de ce que l’appareil garde sur le patient
// (notes et bilans des journées du mois écoulé). Accord de l’utilisateur (2026-12-09, pour les deux applications) :
// ces textes partent anonymisés comme le bilan (nom et prénom → [patient]) ; jamais les antécédents ni la chambre.
import { anonymizeWithMap, finishAiText, sexLabel } from './assistant'
import { htmlToText } from './richText'
import { parseDate, localDate, type Day, type Sex } from '../../domain/model'

export const CONTEXT_PROMPT_KEY = 'contexte'
export const CONTEXT_DAYS = 31
// Copie de secours : le prompt « contexte » publié par l’organisateur de bilans l’emporte.
export const CONTEXT_PROMPT_FALLBACK = `Tu aides un kinésithérapeute d'EHPAD à écrire une transmission.
Tu reçois en JSON les informations récentes de l'application sur le résident (désigné par [patient]) : ses bilans kiné,
ses notes de transmission et les résumés des transmissions de l'équipe (NetSoins), chacun daté (AAAA-MM-JJ).
Propose quelques mots de contexte à placer en tête de la transmission du jour, utiles au kiné : chute, hospitalisation
ou retour, douleur, alitement, infection, changement de marche ou de transferts, changement d'aide technique,
fin de vie… Les éléments les plus récents comptent davantage ; ignore ce qui n'a pas d'intérêt pour le kiné.
Règles :
- Commence par « Contexte : », puis quelques mots seulement (environ 15 mots au plus, une seule ligne), dates au format JJ/MM.
- N'invente rien, ne donne ni avis ni conseil ; n'écris aucun nom (garde [patient] si besoin), aucun numéro de chambre.
- Si rien d'utile, rends une chaîne vide.
Réponds uniquement en JSON : {"contexte": "…"}`

export type ContextSource = { date: string; kind: 'bilan' | 'note'; text: string }

export function contextSince(date: string): string {
  const day = parseDate(date)
  day.setDate(day.getDate() - CONTEXT_DAYS)
  return localDate(day)
}

// Notes et bilans du patient sur le mois écoulé, le bilan en cours exclu (sa note du jour reste).
export function contextSources(days: Day[], id: string, date: string): ContextSource[] {
  const since = contextSince(date)
  const out: ContextSource[] = []
  for (const day of days) {
    if (day.date < since || day.date > date) continue
    const entry = day.entries[id]
    if (!entry) continue
    if (entry.note.trim()) out.push({ date: day.date, kind: 'note', text: entry.note })
    const bilan = entry.bilanHtml ? htmlToText(entry.bilanHtml) : entry.bilan ?? ''
    if (day.date !== date && bilan.trim()) out.push({ date: day.date, kind: 'bilan', text: bilan })
  }
  return out
}

const MAX_SOURCES = 40, MAX_CHARS = 1200
export function contextRequest(sources: ContextSource[], names: string[], sex: Sex, today: string): string {
  const items = [...sources].filter(source => source.text.trim()).sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_SOURCES).map(source => {
    const text = anonymizeWithMap(source.text.replace(/\n{2,}/g, '\n').trim(), names).text
    return { date: source.date, type: source.kind === 'bilan' ? 'bilan kiné' : 'note de transmission', texte: text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}…` : text }
  })
  return JSON.stringify({ aujourdhui: today, resident: sexLabel(sex), informations: items })
}

export function parseContextReply(content: string, sex: Sex): string {
  let value = ''
  try {
    const parsed = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, '')) as { contexte?: unknown }
    value = typeof parsed.contexte === 'string' ? parsed.contexte : ''
  } catch { value = content }
  value = finishAiText(value.replace(/\s+/g, ' ').trim(), [], sex)
  if (!value) return ''
  return /^contexte\s*:/i.test(value) ? value.replace(/^contexte\s*:\s*/i, 'Contexte : ') : `Contexte : ${value}`
}
