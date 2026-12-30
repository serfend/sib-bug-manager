import { useEffect, useRef, useState } from 'react'
import { BellRing, BellOff } from 'lucide-react'
import { storageKey } from '../../core/api'
import { useApp, type Workspace } from '../../core/workspace'
import { advance } from './notifications.mjs'

type Target = { actor?: number; issue: number }
interface Desktop {
  host?: string
  screenshot?: () => Promise<boolean>
  configureScreenshot?: (binding: string, hideWindow: boolean) => Promise<boolean>
  notify: (message: Target & { title: string; body: string }) => Promise<boolean>
  onActivate: (handler: (target: Target) => void) => () => void
}

const expected = document.querySelector<HTMLMetaElement>('meta[name="sib-desktop"]')?.content
export const incompatibleDesktop = !!window.sibDesktop && !!expected && window.sibDesktop.host !== expected
export const desktop = incompatibleDesktop ? undefined : window.sibDesktop
declare global {
  interface Window {
    sibDesktop?: Desktop
  }
}

const key = (actor: number) => storageKey('sib.notifications.' + actor)
function preferences(actor: number) {
  return {
    mode: localStorage.getItem(key(actor)) || 'all',
    preview: localStorage.getItem(key(actor) + '.preview') !== 'no',
  }
}

export function useDesktop(data: Workspace | undefined, actor: number, activate: (target: Target) => void) {
  const prev = useRef<ReturnType<typeof advance>['cursor'] | null>(null)
  const handler = useRef(activate)
  handler.current = activate
  useEffect(() => desktop?.onActivate((target) => handler.current(target)), [])
  useEffect(() => {
    if (!data || !desktop) return
    const member = data.members.find((m) => m.id === actor)
    if (!member) return
    const { cursor, message } = advance(prev.current, data, member, preferences(member.id))
    prev.current = cursor
    if (message) void desktop.notify(message).catch(console.error)
  }, [actor, data])
}

export function DesktopSettings() {
  const { user, toast } = useApp()
  const [settings, set] = useState(() => preferences(user.id))
  const [testing, test] = useState(false)
  if (!desktop) return null
  const muted = settings.mode === 'off'
  async function sendTest() {
    test(true)
    try {
      const sent = await desktop!.notify({
        actor: user.id,
        issue: 0,
        title: 'SibTrack · 测试通知',
        body: '桌面提醒已连接，点击返回消息中心。',
      })
      toast(sent ? '已发出系统通知' : '未能发送，请检查系统通知设置')
    } catch {
      toast('未能连接桌面通知服务')
    } finally {
      test(false)
    }
  }
  return (
    <div className="native-settings">
      <div>
        {muted ? <BellOff size={17} /> : <BellRing size={17} />}
        <strong>桌面通知</strong>
        <select
          aria-label="桌面通知范围"
          value={settings.mode}
          onChange={(e) => {
            localStorage.setItem(key(user.id), e.target.value)
            set({ ...settings, mode: e.target.value })
          }}
        >
          <option value="all">全部相关动态</option>
          <option value="direct">只收分派和 @我</option>
          <option value="off">关闭通知</option>
        </select>
      </div>
      <div>
        <label>
          <input
            type="checkbox"
            checked={settings.preview}
            disabled={muted}
            onChange={(e) => {
              localStorage.setItem(key(user.id) + '.preview', e.target.checked ? 'yes' : 'no')
              set({ ...settings, preview: e.target.checked })
            }}
          />
          显示通知内容
        </label>
        <button className="link" disabled={testing || muted} onClick={sendTest}>
          {testing ? '正在发送…' : '发送测试通知'}
        </button>
      </div>
    </div>
  )
}
