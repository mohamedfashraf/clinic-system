import { docNo } from '../format'

/** An invoice or receipt number in a list: a quiet tag, so the eye goes to the name first. */
export function DocNo({ n }: { n: string | number | null | undefined }): JSX.Element {
  return <span className="doc-no">{docNo(n)}</span>
}
