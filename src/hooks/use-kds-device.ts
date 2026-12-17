"use client"

import { useCallback, useRef, useSyncExternalStore, type RefObject } from "react"

/**
 * A soft two-note chime made with the Web Audio API (no sound file needed).
 * Browsers only allow audio after a user gesture, so `unlock()` must be called from a click.
 */
export function useChime() {
  const ctx = useRef<AudioContext | null>(null)

  const unlock = useCallback(() => {
    if (!ctx.current) ctx.current = new AudioContext()
    if (ctx.current.state === "suspended") void ctx.current.resume()
  }, [])

  const play = useCallback(() => {
    const ac = ctx.current
    if (!ac || ac.state !== "running") return
    const t0 = ac.currentTime
    ;[880, 1320].forEach((freq, i) => {
      const osc = ac.createOscillator()
      const gain = ac.createGain()
      osc.type = "sine"
      osc.frequency.value = freq
      const start = t0 + i * 0.16
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.45)
      osc.connect(gain).connect(ac.destination)
      osc.start(start)
      osc.stop(start + 0.5)
    })
  }, [])

  return { unlock, play }
}

function subscribeFullscreen(onChange: () => void) {
  document.addEventListener("fullscreenchange", onChange)
  return () => document.removeEventListener("fullscreenchange", onChange)
}

/** Fullscreen state for one element, kept in sync with Esc / browser controls. */
export function useFullscreen(ref: RefObject<HTMLElement | null>) {
  const isFullscreen = useSyncExternalStore(
    subscribeFullscreen,
    () => !!document.fullscreenElement && document.fullscreenElement === ref.current,
    () => false
  )

  const toggle = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void ref.current?.requestFullscreen?.()
  }, [ref])

  return { isFullscreen, toggle }
}
