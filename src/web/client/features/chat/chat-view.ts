import { useCallback, useLayoutEffect } from 'react'
import type { MessageFilter } from '../../../../shared/chat-types'
import { storageKey } from '../../core/api'
import { useBrowse } from '../../core/journey'
import { useApp } from '../../core/workspace'
import type { ChatApi } from './chat-api'

export const views = ['最近沟通', '好友', '联系人', '组织架构'] as const
export const foldedView = '群聊折叠列表'
export const historyFilters = [[undefined, '全部'], ['featured', '精华'], ['todo', '待办'], ['done', '已完成']] as const
export type InboxView = { view: typeof views[number] | typeof foldedView }
export type HistoryView = { kind: 'search'; sender?: number; query?: string; filter?: MessageFilter }
type Panel = HistoryView | { kind: 'people'; query?: string }
type ChatView = InboxView & { selected?: string; focusId?: number; panel?: Panel }

function positiveId(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function read(key: string, storage: 'sessionStorage' | 'localStorage') {
  try { return JSON.parse(window[storage].getItem(key) ?? 'null') } catch { return null }
}

function restore(key: string, shortcut: boolean): ChatView {
  // A second tab can choose a different conversation without redirecting this one.
  const tab = read(key, 'sessionStorage')
  const saved = tab ?? read(key, 'localStorage')
  const state: ChatView = { view: '最近沟通' }
  if (shortcut) return state
  if (saved?.view === foldedView || views.includes(saved?.view)) state.view = saved.view
  // An empty id means the user explicitly went back to the list on mobile.
  if (typeof saved?.selected === 'string') state.selected = saved.selected
  if (!state.selected || !tab) return state
  state.focusId = positiveId(tab.focusId)
  const panel = tab.panel
  const query = typeof panel?.query === 'string' ? panel.query.slice(0, 200) : ''
  if (panel?.kind === 'search') {
    const filter = historyFilters.find(([key]) => key === panel.filter)?.[0]
    state.panel = { kind: 'search', sender: positiveId(panel.sender), query, filter }
  }
  if (panel?.kind === 'people') state.panel = { kind: 'people', query }
  return state
}

export function useChatView({ actor, project }: ChatApi, pending: boolean) {
  const key = storageKey('sib.chat.view.' + actor + '.' + project)
  // Back/forward restores the specific visit. A new menu visit resumes the last one.
  const [state, set] = useBrowse(key, () => restore(key, pending))
  const { selected, view } = state
  useLayoutEffect(() => {
    if (pending) return
    try {
      localStorage.setItem(key, JSON.stringify({ selected, view }))
    } catch { /* The current visit is still kept in memory. */ }
  }, [key, pending, selected, view])
  useLayoutEffect(() => {
    if (pending) return
    try { sessionStorage.setItem(key, JSON.stringify(state)) } catch { /* Session storage can be disabled. */ }
  }, [key, pending, state])

  const update = useCallback((patch: Partial<ChatView>) => set(old => ({ ...old, ...patch })), [set])
  const focus = useCallback((focusId?: number) => update({ focusId }), [update])
  return { state, update, focus, show: (panel?: Panel) => update({ panel }) }
}

export function useDirectoryQuery(view: 'friends' | 'contacts' | 'org') {
  const { user, project } = useApp()
  const key = storageKey('sib.chat.query.' + user.id + '.' + project.id + '.' + view)
  const [query, search] = useBrowse(key, () => {
    try { return sessionStorage.getItem(key)?.slice(0, 200) ?? '' } catch { return '' }
  })
  useLayoutEffect(() => {
    try {
      if (query) sessionStorage.setItem(key, query)
      else sessionStorage.removeItem(key)
    } catch { /* Session storage can be disabled. */ }
  }, [key, query])
  return [query, search] as const
}
