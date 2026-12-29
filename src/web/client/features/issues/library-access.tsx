import { BookOpen, ShieldCheck } from 'lucide-react'
import type { LibraryScope } from './library-scope'
import './library-access.css'

const levels = { inherit: '继承项目', none: '无库权限', read: '仅可读', maintain: '可维护' }
export function LibrarySwitcher({ scopes, selected, choose }: {
  scopes: LibraryScope[]; selected: LibraryScope; choose: (id: number) => void
}) {
  return <div className="library-switcher">
    <BookOpen size={16} aria-hidden />
    {scopes.length > 1 ? <select aria-label="切换用例库" value={selected.id} onChange={(e) => choose(+e.target.value)}>
      {scopes.map((scope) => <option key={scope.id} value={scope.id}>{scope.name}</option>)}
    </select> : <strong className="truncate" title={selected.name}>{selected.name}</strong>}
    <span>{levels[selected.access]}</span>
  </div>
}
