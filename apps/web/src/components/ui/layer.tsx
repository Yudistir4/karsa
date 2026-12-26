import { useEffect, useLayoutEffect } from "react"

interface Watcher {
  onclose: (() => void) | null
  destroy: () => void
}

/** Menekan kabar di pojok layar, misalnya "Urungkan", tidak menutup kotak yang sedang terbuka. */
export function keepForToast(e: { target: EventTarget | null; preventDefault: () => void }) {
  if ((e.target as Element | null)?.closest("[data-sonner-toaster]")) e.preventDefault()
}

/**
 * Dipasang di dalam kotak yang menutupi halaman (dialog, panel, menu). Tombol kembali HP menutup kotaknya, bukan
 * meninggalkan halamannya; dan setelah tertutup, fokus keyboard kembali ke tempat semula walau pembukanya bukan tombol.
 */
export function Layer({ back = true, focus = true }: { back?: boolean; focus?: boolean }) {
  useEffect(() => {
    const { CloseWatcher } = window as { CloseWatcher?: new () => Watcher }
    if (!back || !CloseWatcher || !matchMedia("(pointer: coarse)").matches) return
    const watcher = new CloseWatcher()
    // Radix sudah tahu kotak mana yang teratas saat menerima Escape.
    watcher.onclose = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    return () => watcher.destroy()
  }, [back])
  useLayoutEffect(() => {
    if (!focus) return
    const opener = document.activeElement as HTMLElement | null
    return () => {
      setTimeout(() => {
        if (document.activeElement !== document.body || !opener || opener === document.body) return
        const again = opener.isConnected ? opener : opener.dataset.tugas && document.querySelector<HTMLElement>(`[data-tugas="${opener.dataset.tugas}"]`)
        if (again) again.focus({ preventScroll: true })
      }, 20)
    }
  }, [focus])
  return null
}
