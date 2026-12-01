import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from 'antd'
import { Link } from 'react-router-dom'
import { compactSnippetParts, snippetParts } from '../search/snippet'

const COMPACT_EXCERPT_WIDTH = 420

export default function SearchExcerpt({ snippet, title, documentId, descriptionId, passageHref }) {
  const content = useRef(null)
  const contentId = useId()
  const [expanded, setExpanded] = useState(false)
  const [compact, setCompact] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const parts = useMemo(() => snippetParts(snippet), [snippet])
  const abbreviated = useMemo(() => compactSnippetParts(parts), [parts])
  const canAbbreviate = abbreviated !== parts
  const visibleParts = compact && !expanded ? abbreviated : parts
  const canToggle = expanded || overflows
  const hasPassage = passageHref && parts.some(part => part.highlighted)

  useEffect(() => { setExpanded(false) }, [snippet])
  useLayoutEffect(() => {
    const element = content.current
    if (!element) return undefined
    const measure = () => {
      const shouldCompact = canAbbreviate && element.clientWidth > 0 && element.clientWidth < COMPACT_EXCERPT_WIDTH
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
      setCompact(shouldCompact)
      setOverflows(shouldCompact || (Number.isFinite(lineHeight) && element.scrollHeight > lineHeight * 3 + 1))
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    if (observer) observer.observe(element)
    else window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      if (!observer) window.removeEventListener('resize', measure)
    }
  }, [canAbbreviate, visibleParts, expanded])

  return <div className="search-excerpt">
    <div ref={content} id={contentId} className={'search-result-snippet' + (expanded ? '' : ' is-collapsed')}>
      {visibleParts.map((part, index) => part.highlighted ? <strong key={index}>{part.text}</strong> : part.text)}
    </div>
    {(hasPassage || canToggle) && <div className="search-excerpt-actions">
      {hasPassage && <Link className="search-passage-link" to={passageHref} data-document-passage-id={documentId}
        aria-label={'在正文中定位：' + title} aria-describedby={descriptionId}>在正文中定位</Link>}
      {canToggle && <Button type="text" size="small" className="search-excerpt-toggle"
        aria-expanded={expanded} aria-controls={contentId} aria-describedby={descriptionId}
        aria-label={`${expanded ? '收起' : '展开'}“${title}”的正文摘要`}
        onClick={() => setExpanded(value => !value)}>{expanded ? '收起摘要' : '展开摘要'}</Button>}
    </div>}
  </div>
}
