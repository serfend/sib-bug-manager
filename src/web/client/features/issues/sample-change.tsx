import { useId } from 'react'
import { ChevronDown } from 'lucide-react'
import type { SampleChange } from '../../../../shared/workspace-types'
import { sampleChangeValues, sampleContentLimit, verificationLabels } from '../../../../shared/sample-change.mjs'

export function sampleContentMissing(value?: SampleChange) {
  return value?.changed === true && !value.content.trim()
}

export function SampleChangeFields({
  value,
  disabled,
  onChange,
}: {
  value?: SampleChange
  disabled: boolean
  onChange: (next: SampleChange) => void
}) {
  const hint = useId()
  const verification = value?.verification
  const missing = sampleContentMissing(value)
  return (
    <fieldset className="form-grid sample-fields" aria-label="样品变更与验证" disabled={disabled}>
      <label className="field sample-select">
        样品是否变更
        <select
          value={value?.changed === undefined ? '' : String(value.changed)}
          onChange={(e) => {
            const choice = e.target.value
            onChange(
              choice === 'true'
                ? { changed: true, content: '', verification }
                : { changed: choice === 'false' ? false : undefined, verification },
            )
          }}
        >
          <option value="">未注明</option>
          <option value="true">是</option>
          <option value="false">否</option>
        </select>
        <ChevronDown size={14} aria-hidden="true" />
      </label>
      <label className="field sample-select">
        验证类型
        <select
          value={verification ?? ''}
          onChange={(e) => {
            const next = (e.target.value || undefined) as SampleChange['verification']
            onChange({ ...value, verification: next })
          }}
        >
          <option value="">未注明</option>
          {Object.entries(verificationLabels).map(([key, label]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
        <ChevronDown size={14} aria-hidden="true" />
      </label>
      {value?.changed && (
        <div className="field sample-content">
          <label>
            变更内容 <em aria-hidden="true">*</em>
            <textarea
              rows={3}
              required
              aria-invalid={missing}
              aria-describedby={hint}
              maxLength={sampleContentLimit}
              value={value.content}
              onChange={(e) => onChange({ ...value, content: e.target.value })}
            />
          </label>
          <small id={hint}>
            <span role="status">{missing && '请填写变更内容'}</span>
            {value.content.length} / {sampleContentLimit}
          </small>
        </div>
      )}
    </fieldset>
  )
}

export function SampleChangeDetails({ value }: { value?: SampleChange }) {
  const { changed, content, verification } = sampleChangeValues(value)
  return (
    <dl className="sample-details">
      <div><dt>样品是否变更</dt><dd>{changed}</dd></div>
      <div><dt>验证类型</dt><dd>{verification}</dd></div>
      {value?.changed && <div className="sample-content"><dt>变更内容</dt><dd>{content}</dd></div>}
    </dl>
  )
}

export function sampleChangeSummary(value?: SampleChange) {
  const { changed, content, verification } = sampleChangeValues(value)
  return '样品变更：' + changed + '；验证类型：' + verification +
    (value?.changed ? '\n变更内容：' + (content.trim() ? content : '未填写') : '')
}
