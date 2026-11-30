export function readDocumentHeadings(root) {
  return Array.from(root?.querySelectorAll('h1,h2,h3,h4,h5,h6') ?? [], element => ({
    element,
    label: element.textContent.trim(),
    level: Number(element.tagName.slice(1)),
  }))
}

export function uniqueSectionHeadings(headings) {
  const byLabel = new Map()
  for (const heading of headings) {
    const label = heading.label.normalize('NFC')
    if (label) byLabel.set(label, byLabel.has(label) ? null : heading)
  }
  return Array.from(byLabel.values()).filter(Boolean)
}

export function sectionFingerprintFromHash(hash) {
  return /^#section=([a-f0-9]{32})$/.exec(hash)?.[1] ?? ''
}

export async function sectionFingerprint(label) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(label.normalize('NFC')))
  return Array.from(new Uint8Array(digest, 0, 16), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function findSectionHeading(headings, fingerprint) {
  const candidates = uniqueSectionHeadings(headings)
  const fingerprints = await Promise.all(candidates.map(heading => sectionFingerprint(heading.label)))
  const matches = candidates.filter((_, index) => fingerprints[index] === fingerprint)
  return matches.length === 1 ? matches[0] : null
}
