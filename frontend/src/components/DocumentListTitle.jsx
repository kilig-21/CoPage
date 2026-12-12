import { useLayoutEffect, useRef, useState } from 'react'

export default function DocumentListTitle({ title }) {
  const full = useRef(null)
  const [clipped, setClipped] = useState(false)

  useLayoutEffect(() => {
    const element = full.current
    const measure = () => setClipped(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    if (observer) observer.observe(element)
    else window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      if (!observer) window.removeEventListener('resize', measure)
    }
  }, [title])

  return <span className="cp-list-title" title={clipped ? title : undefined}>
    <span ref={full} className={clipped ? 'cp-list-title-full is-clipped' : 'cp-list-title-full'}>{title}</span>
    {clipped && <span className="cp-list-title-ending" aria-hidden="true" data-title={title} />}
  </span>
}
