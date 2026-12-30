import { useId, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDown, ArrowRight, ArrowUp, Check, CirclePlus, Layers, Mail, Pencil, Plus, Route, Server, ShieldCheck,
  Trash2, UserRound, X,
} from 'lucide-react'
import {
  accountEnabled, accountLimit, activeMembers, parentScope, poolLimit, primaryId, routeMembers, routeName,
  routeTarget, scopeNames, usedBy, type MailAccount, type MailPool, type MailRouting, type RouteScope,
  type SmtpFields as Connection,
} from '../../../../shared/mail-routing.mjs'
import { codes, reminders } from '../../../../shared/mail-policies.mjs'
import { isMailAddress } from '../../../../shared/mail-address.mjs'
import { canDiscard, usePageGuard } from '../../core/draft-guard'
import { IconButton, Modal } from '../../ui/controls'
import './mail-accounts.css'

type SmtpDraft = Connection & { password?: string; hasPassword?: boolean }
type RoutingProps = { routing: MailRouting; changeRouting: (next: MailRouting) => void; locked: boolean }

export function SmtpFields({ draft, saved, edit, locked, origin }: {
  draft: SmtpDraft; saved?: SmtpDraft; edit: (fields: Partial<SmtpDraft>) => void; locked: boolean
  origin?: { value: string; change: (value: string) => void }
}) {
  const needsPassword = !saved?.hasPassword || saved.host !== draft.host.trim().toLowerCase() || saved.port !== draft.port ||
    saved.user !== draft.user.trim() || saved.secure !== draft.secure
  return <>
    <div className="mail-heading"><Server size={17} />SMTP 连接
      <small><ShieldCheck size={14} />凭据加密存储</small>
    </div>
    <fieldset className="mail-grid" disabled={locked}>
      <label className="field">SMTP 服务器
        <input required maxLength={253} placeholder="smtp.example.com" spellCheck={false} value={draft.host}
          onChange={e => edit({ host: e.target.value })} />
      </label>
      <div className="mail-security">
        <label className="field">端口
          <input type="number" required min={1} max={65535} value={draft.port || ''}
            onChange={e => edit({ port: Number(e.target.value) })} />
        </label>
        <label className="field">加密方式
          <select value={draft.secure ? 'tls' : 'starttls'} onChange={e => {
            const secure = e.target.value === 'tls'
            const standard = draft.port === (draft.secure ? 465 : 587)
            edit({ secure, port: standard ? (secure ? 465 : 587) : draft.port })
          }}>
            <option value="tls">TLS</option>
            <option value="starttls">STARTTLS</option>
          </select>
        </label>
      </div>
      <label className="field">SMTP 账号
        <input name="smtp-user" autoComplete="username" required maxLength={254} spellCheck={false} placeholder="输入 SMTP 账号" value={draft.user}
          onChange={e => edit({ user: e.target.value })} />
      </label>
      <label className="field">密码或授权码
        <input type="password" autoComplete="new-password" required={needsPassword} maxLength={1024}
          placeholder={needsPassword ? (draft.hasPassword ? '连接信息已变更，请重新输入' : '输入密码或授权码') : '已设置，留空保留'}
          value={draft.password ?? ''} onChange={e => edit({ password: e.target.value })} />
      </label>
    </fieldset>
    <div className="mail-heading"><UserRound size={17} />发件信息</div>
    <fieldset className="mail-grid" disabled={locked}>
      <label className="field">发件邮箱
        <input type="email" required maxLength={254} placeholder="alerts@example.com" value={draft.from}
          onChange={e => edit({ from: e.target.value })} />
      </label>
      <label className="field">发件人名称
        <input maxLength={64} placeholder="SibTrack" value={draft.senderName}
          onChange={e => edit({ senderName: e.target.value })} />
      </label>
      {origin && <label className="field mail-wide">缺陷链接根地址（选填）
        <input type="url" maxLength={512} placeholder="https://bugs.example.com" value={origin.value}
          onChange={e => origin.change(e.target.value)} />
      </label>}
    </fieldset>
  </>
}

