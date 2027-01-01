# Rancangan

## Susunan

| Folder | Isi |
| --- | --- |
| `packages/shared` | Bentuk data, aturan isian, daftar akses, dan hitungan yang harus sama di server dan web (absensi, pengulangan, lama waktu). |
| `apps/api` | Hono + Drizzle. Semua aturan ada di `src/services`. HTTP (`src/routes`) dan MCP (`src/mcp`) hanya memanggilnya. |
| `apps/api/src/jobs` | Pekerjaan berkala: pengingat ke perangkat, kirim email/WhatsApp, pengingat harian, bersih-bersih berkas, penghitung waktu yang lupa dihentikan. |
| `apps/web` | React + TanStack Router/Query + shadcn. |
| `apps/desktop` | Bingkai aplikasi desktop (Tauri): jendela yang selalu di atas, ikon di sebelah jam, dan layar isian alamat. |
| `deploy` | Pemasangan di server: kirim, cadangan, pemulihan. |

Satu proses server melayani API, MCP, kabar langsung, pekerjaan berkala, dan halaman web.

## Siapa bisa apa

Akses diatur lewat peran. Ada empat bawaan (Pemilik, Admin, Anggota, Klien), dan peran lain bisa dibuat di Pengaturan → Peran. Daftar aksesnya di `packages/shared/src/options.ts`.

- Pemilik selalu punya semuanya, dan harus selalu ada satu.
- Orang hanya bisa mengatur orang dan peran yang aksesnya di bawah aksesnya sendiri.
- Peran **orang luar** (klien) hanya melihat proyek yang dipilihkan dan paling jauh bisa berkomentar. Dia tidak melihat nama proyek lain, komentar internal, absensi, atau waktu kerja.
- Yang berhak memperbaiki absensi atau memutuskan izin tidak bisa melakukannya untuk dirinya sendiri, kecuali pemilik.

Pemeriksaannya ada di server. Web hanya menyembunyikan tombol yang memang tidak bisa dipakai.

## Keputusan

### Proyek dan klien

- **Komentar dan lampiran bersifat internal** kecuali ditandai untuk klien. Lupa menandai berarti klien tidak melihat, bukan sebaliknya.
- **Link publik** tidak memuat nama orang, komentar, penjelasan tugas, dan backlog. Mematikannya membuang kuncinya, jadi link lama tidak hidup lagi.
- **Link publik ikut memuat hari libur**, supaya klien paham kenapa sebuah tugas tampak lebih lama. Siapa yang cuti tidak ikut.
- **Komentar klien sampai ke pengurus proyek** walau tugasnya belum dipegang siapa pun. Saat membalasnya, pilihan bawaannya "Klien bisa membaca".
- **Tugas berulang** membuat tugas berikutnya saat yang sekarang selesai, bukan sekaligus di depan. Jadi papan tidak penuh tugas yang belum waktunya.
- **Menggeser tugas berulang hanya berlaku kali itu.** Tanggal aslinya diingat (`slot` di `packages/shared/src/repeat.ts`), dan jadwal berikutnya dihitung dari sana. Kabarnya menawarkan "Seterusnya juga".
- **Yang bulanan tetap muncul lagi walau yang lama belum dicentang**, misalnya gajian, supaya tidak ada bulan yang terlewat. Yang harian dan mingguan menunggu dicentang, karena kalau tidak, tugas seperti menyiram tanaman akan menumpuk.
- **Satu proyek, satu antrean.** Memindahkan tugas dan mengubah kolom mengunci baris proyeknya dulu, karena satu pemindahan bisa memberi nomor ulang satu kolom.
- **Menambah penanggung jawab dikirim sebagai perubahan**, bukan daftar penuh, supaya dua orang yang memilih bersamaan tidak saling menghapus.

### Gantt, papan, dan kalender

