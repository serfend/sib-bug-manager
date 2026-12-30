import { useRef, useState } from 'react'
import {
  ClipboardCheck, FilePenLine, FlaskConical, LayoutGrid, Link2, MessageSquareText, RotateCcw,
  SearchX, SlidersHorizontal, Workflow,
} from 'lucide-react'
import { permissionKeys, scopedPermission } from '../../../../shared/permissions.mjs'
import type { RolePermission, RolePermissions } from '../../../../shared/workspace-types'
import { IconButton } from '../../ui/controls'
import { SearchInput } from '../../ui/search-form'
import { groups } from './issue-permissions'
import { permissionLabels } from './role-picker'

const categories: { name: string; actions: RolePermission[]; icon: typeof LayoutGrid }[] = [
  { ...groups[0], icon: FilePenLine },
  { ...groups[1], icon: Workflow },
  { ...groups[2], icon: MessageSquareText },
  { ...groups[3], icon: ClipboardCheck },
  { name: '测试与沟通', actions: ['testPlan', 'testLibrary', 'baseline', 'chat'], icon: FlaskConical },
]
const all = '全部权限'
const custom = '仅看自定义'

export function PermissionPicker({ inherited, permissions, update }: {
  inherited?: RolePermissions; permissions: RolePermissions; update: (value: RolePermissions) => void
}) {
  const [category, choose] = useState(all)
  const [query, search] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const granted = { ...inherited, ...permissions }
  const enabled = (key: RolePermission) => !!granted[key] && granted[key] !== 'none'
  const overridden = (key: RolePermission) => permissions[key] !== undefined
  const total = permissionKeys.filter(enabled).length
  const overrides = permissionKeys.filter(overridden)
  const active = !inherited && category === custom ? all : category
  const term = query.trim().toLowerCase()
  const filters = [
    { name: all, icon: LayoutGrid, actions: permissionKeys },
    ...categories,
    ...(inherited ? [{ name: custom, icon: SlidersHorizontal, actions: overrides }] : []),
  ]
  const results = categories.flatMap(({ name, actions }) => {
    if (active !== all && active !== custom && active !== name) return []
    const visible = actions.filter((key) => (active !== custom || overridden(key)) &&
      (name.includes(term) || permissionLabels[key].some((text) => text.toLowerCase().includes(term))))
    return visible.length ? [{ name, visible }] : []
  })

  function filter(name: string, value: string) {
    choose(name)
    search(value)
    if (list.current) list.current.scrollTop = 0
  }
  function set(keys: RolePermission[], state: boolean | 'reported' | 'inherit' | 'all') {
    const next = { ...permissions }
    for (const key of keys) {
      if (state === 'inherit' || (!state && !inherited)) delete next[key]
      else if (state === true) {
        if (!enabled(key)) next[key] = inherited?.[key] ?? (scopedPermission(key) ? 'reported' : 'all')
      } else next[key] = state || 'none'
    }
    update(next)
  }

  return <>
    <div className="grant-toolbar">
      <strong>操作权限</strong>
      <span className="grant-progress" aria-hidden><i style={{ width: total / permissionKeys.length * 100 + '%' }} /></span>
      <span className="grant-total" aria-live="polite">已选 <b>{total}</b> / {permissionKeys.length}</span>
      <span className="grow" />
      <select className="grant-category" aria-label="权限分类" value={active} onChange={(e) => filter(e.target.value, query)}>
        {filters.map(({ name }) => <option key={name}>{name}</option>)}
      </select>
      <SearchInput className="permission-search" aria-label="搜索权限" placeholder="搜索权限"
        value={query} onChange={(value) => filter(active, value)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
      {inherited && <button type="button" className="link" disabled={!overrides.length}
        onClick={() => { update({}); if (active === custom) filter(all, '') }}>
        <RotateCcw size={14} />恢复全部继承
      </button>}
    </div>
    <div className="grant-picker">
      <div className="grant-categories" role="group" aria-label="权限分类">
        {filters.map(({ name, actions, icon: Icon }) => <button key={name} type="button" aria-label={name}
          className={name === custom ? 'grant-custom' : undefined} aria-pressed={name === active}
          onClick={() => filter(name, query)}>
          <Icon size={16} />{name}
          <small>{name === custom ? actions.length : actions.filter(enabled).length + ' / ' + actions.length}</small>
        </button>)}
      </div>
      <div className="grant-list" ref={list}>
        {results.map(({ name, visible }) => {
          const count = visible.filter(enabled).length
          return <div key={name} role="group" aria-label={name} className="grant-group">
            <div className="grant-heading">
              <label>
                <input type="checkbox" aria-label={'全选' + name} checked={count === visible.length}
                  ref={(el) => { if (el) el.indeterminate = count > 0 && count < visible.length }}
                  onChange={(e) => set(visible, e.target.checked)} />
                {name}
              </label>
              <small>{count} / {visible.length}</small>
              {inherited && <span>权限来源</span>}
            </div>
            {visible.map((key) => {
              const [label, help] = permissionLabels[key]
              const original = inherited?.[key] === 'reported' ? '仅本人创建' : inherited?.[key] === 'all' ? '允许' : '未授权'
              return <div key={key} className="grant-item">
                <label>
                  <input type="checkbox" aria-label={label} aria-description={help} checked={enabled(key)}
                    onChange={(e) => set([key], e.target.checked)} />
                  <span>{label}</span>
                  <small>{help}</small>
                </label>
                {scopedPermission(key) && enabled(key) && <select aria-label={label + '范围'}
                  value={granted[key]} onChange={(e) => set([key], e.target.value === 'all' ? 'all' : 'reported')}>
                  <option value="reported">仅本人创建</option>
                  <option value="all">全部缺陷</option>
                </select>}
                {inherited && <div className="grant-source">
                  {overridden(key) ? <>
                    <span><SlidersHorizontal size={13} />自定义</span>
                    <IconButton name={'恢复继承：' + label} title={'恢复继承：' + original}
                      icon={RotateCcw} onClick={() => set([key], 'inherit')} />
                  </> : <span><Link2 size={14} />继承</span>}
                </div>}
              </div>
            })}
          </div>
        })}
        {!results.length && <div className="grant-empty" role="status">
          <SearchX size={24} />
          {active === custom && !overrides.length ? '暂无自定义权限' : '未找到匹配的权限'}
          <button type="button" className="link" onClick={() => filter(all, '')}>查看全部权限</button>
        </div>}
      </div>
    </div>
  </>
}
