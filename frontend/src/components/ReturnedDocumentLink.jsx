import { ArrowRightOutlined } from '@ant-design/icons'
import { Link } from 'react-router-dom'
import { documentHref } from '../navigation/documents'
import DocumentListTitle from './DocumentListTitle'

export default function ReturnedDocumentLink({ linkRef, docId, title, label, sourcePath, state }) {
  return <Link className="returned-document-link" ref={linkRef} data-document-id={docId}
    state={state} to={documentHref(docId, sourcePath)}>
    <span className="returned-document-copy">
      <span>{label} #{docId}</span>
      <DocumentListTitle title={title} />
    </span>
    <ArrowRightOutlined aria-hidden="true" />
  </Link>
}
