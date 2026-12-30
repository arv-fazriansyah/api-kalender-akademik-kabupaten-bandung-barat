# API Kalender Akademik Kabupaten Bandung Barat

Data **Kalender Pendidikan Dinas Pendidikan Kabupaten Bandung Barat (KBB)** dalam bentuk JSON statis.

---

## Endpoint

Base URL:

```
https://raw.githubusercontent.com/arv-fazriansyah/api-kalender-akademik-kabupaten-bandung-barat/main/data/
```

| File | Keterangan |
| --- | --- |
| `kalender.json` | Indeks semua tahun ajaran yang tersedia |
| `2425.json` | Kalender tahun ajaran 2024/2025 |
| `2526.json` | Kalender tahun ajaran 2025/2026 |
| `2627.json` | Kalender tahun ajaran 2026/2027 |

Contoh:

```bash
curl https://raw.githubusercontent.com/arv-fazriansyah/api-kalender-akademik-kabupaten-bandung-barat/main/data/kalender.json
```

---

## Format Data

Setiap file tahun ajaran berisi objek JSON dengan struktur:

```json
{
  "tahun_ajaran": "2026/2027",
  "sumber_post": "https://disdikkbb.org/...",
  "link_dokumen": "https://drive.google.com/...",
  "kegiatan": [
    {
      "tanggal": "13 Juli 2026",
      "kegiatan": "Hari pertama masuk sekolah Semester 1"
    }
  ]
}
```

---

## Menjalankan Scraper

```bash
npm ci
node script/scrape.js
```

---

## Sumber

- Situs Resmi: [disdikkbb.org](https://disdikkbb.org/)
- WordPress REST API Disdik KBB
