// Dijalankan sebelum halaman tampil supaya mode gelap tidak berkedip putih dulu.
(function () {
  var saved = null;
  try {
    saved = localStorage.getItem("karsa-tema");
  } catch (e) {}
  var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  // Bilah jam di HP ikut warna aplikasinya, bukan warna pengaturan HP-nya.
  document.querySelectorAll("meta[name=theme-color]").forEach(function (meta) {
    meta.content = dark ? "#0c100e" : "#f4f6f4";
  });
})();
