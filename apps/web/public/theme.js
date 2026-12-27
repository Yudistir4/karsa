// Dijalankan sebelum halaman tampil, supaya mode gelap tidak berkedip putih dulu dan ukuran hurufnya tidak berubah di depan mata.
(function () {
  var saved = null;
  var size = null;
  try {
    saved = localStorage.getItem("karsa-tema");
    size = localStorage.getItem("karsa-huruf");
  } catch (e) {}
  if (size) document.documentElement.dataset.huruf = size;
  var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  // Bilah jam di HP ikut warna aplikasinya, bukan warna pengaturan HP-nya.
  document.querySelectorAll("meta[name=theme-color]").forEach(function (meta) {
    meta.content = dark ? "#0c100e" : "#f4f6f4";
  });
})();
