/** Jembatan ke aplikasi desktop (apps/desktop). Di browser biasa semuanya tidak melakukan apa-apa. */
interface Native {
  core: { invoke: (command: string, args?: object) => Promise<unknown> };
  window: { getCurrentWindow: () => { startDragging: () => Promise<void> } };
}
const native = (window as { __TAURI__?: Native }).__TAURI__;
const ignore = () => {};

export const isDesktop = native !== undefined;
/** Jendelanya pas seukuran isinya. */
export const fitWindow = (w: number, h: number) => void native?.core.invoke("ukuran", { w, h }).catch(ignore);
/** Aplikasinya tetap jalan, dan dibuka lagi dari ikonnya di sebelah jam. */
export const hideWindow = () => void native?.core.invoke("sembunyi").catch(ignore);
export const dragWindow = () => void native?.window.getCurrentWindow().startDragging().catch(ignore);
