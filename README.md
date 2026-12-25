# Karsa

Manajemen proyek dan absensi untuk tim kecil, dipasang di server sendiri. Cara kerjanya mengikuti [Kaneo](https://github.com/usekaneo/kaneo), kodenya ditulis dari awal.

*Self-hosted project management and attendance for small teams. The interface is in Indonesian.*

- **Proyek**: papan, daftar, kalender, Gantt, dan backlog. Tugas bisa punya beberapa penanggung jawab, subtugas, lampiran, kaitan "menunggu tugas lain", dan pengulangan.
- **Waktu**: penghitung waktu di tiap tugas, perkiraan, laporan per orang dan proyek, unduh CSV.
- **Absensi**: masuk dan pulang (kantor, WFH, luar kantor), jenis izin dan jatah cuti yang bisa diatur, bukti izin, hari libur nasional, kalender siapa yang tidak masuk, rekap bulanan.
- **Peran**: buat peran sendiri dan pilih aksesnya satu per satu.
- **Klien**: melihat timeline lewat link tanpa login, atau lewat akun klien yang bisa berkomentar.
- **Pemberitahuan** di aplikasi, dan kalau dipasang juga lewat email atau WhatsApp.
- **MCP** supaya asisten AI bisa membaca dan mengubah tugas.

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

## Memasang di VPS

Yang disiapkan di server: akses ssh sebagai root dengan kunci, Docker 25 ke atas beserta Compose, `bash`, `openssl`, dan Traefik yang mengurus https. Setelan bawaannya cocok dengan Traefik milik [Coolify](https://coolify.io): jaringan `coolify`, entrypoint `http` dan `https`, certresolver `letsencrypt`. Kalau punyamu berbeda, ubah di `deploy/docker-compose.yml`.

Salin `deploy/tujuan.contoh.env` jadi `deploy/tujuan.env`, isi alamat servermu, lalu:

```sh
pnpm kirim
```

Perintah ini membangun di komputermu, mengirim hasilnya, dan mengganti versi yang jalan. Database dicadangkan dulu, dan kalau versi barunya tidak sehat, versi lama dinyalakan lagi. Link untuk membuat akun pemilik ditulis di akhir selama belum dipakai.

Semuanya ada di `/opt/karsa`. Yang diisi sendiri hanya `pengaturan.env`:

- [Lampiran di Cloudflare R2](docs/penyimpanan-r2.md)
- [Email dan WhatsApp](docs/pemberitahuan.md)

Untuk pindah alamat, arahkan domain barunya ke server, ganti `DOMAIN` di `deploy/tujuan.env`, lalu `pnpm kirim` lagi.

### Cadangan

Database dicadangkan tiap hari ke `/opt/karsa/cadangan`, 14 salinan terbaru. Itu masih di VPS yang sama, jadi salin juga ke komputer lain sesekali:

```sh
pnpm ambil-cadangan
```

Salinannya ada di `.data/cadangan-vps`, dan tidak pernah dihapus oleh perintah itu.

Memulihkan, di VPS:

```sh
cd /opt/karsa && sh app/deploy/pulihkan.sh cadangan/karsa-2026-12-25.dump
```

## Lupa kata sandi

Admin bisa membuatkan yang baru di halaman Anggota. Kalau pemiliknya yang lupa:

```sh
pnpm --filter @karsa/api reset-password nama@contoh.com             # di komputer sendiri, matikan servernya dulu
docker exec karsa node server/reset-password.mjs nama@contoh.com    # di VPS
```

## MCP

Buat kunci di Pengaturan → MCP, lalu salin perintah yang ditampilkan di sana. Hak aksesnya sama dengan pemilik kunci. Absen dan keputusan izin sengaja tidak bisa lewat MCP.

## Memeriksa

```sh
pnpm typecheck
pnpm test
```

Susunan kode dan alasan di baliknya ada di [docs/rancangan.md](docs/rancangan.md).

## Lisensi

[MIT](LICENSE). Komponen di `apps/web/src/components/ui` berasal dari [shadcn/ui](https://github.com/shadcn-ui/ui), juga MIT dengan [pemberitahuannya sendiri](apps/web/src/components/ui/LICENSE).
