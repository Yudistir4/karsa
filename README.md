# Karsa

Manajemen proyek dan absensi untuk tim kecil. Cara kerjanya mengikuti [Kaneo](https://github.com/usekaneo/kaneo), kodenya ditulis dari awal.

- Papan, daftar, kalender, Gantt, dan backlog. Satu tugas bisa dikerjakan beberapa orang.
- Absen masuk dan pulang (kantor, WFH, luar kantor), izin dan cuti, rekap bulanan, unduh CSV.
- Klien melihat timeline lewat link tanpa login, atau lewat akun klien yang bisa berkomentar.
- MCP supaya asisten AI bisa membaca dan mengubah tugas.

## Menjalankan

Butuh Node 24 dan pnpm.

```sh
pnpm install
pnpm build
pnpm start      # http://localhost:4400
```

Saat pertama dibuka, aplikasi meminta nama tim dan akun pemilik. Kalau mau melihat contoh yang sudah berisi, jalankan `pnpm seed` sebelum `pnpm start`; akunnya tertulis di layar. Data contoh hanya mau masuk ke database kosong. Untuk mulai bersih, matikan server lalu hapus folder `.data`.

Untuk mengembangkan: `pnpm dev`, lalu buka http://localhost:5400.

## Data

Tanpa pengaturan apa pun, data disimpan di `.data/pglite`. Cadangkan folder itu saat server mati. Untuk dipasang di server, isi `DATABASE_URL` dengan Postgres. Pilihan lainnya ada di `.env.example`.

Absen dengan titik kantor hanya jalan lewat https, karena browser tidak memberikan lokasi ke alamat http biasa (kecuali localhost).

## Lupa kata sandi

Admin bisa membuatkan yang baru di halaman Anggota. Kalau pemiliknya yang lupa:

```sh
pnpm --filter @karsa/api reset-password nama@contoh.com
```

## MCP

Buat kunci di Pengaturan → MCP, lalu:

```sh
claude mcp add --transport http karsa http://localhost:4400/mcp --header "Authorization: Bearer KUNCI"
```

Hak aksesnya sama dengan pemilik kunci.

## Memeriksa

```sh
pnpm typecheck
pnpm test
```

Susunan kode dan alasan di baliknya ada di [docs/rancangan.md](docs/rancangan.md).
