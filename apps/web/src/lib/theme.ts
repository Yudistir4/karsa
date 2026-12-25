import { useState } from "react";

/** Penerapan awalnya ada di public/theme.js, sebelum halaman tampil. */
export function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    document.documentElement.style.colorScheme = next ? "dark" : "light";
    localStorage.setItem("karsa-tema", next ? "dark" : "light");
    setDark(next);
  };
  return { dark, toggle };
}
