import { createContext, useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { calendarHash, calendarPage, chatHash, chatPage, menuManagement, menusHash, momentsHash, momentsPage, pageTitle, profileHash, profilePage,
  architectureHash, calendarSettings, calendarSettingsHash, departmentManagement, departmentsHash, projectArchitecture, projectManagement, projectsHash,
  knowledgeHash, knowledgePage, modelSettingsHash, modelSettings, turnSettings, turnSettingsHash,
  type PlanArrival, type ProfileSection } from './navigation'
import type { Filter, Review } from './workspace'
import { sourceTypeFor } from './navigation'

type Memory = Map<string, unknown>
export const BrowseMemory = createContext<Memory | null>(null)

// Only browsing preferences belong here. Never restore a draft, a selection for
// batch editing, or an old workspace snapshot when returning to a page.
export function useBrowse<T>(key: string, initial: T | (() => T)) {
  const memory = useContext(BrowseMemory)
  const state = useState<T>(() => memory?.has(key) ? memory.get(key) as T :
    typeof initial === 'function' ? (initial as () => T)() : initial)
  useLayoutEffect(() => { memory?.set(key, state[0]) }, [memory, key, state[0]])
  return state
}

let nextId = 0
export function destination(project: number, page: string, initial: Filter = {}, arrival?: PlanArrival) {
  return { id: ++nextId, project, page, initial, arrival, memory: new Map<string, unknown>(), scroll: 0 }
}

type Screen = ReturnType<typeof destination> & { profile?: ProfileSection }
export type Visit = {
  screen: Screen; panel?: string; panelMemory?: Memory; selected?: number; review?: Review; source?: string
}

export function useJourney(start: () => Visit, main: RefObject<HTMLElement | null>,
  guard: RefObject<(() => boolean) | null>, valid: (v: Visit) => boolean,
  dismiss: () => void, unavailable: () => void) {
  const [visit, setVisit] = useState(start)
  const entries = useRef(new Map<number, Visit>())
  const cursor = useRef(0)
  const restoring = useRef(false)
  const session = useRef(Math.random().toString(36))
  const previous = useRef(visit)
  useLayoutEffect(() => {
    const last = previous.current
    previous.current = visit
    if (!last.selected || !last.review || visit.selected || visit.panel || last.screen !== visit.screen) return
    const { order, column } = last.review
    const index = order.indexOf(last.selected)
    if (index < 0) return
    const frame = requestAnimationFrame(() => {
      const visible = new Map<number, HTMLElement>()
      main.current?.querySelectorAll<HTMLElement>('[data-review-id]').forEach((button) => {
        if (column == null || button.dataset.reviewColumn === String(column))
          visible.set(Number(button.dataset.reviewId), button)
      })
      // A status change may have moved this row out of the list or board column.
      for (let offset = 0; offset < order.length; offset++) {
        const target = visible.get(order[index + offset]) ?? visible.get(order[index - offset])
        if (!target) continue
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        break
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [visit, main])
  function saveScroll() {
    visit.screen.scroll = main.current?.scrollTop ?? 0
  }
  function write(next: Visit, replace = false, existingHash = false) {
    saveScroll()
    const index = replace ? cursor.current : ++cursor.current
    const data = { journey: session.current, index }
    const url = next.selected ? '#' + next.selected :
      sourceTypeFor(next.screen.page) ? '#sources/' + sourceTypeFor(next.screen.page) :
      next.screen.page === projectManagement ? projectsHash :
      next.screen.page === projectArchitecture ? architectureHash :
      next.screen.page === menuManagement ? menusHash :
      next.screen.page === departmentManagement ? departmentsHash :
      next.screen.page === calendarPage ? calendarHash :
      next.screen.page === calendarSettings ? calendarSettingsHash :
      next.screen.page === modelSettings ? modelSettingsHash :
      next.screen.page === turnSettings ? turnSettingsHash :
      next.screen.page === knowledgePage ? knowledgeHash :
      next.screen.page === momentsPage ? momentsHash :
      next.screen.page === chatPage ? chatHash :
      next.screen.page === profilePage ? profileHash(next.screen.profile) : location.pathname + location.search
    if (replace || existingHash) history.replaceState(data, '', url)
    else history.pushState(data, '', url)
    entries.current.set(index, next)
    entries.current.delete(index - 80)
    dismiss()
    setVisit(next)
  }
  const canBack = () => cursor.current > 0 && entries.current.has(cursor.current - 1)
  function back() {
    if (canBack()) {
      // Explicit close already went through the dialog's discard confirmation.
      restoring.current = true
      history.back()
    } else write({ screen: visit.screen }, true)
  }
  useLayoutEffect(() => {
    history.replaceState({ journey: session.current, index: 0 }, '', location.href)
    entries.current.set(0, visit)
  }, [])
  useLayoutEffect(() => {
    const el = main.current
    if (!el) return
    el.scrollTop = visit.screen.scroll
    const frame = requestAnimationFrame(() => { el.scrollTop = visit.screen.scroll })
    return () => cancelAnimationFrame(frame)
  }, [visit.screen])
  useLayoutEffect(() => {
    for (const [index, v] of entries.current) if (!valid(v)) entries.current.delete(index)
    function pop(event: PopStateEvent) {
      const state = event.state
      if (state?.journey !== session.current) return
      const next = entries.current.get(state.index)
      if (!restoring.current && guard.current?.() === false) {
        restoring.current = true
        history.go(cursor.current - state.index)
        return
      }
      restoring.current = false
      if (state.index === cursor.current) return
      saveScroll()
      cursor.current = state.index
      if (!next || !valid(next)) return unavailable()
      dismiss()
      setVisit(next)
    }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  })
  function enter(screen: Screen, trackSource = false) {
    const label = visit.screen.memory.get('pageLabel') as string | undefined
    const source = trackSource ? visit.selected ? '缺陷详情' : visit.panel || label || pageTitle(visit.screen.page) : undefined
    write({ screen, source })
  }
  function changePlanTab(tab: number) {
    const { screen } = visit
    if (screen.memory.get('tab') === tab) return
    const next = destination(screen.project, screen.page, screen.initial, screen.arrival)
    next.memory = new Map(screen.memory)
    next.memory.set('tab', tab)
    enter(next, true)
  }
  function recentProjects() {
    const ids = new Set<number>()
    for (let i = cursor.current - 1; i >= Math.max(0, cursor.current - 79) && ids.size < 3; i--) {
      const id = entries.current.get(i)?.screen.project
      if (id && id !== visit.screen.project) ids.add(id)
    }
    return [...ids]
  }
  function recent(project: number, page: string) {
    for (let i = cursor.current; i >= Math.max(0, cursor.current - 79); i--) {
      const screen = entries.current.get(i)?.screen
      if (screen?.project === project && screen.page === page && !screen.arrival?.caseId &&
        !screen.arrival?.baseline && !screen.arrival?.library && screen.arrival?.result == null) return screen
    }
  }
  return { visit, enter, write, back, canBack, recent, recentProjects, changePlanTab, ownsHash: () => history.state?.journey === session.current }
}
