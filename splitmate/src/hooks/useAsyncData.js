import { useCallback, useEffect, useState } from 'react'

function sameDeps(a, b) {
  return a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
}

// Runs an async loader and exposes { data, loading, error, reload }.
// Re-runs whenever `deps` change or reload() is called. When `deps` change,
// the old data is dropped straight away (back to loading) so a page never shows
// the previous group's or user's data; reload() keeps the current data on
// screen until the fresh data arrives.
export function useAsyncData(loader, deps) {
  const [state, setState] = useState({ data: null, loading: true, error: null })
  const [version, setVersion] = useState(0)
  const [prevDeps, setPrevDeps] = useState(deps)

  // Reset during render (not in the effect) so the stale data is never painted.
  if (!sameDeps(prevDeps, deps)) {
    setPrevDeps(deps)
    setState({ data: null, loading: true, error: null })
  }

  useEffect(() => {
    let cancelled = false
    loader()
      .then((data) => !cancelled && setState({ data, loading: false, error: null }))
      .catch((error) => !cancelled && setState({ data: null, loading: false, error }))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  return { ...state, reload }
}