- **Digeser di mana pun, hasilnya tampil saat itu juga**, lalu dikirim berurutan (`useTaskEdit`). Data baru diambil setelah yang terakhir selesai, supaya jawaban lama tidak mengembalikan yang baru saja digeser.
- **Yang bisa diurungkan tidak ditanya dulu.** Mengubah jadwal, menghapus tugas, atau menghapus hari libur langsung jalan dan bisa diurungkan dari kabarnya. Yang tidak bisa dikembalikan selalu ditanya, dan tombolnya menyebut tindakannya.
- **Yang baru diubah bisa diurungkan dengan Ctrl+Z** selama satu menit, berkali-kali ke belakang, juga di papan yang tidak menampilkan kabar (`lib/undo.ts`).
- **Di tepi, garis waktu baru bergulir setelah kursor diam sebentar**, dan pelan. Kalau langsung cepat, jadwalnya terlanjur lewat sebelum dilepas.
- **Bentrok dihitung dari semua tugas**, juga yang sedang disaring. Tugasnya menyebut apa yang didahului, dan panelnya menawarkan tanggal pengganti.
- **Tugas tanpa tanggal tetap ada di Gantt**, di kelompok paling bawah. Mengeklik harinya memberi lama sesuai perkiraan kerjanya; akhir pekan dan hari libur dilewati.
- **Tugas yang selesai dan jadwalnya sudah lewat dilipat jadi satu baris** (`pastTasks`). Kalau tidak, semuanya menumpuk di atas yang sedang dikerjakan.
- Di layar sentuh, menggeser jadwal perlu ditahan dulu. Usapan biasa tetap menggulir.

### Semua tugas, bentrok, dan jadwal per jam

- **Tampilannya sama dengan satu proyek**, memakai komponen yang sama, supaya cukup belajar satu cara. Bentrok bukan tampilan, jadi hanya muncul sebagai tombol merah kalau memang ada.
- **Papan gabungan dikelompokkan menurut jenis kolom** (`lib/all-board.ts`), karena nama kolom tiap proyek bisa berbeda. Kartu yang digeser masuk ke kolom sejenis di proyeknya sendiri; kalau proyeknya tidak punya, lajurnya diredupkan selagi kartunya dibawa. Urutannya selalu mengikuti tenggat, karena urutan manual milik kolom tiap proyek.
- **Kolom Selesai di sana hanya seminggu terakhir.** Tanggal selesainya dibaca dari catatan pindah kolom, bukan dari `updated_at`, supaya mengubah judul tugas lama tidak menaikkannya lagi.
- **Bentrok dihitung di satu tempat** (`packages/shared/src/clash.ts`), dipakai halaman Semua tugas, Gantt, dan alat MCP `find_clashes`. Ada empat macam: dua sesi di jam yang sama, lebih dari 8 jam sehari, bekerja saat sedang cuti, dan mulai sebelum yang ditunggu selesai. Di layar semuanya disebut "bentrok", bukan tabrakan atau bertumpuk.
- **Hanya yang pasti yang disebut bentrok.** Beberapa tugas kecil di hari yang sama itu biasa. Tugas yang lamanya tidak diketahui tidak ikut dijumlahkan, karena kalau dianggap seharian tandanya muncul di mana-mana dan tidak dibaca lagi.
- **Induk tidak dihitung** saat subtugasnya dipegang orang yang sama, karena pekerjaannya itu-itu juga.
- **Tugas tanpa penanggung jawab** dianggap milik satu-satunya anggota kalau timnya cuma satu orang.
- **Jadwal per jam adalah rencana, bukan catatan waktu.** Disimpan terpisah (`work_blocks`), tidak mengubah tanggal tugas, dan tidak masuk laporan waktu.
- **Menandai selesai cukup sekali tekan dari jadwal.** Centangnya selalu tampak di baloknya, juga di HP. Menekan baloknya membuka kartu kecil di sampingnya: selesai, ganti status, dan jamnya, tanpa membuka tugasnya. Menekan tempat kosong selagi kartunya terbuka hanya menutup kartunya.
- **Yang belum selesai dilanjutkan tanpa menduplikat tugasnya.** Satu tugas boleh punya beberapa sesi: jam yang sudah dijalani tetap di tempatnya, lanjutannya jadi sesi baru. Melanjutkan selalu dipilih dengan sengaja, lewat kartu jam, menu, atau Ctrl yang ditahan sambil menggeser. Geseran biasa selalu memindahkan, juga untuk jam yang sudah lewat, karena sering memang belum dikerjakan sama sekali. Hanya sesi terakhir yang menunggu dicentang; yang sudah ada lanjutannya diberi panah.
- **Jadwal orang lain untuk proyek yang tidak bisa dibuka** tetap terlihat, tapi hanya "Terisi" tanpa nama tugasnya. Jadi orang tahu jamnya terpakai tanpa tahu untuk apa.
- **Kotak yang sedang digeser tidak dihapus dari tempat asalnya** (`components/hour-grid.tsx`). Di layar sentuh, menghapusnya membuat browser membatalkan geserannya. Kalau minggunya berganti selagi diseret, kotaknya memang hilang, jadi geserannya dipegang oleh pembungkusnya (`setPointerCapture`) dan pendengar sentuhnya dipasang di elemen yang disentuh.
- **Menyeret ke minggu lain lewat tepi** (`hooks/use-carry.ts`): kursor yang diam sebentar di tombol bertanda `data-tahan` menekannya. Tempat menaruh cukup diberi `data-tanggal` atau `data-buang`, jadi kalender kecil, deret hari, dan tampilan bulan memakai cara yang sama.
- **Sesi boleh lewat tenggat, tapi selalu terlihat.** Tenggat adalah kapan harus jadi, jadwal adalah kapan dikerjakan, jadi tenggatnya tidak ikut mundur sendiri. Setiap cara membuat, menggeser, atau melanjutkan sesi menyebutkannya dan menawarkan "Undur tenggat" sampai sesi terakhirnya. Tandanya menetap di balok, kartu, dan halaman tugasnya sampai tenggatnya diundur atau tugasnya selesai.
- **Sematan proyek milik masing-masing orang**, tidak mengubah urutan menu orang lain.

