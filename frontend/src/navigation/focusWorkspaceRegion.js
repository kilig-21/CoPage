export function focusWorkspaceRegion(region, scrollAnchor = region) {
  if (!region || !scrollAnchor) return
  const header = document.querySelector('.workspace-header')
  const top = window.scrollY + scrollAnchor.getBoundingClientRect().top - (header?.getBoundingClientRect().height ?? 0) - 16
  region.focus({ preventScroll: true })
  window.scrollTo({ top: Math.max(0, top), behavior: 'instant' })
}
