import { useEffect } from 'react'

export const APP_NAME = 'Splitmate'

// Sets the browser tab title to "<page> | Splitmate", or just "Splitmate" when
// page is empty (e.g. while a group's name is still loading). Pass full: true
// to use the title exactly as given.
export function useDocumentTitle(page, { full = false } = {}) {
  const title = full ? page : page ? `${page} | ${APP_NAME}` : APP_NAME
  useEffect(() => {
    document.title = title
  }, [title])
}
