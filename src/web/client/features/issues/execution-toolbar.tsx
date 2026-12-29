import { useState } from 'react'
import { ArrowDown, ArrowUp, Columns3, List, Lock, LockOpen, Table2 } from 'lucide-react'
import { IconButton, Modal } from '../../ui/controls'
import {
  executionKeys, executionLabels, initialLayout, pinLimit, type ExecutionKey, type ExecutionLayout,
} from './execution-columns.mjs'
import './execution-table.css'

type ExecutionView = { table: boolean; sort: ExecutionKey | ''; asc: boolean; layout: ExecutionLayout }
export type ExecutionDisplay = { view: ExecutionView; update: (patch: Partial<ExecutionView>) => void }
export const initialExecutionView: ExecutionView = { table: false, sort: '', asc: true, layout: initialLayout }

function ExecutionSettings({ layout, apply, close }: {
  layout: ExecutionLayout; apply: (layout: ExecutionLayout) => void; close: () => void
}) {
  const [order, arrange] = useState(layout.order)
  const [pinned, pin] = useState(layout.pinned)
  const [search, find] = useState('')
  const regular = order.filter((key) => !pinned.includes(key))
  function toggle(key: ExecutionKey) {
    pin(pinned.filter((k) => k !== key))
    arrange(order.includes(key) ? order.filter((k) => k !== key) : [...order, key])
  }
  function move(key: ExecutionKey, by: number) {
    const frozen = pinned.includes(key)
    const group = frozen ? pinned : regular
    const other = group[group.indexOf(key) + by]
    if (!other) return
    const next = (frozen ? pinned : order).map((k) => k === key ? other : k === other ? key : k)
    if (frozen) pin(next)
    else arrange(next)
  }
  return <Modal title="用例列设置" close={close} footer={<>
    <button className="link" onClick={() => {
      arrange(initialLayout.order)
      pin(initialLayout.pinned)
    }}>恢复默认</button>
    <div className="grow" />
    <button className="btn" onClick={close}>取消</button>
    <button className="btn primary" onClick={() => { apply({ order, pinned }); close() }}>确定</button>
  </>}>
    <div className="column-dialog">
      <div>
        <input placeholder="搜索用例列" aria-label="搜索用例列" value={search} onChange={(e) => find(e.target.value)} />
        {executionKeys.filter((key) => executionLabels[key].includes(search.trim())).map((key) =>
          <label key={key}><input type="checkbox" disabled={key === 'title'} checked={order.includes(key)}
            onChange={() => toggle(key)} />{executionLabels[key]}</label>)}
      </div>
      <div>
        <strong>已选择 {order.length} · 冻结 {pinned.length} / {pinLimit}</strong>
        {[...pinned, ...regular].map((key) => {
          const frozen = pinned.includes(key)
          const group = frozen ? pinned : regular
          const label = executionLabels[key]
          return <div key={key} className={frozen ? 'locked' : ''}>
            <span className="grow">{label}</span>
            <IconButton icon={ArrowUp} name={'上移' + label} disabled={group[0] === key} onClick={() => move(key, -1)} />
            <IconButton icon={ArrowDown} name={'下移' + label} disabled={group.at(-1) === key} onClick={() => move(key, 1)} />
            <IconButton icon={frozen ? Lock : LockOpen} name={(frozen ? '取消冻结' : '冻结') + label}
              disabled={!frozen && pinned.length >= pinLimit}
              onClick={() => pin(frozen ? pinned.filter((k) => k !== key) : [...pinned, key])} />
          </div>
        })}
      </div>
    </div>
  </Modal>
}

export function ExecutionToolbar({ view, update, includeChildren, changeChildren }: ExecutionDisplay & {
  includeChildren: boolean; changeChildren: (value: boolean) => void
}) {
  const [settings, configure] = useState(false)
  return <div className="execution-toolbar">
    <label><input type="checkbox" checked={includeChildren}
      onChange={(e) => changeChildren(e.target.checked)} />包含子模块</label>
    <div>
      <select aria-label="用例排序字段" value={view.sort}
        onChange={(e) => update({ sort: e.target.value as ExecutionView['sort'], asc: true })}>
        <option value="">原始顺序</option>
        {executionKeys.map((key) => <option key={key} value={key}>{executionLabels[key]}</option>)}
      </select>
      <IconButton icon={view.asc ? ArrowUp : ArrowDown} disabled={!view.sort}
        name={view.asc ? '切换用例降序' : '切换用例升序'} onClick={() => update({ asc: !view.asc })} />
    </div>
    <div className="execution-modes" role="group" aria-label="执行视图">
      <button aria-label="用例列表" aria-pressed={!view.table} onClick={() => update({ table: false })}>
        <List size={15} />列表
      </button>
      <button aria-label="数据表" aria-pressed={view.table} onClick={() => update({ table: true })}>
        <Table2 size={15} />数据表
      </button>
      {view.table && <IconButton icon={Columns3} name="用例列设置" onClick={() => configure(true)} />}
    </div>
    {settings && <ExecutionSettings layout={view.layout} apply={(layout) => update({ layout })} close={() => configure(false)} />}
  </div>
}
