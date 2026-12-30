import { useState } from 'react'
import { CalendarDays, ChevronDown, CircleHelp, Network, Target } from 'lucide-react'
import { prioritiesFor } from '../../../../shared/workspace.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import { useApp } from '../../core/workspace'
import { MenuItem, Modal, Popup } from '../../ui/controls'
import { DepartmentInput, DepartmentPicker } from '../../ui/department-picker'
import { departmentOptions, useTransfers } from '../issues/use-transfers'
import { SearchForm } from '../../ui/search-form'
import { Person } from '../../ui/people'
import { departmentName, duration } from './response-display'
import { hour } from './response.mjs'

export type Assignments = Record<number, string>
export type Criteria = { days?: number; from?: string; to?: string; department?: string; priority?: number }

export function assignments(value: unknown): Assignments {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value)
    .filter(([key, name]) => Number.isSafeInteger(+key) && +key > 0 && typeof name === 'string' && name.trim())
    .map(([key, name]) => [key, name.trim().slice(0, 64)]))
}

export function DepartmentEditor({ value, save, close }: {
  value: Assignments; save: (map: Assignments) => void; close: () => void
}) {
  const { members, issues, directory } = useApp()
  const { departmentSource } = useTransfers(true, true)
  const [draft, change] = useState(value)
  const [search, type] = useState('')
  const owners = new Set([...members.map((m) => m.id), ...issues.flatMap(ownerIds)])
  const names = new Map(directory.map(m => [m.id, m.name]))
  const choices = departmentOptions(departmentSource,
    [...issues.map(i => i.department || i.transferDepartment || ''), ...Object.values(value)].filter(Boolean))
  const term = search.trim().toLowerCase()
  const visible = [...owners].map(id => ({ id, name: names.get(id) ?? '前成员 #' + id }))
    .filter(({ id, name }) => (name + ' ' + (draft[id] ?? '')).toLowerCase().includes(term))
  return <Modal title="部门设置" close={close} footer={<>
    <button className="btn" onClick={close}>取消</button>
    <button className="btn primary" onClick={() => save(assignments(draft))}>保存设置</button>
  </>}>
    <div className="re-assign">
      <p>优先使用缺陷的处理部门，未填写时按当前负责人归类。设置仅保存在本机，限当前账号和项目使用，不修改缺陷。</p>
      <input type="search" aria-label="搜索成员或部门" placeholder="搜索成员或部门" value={search}
        onChange={(e) => type(e.target.value)} />
      {visible.map(({ id, name }) => <div key={id} className="re-member">
        <Person id={id} source="directory" />
        <DepartmentInput label={name + '的部门'}
          compact placeholder="未设置部门" maxLength={64} value={draft[id] ?? ''} {...choices}
          onChange={name => change({ ...draft, [id]: name })} />
      </div>)}
      {!visible.length && <div className="empty">没有匹配的成员</div>}
    </div>
  </Modal>
}

export function periodText({ days, from, to }: Criteria) {
  if (from && to) return from + ' 至 ' + to
  return days ? '近 ' + days + ' 天' : '全部时间'
}

function Period({ value, apply }: { value: Criteria; apply: (next: Criteria) => void }) {
  const [start, setStart] = useState(value.from ?? '')
  const [end, setEnd] = useState(value.to ?? '')
  return <>
    <div className="menu-label">缺陷创建时间</div>
    {[0, 7, 30, 90].map((days) => <MenuItem key={days} selected={!value.from && (value.days ?? 0) === days}
      onClick={() => apply({ days, from: undefined, to: undefined })}>{periodText({ days })}</MenuItem>)}
    <hr />
    <form className="re-dates" onSubmit={(e) => { e.preventDefault(); apply({ from: start, to: end, days: undefined }) }}>
      <label>从<input required type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} /></label>
      <label>至<input required type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} /></label>
      <button className="btn primary">应用日期</button>
    </form>
  </>
}

export function Filters({ value, update, names, target, setTarget, edit, finish }: {
  value: Criteria; update: (next: Criteria) => void; names: string[]; target: number
  setTarget: (v: number) => void; edit: () => void; finish: string
}) {
  const { project } = useApp()
  const priorities = prioritiesFor(project.defectProfile)
  const { department, priority } = value
  const settings = <>
    <div className="grow" />
    <Popup name="响应目标" className="btn" align="right"
      trigger={<><Target size={15} />响应目标 {duration(target)}<ChevronDown size={14} /></>}>
      {(close) => [0.25, 0.5, 1, 2, 4, 8, 12, 24, 48].map((n) => <MenuItem key={n}
        selected={n * hour === target} onClick={() => { setTarget(n * hour); close() }}>{duration(n * hour)}</MenuItem>)}
    </Popup>
    <button className="btn" onClick={edit}><Network size={15} />部门设置</button>
    <Popup name="统计口径" tip="统计口径" className="icon-btn" align="right" wide={350} trigger={<CircleHelp size={17} />}>
      {() => <div className="re-help">
        <h3>统计口径</h3>
        <p><b>范围：</b>按创建时间筛选当前项目，排除已合并的重复项。优先按处理部门归类，其次按本机设置的负责人所属部门。</p>
        <p><b>首次响应：</b>从创建到首次离开待处理或新提交的自然时长，含直接修复、拒绝或挂起。重开不重算。缺失流转记录不估算。</p>
        <p><b>响应达标率：</b>在目标时长内响应的数量 ÷（已响应数 + 超时未响应数）。尚在限时内的待响应缺陷不参与考核。</p>
        <p><b>P90 响应：</b>至少 90% 的已响应缺陷在此时长内得到响应。</p>
        <p><b>平均{finish}时长：</b>仅计算当前已{finish}且有记录的缺陷，从创建到最后一次{finish}。</p>
      </div>}
    </Popup>
  </>
  return <SearchForm className="re-filters" label="响应统计筛选" resetLabel="清除统计筛选" onReset={() => update({})} extra={settings}>
    <Popup name="缺陷创建时间" className="btn" wide={230}
      trigger={<><CalendarDays size={15} /><span className="truncate">{periodText(value)}</span><ChevronDown size={14} /></>}>
      {(close) => <Period value={value} apply={(patch) => { update({ ...value, ...patch }); close() }} />}
    </Popup>
    <DepartmentPicker<string | undefined> label="处理部门" compact value={department}
      onChange={department => update({ ...value, department })}
      options={[{ value: undefined, name: '全部部门', kind: 'all' },
        ...names.map(name => ({ value: name, name: departmentName(name), kind: name ? undefined : 'unassigned' as const }))]} />
    <Popup name="筛选优先级" className="btn"
      trigger={<>{priority === undefined ? '全部优先级' : 'P' + priority + ' ' + priorities[priority]}<ChevronDown size={14} /></>}>
      {(close) => ['全部优先级', ...priorities.map((name, i) => 'P' + i + ' ' + name)].map((name, i) =>
        <MenuItem key={name} selected={priority === (i ? i - 1 : undefined)}
          onClick={() => { update({ ...value, priority: i ? i - 1 : undefined }); close() }}>{name}</MenuItem>)}
    </Popup>
  </SearchForm>
}
