import { describe, expect, it } from 'vitest'
import { contextRequest, contextSources, parseContextReply } from './contexte'
import type { Day, Entry } from '../../domain/model'

const entry = (patch: Partial<Entry>): Entry => ({ patient: { id: 'p1', lastName: 'Dupont', firstName: 'Jeanne', room: '12', priority: '', demo: true }, session: null, note: '', ...patch })
const day = (date: string, value: Partial<Entry>): Day => ({ date, entries: { p1: entry(value) }, order: ['p1'], mood: null, comment: '' })

describe('bouton « Contexte »', () => {
  it('prend notes et bilans du mois écoulé, sans le bilan en cours', () => {
    const sources = contextSources([
      day('2026-10-01', { note: 'trop ancien' }),
      day('2026-12-01', { bilan: 'Chute de Mme Dupont le 30/11.' }),
      day('2026-12-14', { note: 'Fatiguée', bilan: 'bilan en cours' }),
    ], 'p1', '2026-12-14')
    expect(sources.map(source => source.text)).toEqual(['Chute de Mme Dupont le 30/11.', 'Fatiguée'])
    const sent = contextRequest(sources, ['Dupont', 'Jeanne'], 'F', '2026-12-14')
    expect(sent).not.toMatch(/Dupont|Jeanne/)
    expect(JSON.parse(sent).informations[0].date).toBe('2026-12-14')
  })

  it('rend « Contexte : … » avec la civilité, ou rien', () => {
    expect(parseContextReply('{"contexte":"chute le 30/11, [patient] fatiguée"}', 'F')).toBe('Contexte : chute le 30/11, Mme fatiguée')
    expect(parseContextReply('{"contexte":""}', 'H')).toBe('')
  })
})
