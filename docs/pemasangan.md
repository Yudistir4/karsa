# Memasang di server

Skrip di folder `deploy/` membangun Karsa di komputermu, mengirim hasilnya lewat ssh, lalu menjalankannya dengan Docker Compose. Kode sumber dan `.env` tidak ikut dikirim.

## Yang disiapkan

- Server Linux yang bisa dibuka lewat ssh sebagai root dengan kunci.
- Docker 25 ke atas beserta Compose, `bash`, dan `openssl`.
- Traefik yang mengurus https.
- Domain yang sudah mengarah ke server itu.

Setelan bawaannya memakai jaringan Docker `coolify`, entrypoint `http` dan `https`, dan certresolver `letsencrypt`, yaitu nama yang dipakai [Coolify](https://coolify.io). Kalau Traefik-mu memakai nama lain, ubah di `deploy/docker-compose.yml`.

## Memasang

1. Salin `deploy/tujuan.contoh.env` jadi `deploy/tujuan.env`, lalu isi alamat server dan domainnya. Berkas itu tidak ikut git.
2. Jalankan `pnpm kirim`.
3. Buka link yang ditulis di akhir untuk membuat akun pemilik. Jangan dibagikan: yang membukanya duluan jadi pemilik.

Memasang versi baru cukup dengan `pnpm kirim` lagi. Database dicadangkan dulu, dan kalau versi barunya tidak sehat, versi lama dinyalakan lagi.

## Pindah alamat

1. Di pengatur DNS domainmu, buat catatan `A` untuk alamat barunya yang mengarah ke IP server. Tunggu sampai `nslookup` menjawab IP itu.
2. Isi `DOMAIN` di `deploy/tujuan.env` dengan alamat baru, lalu `pnpm kirim`.

Alamat lamanya tetap hidup: halamannya diantar ke alamat baru, sedangkan API dan MCP tetap dijawab di sana, jadi asisten yang sudah terhubung tidak putus. Yang diingat hanya satu alamat sebelumnya. Semua orang perlu masuk sekali lagi di alamat baru, dan yang sudah memasang aplikasinya di HP perlu memasang ulang dari sana.

## Pengaturan

Semuanya dipasang di `/opt/karsa`. Yang diisi sendiri hanya `/opt/karsa/pengaturan.env`: [lampiran di Cloudflare R2](penyimpanan-r2.md), serta [email dan WhatsApp](pemberitahuan.md). Setelah mengubahnya:

```sh
cd /opt/karsa && docker compose up -d
```

## Cadangan

Database dicadangkan tiap hari ke `/opt/karsa/cadangan`, 14 salinan terbaru. Letaknya masih di server yang sama, jadi salin juga ke komputer lain sesekali:

```sh
pnpm ambil-cadangan
```

Salinannya ada di `.data/cadangan-server`, dan tidak pernah dihapus oleh perintah itu.

Untuk memulihkan, jalankan di server:

```sh
cd /opt/karsa && sh app/deploy/pulihkan.sh cadangan/karsa-TANGGAL.dump
```
