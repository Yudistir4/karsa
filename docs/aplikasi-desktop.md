# Aplikasi desktop

Jendela kecil untuk Windows dan Mac yang selalu di atas jendela lain. Isinya tugas yang dijadwalkan di jam ini, sisa waktunya, dan apa setelahnya. Datanya dari server Karsa yang sama dengan halaman web, jadi yang dicentang atau digeser di satu tempat langsung ikut di tempat lain.

## Memakainya

1. Buka aplikasinya, isi alamat Karsa timmu, lalu masuk dengan akun yang biasa. Cukup sekali.
2. Geser jendelanya dengan menarik bagian mana pun. Letaknya diingat.
3. Tanda kurang menyembunyikannya. Klik ikon Karsa di sebelah jam untuk memunculkannya lagi. Klik kanan ikon itu (di Mac juga bisa Control-klik) untuk menu: selalu di atas, buka saat komputer nyala, ganti alamat, keluar.

Isinya mengikuti halaman Jadwal. Saat jamnya habis dan tugasnya belum dicentang, warnanya berganti dan ada tiga pilihan: selesai, tambah 15 menit, atau lanjut besok.

Tanpa memasang apa pun, jendela yang sama bisa dibuka di browser: `https://alamat-karsa-kamu/sekarang`.

## Merakitnya

Lewat GitHub: buka Actions → Aplikasi desktop → Run workflow, lalu unduh hasilnya (`karsa-mac` atau `karsa-windows`).

Di komputer sendiri butuh [Rust dan alat rakit Tauri](https://v2.tauri.app/start/prerequisites/):

```sh
pnpm desktop
```

Hasilnya di `apps/desktop/target/release/bundle`.

Aplikasinya belum ditandatangani dengan sertifikat berbayar, jadi komputer akan bertanya saat pertama dibuka. Di Windows pilih "Info selengkapnya" lalu "Tetap jalankan". Di Mac buka Pengaturan Sistem → Privasi & Keamanan, lalu "Tetap Buka".
