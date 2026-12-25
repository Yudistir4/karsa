// Dijalankan sebelum halaman tampil supaya mode gelap tidak berkedip putih dulu.
(function () {
  var saved = null;
  try {
    saved = localStorage.getItem("karsa-tema");
  } catch (e) {}
  var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
})();
