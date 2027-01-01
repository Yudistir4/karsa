# Pengingat dan pemberitahuan

## Pengingat di HP dan laptop

Muncul walau Karsa sedang tidak dibuka, dan tidak perlu memasang apa pun di server. Isinya hanya dua:

- **Sesi yang mau mulai**, 5 menit sebelumnya.
- **Tenggat hari ini** yang belum selesai, sekali jam 08.00, juga di hari libur.

Setiap orang menyalakannya sendiri di **Pengaturan → Pemberitahuan**, sekali untuk setiap perangkat. Yang sedang izin tidak diingatkan.

- Alamat Karsa harus `https` (kecuali `localhost`).
- Di iPhone dan iPad, Karsa harus dipasang di layar utama dulu.
- Di laptop, browsernya harus jalan. Yang terlewat selagi browsernya tertutup tidak menyusul kalau sesinya sudah mulai.
- Server perlu bisa menghubungi layanan notifikasi milik pembuat browsernya (Google, Apple, Mozilla, atau Microsoft). Isinya disandi, jadi mereka tidak bisa membacanya.

## Email dan WhatsApp

Kabar selalu masuk ke Kotak masuk di aplikasi. Kalau dipasang, kabar yang belum dibaca juga bisa dikirim ke email atau WhatsApp. Keduanya boleh dipasang salah satu saja, atau tidak sama sekali.

Pemasangannya sekali di server. Setelah itu setiap orang menyalakan sendiri di **Pengaturan → Pemberitahuan**; awalnya semua mati.

### Yang dikirim

- Hanya kabar yang belum dibaca setelah 2 menit, digabung jadi satu pesan per orang.
- Kabar dari sebelum salurannya dinyalakan tidak ikut dikirim.
- WhatsApp tidak mengirim apa pun dari jam 21.00 sampai 07.00. Yang tertahan dikirim jam 07.00 kalau masih belum dibaca.
- Kalau ditolak, dicoba lagi selama 24 jam dengan jeda yang makin panjang, lalu dilewati. Kalau tidak jelas sampai atau tidaknya (servernya terlalu lama menjawab), tidak dikirim ulang supaya tidak dobel.

Pengingat harian juga ikut lewat sini: tugas yang jatuh tempo (jam 08.00) dan yang belum absen (15 menit setelah batas terlambat). Keduanya hanya di hari kerja, dan bisa dimatikan di **Pengaturan → Tim**.

## Memasang email

Tempat mengisinya:

- Di komputer sendiri: file `.env`, lalu jalankan ulang Karsa.
- Di server: `/opt/karsa/pengaturan.env`, lalu `cd /opt/karsa && docker compose up -d`. Jangan `docker restart`, karena isian barunya tidak terbaca.

Apit isinya dengan **kutip satu**. Di dalam kutip dua, tanda `$` dibaca sebagai hal lain dan kata sandinya terpotong. Semua contoh di bawah ini palsu, ganti dengan milikmu.

Server email biasa, datanya dari penyedia emailmu:

```sh
SMTP_URL='smtps://karsa%40contoh.com:sandi-palsu@smtp.contoh.com:465'
MAIL_FROM='Karsa <karsa@contoh.com>'
```

Kalau penyedianya memakai port 587, tulis `smtp://` dan tambahkan `?requireTLS=true` di belakang supaya kata sandinya tidak pernah lewat tanpa pengaman:

```sh
SMTP_URL='smtp://karsa%40contoh.com:sandi-palsu@smtp.contoh.com:587?requireTLS=true'
```

Gmail tidak menerima kata sandi biasa. Nyalakan verifikasi 2 langkah di akun Google, buat **sandi aplikasi** di https://myaccount.google.com/apppasswords, lalu tulis tanpa spasi:

```sh
SMTP_URL='smtps://timkamu%40gmail.com:abcdefghijklmnop@smtp.gmail.com:465'
MAIL_FROM='Karsa <timkamu@gmail.com>'
```

Tanda khusus di nama pengguna dan kata sandi harus diganti kodenya: `@` jadi `%40`, `:` jadi `%3A`, `/` jadi `%2F`, `#` jadi `%23`, `?` jadi `%3F`, `$` jadi `%24`, `%` jadi `%25`. Ini hanya berlaku untuk `SMTP_URL`; kunci WAHA dan R2 ditulis apa adanya.

## Memasang WhatsApp

Pengirimnya [WAHA](https://waha.devlike.pro), aplikasi terpisah yang dipasang di server sendiri lalu dihubungkan ke sebuah nomor dengan memindai kode QR.

> WAHA memakai sambungan WhatsApp yang **tidak resmi**. Nomor yang dipakai mengirim bisa diblokir WhatsApp kapan saja. Pakai nomor terpisah, jangan nomor pribadi atau nomor yang dipakai melayani pelanggan.

```sh
WAHA_URL='http://localhost:3000'
WAHA_KEY='kunci-palsu'
WAHA_SESSION='default'
```

- `WAHA_URL`: alamat WAHA, tanpa `/api` di belakangnya. Kalau WAHA ada di server lain, pakai alamat `https://`. Kalau Karsa jalan di dalam Docker, `localhost` berarti wadah Karsa sendiri; pakai nama layanan WAHA, misalnya `http://waha:3000`.
- `WAHA_KEY`: kunci API yang diatur saat memasang WAHA.
- `WAHA_SESSION`: nama sesi yang sudah terhubung ke nomor pengirim. Bawaannya `default`.

Ketiganya harus terisi. Kalau hanya sebagian, server menolak jalan dan menyebutkan mana yang kosong. Email juga begitu.

## Mencoba

1. Jalankan ulang Karsa seperti di atas.
2. Buka **Pengaturan → Pemberitahuan**. Untuk WhatsApp, isi nomormu lalu tekan **Kirim kode**. Nomornya baru tersimpan setelah kode 6 angka yang masuk ke WhatsApp-mu diisikan.
3. Tekan **Kirim percobaan**. Pesannya hanya dikirim ke kamu sendiri, paling banyak 3 kali per 10 menit.

Kalau tombolnya tidak ada dan tertulis belum disiapkan di server, isiannya belum terbaca. Kalau percobaannya gagal, penyebabnya tertulis di catatannya (di server: `docker logs karsa`):

| Catatan | Biasanya karena |
| --- | --- |
| `Invalid login` | Nama pengguna atau kata sandi email salah, atau tanda khususnya belum diganti kodenya |
| `Connection timeout` | Alamat atau port email salah, atau server tidak boleh keluar lewat port itu |
| `Server WhatsApp tidak menjawab` | WAHA mati atau `WAHA_URL` salah |
| `Server WhatsApp menolak (401)` | `WAHA_KEY` salah |
| `Server WhatsApp menolak (422)` | Sesinya belum terhubung; pindai ulang kode QR di WAHA |
