import { useId } from 'react'
import { Radio } from 'antd'

export default function WorkspaceSegments({ label, options, value, disabled, onChange, className = '' }) {
  const name = useId()
  const selected = options.findIndex(option => option.value === value)
  return <Radio.Group aria-label={label} role="radiogroup" name={name} className={`cp-segments ${className}`}
    style={{ '--cp-segment-count': options.length, '--cp-segment-index': selected }}
    optionType="button" options={options} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} />
}
