import type { ReactNode } from 'react'
import { Box, ChevronDown, FolderKanban, ListTree, LockKeyhole, Tags } from 'lucide-react'
import { canChange, canManageProductModels } from '../../../shared/permissions.mjs'
import { useBrowse } from '../core/journey'
import { businessSettings } from '../core/navigation'
import { useApp } from '../core/workspace'
import { ProductModelManagement, modelManagement } from '../features/issues/product-model-management'
import { TagManagement, tagManagement } from '../features/issues/tag-management'
import { FaultManagement } from '../features/issues/fault-management'
import { Popup, SelectionGroup } from '../ui/controls'
import './business-management.css'

const catalogs = [
  { id: 'tags', name: tagManagement, icon: Tags, panel: TagManagement },
  { id: 'models', name: modelManagement, icon: Box, panel: ProductModelManagement, allowed: canManageProductModels },
  { id: 'faults', name: '故障分类管理', icon: ListTree, panel: FaultManagement },
]

export function BusinessManagement({ children }: { children: (close: () => void) => ReactNode }) {
  const { user, project } = useApp()
  const [catalog, select] = useBrowse('catalog', 'tags')
  const tabs = catalogs.filter(({ allowed }) => !allowed || allowed(user))
  const active = tabs.find(({ id }) => id === catalog) ?? tabs[0]
  return <section className="business-management">
    <div className="heading">
      <h1>{businessSettings}</h1>
      <Popup name="切换管理项目" className="management-project" wide={276} tip={project.name}
        trigger={<><FolderKanban size={16} /><span className="truncate">{project.name}</span><ChevronDown size={14} /></>}>
        {children}
      </Popup>
      {!canChange(user, 'tag') && <span className="management-readonly"><LockKeyhole size={13} />只读</span>}
    </div>
    <SelectionGroup role="tablist" className="tabs management-tabs" aria-label={businessSettings}>
      {tabs.map(({ id, name, icon: Icon }) => <button key={id} role="tab" id={'catalog-' + id}
        aria-selected={active.id === id} aria-controls={'panel-' + id} tabIndex={active.id === id ? 0 : -1}
        className={active.id === id ? 'active' : ''} onClick={() => select(id)}>
        <Icon size={16} />{name}
      </button>)}
    </SelectionGroup>
    {tabs.map(({ id, panel: Panel }) => <div key={id} role="tabpanel" id={'panel-' + id} aria-labelledby={'catalog-' + id}
      hidden={active.id !== id}>
      {active.id === id && <Panel key={project.id} />}
    </div>)}
  </section>
}
