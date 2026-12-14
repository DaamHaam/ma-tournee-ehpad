import { useCallback, useEffect, useRef, useState } from 'react'

// Zone réellement visible : sur iPhone, le clavier ouvert la réduit sans redimensionner la page.
// Clavier fermé, l’écran garde sa taille CSS : suivre les rebonds de Safari au bout d’un défilement faisait trembler la page.
export const KEYBOARD_MIN_HEIGHT = 120
export function useVisibleViewport() {
  const [box, setBox] = useState<{ height: number; top: number } | null>(null)
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const update = () => {
      if (window.innerHeight - viewport.height < KEYBOARD_MIN_HEIGHT) { setBox(current => current && null); return }
      const next = { height: Math.round(viewport.height), top: Math.max(0, Math.round(viewport.offsetTop)) }
      setBox(current => current && current.height === next.height && current.top === next.top ? current : next)
    }
    update()
    viewport.addEventListener('resize', update); viewport.addEventListener('scroll', update)
    return () => { viewport.removeEventListener('resize', update); viewport.removeEventListener('scroll', update) }
  }, [])
  return box
}

export const ICONS = {
  back: 'M15 5l-7 7 7 7',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  close: 'M6 6l12 12M18 6L6 18',
  newline: 'M19 5v7a3 3 0 0 1-3 3H6M10 11l-4 4 4 4',
  hide: 'M6 9l6 6 6-6',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  context: 'M12 7v5l3 2M21 12a9 9 0 1 1-3-6.7M21 4v4h-4',
}

// Retour vers la page d’origine (journée par défaut, onglet Bilans ou bilan libre si on en vient).
export function backTarget(state: unknown, date: string) {
  const from = (state as { from?: unknown } | null)?.from
  const back = typeof from === 'string' && from.startsWith('/') ? from : `/?date=${date}`
  return { back, label: back.startsWith('/bilans') ? 'Retour aux bilans' : back.startsWith('/bilan/') ? 'Retour au bilan' : back.startsWith('/patients/') ? 'Retour à la fiche' : 'Retour à la journée' }
}

// Dans un bilan, le glissement depuis le bord de l’écran (retour arrière de Safari) ne doit pas quitter la page par mégarde.
const EDGE = 20
export function useBlockEdgeSwipe() {
  useEffect(() => {
    const block = (event: TouchEvent) => {
      const x = event.touches[0]?.clientX
      if (x !== undefined && (x < EDGE || x > window.innerWidth - EDGE)) event.preventDefault()
    }
    const root = document.documentElement
    const previous = root.style.overscrollBehaviorX
    root.style.overscrollBehaviorX = 'none'
    document.addEventListener('touchstart', block, { passive: false })
    return () => { document.removeEventListener('touchstart', block); root.style.overscrollBehaviorX = previous }
  }, [])
}

// Clavier rentré par iOS sans passer par la flèche (lancement du micro, demande d’autorisation…) : l’écran revient au mode dictée
// au lieu de garder la barre du clavier sans clavier.
export function useKeyboardLost(active: boolean, onLost: () => void) {
  const lost = useRef(onLost)
  useEffect(() => { lost.current = onLost })
  useEffect(() => {
    if (!active) return
    let timer: number | undefined
    const check = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const editing = (document.activeElement as HTMLElement | null)?.isContentEditable
        const viewport = window.visualViewport
        if (!editing || (viewport && window.innerHeight - viewport.height < KEYBOARD_MIN_HEIGHT)) lost.current()
      }, 700)
    }
    const viewport = window.visualViewport
    document.addEventListener('focusout', check)
    viewport?.addEventListener('resize', check)
    return () => { window.clearTimeout(timer); document.removeEventListener('focusout', check); viewport?.removeEventListener('resize', check) }
  }, [active])
}

// Texte enregistré modifié hors de l’écran ouvert (dictée de ce bilan transcrite après qu’on l’a quitté par la bande des bilans
// en cours, puis rouvert) : repris dans l’éditeur. Seuls les textes que l’écran n’a pas écrits lui-même sont repris : une saisie
// en cours n’est jamais remplacée par un état enregistré en retard. remember : texte enregistré par l’écran, sous sa forme relue.
export function useOutsideText(stored: string, apply: (html: string) => void) {
  const own = useRef(new Set([stored]))
  const applyLatest = useRef(apply)
  useEffect(() => { applyLatest.current = apply })
  useEffect(() => { if (own.current.has(stored)) return; own.current.add(stored); applyLatest.current(stored) }, [stored])
  return useCallback((html: string) => { own.current.add(html) }, [])
}
