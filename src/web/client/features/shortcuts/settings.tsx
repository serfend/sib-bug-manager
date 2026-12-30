import { useEffect, useState } from 'react'
import { ArrowLeft, Check, Keyboard, RotateCcw, Search, X } from 'lucide-react'
import { globalCaptureKey, validShortcut } from '../../../../shared/shortcut.mjs'
import { IconButton, Modal } from '../../ui/controls'
import { useApp } from '../../core/workspace'
import { capture, chord, type ShortcutPreferences } from './shortcuts'
import './settings.css'

const groups = ['常用操作', '个人工作区', '项目导航', '业务与系统']

export function ShortcutSettings({ preferences, openSection }: {
  preferences: ShortcutPreferences; openSection: (key: 'settings') => void
}) {
  const { keys, actions, recording, record, bind, reset, options, native, conflict } = preferences
  const { toast } = useApp()
  const [filter, search] = useState('')
  const [error, report] = useState('')
  const [confirm, setConfirm] = useState(false)
  const query = filter.trim().toLowerCase().replaceAll(' ', '')
  const matches = actions.filter(({ key, label }) =>
    (label + (keys[key] || '未设置')).toLowerCase().replaceAll(' ', '').includes(query))
  useEffect(() => () => record(''), [record])
  useEffect(() => {
    if (recording && !actions.some(action => action.key === recording)) record('')
  }, [actions, recording, record])
  function assign(event: KeyboardEvent) {
    if (event.key === 'Tab') return
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat || event.isComposing || ['Control', 'Alt', 'Meta', 'Shift'].includes(event.key)) return
    if (event.key === 'Escape') return record('')
    if (['Delete', 'Backspace'].includes(event.key)) return bind(recording, '')
    const binding = chord(event)
    if (!validShortcut(binding)) return report('组合键无效或已被系统保留')
    const taken = Object.keys(keys).find(name => name !== recording && keys[name] === binding)
    if (taken) {
      const other = actions.find(item => item.key === taken)
      return report('已用于「' + (other?.label ?? '其他页面') + '」')
    }
    bind(recording, binding)
  }
  return <div className="shortcut-settings">
    <div className="shortcut-heading">
      <IconButton name="返回配置" icon={ArrowLeft} onClick={() => openSection('settings')} />
      <h2>快捷键</h2>
      <label><Search size={15} /><input type="search" aria-label="搜索快捷键" placeholder="搜索操作或快捷键"
        value={filter} onChange={e => search(e.target.value)} /></label>
      <button className="btn" onClick={() => setConfirm(true)}><RotateCcw size={15} />恢复默认</button>
    </div>
    {native && <div className="shortcut-native">
      <label><input type="checkbox" checked={preferences.global}
        onChange={e => options({ global: e.target.checked })} />全局截图快捷键</label>
      <label><input type="checkbox" checked={preferences.hideWindow}
        onChange={e => options({ hideWindow: e.target.checked })} />截图时隐藏主窗口</label>
      {preferences.global && keys[capture] && (conflict || !globalCaptureKey(keys[capture])) &&
        <span role="alert">{conflict ? '全局快捷键被占用' : '当前组合不支持全局截图'}，仅在应用内生效</span>}
    </div>}
    <div className="shortcut-groups">
      {groups.map(group => {
        const items = matches.filter(item => item.group === group)
        return items.length > 0 && <section key={group} aria-label={group}>
          <h3>{group}<small>{items.filter(item => keys[item.key]).length} / {items.length}</small></h3>
          {items.map(({ key, icon: Icon, label }) => {
            const editing = recording === key
            const value = keys[key]
            return <div key={key} className="shortcut-row">
              <Icon size={17} /><span className="grow">{label}</span>
              <button className="shortcut-binding" aria-label={'设置' + label + '快捷键'} aria-pressed={editing}
                aria-description={editing ? error || '正在录入' : value || '未设置'}
                onClick={e => { e.currentTarget.focus(); report(''); record(editing ? '' : key) }}
                onBlur={() => { if (editing) record('') }}
                onKeyDown={e => { if (editing) assign(e.nativeEvent) }}>
                {editing ? <><Keyboard size={16} />请按下快捷键</> : value ?
                  value.split('+').map(part => <kbd key={part}>{part}</kbd>) : '未设置'}
              </button>
              {value ? <IconButton name={'清除' + label + '快捷键'} icon={X} onClick={() => bind(key, '')} /> : <i />}
              {editing && error && <small role="alert">{error}</small>}
            </div>
          })}
        </section>
      })}
    </div>
    {!matches.length && <div className="empty" role="status">没有匹配的快捷键</div>}
    {confirm && <Modal small title="恢复默认快捷键" close={() => setConfirm(false)} footer={<>
      <button className="btn" onClick={() => setConfirm(false)}>取消</button>
      <button className="btn primary" onClick={() => {
        reset()
        setConfirm(false)
        toast('已恢复默认快捷键')
      }}><Check size={16} />确认恢复</button>
    </>}>恢复后，本机当前账号的自定义快捷键设置将被清除。</Modal>}
  </div>
}