### Menu cepat, pintasan, dan tempat sampah

- **Satu menu untuk semua layar** (`components/quick-menu.tsx`). Layar cukup menandai bendanya: `data-tugas`, `data-block`, `data-proyek`, atau `data-kolom`. Klik kanan, tombol titik tiga, dan jari yang ditahan membuka menu yang sama.
- **Yang bisa digeser dengan jari diberi `data-seret`** dan membuka menunya sendiri saat dilepas tanpa digeser. Kalau tidak, menunya muncul di tengah geseran.
- **Pintasan berlaku untuk tugas yang ditunjuk mouse atau yang difokus**, mana yang terakhir dipakai. Fokus yang tidak tampak di layar tidak dihitung, supaya tidak ada tugas yang berubah tanpa disangka.
- **Tombol halaman memasang pintasannya sendiri** lewat `aria-keyshortcuts` (`components/shortcuts.tsx`), jadi menambah pintasan tidak perlu menyentuh penangkap tombolnya.
- **Tugas yang dihapus disimpan utuh sebagai satu baris** di tabel `trash`: tugasnya, subtugasnya, komentar, waktu, dan jadwalnya. Jadi semua layar dan laporan tidak perlu tahu ada tugas yang terhapus. Yang orang atau labelnya sudah tidak ada dikembalikan tanpa itu.
- **Yang tidak boleh menghapus tugas orang lain** hanya melihat hapusannya sendiri di tempat sampah.

### Pindah proyek

