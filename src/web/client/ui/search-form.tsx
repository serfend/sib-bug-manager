import { useState, type ComponentProps, type ReactNode } from 'react'
import { RefreshCw, RotateCcw, Search } from 'lucide-react'
import { useApp } from '../core/workspace'
import './search-form.css'

type SearchFormProps = Omit<ComponentProps<'div'>, 'onReset'> & {
  label: string
  onReset: () => void
  onRefresh?: () => void | Promise<void>
  loading?: boolean
  disabled?: boolean
  resetLabel?: string
  refreshLabel?: string
  extra?: ReactNode
}

// Live filters may contain their own forms (e.g. a custom date range).
// A search landmark avoids implicit submission when typing in a field.
export function SearchForm({
  label, className = '', children, extra, onReset, onRefresh, loading, disabled,
  resetLabel = '重置', refreshLabel = '刷新', ...props
}: SearchFormProps) {
  const app = useApp()
  const [pending, setPending] = useState(false)
  const busy = pending || !!loading
  async function refresh() {
    setPending(true)
    try {
      await (onRefresh ?? app.refresh)()
    } finally {
      setPending(false)
    }
  }
  return <div role="search" aria-label={label} className={'search-form ' + className} {...props}>
    {children}
    <div className="search-form-actions">
      <button type="button" className="btn" aria-label={resetLabel} title="重置筛选" disabled={disabled} onClick={onReset}>
        <RotateCcw size={15} /><span>重置</span>
      </button>
      <button type="button" className="btn" aria-label={refreshLabel} title="刷新" aria-busy={busy}
        disabled={disabled || busy} onClick={refresh}>
        <RefreshCw size={15} /><span>刷新</span>
      </button>
    </div>
    {extra}
  </div>
}

export function SearchInput({ className, value, onChange, ...props }: Omit<ComponentProps<'input'>, 'onChange'> & {
  value: string; onChange: (value: string) => void
}) {
  return <label className={className}>
    <Search size={16} />
    <input type="search" value={value} onChange={e => onChange(e.target.value)} {...props} />
  </label>
}
