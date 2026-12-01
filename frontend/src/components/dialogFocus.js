import { useLayoutEffect } from 'react'

export const EDITOR_TOOLS_POPUP = 'editor-tools-popup'

export function focusDialogControl(control) {
  if (!control) return
  const active = document.activeElement
  if (control.closest('[role="dialog"]')?.contains(active) &&
      active.matches('a[href], button, input, select, textarea, [contenteditable]')) return
  control.focus({ preventScroll: true })
}

export function useDialogEscapeFallback(onClose, canClose, triggerRef, handoffSelector) {
  useLayoutEffect(() => {
    const capture = Boolean(handoffSelector)
    function closeDuringFocusHandoff(event) {
      const active = document.activeElement
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented ||
          event.target !== active || canClose?.() === false) return
      // Focus can linger on a closing menu before the dialog takes it.
      const inClosingMenu = handoffSelector && active?.closest(handoffSelector)
      if (active !== document.body && active !== triggerRef?.current && !inClosingMenu) return
      event.preventDefault()
      if (capture) event.stopPropagation()
      onClose()
    }

    window.addEventListener('keydown', closeDuringFocusHandoff, capture)
    return () => window.removeEventListener('keydown', closeDuringFocusHandoff, capture)
  }, [onClose, canClose, triggerRef, handoffSelector])
}

export function useEditorToolDialogEscape(onClose, triggerRef, canClose) {
  useDialogEscapeFallback(onClose, () => Boolean(triggerRef) && canClose?.() !== false,
    triggerRef, triggerRef ? '.' + EDITOR_TOOLS_POPUP : undefined)
}
