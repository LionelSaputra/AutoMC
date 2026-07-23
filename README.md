# Mineflayer OneBlock Profit Optimization Bot 🚀

Bot Node.js berbasis [Mineflayer](https://github.com/PrismarineJS/mineflayer) yang dirancang khusus untuk otomatisasi penambangan OneBlock dan optimasi keuntungan ekonomi di server Minecraft.

---

## 🛠️ Fitur Utama

1. **Konfigurasi Fleksibel (`config.json`)**
   - Mendukung kredensial server, koordinat posisi OneBlock & Chest penampungan, serta penyesuaian mode strategi.
2. **Algoritma Keuntungan Ekonomi (`ProfitEngine`)**
   - Mode Strategi: `FAST_SELL`, `PROFIT_CALCULATOR`, atau `HYBRID`.
   - **High Value / Rare Items**: Disimpan ke Chest penampungan secara otomatis.
   - **Commodity Items**: Dijual secara otomatis menggunakan perintah `/sell all`.
3. **Modul Eksekusi Penambangan (`Miner`)**
   - Penambangan kontinyu di posisi koordinat OneBlock.
   - **Auto-equip**: Otomatis memilih alat tercepat (Pickaxe/Axe/Shovel) di inventaris berdasarkan material blok.
4. **Manajemen Inventaris & Auto-Sell (`InventoryManager`)**
   - Monitoring kapasitas inventaris secara real-time.
   - Trigger otomatis saat kapasitas inventaris mencapai ambang batas (misal: 80%).
5. **Auto-Reconnect & Robust Error Handling**
   - Sistem pemulihan otomatis jika koneksi terputus (*kicked* / server restart).

---

## 📁 Struktur Proyek

```text
.
├── config.json          # Konfigurasi server, lokasi OneBlock/Chest, dan daftar harga
├── index.js             # Entry point utama & manajemen siklus koneksi bot
├── package.json         # Dependensi proyek
├── src/
│   ├── inventoryManager.js  # Monitoring kapasitas & pemicu transaksi sell/chest
│   ├── miner.js             # Loop penambangan & auto-equip alat tambang
│   └── profitEngine.js      # Evaluasi nilai item & logika penentu aksi (Sell vs Store)
└── README.md            # Dokumentasi panduan penggunaan
```

---

## 🚀 Cara Menjalankan

### 1. Prasyarat
- **Node.js**: Versi 16 atau lebih baru.

### 2. Instalasi Dependensi
Jalankan perintah berikut pada terminal di folder proyek:
```bash
npm install
```

### 3. Pengaturan Konfigurasi (`config.json`)
Sesuaikan file `config.json` dengan detail server Anda:
- `server.host` & `server.port`: Alamat server Minecraft.
- `server.username`: Nama akun bot.
- `oneblock`: Koordinat lokasi blok OneBlock (`x`, `y`, `z`).
- `chest`: Koordinat chest tempat menyimpan barang berharga.
- `pricing`: Daftar item barang berharga (`RARE`) vs komoditas biasa (`COMMODITY`).

### 4. Menjalankan Bot
```bash
npm start
```
Atau:
```bash
node index.js
```

---

## 📋 Penjelasan Mode Strategi

- **`HYBRID` (Rekomendasi)**: Menjual barang komoditas umum saat inventaris 80% penuh, dan menyimpan barang bernilai tinggi (ores, diamonds, debris) ke dalam Chest.
- **`FAST_SELL`**: Berfokus pada kecepatan pembersihan inventaris dengan menjual sebagian besar item secara langsung.
- **`PROFIT_CALCULATOR`**: Membandingkan keuntungan item mentah vs item hasil olahan/crafting sebelum memutuskan tindakan.
