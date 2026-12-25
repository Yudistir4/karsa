import { useState } from "react";

/** State yang diingat di browser ini saja (pilihan tampilan, bukan data). */
export function useStored<T extends object | boolean>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
      if (saved === null) return initial;
      return typeof initial === "object" && typeof saved === "object" ? { ...initial, ...saved } : saved;
    } catch {
      return initial;
    }
  });
  return [
    value,
    (next) => {
      localStorage.setItem(key, JSON.stringify(next));
      setValue(next);
    },
  ];
}
