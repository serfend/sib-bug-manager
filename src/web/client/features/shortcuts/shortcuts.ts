import { useEffect, useLayoutEffect, useState } from 'react'
import { Bell, CircleHelp, Keyboard, Plus, Scan, Search, UserRound, type LucideIcon } from 'lucide-react'
import { adminMenus, defaultMenus, menuGroups, menuTitle } from '../../../../shared/menu-catalog.mjs'
import { globalCaptureKey, validShortcut } from '../../../../shared/shortcut.mjs'
import type { MenuEntry } from '../../../../shared/workspace-types'
import { storageKey } from '../../core/api'
import { chatPage, myWork, pages, profilePage } from '../../core/navigation'
import { desktop } from '../notifications/desktop'
import { menuIcon } from '../system/menu'

export const capture = '截图'
export const searchPage = '全局搜索'
export const shortcutPage = '快捷键'
const defaults: Record<string, string> = {
  [chatPage]: 'Ctrl+Alt+M', [capture]: 'Ctrl+Alt+S', [searchPage]: 'Ctrl+K',
  [myWork]: 'Ctrl+Alt+1', [pages[0]]: 'Ctrl+Alt+2', [pages[1]]: 'Ctrl+Alt+3',
}
type Action = { key: string; label: string; icon: LucideIcon; group: string }
type Preferences = { keys: Record<string, string>; hideWindow: boolean; global: boolean }
const initial: Preferences = { keys: defaults, hideWindow: false, global: true }
const common = '常用操作'
const workspace = '个人工作区'
const builtins = defaultMenus.filter(item => !Object.hasOwn(menuGroups, item.key))
const known = new Set([...builtins.map(item => item.key), capture, searchPage, profilePage, shortcutPage, '新建缺陷', '消息中心', '帮助中心'])

export function shortcutActions(menus: Map<string, MenuEntry>, canVisit: (key: string) => boolean, admin: boolean, create: boolean) {
  const available = (key: string) => !menus.get(key)?.hidden && (admin || !adminMenus.includes(key)) && canVisit(key)
  const actions: Action[] = []
  function add(key: string, icon: LucideIcon, group = common, label = key) {
    actions.push({ key, icon, group, label })
  }
  const chat = menus.get(chatPage)
  if (chat && available(chatPage)) add(chatPage, menuIcon(chat), common, '打开或关闭' + menuTitle(chat))
  add(capture, Scan)
  add(searchPage, Search)
  if (create && available(pages[1])) add('新建缺陷', Plus)
  add('消息中心', Bell)
  add('帮助中心', CircleHelp)
  add(profilePage, UserRound, workspace)
  for (const item of menus.values()) {
    const { key, parent } = item
    if (item.url || key === chatPage || Object.hasOwn(menuGroups, key) || !available(key)) continue
    const group = parent === workspace ? workspace :
      ['业务管理', '系统管理', '系统配置'].includes(parent) ? '业务与系统' : '项目导航'
    add(key, menuIcon(item), group, !admin && key === '项目设置' && !item.label ? '项目信息' : menuTitle(item))
  }
  add(shortcutPage, Keyboard, workspace, '快捷键设置')
  return actions
}

function read(key: string): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null')
    if (!value?.keys) return initial
    const keys: Record<string, string> = {}
    const used = new Set<string>()
    for (const name of known) {
      const binding = value.keys[name] ?? defaults[name]
      if (validShortcut(binding) && !used.has(binding)) {
        keys[name] = binding
        used.add(binding)
      }
    }
    return { keys, hideWindow: value.hideWindow === true, global: value.global !== false }
  } catch { return initial }
}

export function chord(event: KeyboardEvent) {
  const key = /^(Key[A-Z]|Digit[0-9])$/.test(event.code) ? event.code.slice(-1) :
    event.code === 'Space' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key
  return [event.ctrlKey || event.metaKey ? 'Ctrl' : '', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+')
}

export type ShortcutPreferences = ReturnType<typeof useShortcuts>
export function useShortcuts(actor: number, actions: Action[], run: (key: string) => void, warn: (message: string) => void) {
  const key = storageKey('sib.shortcuts.' + actor)
  const [prefs, setPrefs] = useState(() => read(key))
  const [recording, record] = useState('')
  const [failed, setFailed] = useState(false)
  const { keys, hideWindow, global } = prefs
  const screenshot = keys[capture] || ''
  const globalKey = global && !recording && globalCaptureKey(screenshot) ? screenshot : ''
  useEffect(() => {
    if (!desktop?.configureScreenshot) return
    let active = true
    desktop.configureScreenshot(globalKey, hideWindow).catch(() => false).then(ok => {
      if (active) setFailed(!ok)
    })
    return () => { active = false }
  }, [globalKey, hideWindow])
  useEffect(() => () => { void desktop?.configureScreenshot?.('', false).catch(() => {}) }, [])
  useEffect(() => {
    const sync = (e: StorageEvent) => { if (e.key === key) setPrefs(read(key)) }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key])
  useLayoutEffect(() => {
    function handle(e: KeyboardEvent) {
      if (recording || e.defaultPrevented || e.isComposing || e.repeat || e.getModifierState('AltGraph')) return
      const binding = chord(e)
      const action = actions.find(item => keys[item.key] === binding)
      if (!action || document.querySelector('.capture-editor')) return
      const target = e.target instanceof HTMLElement ? e.target : null
      if (action.key !== capture) {
        if (document.querySelector('[role="dialog"], dialog:modal, [role="menu"]')) return
        if ((target?.isContentEditable || target?.closest('textarea, input, select')) &&
          !(action.key === chatPage && target?.closest('.thread-editor'))) return
      }
      e.preventDefault()
      run(action.key)
    }
    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  })
  function save(next: Preferences) {
    setPrefs(next)
    record('')
    try {
      // Explicitly cleared defaults must survive a reload.
      const stored = { ...next.keys }
      for (const name of Object.keys(defaults)) stored[name] ??= ''
      localStorage.setItem(key, JSON.stringify({ ...next, keys: stored }))
    } catch { warn('快捷键仅在本次使用期间生效，无法保存到本机') }
  }
  return {
    actions, keys, hideWindow, global, recording, record, native: !!desktop?.configureScreenshot,
    conflict: !!globalKey && failed,
    bind: (name: string, value: string) => save({ ...prefs, keys: { ...keys, [name]: value } }),
    options: (options: Partial<Pick<Preferences, 'global' | 'hideWindow'>>) => save({ ...prefs, ...options }),
    reset: () => save(initial),
  }
}
