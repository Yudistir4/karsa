/** Pengingat dari server ke perangkat ini, walau Karsa sedang tidak dibuka. Yang menampilkannya sw.js. */
import { api } from "@/lib/api";
import { installed, isApple } from "@/lib/pwa";

/** "pasang" = iPhone dan iPad baru bisa setelah Karsa dipasang di layar utama. */
export type ReminderState = "nyala" | "mati" | "diblokir" | "pasang" | "tidak bisa";

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const current = async () => (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;
const save = (subscription: PushSubscription, greet: boolean) => {
  const { endpoint, keys } = subscription.toJSON();
  return api.put("/me/push", { endpoint, keys, greet });
};

export async function readReminders(): Promise<ReminderState> {
  if (!supported()) return isApple() && !installed() ? "pasang" : "tidak bisa";
  if (Notification.permission === "denied") return "diblokir";
  return (await current()) && Notification.permission === "granted" ? "nyala" : "mati";
}

/** Izinnya diminta paling dulu, karena Safari hanya mau menanyakannya tepat setelah tombol ditekan. */
export async function turnOn(): Promise<void> {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifikasinya belum diizinkan");
  const { pushManager } = await navigator.serviceWorker.ready;
  // Langganan lama bisa terikat ke kunci server yang sudah diganti.
  await (await pushManager.getSubscription())?.unsubscribe();
  const { key } = await api.get<{ key: string }>("/me/push");
  const subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch(() => {
    throw new Error("Browser ini tidak bisa menerima pengingat");
  });
  try {
    // Browsernya butuh sebentar untuk tersambung. Tanpa jeda, pengingat percobaannya kadang tidak tampil.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await save(subscription, true);
  } catch (err) {
    await subscription.unsubscribe();
    throw err;
  }
}

/** Dipanggil juga sebelum keluar, supaya orang berikutnya di perangkat ini tidak ikut menyala. */
export async function turnOff(): Promise<void> {
  if (!supported()) return;
  await (await current())?.unsubscribe();
  await api.delete("/me/push");
}

/** Di server perangkatnya terikat ke sesi masuk, jadi dicatat lagi setiap Karsa dibuka. */
export async function keepReminders(): Promise<void> {
  if (!supported() || Notification.permission !== "granted") return;
  const subscription = await current();
  if (subscription) await save(subscription, false);
}
