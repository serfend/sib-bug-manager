import { useId, useState } from 'react'
import { ArrowRight, Building2, Check, ChevronDown, CornerDownRight, UsersRound, X, Zap } from 'lucide-react'
import type { TransferMatch, TransferPreset } from '../../../../shared/workspace-types'
import { defectOptionsFor } from '../../../../shared/defect-fields.mjs'
import { availableTransfer, matchTransfer, transferError } from '../../../../shared/transfer-presets.mjs'
import { modules, prioritiesFor } from '../../../../shared/workspace.mjs'
import { useApp, type Member } from '../../core/workspace'
import { Modal, Popup } from '../../ui/controls'
import { DepartmentInput } from '../../ui/department-picker'
import { MemberMenu } from '../../ui/member-picker'
import { Avatar } from '../../ui/people'
import type { DepartmentOption } from './use-transfers'

type Rules = { items: TransferPreset[]; contacts: Map<number, Member>; close: () => void }

function Conditions({ sample, value, update }: {
  sample?: boolean; value: TransferMatch; update: (next: TransferMatch) => void
}) {
  const { project } = useApp()
  const priorities = prioritiesFor(project.defectProfile)
  function patch(key: keyof TransferMatch, text: string) {
    const next = { ...value }
    if (!text) delete next[key]
    else if (key === 'module' || key === 'priority') next[key] = Number(text)
    else next[key] = text
    update(next)
  }
  return <div className="form-grid transfer-conditions">
    <label className="field">所属模块
      <select value={value.module ?? ''} onChange={e => patch('module', e.target.value)}>
        {!sample && <option value="">不限模块</option>}
        {modules.map((name, i) => <option key={i} value={i}>{name}</option>)}
      </select>
    </label>
    <label className="field">优先级
      <select value={value.priority ?? ''} onChange={e => patch('priority', e.target.value)}>
        {!sample && <option value="">不限优先级</option>}
        {priorities.map((name, i) => <option key={i} value={i}>P{i} · {name}</option>)}
      </select>
    </label>
    <label className="field">缺陷类别
      <select value={value.category ?? ''} onChange={e => patch('category', e.target.value)}>
        <option value="">{sample ? '未填写' : '不限类别'}</option>
        {defectOptionsFor(project.defectProfile).category?.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
    <label className="field">{sample ? '缺陷标题' : '标题包含'}
      <input value={value.keyword ?? ''} maxLength={sample ? 255 : 64} onChange={e => patch('keyword', e.target.value)}
        placeholder={sample ? '输入示例标题' : '可选，如：退款'} />
    </label>
  </div>
}

export function TransferTrial({ items, contacts, close }: Rules) {
  const [sample, update] = useState<TransferMatch>({ module: 0, priority: 2 })
  const result = matchTransfer(items, contacts, { module: sample.module!, priority: sample.priority!,
    category: sample.category, title: sample.keyword ?? '' })
  return <Modal title="规则试算" close={close} footer={<button className="btn" onClick={close}>关闭试算</button>}>
    <Conditions sample value={sample} update={update} />
    <div className="transfer-trial" role="status">
      {result ? <>
        <strong><Check size={16} />命中「{result.name}」</strong>
        <div><CornerDownRight size={16} />{result.department && <>{result.department}<ArrowRight size={15} /></>}
          {result.recipients.map(id => contacts.get(id)?.name).join('、')}</div>
      </> : <span>未命中自动预设，负责人留空</span>}
    </div>
  </Modal>
}

export function TransferEditor({ current, contacts, items, departments, save, busy, close, error }: Rules & {
  current?: TransferPreset; departments: DepartmentOption[]; busy: boolean; error: string
  save: (fields: Omit<TransferPreset, 'id'>) => void
}) {
  const { project, members } = useApp()
  const [name, setName] = useState(current?.name ?? '')
  const [byTeam, setTeam] = useState(!!current?.department)
  const [department, setDepartment] = useState(current?.department ?? '')
  const [ids, setIds] = useState(current?.recipients ?? [])
  const [suggested, setSuggested] = useState(false)
  const [auto, setAuto] = useState(!!current?.match)
  const [match, setMatch] = useState<TransferMatch>(current?.match ?? {})
  const [validation, warn] = useState('')
  const form = useId()
  function changeTeam(value: string) {
    warn('')
    setDepartment(value)
    const manager = departments.find(d => d.name === value)?.managerId
    if (suggested || !ids.length) {
      const next = manager && contacts.has(manager) ? [manager] : []
      setSuggested(!!next.length)
      setIds(next)
    }
  }
  function choose(id: number) {
    if (!ids.includes(id) && ids.length >= 20) return
    setSuggested(false)
    warn('')
    setIds(ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  }
  function submit() {
    const cleaned = { ...match }
    if (cleaned.keyword?.trim()) cleaned.keyword = cleaned.keyword.trim()
    else delete cleaned.keyword
    const fields = { name: name.trim(), enabled: current?.enabled ?? true, recipients: ids,
      ...(byTeam && { department: department.trim() }), ...(auto && { match: cleaned }) }
    const next = { ...fields, id: current?.id ?? Number.MAX_SAFE_INTEGER }
    const problem = transferError([...items.filter(i => i.id !== current?.id), next], project)
    if (problem) return warn(problem)
    if (!availableTransfer(next, contacts)) return warn('请移除已无协作权限的接收人')
    save(fields)
  }
  return <Modal title={current ? '编辑转接预设' : '新建转接预设'} close={close}
    footer={<>
      <button type="button" className="btn" disabled={busy} onClick={close}>取消</button>
      <button className="btn primary" type="submit" form={form} disabled={busy}>{busy ? '保存中…' : '保存预设'}</button>
    </>}>
    <form id={form} onSubmit={e => { e.preventDefault(); submit() }} onChange={() => warn('')}>
      <fieldset className="transfer-editor" disabled={busy}>
        <label className="field">预设名称 <em aria-hidden>*</em>
          <input aria-label="预设名称" autoFocus value={name} maxLength={32} placeholder="如：支付异常处理"
            onChange={e => setName(e.target.value)} />
        </label>
        <div className="field">转接到
          <div className="transfer-modes" role="group" aria-label="转接到">
            <button type="button" aria-pressed={!byTeam} onClick={() => setTeam(false)}><UsersRound size={16} />指定人员</button>
            <button type="button" aria-pressed={byTeam} onClick={() => setTeam(true)}><Building2 size={16} />指定部门</button>
          </div>
        </div>
        {byTeam && <div className="field">接收部门 <em aria-hidden>*</em>
          <DepartmentInput label="接收部门" maxLength={40} value={department} disabled={busy}
            onChange={changeTeam} placeholder="选择或输入部门名称"
            options={departments.map(({ name, managerId }) => ({
              name, value: name, detail: managerId ? contacts.get(managerId)?.name : undefined,
            }))} />
        </div>}
        <div className="field">接收人 <em aria-hidden>*</em>
          <Popup name="选择接收人" className="select" wide={324}
            trigger={<><span className={ids.length ? '' : 'dim'}>{ids.length ? '已选 ' + ids.length + ' 人' : '选择项目成员'}</span>
              <ChevronDown size={16} /></>}>
            {closeMenu => <>
              <MemberMenu name="接收人" options={[...contacts.values()]} selected={ids}
                onChoose={({ id }) => choose(id)} />
              <div className="owner-actions"><span>已选 {ids.length} / 20 人</span>
                <button type="button" className="btn primary" onClick={closeMenu}>完成</button>
              </div>
            </>}
          </Popup>
          {!!ids.length && <div className="transfer-people">
            {ids.map(id => {
              const person = members.find(m => m.id === id)
              const label = person?.name ?? '前成员 #' + id
              return <button key={id} type="button" aria-label={'移除 ' + label} onClick={() => choose(id)}
                className={contacts.has(id) ? '' : 'unavailable'}>
                <Avatar member={person} size={20} /><span className="truncate">{label}</span>
                {!contacts.has(id) && '不可用'}<X size={13} />
              </button>
            })}
          </div>}
        </div>
        <div className="transfer-auto">
          <Zap size={17} /><strong>新建缺陷时自动指定</strong>
          <button type="button" className="transfer-switch" role="switch" aria-label="自动指定" aria-checked={auto}
            onClick={() => setAuto(!auto)} />
        </div>
        {auto && <>
          <Conditions value={match} update={setMatch} />
          <small className="transfer-note">{Object.keys(match).length
            ? '全部条件满足时生效，多条命中时优先使用靠前的预设。'
            : '默认规则：没有其他规则命中时，所有新缺陷都将转给此接收人。'}</small>
        </>}
        {(validation || error) && <div className="warning" role="alert">{validation || error}</div>}
      </fieldset>
    </form>
  </Modal>
}
