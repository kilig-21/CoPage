import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button } from 'antd'
import { Link } from 'react-router-dom'
import { snippetParts } from '../search/snippet'

export default function SearchExcerpt({ snippet, title, documentId, passageHref }) {
  const content = useRef(null)
  const contentId = useId()
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const parts = snippetParts(snippet)
  const hasPassage = passageHref && parts.some(part => part.highlighted)

  useEffect(() => { setExpanded(false) }, [snippet])
  useLayoutEffect(() => {
    const element = content.current
    if (!element) return undefined
    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
      setOverflows(Number.isFinite(lineHeight) && element.scrollHeight > lineHeight * 3 + 1)
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    if (observer) observer.observe(element)
    else window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      if (!observer) window.removeEventListener('resize', measure)
    }
  }, [snippet])

  return <div className="search-excerpt">
    <div ref={content} id={contentId} className={'search-result-snippet' + (expanded ? '' : ' is-collapsed')}>
      {parts.map((part, index) => part.highlighted ? <strong key={index}>{part.text}</strong> : part.text)}
    </div>
    {(hasPassage || overflows) && <div className="search-excerpt-actions">
      {hasPassage && <Link className="search-passage-link" to={passageHref} data-document-passage-id={documentId}
        aria-label={'在正文中定位：' + title}>在正文中定位</Link>}
      {overflows && <Button type="text" size="small" className="search-excerpt-toggle"
        aria-expanded={expanded} aria-controls={contentId} aria-label={`${expanded ? '收起' : '展开'}“${title}”的正文摘要`}
        onClick={() => setExpanded(value => !value)}>{expanded ? '收起摘要' : '展开摘要'}</Button>}
    </div>}
  </div>
}