export function TargetOptions({ routing }: { routing: MailRouting }) {
  return <>
    <optgroup label="发信账号">
      <option value={primaryId} disabled={!routing.primaryEnabled}>主账号</option>
      {routing.accounts.map(a => <option key={a.id} value={a.id} disabled={!a.enabled}>{a.name}</option>)}
    </optgroup>
    {!!routing.pools.length && <optgroup label="账号池">
      {routing.pools.map(pool => <option key={pool.id} value={pool.id} disabled={!activeMembers(routing, pool.id).length}>
        {pool.name} · 账号池
      </option>)}
    </optgroup>}
  </>
}

export function RouteSelect({ routing, changeRouting, locked, scope, compact }: RoutingProps & {
  scope: RouteScope; compact?: boolean
}) {
  const parent = parentScope(scope)
  const inherited = routeName(routing, routeTarget(routing, parent))
  function assign(value: string) {
    const routes = { ...routing.routes }
    if (value && !(scope === 'default' && value === primaryId)) routes[scope] = value
    else delete routes[scope]
    changeRouting({ ...routing, routes })
  }
  return <select aria-label={scopeNames[scope] + '发信通道'} disabled={locked}
    value={routing.routes[scope] ?? (scope === 'default' ? primaryId : '')} onChange={e => assign(e.target.value)}>
    {scope !== 'default' && <option value="">{compact ? '继承 · ' + inherited : '继承' + scopeNames[parent]}</option>}
    <TargetOptions routing={routing} />
  </select>
}

function Chain({ routing, target }: { routing: MailRouting; target: string }) {
  const members = routeMembers(routing, target)
  return <div className="mail-chain">
    {members.map((id, index) => <span key={id} data-disabled={!accountEnabled(routing, id)}>
      {index > 0 && <ArrowRight size={13} />}
      <span>{routeName(routing, id)}</span>
    </span>)}
  </div>
}

export function MailRoutes(props: RoutingProps) {
  function row(scope: RouteScope, group = false) {
    const target = routeTarget(props.routing, scope)
    return <div className="mail-route-row" key={scope} data-group={group}>
      <span>{scopeNames[scope]}</span>
      <div className="field"><RouteSelect {...props} scope={scope} /></div>
      <Chain routing={props.routing} target={target} />
    </div>
  }
  return <>
    <div className="mail-heading"><Route size={18} />发信路由</div>
    <div className="mail-route-row mail-route-legend"><span>分组 / 功能</span><span>发信通道</span><span>投递顺序</span></div>
    {row('default', true)}
    {row('reminders', true)}
    {reminders.map(scene => row(scene))}
    {row('codes', true)}
    {codes.map(scene => row(scene))}
  </>
}

function newId(kind: 'a' | 'p') {
  return kind + '-' + crypto.getRandomValues(new Uint32Array(2)).join('-')
}

