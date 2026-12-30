fn main() {
    // Didaftarkan satu per satu, supaya halaman dari server hanya bisa memanggil yang diizinkan di src/main.rs.
    let commands = tauri_build::AppManifest::new().commands(&["keadaan", "rapikan", "simpan", "masuk", "ukuran", "sembunyi"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)).expect("gagal menyiapkan aplikasi");
}
