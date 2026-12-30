# API Kalender Akademik Kabupaten Bandung Barat

API JSON statis berisi jadwal **Kalender Pendidikan Dinas Pendidikan Kabupaten Bandung Barat (KBB)**. Gratis, publik, tanpa API key.

Data diperbarui otomatis setiap minggu (Senin pukul 01.00 WIB) melalui GitHub Actions.

---

## 1. Daftar Endpoint

Salin langsung URL di bawah ini untuk mengambil data:

| Data | URL |
| --- | --- |
| Daftar tahun ajaran | `https://raw.githubusercontent.com/arv-fazriansyah/api-kalender-akademik-kabupaten-bandung-barat/main/data/kalender.json` |
| Tahun ajaran 2024/2025 | `https://raw.githubusercontent.com/arv-fazriansyah/api-kalender-akademik-kabupaten-bandung-barat/main/data/2425.json` |
| Tahun ajaran 2025/2026 | `https://raw.githubusercontent.com/arv-fazriansyah/api-kalender-akademik-kabupaten-bandung-barat/main/data/2526.json` |
| Tahun ajaran 2026/2027 | `https://raw.githubusercontent.com/arv-fazriansyah/api-kalender-akademik-kabupaten-bandung-barat/main/data/2627.json` |

> **Pola nama file:** `<2 digit tahun awal><2 digit tahun akhir>.json`  
> Contoh: tahun ajaran `2026/2027` → `2627.json`.

---

## 2. Contoh Penggunaan

### cURL

```bash
curl https://raw.githubusercontent.com/arv-fazriansyah/api-kalender-akademik-kabupaten-bandung-barat/main/data/2627.json
```

### JavaScript / Node.js (`fetch`)

```js
const url =
  'https://raw.githubusercontent.com/arv-fazriansyah/api-kalender-akademik-kabupaten-bandung-barat/main/data/2627.json';

const res = await fetch(url);
const data = await res.json();

console.log(data.tahun_ajaran); // "2026/2027"
for (const item of data.kegiatan) {
  console.log(`${item.tanggal} - ${item.kegiatan}`);
}
```

### Python (`requests`)

```python
import requests

url = "https://raw.githubusercontent.com/arv-fazriansyah/api-kalender-akademik-kabupaten-bandung-barat/main/data/2627.json"
data = requests.get(url).json()

print(data["tahun_ajaran"])  # 2026/2027
for item in data["kegiatan"]:
    print(f"{item['tanggal']} - {item['kegiatan']}")
```

---

## 3. Struktur Response JSON

### `kalender.json` (Indeks)

Gunakan file ini jika ingin mengetahui daftar tahun ajaran yang tersedia secara dinamis.

```json
{
  "sumber": "Dinas Pendidikan Kabupaten Bandung Barat (Disdik KBB)",
  "diambil_pada": "2026-12-30T16:44:25.036Z",
  "jumlah": 3,
  "tahun_ajaran": ["2627", "2526", "2425"]
}
```

### `<tahun>.json` (Detail Jadwal)

```json
{
  "tahun_ajaran": "2026/2027",
  "sumber_post": "https://disdikkbb.org/disdik-kbb-terbitkan-kalender-pendidikan-tahun-pelajaran-2026-2027/",
  "link_dokumen": "https://drive.google.com/drive/folders/1lemsBgEgwk1Ron9B9WoLhjvaVw3zhWlM?usp=sharing",
  "kegiatan": [
    {
      "tanggal": "13 Juli 2026",
      "kegiatan": "Hari pertama masuk sekolah Semester 1"
    }
  ]
}
```

| Field | Keterangan |
| --- | --- |
| `tahun_ajaran` | Label tahun ajaran (contoh: `2026/2027`) |
| `sumber_post` | Tautan artikel resmi Disdik KBB |
| `link_dokumen` | Tautan dokumen PDF / Google Drive resmi (jika ada) |
| `kegiatan` | Daftar jadwal akademik |
| `kegiatan[].tanggal` | Tanggal atau rentang waktu pelaksanaan (bahasa Indonesia) |
| `kegiatan[].kegiatan` | Nama kegiatan atau hari libur |

---

## 4. Menjalankan Scraper di Lokal (Opsional)

Tidak perlu dijalankan jika hanya ingin memakai data JSON di atas.

```bash
git clone https://github.com/arv-fazriansyah/api-kalender-akademik-kabupaten-bandung-barat.git
cd api-kalender-akademik-kabupaten-bandung-barat
npm ci
node script/scrape.js
```

Hasil terbaru akan ditulis ke folder `data/`.

---

## Sumber Data

- Situs Resmi: [disdikkbb.org](https://disdikkbb.org/)
- WordPress REST API Disdik KBB
