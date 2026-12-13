import { Input } from 'antd'

export default function TemplateDocumentTitle({ formId, inputRef, label, title, onChange, onCreate, busy, uncertain }) {
  return <form id={formId} className="template-document-title" onSubmit={event => {
    event.preventDefault()
    if (!busy && title.trim()) onCreate()
  }}>
    <Input ref={inputRef} aria-label={label} maxLength={200} value={title} readOnly={busy} disabled={uncertain}
      onKeyDown={event => {
        if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.repeat)) event.preventDefault()
      }}
      onChange={event => onChange(event.target.value)} />
  </form>
}
