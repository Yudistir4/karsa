/** Layar sebelum tersambung: mengisi alamat, atau menunggu internet setelah komputer baru nyala. */
const { invoke } = window.__TAURI__.core;
const $ = (id) => document.getElementById(id);
const [box, status, form, wrong, submit] = ["kotak", "menyambung", "isian", "salah", "lanjut"].map($);
const RETRY = 4000;
/** Bertambah tiap kali mulai menunggu lagi atau formulirnya dibuka, supaya yang lama berhenti. */
let turn = 0;

new ResizeObserver(() => void invoke("ukuran", { w: box.offsetWidth, h: box.offsetHeight })).observe(box);
document.addEventListener("pointerdown", (e) => {
  if (e.button === 0 && !e.target.closest("button, input, label")) void window.__TAURI__.window.getCurrentWindow().startDragging();
});

/** null = tersambung, dan memang Karsa. */
async function problem(origin) {
  try {
    const res = await fetch(`${origin}/api/health`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    return (await res.json()).app === "karsa" ? null : "Alamat itu bukan Karsa, atau Karsa-nya perlu diperbarui dulu";
  } catch {
    return "Belum bisa tersambung. Cek alamat dan internetnya";
  }
}
async function connect(origin) {
  const mine = ++turn;
  form.hidden = true;
  status.hidden = false;
  while (await problem(origin)) {
    if (mine !== turn) return;
    status.textContent = `Belum tersambung ke ${new URL(origin).host}. Dicoba lagi terus…`;
    $("ganti").hidden = false;
    await new Promise((done) => setTimeout(done, RETRY));
    if (mine !== turn) return;
  }
  if (mine === turn) await invoke("masuk");
}
async function ask() {
  turn++;
  const { alamat, otomatis } = await invoke("keadaan");
  status.hidden = $("ganti").hidden = true;
  form.hidden = false;
  $("alamat").value = alamat ?? "";
  $("otomatis").checked = otomatis;
  $("alamat").focus();
}
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  submit.disabled = true;
  wrong.hidden = true;
  try {
    const origin = await invoke("rapikan", { alamat: $("alamat").value });
    const trouble = await problem(origin);
    if (trouble) throw trouble;
    await invoke("simpan", { alamat: origin, otomatis: $("otomatis").checked });
    await invoke("masuk");
  } catch (message) {
    wrong.textContent = String(message);
    wrong.hidden = false;
  }
  submit.disabled = false;
});
$("ganti").addEventListener("click", () => void ask());
window.addEventListener("hashchange", () => location.hash === "#ganti" && void ask());

const { alamat } = await invoke("keadaan");
if (alamat && location.hash !== "#ganti") void connect(alamat);
else void ask();
