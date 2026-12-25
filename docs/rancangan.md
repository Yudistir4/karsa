# Rancangan

## Susunan

| Folder | Isi |
| --- | --- |
| `packages/shared` | Bentuk data, aturan isian, dan hitungan absensi. Dipakai server dan web. |
| `apps/api` | Hono + Drizzle. Semua aturan ada di `src/services`; HTTP (`app.ts`) dan MCP (`mcp.ts`) hanya memanggilnya. |
| `apps/web` | React + TanStack Router/Query + shadcn. |

Satu proses server melayani API, MCP, kabar langsung, dan halaman web.

## Siapa bisa apa

| | Pemilik | Admin | Anggota | Klien |
| --- | --- | --- | --- | --- |
| Proyek | semua | semua | semua atau yang dipilih | yang dipilih |
| Mengubah tugas | ya | ya | ya | tidak |
| Komentar | semua | semua | semua | hanya yang ditandai untuk klien |
| Absensi sendiri | ya | ya | ya | tidak |
| Absensi tim, rekap, persetujuan | ya | ya | tidak | tidak |
| Mengatur admin | ya | tidak | tidak | tidak |

Pemeriksaannya ada di server. Web hanya menyembunyikan tombol yang memang tidak bisa dipakai.

## Keputusan

- **Komentar bersifat internal** kecuali ditandai untuk klien. Lupa menandai berarti klien tidak melihat, bukan sebaliknya.
- **Link publik** tidak memuat nama orang, komentar, penjelasan tugas, dan backlog. Mematikannya membuang kuncinya, jadi link lama tidak hidup lagi.
- **Jam absen selalu dari server**, bukan dari perangkat.
- **Keterlambatan disimpan saat absen.** Mengubah jam kerja tidak mengubah riwayat.
- **Lokasi hanya diminta** untuk mode Kantor dan hanya kalau titik kantor diisi. Lokasi dari browser bisa dipalsukan, jadi anggap sebagai pengingat, bukan bukti.
- **Pulang lewat tengah malam** masih dihitung ke hari masuknya, sampai 16 jam. Setelah itu dianggap lupa absen pulang.
- **MCP tidak punya alat absen**, supaya absen tetap dilakukan orangnya.
- **Kabar langsung** disimpan di memori proses (`lib/events.ts`). Kalau nanti server dijalankan lebih dari satu proses, bagian ini perlu diganti, misalnya dengan LISTEN/NOTIFY Postgres.

## Belum ada

Lampiran file, pencatatan waktu per tugas, hubungan antar tugas, tugas berulang, dan pemberitahuan lewat email atau WhatsApp.
