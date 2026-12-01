import { formatDocumentTime } from './documentTime'

export default function DocumentUpdatedAt({ value }) {
  const time = formatDocumentTime(value)
  return time
    ? <time className="document-updated-at" dateTime={time.dateTime} title={`更新于 ${time.detail}`}>{time.label}</time>
    : <span>更新时间未知</span>
}
