import { useSyncExternalStore } from "react"

/* The theme is a `dark` class on <html>, set before paint by the script in app/layout.tsx.
   These helpers read and change it without a theme library. */

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => observer.disconnect()
}

export function useIsDark() {
  return useSyncExternalStore(
    subscribe,
    () => document.documentElement.classList.contains("dark"),
    () => false
  )
}

export function setTheme(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark)
  try {
    localStorage.setItem("pos-theme", dark ? "dark" : "light")
  } catch {}
}
