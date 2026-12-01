export function formatDocumentTime(value, currentYear = new Date().getFullYear()) {
  if (typeof value !== 'string') return null
  const parts = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(value)
  if (!parts) return null
  const [, year, month, day, hour, minute, second] = parts
  const dateTime = `${year}-${month}-${day}T${hour}:${minute}:${second}`
  // Validate the calendar fields without converting the server's local time.
  const calendar = new Date(`${dateTime}Z`)
  if (year === '0000' || Number.isNaN(calendar.getTime()) || calendar.toISOString().slice(0, 19) !== dateTime) return null
  return {
    dateTime,
    label: `${Number(year) === currentYear ? '' : `${year}年`}${Number(month)}月${Number(day)}日 ${hour}:${minute}`,
    detail: `${year}年${Number(month)}月${Number(day)}日 ${hour}:${minute}:${second}`,
  }
}
