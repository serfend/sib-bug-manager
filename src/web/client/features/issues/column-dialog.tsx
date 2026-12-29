import { useState } from 'react'
import { ArrowDown, ArrowUp, Lock, LockOpen } from 'lucide-react'
import { IconButton, Modal } from '../../ui/controls'
import { columnLabels, planPinned } from './columns.mjs'
import type { SortKey, ViewModel } from './view-controls'

export function ColumnDialog({ model, close }: { model: ViewModel; close: () => void }) {
  const { sortKeys, extraKeys, planHidden } = model.columns
  const [hidden, hide] = useState(model.view.hidden)
  const [order, arrange] = useState(model.view.order ?? sortKeys)
  const [pinned, pin] = useState(model.view.pinned ?? [])
  const [search, find] = useState('')
  const visible = order.filter((k) => !hidden.includes(k) && !pinned.includes(k))
  function toggle(key: SortKey) {
    pin(pinned.filter((k) => k !== key))
    hide(hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key])
  }
  function move(key: SortKey, by: number) {
    const locked = pinned.includes(key)
    const group = locked ? pinned : visible
    const other = group[group.indexOf(key) + by]
    const next = (locked ? pinned : order).map((k) => k === other ? key : k === key ? other : k)
    if (locked) pin(next)
    else arrange(next)
  }
  return (
    <Modal title="字段设置" close={close} footer={<>
      <button className="link" onClick={() => {
        arrange(sortKeys)
        pin(model.view.planId ? planPinned : [])
        hide(model.view.planId ? planHidden : extraKeys)
      }}>恢复默认</button>
      <div className="grow" />
      <button className="btn" onClick={close}>取消</button>
      <button className="btn primary" onClick={() => { model.patch({ hidden, order, pinned }); close() }}>确定</button>
    </>}>
      <div className="column-dialog">
        <div>
          <input placeholder="搜索字段" value={search} onChange={(e) => find(e.target.value)} />
          {sortKeys.filter((k) => columnLabels[k].includes(search.trim())).map((key) => (
            <label key={key}><input type="checkbox" disabled={key === 'title'} checked={!hidden.includes(key)}
              onChange={() => toggle(key)} />{columnLabels[key]}</label>
          ))}
        </div>
        <div>
          <strong>已选择 {sortKeys.length - hidden.length} · 锁定 {pinned.length} / 3</strong>
          {[...pinned, ...visible].map((key) => {
            const locked = pinned.includes(key)
            const group = locked ? pinned : visible
            const name = columnLabels[key]
            return <div key={key} className={locked ? 'locked' : ''}>
              <span className="grow">{name}</span>
              <IconButton icon={ArrowUp} name={'上移' + name} disabled={group[0] === key} onClick={() => move(key, -1)} />
              <IconButton icon={ArrowDown} name={'下移' + name} disabled={group.at(-1) === key} onClick={() => move(key, 1)} />
              <IconButton icon={locked ? Lock : LockOpen} name={(locked ? '解锁' : '锁定') + name}
                disabled={!locked && pinned.length >= 3}
                onClick={() => pin(locked ? pinned.filter((k) => k !== key) : [...pinned, key])} />
            </div>
          })}
        </div>
      </div>
    </Modal>
  )
}