- **Tugas pindah bersama semua isinya**: subtugas, komentar, waktu, lampiran, jadwal. Kolomnya dicari yang artinya sama di proyek tujuan, dan yang di backlog tetap di backlog.
- **Kodenya ikut berganti, tapi kode lama tetap dikenali** di pencarian dan MCP (tabel `task_origins`). Nomor lamanya tidak dipakai tugas lain, jadi kalau dikembalikan ia mendapat kode yang sama.
- **Tidak ada yang jadi terlihat oleh orang baru tanpa disadari.** Yang tidak bisa membuka proyek tujuan dilepas dari tugasnya, dan komentar atau lampiran yang tadinya terbuka untuk klien ditutup kalau kliennya berbeda.

### Terasa cepat walau servernya jauh

- **Perubahan tampil dulu, baru dikirim.** `useTaskEdit` untuk tugas, dan isian `show` di `useSend` untuk yang lain. Kalau server menolak, data dari server mengembalikannya.
- **Saat dibuka, isi halaman diminta bersamaan dengan pertanyaan siapa yang masuk** (`warm`), dengan menebak dari yang terakhir masuk di perangkat itu. Halaman lain yang sering dibuka diambil diam-diam setelahnya (`prepare`).

### Dipasang di HP

- **Yang disimpan di perangkat hanya kerangka aplikasinya** (`src/sw.js`): kode, huruf, dan ikon. Isi tim tidak pernah disimpan, supaya tidak tertinggal di HP yang dipinjam atau hilang.
- **Versi baru dipakai sendiri kalau aplikasinya baru dibuka.** Kalau sudah disentuh, muncul tawaran memuat ulang, karena bisa jadi sedang mengetik.
- **Layar pendek punya varian sendiri** (`short:`), terutama untuk HP yang dimiringkan.

### Jendela kecil di desktop

- **Isinya halaman web biasa** (`/sekarang`, `pages/now.tsx`), aplikasinya hanya bingkai. Jadi perubahan tampilan ikut terkirim bersama webnya, tanpa memasang ulang aplikasi.
- **Yang tampil ditentukan satu fungsi** (`focusAt` di `lib/day-plan.ts`): yang sedang jalan, lalu yang jamnya baru habis, lalu yang berikutnya. Setelah setengah jam tidak dijawab, yang habis turun jadi baris kecil supaya tidak mengganggu terus.
- **Halaman dari server hanya boleh menggeser, mengubah ukuran, dan menyembunyikan jendelanya.** Izinnya dibuat saat tersambung, khusus untuk alamat yang diisi orangnya. Link apa pun dibuka di browser, bukan di jendela itu.
- **Alamatnya harus https**, kecuali server di komputer sendiri, karena kata sandi diketik di sana.

### Daftar yang memanjang

- **Semua daftar yang bisa terus bertambah dibuka sebagian dulu** (`components/fold.tsx`), supaya yang di bawahnya tidak terdorong jauh. Yang belum diputuskan tidak pernah dilipat, dan yang baru ditambahkan selalu terlihat.
- **Riwayat terpisah dari komentar**, dan perubahan sejenis yang beruntun jadi satu baris (`mergeActivities`). Di databasenya semua catatan tetap utuh.
- **Tugas yang diselesaikan lewat menu atau centang masuk ke atas kolom selesai**, bukan ke bawah yang sudah lama selesai. Kalau digeser sendiri, tempatnya mengikuti jari.

### Absensi

- **Jam absen selalu dari server**, bukan dari perangkat.
- **Tempat kerja diatur sekali untuk satu tim**: Remote, Di kantor, atau Campuran. Hanya tim campuran yang memilih tempat saat absen. Di dua pilihan lain server yang menentukan, apa pun yang dikirim.
- **Absen selalu ditanya dulu**, karena hanya admin yang bisa membetulkannya.
- **Izin bisa dicatatkan untuk orang lain** oleh yang berhak memutuskan, misalnya yang mengabari lewat telepon. Langsung disetujui, dan orangnya diberi tahu.
- **Keterlambatan disimpan saat absen**, dan hari kerja yang lama ikut dicatat. Mengubah jam atau hari kerja tidak mengubah rekap yang sudah lewat.
- **Masa tidak ikut absensi dicatat.** Orang yang keluar tetap ada di rekap bulan-bulannya, dan hari setelah dia keluar tidak dihitung tanpa kabar.
- **Lokasi hanya diminta** saat absen di kantor dan hanya kalau titik kantor diisi. Lokasi dari browser bisa dipalsukan, jadi anggap sebagai pengingat, bukan bukti.
- **Pulang lewat tengah malam** masih dihitung ke hari masuknya, sampai 16 jam. Setelah itu dianggap lupa absen pulang.
- **MCP tidak bisa absen dan tidak bisa memutuskan izin**, supaya keduanya tetap dilakukan orangnya.

