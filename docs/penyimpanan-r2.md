# Menyimpan lampiran di Cloudflare R2

Awalnya lampiran disimpan di server Karsa sendiri. Itu sudah cukup untuk mulai. Pindah ke R2 kalau disk server terbatas, atau kalau kamu mau unggah dan unduh berkas tidak lewat server.

Dengan R2, isi berkas berjalan langsung antara browser dan Cloudflare. Server Karsa hanya memeriksa siapa yang boleh, lalu memberi alamat yang berlaku beberapa menit.

## 1. Buat bucket

1. Buka https://dash.cloudflare.com, pilih **R2 object storage**, lalu **Create bucket**.
2. Beri nama, misalnya `karsa-berkas`. Pilihan lokasi biarkan otomatis.
3. Jangan nyalakan akses publik (**Public Development URL** maupun **Custom Domains**). Karsa tidak membutuhkannya, dan kalau menyala, siapa pun yang tahu alamatnya bisa membuka berkas tim.

## 2. Buat kunci

1. Di halaman R2, bagian **Account Details**, pilih **Manage** di sebelah **API Tokens**.
2. Pilih **Create Account API token**.
3. Di **Permissions** pilih **Object Read & Write**.
4. Batasi hanya untuk bucket yang tadi dibuat, jangan semua bucket.
5. Simpan **Access Key ID** dan **Secret Access Key** yang muncul. Secret hanya ditampilkan sekali.

Kunci ini setara kata sandi. Jangan ditempel di chat atau dimasukkan ke git.

## 3. Izinkan alamat Karsa (CORS)

Browser hanya mau mengunggah ke R2 kalau bucket mengizinkan alamat aplikasinya.

1. Buka bucketnya, lalu **Settings**.
2. Di bagian **CORS Policy** pilih **Add CORS policy**, lalu tab **JSON**.
3. Tempel ini, ganti alamatnya dengan alamat Karsa milikmu, lalu simpan:

```json
[
  {
    "AllowedOrigins": ["https://karsa.contoh.com"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["Content-Type"],
    "MaxAgeSeconds": 3600
  }
]
```

Tulis alamatnya persis seperti di `APP_URL`: pakai `https://`, tanpa garis miring di akhir. Kalau Karsa dibuka dari dua alamat, tulis keduanya.

## 4. Isi pengaturan Karsa

Di komputer sendiri isinya di `.env`. Di server isinya di `/opt/karsa/pengaturan.env`.

```sh
R2_ACCOUNT_ID=      # ada di halaman R2, bagian Account Details
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=karsa-berkas
```

Tulis apa adanya, tanpa tanda kutip. Isi keempatnya atau kosongkan semuanya. Kalau baru sebagian, server menolak jalan dan menyebut mana yang masih kosong.

Kalau saat membuat bucket kamu memilih yurisdiksi khusus (misalnya Uni Eropa), tambahkan juga alamatnya:

```sh
R2_ENDPOINT=https://ACCOUNT_ID.eu.r2.cloudflarestorage.com
```

Lalu jalankan ulang Karsa. Kalau dipasang di server: `cd /opt/karsa && docker compose up -d`.

## 5. Periksa

Di komputer sendiri:

```sh
pnpm cek-r2
```

Di server:

```sh
docker exec karsa node server/cek-r2.mjs
```

Pemeriksaan ini mengunggah, membaca, lalu menghapus satu berkas kecil, dan melihat apakah CORS sudah benar. Kalau ada yang salah, sebabnya ditulis di layar. Kunci dan alamat bertanda tangan tidak pernah dicetak.

Setelah semuanya oke, buka **Pengaturan → Tim → Penyimpanan berkas**. Di sana tertulis penyimpanan yang sedang dipakai.

## Berkas lama

- Berkas yang sudah ada di server tidak dipindahkan, tetapi tetap bisa dibuka dan dihapus seperti biasa. Hanya berkas baru yang masuk ke R2. Jadi jangan hapus folder berkas di server.
- Kalau R2 dikosongkan lagi dari pengaturan, berkas baru kembali ke server. Berkas yang ada di R2 tidak bisa dibuka sampai pengaturannya diisi lagi.
- Foldernya `.data/berkas` di komputer sendiri dan `/opt/karsa/berkas` di server. Cadangan database tidak memuat isi berkas. `pnpm ambil-cadangan` menyalin keduanya dari server ke komputermu; yang sudah di R2 tidak ikut.

## Batas ukuran

| Pengaturan | Artinya | Kalau kosong |
| --- | --- | --- |
| `MAX_FILE_MB` | Ukuran paling besar untuk satu berkas. Di server tanpa R2 biarkan 10, karena unggahan yang lebih dari semenit diputus | 100 MB |
| `STORAGE_LIMIT_GB` | Jumlah semua lampiran, di server dan di R2 | 5 GB |

- Kalau jumlahnya sudah penuh, unggahan baru ditolak dengan pesan. Yang sudah ada tidak dihapus.
- Unggahan yang belum selesai ikut dihitung. Yang ditinggalkan dibersihkan sendiri setelah satu jam, dan satu orang paling banyak punya 10.
- Lampiran dari pengajuan izin yang dihapus dibersihkan paling lambat satu jam kemudian. Lampiran dari tugas yang dihapus tetap disimpan, dan tetap dihitung, selama tugasnya ada di tempat sampah: 30 hari, atau sampai tempat sampahnya dikosongkan.
- Batas ini milik Karsa, bukan Cloudflare. R2 menagih kalau pemakaian melewati jatah gratisnya, jadi sesuaikan dengan paketmu.