function AccountEditor({ initial, saved, routing, close, apply, guarded }: {
  initial: MailAccount | MailPool; saved?: MailAccount; routing: MailRouting; guarded: boolean
  close: () => void; apply: (value: MailAccount | MailPool) => void
}) {
  const form = useId()
  const [item, setItem] = useState(initial)
  const [error, report] = useState('')
  const pool = 'members' in item
  const exists = [...routing.accounts, ...routing.pools].some(a => a.id === item.id)
  const modified = item !== initial
  usePageGuard(modified && !guarded ? { busy: false, modified } : undefined)
  function dismiss() {
    if (canDiscard({ busy: false, modified })) close()
  }
  function update(next: MailAccount | MailPool) {
    setItem(next)
    report('')
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    const name = item.name.trim()
    if (!name) return report('请填写名称')
    if (name === '主账号' || [...routing.pools, ...routing.accounts].some(a => a.id !== item.id && a.name === name))
      return report('账号或账号池名称已存在')
    if (pool) {
      if (!item.members.length) return report('请至少添加一个发信账号')
      if (!item.members.some(id => accountEnabled(routing, id))) return report('请至少选择一个已启用的账号')
    } else {
      if (!item.host.trim() || !item.user.trim() || !isMailAddress(item.from.trim())) return report('请检查 SMTP 连接和发件邮箱')
      if (item.password && !item.password.trim()) return report('请输入有效的密码或授权码')
    }
    apply({ ...item, name })
    close()
  }
  const title = (exists ? '编辑' : '新增') + (pool ? '账号池' : '发信账号')
  return createPortal(<Modal title={title} close={dismiss} footer={<>
    {error && <span role="alert" className="mail-invalid grow">{error}</span>}
    <button className="btn" type="button" onClick={dismiss}>取消</button>
    <button className="btn primary" form={form}><Check size={15} />{exists ? '应用修改' : '添加'}</button>
  </>}>
    <form className="mail-account-editor" autoComplete="off" id={form} onSubmit={submit}>
      <label className="field">{pool ? '账号池名称' : '账号名称'}
        <input required maxLength={32} value={item.name} placeholder={pool ? '例如：业务通知池' : '例如：通知备用邮箱'}
          onChange={e => update({ ...item, name: e.target.value })} />
      </label>
      {pool ? <PoolMembers routing={routing} members={item.members} change={members => update({ ...item, members })} /> :
        <SmtpFields draft={item} saved={saved} edit={fields => update({ ...item, ...fields })} locked={false} />}
    </form>
  </Modal>, document.body)
}

function PoolMembers({ routing, members, change }: { routing: MailRouting; members: string[]; change: (ids: string[]) => void }) {
  const unused = [primaryId, ...routing.accounts.map(a => a.id)].filter(id => !members.includes(id))
  const preferred = members.find(id => accountEnabled(routing, id))
  function move(index: number, offset: number) {
    const next = [...members]
    const [id] = next.splice(index, 1)
    next.splice(index + offset, 0, id)
    change(next)
  }
  return <>
    <div className="mail-heading"><Layers size={17} />降级回退顺序<small>停用账号自动跳过</small></div>
    {members.map((id, i) => {
      const name = routeName(routing, id)
      return <div className="mail-pool-member" key={id}>
        <span className="mail-rank">{i + 1}</span>
        <span className="grow truncate">{name}</span>
        <small>{!accountEnabled(routing, id) ? '已停用' : preferred === id ? '首选' : '备用'}</small>
        <IconButton icon={ArrowUp} name={'上移 ' + name} disabled={!i} onClick={() => move(i, -1)} />
        <IconButton icon={ArrowDown} name={'下移 ' + name} disabled={i === members.length - 1} onClick={() => move(i, 1)} />
        <IconButton icon={X} name={'移除 ' + name} onClick={() => change(members.filter(key => key !== id))} />
      </div>
    })}
    <div className="mail-pool-add">
      {unused.map(id => <button type="button" className="btn" key={id} onClick={() => change([...members, id])}>
        <CirclePlus size={15} /><span className="truncate">{routeName(routing, id)}</span>
      </button>)}
    </div>
  </>
}

