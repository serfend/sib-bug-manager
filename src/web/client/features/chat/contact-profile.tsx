import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Aperture, AtSign, BellOff, ChevronRight, Copy, EyeOff, LockKeyhole, MessageCircle, MessageSquareOff,
  MessagesSquare, Phone, UserRoundPen, View, type LucideIcon,
} from 'lucide-react'
import type { ContactProfile } from '../../../../shared/chat-types'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { momentApi } from '../moments/api'
import { PresenceAvatar, PresenceLabel } from './presence'
import { copyChatText } from './clipboard'
import { useContacts } from './contact-tree'
import { FriendActionButton, useFriends } from './friend-actions'
import './contact-profile.css'

type Flag = Exclude<keyof ContactProfile, 'rev' | 'remark' | 'phone'>
const relationship = { accepted: '好友', incoming: '收到申请', outgoing: '等待验证' }

function RecentPhotos({ author }: { author: number }) {
  const { user } = useApp()
  const [photos, show] = useState<string[] | null>()
  useEffect(() => {
    const api = momentApi(user.id)
    let request: AbortController
    async function load() {
      request?.abort()
      request = new AbortController()
      const { signal } = request
      try {
        const items = await api.photos(author, signal)
        if (!signal.aborted) show(items.map(item => api.image(item.id, item.position)))
      } catch {
        if (!signal.aborted) show(null)
      }
    }
    void load()
    window.addEventListener('sib-moments', load)
    window.addEventListener('focus', load)
    return () => {
      request.abort()
      window.removeEventListener('sib-moments', load)
      window.removeEventListener('focus', load)
    }
  }, [author, user.id])
  if (photos === undefined) return <span className="contact-photos" aria-busy="true"><i /><i /><i /><i /></span>
  if (!photos?.length) return <small>{photos ? '暂无可见图片' : '图片暂不可用'}</small>
  return <span className="contact-photos">
    {photos.map(src => <img key={src} src={src} alt="" crossOrigin="use-credentials" draggable={false}
      onError={() => show(current => current?.filter(item => item !== src))} />)}
  </span>
}

export function ContactHome({ member, initial, close, save, direct, moments }: {
  member: Member; initial: ContactProfile; close: () => void
  save: (next: ContactProfile) => Promise<void>
  direct?: () => Promise<void>; moments?: () => void
}) {
  const { toast } = useApp()
  const { login } = member
  const { links } = useFriends()
  const link = links.get(member.id)
  const { data } = useContacts(true)
  const department = data?.departments.find(item => item.id === data.assignments[member.id])
  const [changes, edit] = useState<ContactProfile>()
  const draft = changes ?? initial
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const dirty = !!changes
  const hidden = draft.chatOnly || draft.hideTheirs
  function update(fields: Partial<ContactProfile>) {
    const next = { ...draft, ...fields }
    edit((Object.keys(initial) as (keyof ContactProfile)[]).some(key => initial[key] !== next[key]) ? next : undefined)
    report('')
  }
  async function submit() {
    wait(true)
    try {
      await save(draft)
      toast('联系人设置已保存')
      close()
    } catch (reason) {
      report((reason as Error).message)
      wait(false)
    }
  }
  async function start() {
    wait(true)
    try {
      await direct?.()
      close()
    } catch (reason) {
      report((reason as Error).message)
      wait(false)
    }
  }
  function option(key: Flag, Icon: LucideIcon, name: string, detail?: string) {
    const locked = draft.chatOnly && (key === 'hideMine' || key === 'hideTheirs')
    return <button type="button" className="contact-option" role="switch" aria-label={name}
      aria-checked={locked || draft[key]} disabled={busy || locked} data-field={key}
      onClick={() => update({ [key]: !draft[key] })}>
      <Icon size={17} />
      <span className="grow">{name}{detail && <small>{detail}</small>}</span>
      <span className="contact-toggle" aria-hidden="true" />
    </button>
  }
  return createPortal(<Modal small title="个人主页" close={() => !busy && close()} footer={<>
    {error && <span role="alert" className="grow chat-invite-error">{error}</span>}
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className="btn primary" disabled={busy || !dirty} onClick={submit}>保存</button>
  </>}>
    <div className="contact-home">
      <div className="contact-identity">
        <PresenceAvatar member={member} size={58} />
        <div className="grow">
          <strong>{member.name}</strong>
          <small><PresenceLabel id={member.id} />{member.roleName ?? member.role}</small>
          {department && <small>{department.name}</small>}
        </div>
        {link && <span className="contact-relation">{relationship[link.state]}</span>}
        <FriendActionButton member={member} />
        {direct && <button className="btn contact-send" aria-label="发消息" autoFocus disabled={busy || dirty} onClick={start}>
          <MessageCircle size={16} /><span>发消息</span>
        </button>}
      </div>
      {login && <div className="contact-login">
        <span><AtSign size={17} />账号</span>
        <bdi className="grow">{login}</bdi>
        <IconButton name="复制登录账号" icon={Copy} onClick={() => {
          void copyChatText(login).then(() => toast('账号已复制'), () => toast('无法复制，请手动选择账号'))
        }} />
      </div>}
      {moments && <button className="contact-moments" aria-label="朋友圈" disabled={busy || dirty || hidden}
        autoFocus={!direct} onClick={moments}>
        <span className="contact-album-label"><Aperture size={17} />朋友圈</span>
        {hidden ? <small>{draft.chatOnly ? '仅聊天' : '已设置不看'}</small> : <RecentPhotos author={member.id} />}
        <ChevronRight size={17} />
      </button>}
      <section>
        <div className="contact-section-title">联系信息<small><LockKeyhole size={12} />仅自己可见</small></div>
        <div className="contact-fields">
          <div className="field">
            <label htmlFor="contact-remark"><UserRoundPen size={15} />备注</label>
            <input id="contact-remark" autoComplete="off" placeholder="设置备注名" maxLength={40} value={draft.remark}
              disabled={busy} onChange={e => update({ remark: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="contact-phone"><Phone size={15} />电话</label>
            <input id="contact-phone" type="tel" placeholder="添加电话号码" autoComplete="off" maxLength={32}
              disabled={busy} value={draft.phone} onChange={e => update({ phone: e.target.value })} />
            {draft.phone.trim() && <IconButton name="复制电话" icon={Copy} onClick={() => {
              void copyChatText(draft.phone.trim()).then(() => toast('电话已复制'), () => toast('无法复制，请手动选择号码'))
            }} />}
          </div>
        </div>
      </section>
      <section>
        <div className="contact-section-title">消息设置</div>
        {option('muted', BellOff, '消息免打扰', '正常接收私信，不计入总未读数')}
        {option('blocked', MessageSquareOff, '屏蔽消息', '拒收对方的新私信，保留历史记录和群聊')}
      </section>
      <section>
        <div className="contact-section-title">朋友圈权限</div>
        {option('chatOnly', MessagesSquare, '仅聊天', '双方互不可见朋友圈')}
        {option('hideTheirs', EyeOff, '不看他的朋友圈')}
        {option('hideMine', View, '不让他看我的朋友圈')}
      </section>
    </div>
  </Modal>, document.body)
}
