import { useCallback, useEffect, useRef, useState } from 'react'

export function useJobPause() {
  const [paused, setPaused] = useState(false)
  const gate = useRef<{ promise: Promise<void>; release: () => void } | null>(null)

  const release = useCallback(() => {
    gate.current?.release()
    gate.current = null
  }, [])
  useEffect(() => release, [release])

  const resume = useCallback(() => {
    release()
    setPaused(false)
  }, [release])

  const togglePause = useCallback(() => {
    if (gate.current) {
      resume()
    } else {
      let unlock = () => {}
      const promise = new Promise<void>(resolve => { unlock = resolve })
      gate.current = { promise, release: unlock }
      setPaused(true)
    }
  }, [resume])

  // Recheck after release in case the user pauses again before the next book.
  const waitUntilResumed = useCallback(async () => {
    while (gate.current) await gate.current.promise
  }, [])

  return { paused, togglePause, waitUntilResumed, resume }
}