### Asisten AI (MCP)

- **Alat yang ditawarkan mengikuti akses pemilik kuncinya.** Yang tidak bisa dipakai tidak ikut ditawarkan, dan servicenya tetap memeriksa lagi.
- **Mengatur orang, peran, kunci, kata sandi, dan pengaturan tim hanya lewat halaman web.** Teks di tugas atau komentar bisa memuat perintah untuk asistennya, jadi yang bisa mengubah siapa boleh apa tidak diberikan.
- **Isian yang tidak dikenal ditolak**, bukan diabaikan. Salah nama isian yang diam-diam dilewati membuat asisten mengira pekerjaannya sudah jadi.
- Proyek dan tugas boleh disebut dengan kodenya (`WK`, `WK-12`), karena itu yang terbaca orang di layar.

### Berkas

- **Isi berkas tidak lewat server.** Server hanya memberi alamat unggah dan baca yang berlaku sebentar, lalu browser berhubungan langsung dengan R2. Selama R2 belum diisi, alamat yang sama bentuknya mengarah ke server sendiri.
- Izin mengunggah tidak bisa ditarik lagi. Jadi lampiran yang dihapus sebelum lewat sejam masih dihitung dalam batas penyimpanan sampai sejam, lalu dibersihkan sekali lagi.
- Hanya gambar, PDF, video, suara, dan teks biasa yang dibuka di browser. Yang lain selalu diunduh, karena HTML atau SVG bisa memuat skrip.

### Keamanan

- Yang belum masuk hanya boleh mengirim isian kecil (16 KB). Batas 512 KB baru berlaku setelah orangnya dikenali.
- Percobaan masuk dibatasi per email dan per jaringan. Mengganti kata sandi mengeluarkan perangkat lain dan mematikan kunci MCP.
- Nomor WhatsApp baru tersimpan setelah kode yang dikirim ke nomor itu dimasukkan.
- Perangkat yang menerima pengingat terikat ke sesi masuknya. Begitu keluar, dikeluarkan, atau mengganti kata sandi, perangkat itu berhenti menerima judul tugas.
- Alamat pengingat dikirim oleh browser, jadi server hanya mau menghubungi layanan notifikasi yang dikenal (`lib/push.ts`), bukan alamat sembarang.
- Di alamat https, server menolak jalan sebelum `SETUP_CODE` diisi, supaya akun pemilik tidak bisa dibuat orang lain.

### Lama waktu yang diketik

Angka saja sampai 8 dibaca jam, di atas itu menit. Orang yang mengetik "2" setelah bekerja maksudnya dua jam. Hasil bacaannya selalu tampil di bawah isiannya.

## Batasnya

- **Satu proses server.** Kabar langsung (`lib/events.ts`), batas percobaan masuk, dan pekerjaan berkala menganggap hanya ada satu. Untuk lebih dari satu proses, ketiganya perlu dipindah ke Postgres.
- **Zona waktu web tetap WIB** (`apps/web/src/lib/format.ts`).
- Tanpa internet, aplikasinya terbuka tapi isinya tidak bisa dimuat. Perubahan yang dibuat saat putus dikirim begitu tersambung, selama aplikasinya tidak ditutup.
- Belum ada: persetujuan izin bertingkat dan hitungan gaji.
