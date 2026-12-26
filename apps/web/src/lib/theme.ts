import { useSyncExternalStore } from "react";

/** Penerapan awalnya ada di public/theme.js, sebelum halaman tampil. */
const listeners = new Set<() => void>();
const isDark = () => document.documentElement.classList.contains("dark");
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
function toggle(): void {
  const next = !isDark();
  document.documentElement.classList.toggle("dark", next);
  document.documentElement.style.colorScheme = next ? "dark" : "light";
  localStorage.setItem("karsa-tema", next ? "dark" : "light");
  for (const meta of document.querySelectorAll<HTMLMetaElement>("meta[name=theme-color]")) meta.content = next ? "#0c100e" : "#f4f6f4";
  for (const listener of listeners) listener();
}
export const useTheme = () => ({ dark: useSyncExternalStore(subscribe, isDark), toggle });