export function MailAccounts({ routing, saved, primary, locked, editPrimary, changeRouting, modified }: RoutingProps & {
  primary: SmtpDraft; saved?: MailRouting; editPrimary: () => void; modified: boolean
}) {
  const [editor, setEditor] = useState<MailAccount | MailPool>()
  const [error, report] = useState('')
  const { accounts, pools } = routing
  const list = [{ ...primary, id: primaryId, name: '主账号', enabled: routing.primaryEnabled }, ...accounts]
  function change(next: MailRouting) {
    report('')
    changeRouting(next)
  }
  function apply(item: MailAccount | MailPool) {
    if ('members' in item) {
      const index = pools.findIndex(pool => pool.id === item.id)
      change({ ...routing, pools: index < 0 ? [...pools, item] : pools.map(p => p.id === item.id ? item : p) })
    } else {
      const index = accounts.findIndex(a => a.id === item.id)
      change({ ...routing, accounts: index < 0 ? [...accounts, item] : accounts.map(a => a.id === item.id ? item : a) })
    }
  }
  function remove(id: string) {
    const uses = usedBy(routing, id)
    if (uses.length) return report('仍在使用：' + uses.join('、') + '。请先更换通道或移除池成员。')
    if (window.confirm('确定删除「' + routeName(routing, id) + '」吗？'))
      change({ ...routing, accounts: accounts.filter(a => a.id !== id), pools: pools.filter(p => p.id !== id) })
  }
  function add() {
    setEditor({ id: newId('a'), name: '', enabled: true, host: '', user: '', port: 465, secure: true, from: '',
      senderName: primary.senderName || 'SibTrack', hasPassword: false })
  }
  return <div className="mail-accounts">
    <div className="mail-heading"><Mail size={17} />发信账号<span className="mail-count">{list.length}</span>
      <button className="btn" disabled={locked || list.length >= accountLimit} onClick={add}><Plus size={15} />新增账号</button>
    </div>
    {error && <div className="warning" role="alert">{error}</div>}
    {list.map(item => <div key={item.id} className="mail-account-row">
      <span className="mail-account-icon"><Mail size={17} /></span>
      <div className="mail-identity">
        <strong className="truncate">{item.name}</strong>
        <small className="truncate">{item.from || '尚未配置发件邮箱'}</small>
      </div>
      <div className="mail-endpoint">
        <span className="truncate">{item.host ? item.host + ':' + item.port : '未配置'}</span>
        <small>{item.secure ? 'TLS' : 'STARTTLS'}{item.host && !item.hasPassword && !item.password && ' · 凭据失效'}</small>
      </div>
      <label className="mail-toggle">
        <input type="checkbox" role="switch" aria-label={'启用 ' + item.name} disabled={locked} checked={item.enabled}
          onChange={e => item.id === primaryId ? change({ ...routing, primaryEnabled: e.target.checked }) :
            apply({ ...item, enabled: e.target.checked })} />
      </label>
      <IconButton name={'编辑 ' + item.name} icon={Pencil} disabled={locked}
        onClick={() => item.id === primaryId ? editPrimary() : setEditor(item)} />
      <IconButton name={'删除 ' + item.name} icon={Trash2} disabled={locked || item.id === primaryId} onClick={() => remove(item.id)} />
    </div>)}
    <div className="mail-heading"><Layers size={17} />账号池<span className="mail-count">{pools.length}</span>
      <button className="btn" disabled={locked || pools.length >= poolLimit}
        onClick={() => setEditor({ id: newId('p'), name: '', members: [] })}><Plus size={15} />新增账号池</button>
    </div>
    {!pools.length && <div className="mail-pool-empty"><Layers size={22} />暂无账号池</div>}
    {pools.map(pool => <div key={pool.id} className="mail-account-row mail-pool-row">
      <span className="mail-account-icon"><Layers size={17} /></span>
      <div className="mail-identity">
        <strong className="truncate">{pool.name}</strong>
        <small>顺序回退 · {activeMembers(routing, pool.id).length}/{pool.members.length} 启用</small>
      </div>
      <Chain routing={routing} target={pool.id} />
      <IconButton name={'编辑 ' + pool.name} icon={Pencil} disabled={locked} onClick={() => setEditor(pool)} />
      <IconButton name={'删除 ' + pool.name} icon={Trash2} disabled={locked} onClick={() => remove(pool.id)} />
    </div>)}
    {editor && <AccountEditor initial={editor} guarded={modified} saved={saved?.accounts.find(a => a.id === editor.id)}
      routing={routing} apply={apply} close={() => setEditor(undefined)} />}
  </div>
}
