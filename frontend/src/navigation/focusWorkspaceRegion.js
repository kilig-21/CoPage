export function focusWorkspaceRegion(region, scrollAnchor = region) {
  if (!region || !scrollAnchor) return
  const header = document.querySelector('.workspace-header')
  const top = window.scrollY + scrollAnchor.getBoundingClientRect().top - (header?.getBoundingClientRect().height ?? 0) - 16
  region.focus({ preventScroll: true })
  window.scrollTo({ top: Math.max(0, top), behavior: 'instant' })
}

// 尽量把条目和操作一起带入视口。条目过高时，优先保证按钮不被页头挡住。
export function focusWorkspaceListAction(button) {
  const row = button.closest('.ant-list-item') ?? button
  const { top, bottom } = row.getBoundingClientRect()
  const header = document.querySelector('.workspace-header')?.getBoundingClientRect().bottom ?? 0
  if (top < header + 4 || bottom > window.innerHeight - 4) {
    focusWorkspaceRegion(button, bottom - top > window.innerHeight - header - 24 ? button : row)
  } else button.focus({ preventScroll: true })
}
