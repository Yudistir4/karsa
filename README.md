# Karsa

Manajemen proyek dan absensi untuk tim kecil, dipasang di server sendiri. Cara kerjanya mengikuti [Kaneo](https://github.com/usekaneo/kaneo), kodenya ditulis dari awal.

*Self-hosted project management and attendance for small teams. The interface is in Indonesian.*

- **Proyek**: papan, daftar, kalender, Gantt, dan backlog. Tugas bisa punya beberapa penanggung jawab, subtugas, lampiran, kaitan "menunggu tugas lain", dan pengulangan.
- **Semua proyek sekaligus**: papan, daftar, kalender, Gantt, dan backlog yang sama untuk semua tugas, beban kerja tiap orang, dan jadwal mana saja yang bentrok.
- **Jadwal per jam**: atur jam berapa sampai jam berapa mengerjakan tugas apa, untuk sehari, seminggu, atau sebulan, sendiri atau satu tim. Pekerjaannya bisa diseret ke minggu lain, dan yang belum selesai dilanjutkan di jam lain tanpa menghapus jam yang sudah dijalani.
- **Serba cepat**: klik kanan (atau tahan di HP) di tugas, proyek, dan jadwal mana pun, pintasan papan ketik untuk hampir semuanya (tekan `?`), dan tugas yang dihapus bisa dikembalikan selama 30 hari. Tugas yang salah tempat tinggal dipindah ke proyek lain.
- **Bisa dipasang di HP** seperti aplikasi biasa (PWA), dan tampilannya mengikuti HP, tablet, sampai layar lebar.
- **Jendela kecil di Windows dan Mac**: selalu di atas, menampilkan tugas yang dijadwalkan di jam ini dan sisa waktunya. Lihat [aplikasi desktop](docs/aplikasi-desktop.md).
- **Waktu**: penghitung waktu di tiap tugas, perkiraan, laporan per orang dan proyek, unduh CSV.
- **Absensi**: masuk dan pulang untuk tim remote, di kantor, atau campuran, jenis izin dan jatah cuti yang bisa diatur, bukti izin, hari libur nasional, kalender siapa yang tidak masuk, rekap bulanan.
- **Peran**: buat peran sendiri dan pilih aksesnya satu per satu.
- **Klien**: melihat timeline lewat link tanpa login, atau lewat akun klien yang bisa berkomentar.
- **Pengingat** di HP dan laptop: 5 menit sebelum sesi mulai, dan di pagi hari kalau ada tenggat hari ini.
- **Pemberitahuan** di aplikasi, dan kalau dipasang juga lewat email atau WhatsApp.
- **MCP** supaya asisten AI bisa membuat proyek, mengisi dan mengatur tugas, menyusun jadwal per jam, mencari jadwal yang bentrok, mencatat waktu, dan membaca rekap.

## Menjalankan di komputer sendiri

Butuh Node 24 dan pnpm.

```sh
git clone https://github.com/Yudistir4/karsa.git
cd karsa
pnpm install
pnpm build
pnpm start      # http://localhost:4400
```

Saat pertama dibuka, aplikasi meminta nama tim dan akun pemilik. Kalau mau melihat contoh yang sudah berisi, jalankan `pnpm seed` sebelum `pnpm start`; akunnya tertulis di layar. Data contoh hanya mau masuk ke database kosong, dan hanya untuk komputer sendiri karena kata sandinya diketahui umum. Untuk mulai bersih, matikan server lalu hapus `.data/pglite` dan `.data/berkas`.

Untuk mengembangkan: `pnpm dev`, lalu buka http://localhost:5400.

Tanpa pengaturan apa pun, data disimpan di `.data/pglite` dan `.data/berkas`. Cadangkan keduanya saat server mati. Pilihan lainnya ada di `.env.example`.

Absen dengan titik kantor hanya jalan lewat https, karena browser tidak memberikan lokasi ke alamat http biasa (kecuali localhost).

## Memasang di server

Ada skrip pemasangan untuk server Linux dengan Docker dan Traefik, lengkap dengan cadangan harian dan cara memulihkannya. Langkahnya di [docs/pemasangan.md](docs/pemasangan.md).

Pilihan yang bisa ditambahkan setelahnya:

- [Lampiran di Cloudflare R2](docs/penyimpanan-r2.md)
- [Pengingat, email, dan WhatsApp](docs/pemberitahuan.md)

## Lupa kata sandi

Admin bisa membuatkan yang baru di halaman Anggota. Kalau pemiliknya yang lupa:

```sh
pnpm --filter @karsa/api reset-password nama@contoh.com             # di komputer sendiri, matikan aplikasinya dulu
docker exec karsa node server/reset-password.mjs nama@contoh.com    # di server
```

## MCP

Buat kunci di Pengaturan → Asisten AI, lalu salin perintah yang ditampilkan di sana. Hak aksesnya sama dengan pemilik kunci. Absen, keputusan izin, dan mengatur anggota sengaja tidak bisa lewat MCP.

## Memeriksa

```sh
pnpm typecheck
pnpm test
```

Susunan kode dan alasan di baliknya ada di [docs/rancangan.md](docs/rancangan.md).

## Lisensi

[MIT](LICENSE). Komponen di `apps/web/src/components/ui` berasal dari [shadcn/ui](https://github.com/shadcn-ui/ui), juga MIT dengan [pemberitahuannya sendiri](apps/web/src/components/ui/LICENSE).
