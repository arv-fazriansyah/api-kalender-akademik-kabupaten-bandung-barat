const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { PDFParse } = require('pdf-parse');

const dataDir = path.join(__dirname, '../data');
const postsUrl =
  'https://disdikkbb.org/wp-json/wp/v2/posts?search=kalender%20pendidikan&per_page=10';

const USER_AGENT = 'Mozilla/5.0 (compatible; KaldikKBBScraper/1.0)';
const MAX_REDIRECTS = 8;

const MONTHS =
  'Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember';

// Tanggal lengkap / rentang tanggal / rentang bulan di awal baris
const DATE_PREFIX_RE = new RegExp(
  `^(` +
    // Rentang hari dengan "dan", mis: "13-17 dan 20-21 Juli 2026"
    `\\d{1,2}\\s*[-–]\\s*\\d{1,2}\\s+dan\\s+\\d{1,2}\\s*[-–]\\s*\\d{1,2}\\s+(?:${MONTHS})(?:\\s+\\d{4,5})?` +
    `|` +
    // Tanggal tunggal / rentang hari / rentang lintas bulan & tahun
    `\\d{1,2}(?:\\s*[-–/]\\s*\\d{1,2})?\\s+(?:${MONTHS})(?:\\s+\\d{4,5})?(?:\\s*(?:[-–]|s\\.d\\.?)\\s*\\d{1,2}\\s+(?:${MONTHS})(?:\\s+\\d{4,5})?)?` +
    `|` +
    // Rentang bulan saja, mis: "Juni – Juli 2025", "Januari s.d Februari"
    `(?:${MONTHS})(?:\\s+\\d{4,5})?\\s*(?:[-–]|s\\.d\\.?|hingga)\\s*(?:${MONTHS})(?:\\s+\\d{4,5})?` +
    `|` +
    // Bulan + tahun, mis: "April 2027"
    `(?:${MONTHS})\\s+\\d{4,5}` +
  `)\\b`,
  'i'
);

const DANGLING_RANGE_END_RE = /(?:-|–|s\.d\.?)\s*$/i;
const DANGLING_DATE_NO_YEAR_RE = new RegExp(`(?:-|–|s\\.d\\.?)\\s*\\d{1,2}\\s+(?:${MONTHS})\\s*$`, 'i');
const STANDALONE_YEAR_RE = /^(\d{4,5})(?:\s+(.*))?$/;

// ---------- HTTP helpers (dukung redirect relatif & http->https) ----------
function downloadBuffer(url, depth = 0) {
  if (depth > MAX_REDIRECTS) {
    return Promise.reject(new Error(`Terlalu banyak redirect untuk ${url}`));
  }
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    client
      .get(url, { headers: { 'User-Agent': USER_AGENT } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          const nextUrl = new URL(res.headers.location, url).href;
          res.resume();
          return downloadBuffer(nextUrl, depth + 1).then(resolve, reject);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} untuk ${url}`));
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      })
      .on('error', reject);
  });
}

async function getBufferAsString(url) {
  const buf = await downloadBuffer(url);
  return buf.toString('utf8');
}

// ---------- Utilitas normalisasi teks ----------
function decodeEntities(str) {
  return String(str || '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '–')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanTanggal(tanggal, validYears) {
  let out = decodeEntities(tanggal)
    .replace(/\s+/g, ' ')
    .replace(/[.]+$/, '')
    .replace(/\s*[-–]\s*/g, ' – ')
    .replace(/(\d)\s*\/\s*(\d)/g, '$1/$2')
    .trim();

  // Perbaiki typo 5 digit tahun di PDF resmi (mis. "20206" -> "2026")
  if (validYears && validYears.length) {
    out = out.replace(/\b(\d{5})\b/g, (tok) => {
      const match = validYears.find((y) => {
        const yStr = String(y);
        return (
          tok.length === 5 &&
          [0, 1, 2, 3, 4].some((idx) => tok.slice(0, idx) + tok.slice(idx + 1) === yStr)
        );
      });
      return match ? String(match) : tok;
    });
  }
  return out;
}

function cleanKegiatan(kegiatan) {
  return decodeEntities(kegiatan)
    // Hapus penanda catatan kaki seperti "*)", "**)", "***)", atau "*" di akhir kalimat
    .replace(/^\s*\*+\)\s*/, '')
    .replace(/\s*\*+\)?\s*$/, '')
    .replace(/\s*\*+\)\s*/g, ' ')
    .replace(/\s*\(\s*\)\s*/g, ' ')
    .replace(/^[:\-–\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeKey(str) {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function deduplicateEvents(events) {
  const result = [];
  const seen = new Set();
  for (const ev of events) {
    const key = `${normalizeKey(ev.tanggal)}|${normalizeKey(ev.kegiatan)}`;
    if (!ev.tanggal || !ev.kegiatan || seen.has(key)) continue;
    seen.add(key);
    result.push(ev);
  }
  return result;
}

// ---------- Resolusi link dokumen menjadi daftar URL unduhan langsung ----------
async function resolveDownloadUrls(link) {
  if (!link) return [];
  if (link.includes('drive.google.com/drive/folders/')) {
    const folderMatch = link.match(/folders\/([a-zA-Z0-9_-]+)/);
    if (!folderMatch) return [];
    const html = await getBufferAsString(
      `https://drive.google.com/embeddedfolderview?id=${folderMatch[1]}`
    );
    const urls = [];
    const re =
      /href="https:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)[^"]*"[\s\S]*?flip-entry-title">([^<]+)</g;
    let m;
    while ((m = re.exec(html)) !== null) {
      const [, id, title] = m;
      // Abaikan file yang jelas bukan PDF kalender pendidikan
      if (/\.zip$/i.test(title)) continue;
      if (!/kaldik|kalender|pendidikan/i.test(title) && /\.pdf$/i.test(title)) continue;
      urls.push(`https://drive.google.com/uc?export=download&id=${id}`);
    }
    return [...new Set(urls)];
  }
  if (link.includes('drive.google.com/file/d/')) {
    const fileMatch = link.match(/file\/d\/([a-zA-Z0-9_-]+)/);
    if (!fileMatch) return [];
    return [`https://drive.google.com/uc?export=download&id=${fileMatch[1]}`];
  }
  return [link];
}

// ---------- Ekstrak jadwal dari teks PDF (line-by-line) ----------
function isNoiseLine(line) {
  if (!line) return true;
  if (/^--\s*\d+\s*of\s*\d+\s*--$/i.test(line)) return true;
  if (/^Dokumen ini telah ditandatangani/i.test(line)) return true;
  if (/^diterbitkan oleh Balai Sertifikasi/i.test(line)) return true;
  if (/^Dokumen digital yang asli/i.test(line)) return true;
  if (/^Bandung Barat,?\s+\d{1,2}\s+/i.test(line)) return true;
  if (/^\*+\)\s+/.test(line)) return true;
  if (/^(kelulusan|Ramadan\s+\d{4}|adalah tanggal|dan administrasi|dilaksanakan rapat|pada tanggal)/i.test(line)) {
    return true;
  }
  if (/^(Nomor|Sifat|Lampiran|Hal)\s*:/i.test(line)) return true;
  if (/^(Tanggal\s+Kegiatan|Keterangan(\s+Semester\s*\d+)?|Lampiran\s*\d+)$/i.test(line)) return true;
  return false;
}

function extractEventsFromPdfText(text, validYears = []) {
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim());

  // Pilih baris di dalam blok "Keterangan" -> "Tanggal Kegiatan" bila tersedia
  const sectionLines = [];
  let inTable = false;
  for (const line of rawLines) {
    if (/^--\s*\d+\s*of\s*\d+\s*--$/i.test(line)) continue;
    if (/^Tanggal\s+Kegiatan$/i.test(line)) {
      inTable = true;
      continue;
    }
    if (inTable) {
      if (
        /^Bandung Barat,?\s+\d{1,2}\s+/i.test(line) ||
        /^Kalender Pendidikan\b/i.test(line) ||
        /^SEMESTER\s*\d+$/i.test(line) ||
        /^PRAKIRAAN JADWAL\b/i.test(line) ||
        /^Dokumen ini telah ditandatangani/i.test(line) ||
        /^\*+\)\s+/.test(line)
      ) {
        inTable = false;
        continue;
      }
      sectionLines.push(line);
    }
  }

  // Gunakan baris tabel Keterangan bila ada; kalau tidak, fallback ke semua baris non-noise
  const linesToParse = sectionLines.length > 0 ? sectionLines : rawLines;
  const events = [];
  let current = null;
  let expectingYear = false;

  const flush = () => {
    if (!current) return;
    const tanggal = cleanTanggal(current.tanggal, validYears);
    const kegiatan = cleanKegiatan(current.kegiatan);
    if (
      tanggal &&
      kegiatan &&
      kegiatan.length >= 3 &&
      kegiatan.length <= 160 &&
      !/^(tentang Pedoman|Nomor|Sifat|Lampiran|Hal)\b/i.test(kegiatan)
    ) {
      events.push({ tanggal, kegiatan });
    }
    current = null;
    expectingYear = false;
  };

  for (const rawLine of linesToParse) {
    const line = rawLine.trim();
    if (isNoiseLine(line)) {
      if (
        /^Bandung Barat/i.test(line) ||
        /^\*+\)\s+/.test(line) ||
        /^Dokumen ini telah ditandatangani/i.test(line)
      ) {
        flush();
      }
      continue;
    }

    // Lanjutan tahun untuk rentang tanggal yang terpotong ke baris berikutnya
    if (expectingYear && current) {
      const ym = line.match(STANDALONE_YEAR_RE);
      if (ym) {
        current.tanggal = `${current.tanggal} ${ym[1]}`;
        expectingYear = false;
        if (ym[2]) current.kegiatan = `${current.kegiatan} ${ym[2]}`.trim();
        continue;
      }
      expectingYear = false;
    }

    // Baris dimulai dengan tanggal / rentang tanggal
    const dm = line.match(DATE_PREFIX_RE);
    if (dm) {
      // Hindari header surat atau paragraf pembuka di mode fallback
      if (
        sectionLines.length === 0 &&
        /\b(tentang Pedoman|surat dari|Berdasarkan|sehubungan dengan)\b/i.test(line)
      ) {
        continue;
      }
      flush();
      const tanggal = dm[1].trim();
      const rest = line.slice(dm[0].length).trim();
      current = { tanggal, kegiatan: rest };
      expectingYear =
        !rest &&
        (DANGLING_RANGE_END_RE.test(tanggal) || DANGLING_DATE_NO_YEAR_RE.test(tanggal));
      continue;
    }

    // Baris lanjutan dari kegiatan sebelumnya
    if (current) {
      // Bila baris baru tampak seperti baris angka kalender grid, hentikan
      if (/^\d{1,2}(\s+\d{1,2})+$/.test(line)) {
        flush();
        continue;
      }
      current.kegiatan = `${current.kegiatan} ${line}`.trim();
    }
  }
  flush();

  return deduplicateEvents(events);
}

async function parsePdf(buffer) {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return result.text || '';
  } finally {
    parser.destroy();
  }
}

// ---------- Ekstrak tabel <table> dari HTML blog ----------
function extractEventsFromHtmlTable(html, validYears = []) {
  const events = [];
  const tableRe = /<table[\s\S]*?<\/table>/gi;
  let tableMatch;

  while ((tableMatch = tableRe.exec(html)) !== null) {
    const tableHtml = tableMatch[0];
    const rows = [...tableHtml.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((m) => m[0]);
    if (rows.length < 2) continue;

    let kegiatanIdx = -1;
    let tanggalIdx = -1;

    for (const row of rows) {
      const headers = [...row.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((m) =>
        stripTags(m[1]).toLowerCase()
      );
      if (headers.length > 0) {
        headers.forEach((h, i) => {
          if (kegiatanIdx === -1 && /kegiatan|agenda|uraian/.test(h)) kegiatanIdx = i;
          if (tanggalIdx === -1 && /tanggal|waktu|pelaksanaan|jadwal/.test(h)) tanggalIdx = i;
        });
        continue;
      }

      const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => stripTags(m[1]));
      if (cells.length < 2) continue;

      let kegiatan = '';
      let tanggal = '';
      if (kegiatanIdx !== -1 && tanggalIdx !== -1 && cells[kegiatanIdx] && cells[tanggalIdx]) {
        kegiatan = cells[kegiatanIdx];
        tanggal = cells[tanggalIdx];
      } else if (cells.length >= 3) {
        // Pola umum: No | Kegiatan | Waktu Pelaksanaan
        kegiatan = cells[1];
        tanggal = cells[2];
      } else {
        kegiatan = cells[0];
        tanggal = cells[1];
      }

      tanggal = cleanTanggal(tanggal, validYears);
      kegiatan = cleanKegiatan(kegiatan);
      if (tanggal && kegiatan && kegiatan.length >= 3) {
        events.push({ tanggal, kegiatan });
      }
    }
  }

  return deduplicateEvents(events);
}

// ---------- Ekstrak list <li> dari HTML blog (fallback) ----------
function extractEventsFromHtmlList(html, validYears = []) {
  const clean = decodeEntities(html).replace(/–|—/g, '–');
  const events = [];
  const regexLi = /<li>\s*(?:<strong>)?([\s\S]*?)(?:<\/strong>)?\s*[:]\s*([^<]+)<\/li>/gi;
  let match;
  while ((match = regexLi.exec(clean)) !== null) {
    const kegiatan = cleanKegiatan(stripTags(match[1]));
    const tanggal = cleanTanggal(stripTags(match[2]), validYears);
    if (kegiatan && tanggal && kegiatan.length >= 4 && !/^(SMA|SMK|SD|SMP|SDLB|SMPLB|SMALB)/i.test(kegiatan)) {
      events.push({ tanggal, kegiatan });
    }
  }
  return deduplicateEvents(events);
}

function findDocumentLink(html) {
  const hrefRegex = /href="([^"]+)"/g;
  let m;
  const links = [];
  while ((m = hrefRegex.exec(html)) !== null) links.push(m[1]);
  return (
    links.find((l) => l.includes('drive.google.com') || l.includes('docs.google.com')) ||
    links.find((l) => l.toLowerCase().endsWith('.pdf')) ||
    null
  );
}

// Skor relevansi post agar postingan resmi KBB tidak tertimpa postingan Provinsi / SE Nataru
function scorePost(title) {
  const t = title.toLowerCase();
  if (!/kalender\s+pendidikan/.test(t)) return -1;
  let score = 10;
  if (/\bkbb\b|kab\.?\s*bandung\s*barat/.test(t)) score += 100;
  if (/jawa\s*barat|\bjabar\b/.test(t) && !/\bkbb\b|bandung\s*barat/.test(t)) score -= 50;
  return score;
}

// ---------- Utama ----------
(async () => {
  let posts;
  try {
    posts = JSON.parse(await getBufferAsString(postsUrl));
  } catch (e) {
    console.error('Gagal mengambil post dari WordPress API:', e.message);
    process.exit(1);
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const bestBySlug = new Map();

  for (const post of posts) {
    const title = decodeEntities(post.title?.rendered || '');
    const relevance = scorePost(title);
    if (relevance < 0) continue;

    const yearMatch = title.match(/(\d{4})[/-](\d{4})/);
    if (!yearMatch) continue;

    const validYears = [Number(yearMatch[1]), Number(yearMatch[2])];
    const shortSlug = `${yearMatch[1].slice(2)}${yearMatch[2].slice(2)}`;
    const fullTahunAjaran = `${yearMatch[1]}/${yearMatch[2]}`;
    const html = post.content?.rendered || '';
    const docLink = findDocumentLink(html);

    let events = extractEventsFromHtmlTable(html, validYears);
    if (events.length === 0) {
      events = extractEventsFromHtmlList(html, validYears);
    }

    if (docLink) {
      let dlUrls = [];
      try {
        dlUrls = await resolveDownloadUrls(docLink);
      } catch (e) {
        console.log(`  Gagal membuka dokumen ${fullTahunAjaran}: ${e.message}`);
      }
      for (const dlUrl of dlUrls) {
        try {
          console.log(`Mengunduh dokumen ${fullTahunAjaran}: ${dlUrl}`);
          const buf = await downloadBuffer(dlUrl);
          if (!(buf.length > 4 && buf.slice(0, 4).toString() === '%PDF')) {
            console.log('  Peringatan: respons bukan PDF, lewati');
            continue;
          }
          const text = await parsePdf(buf);
          const pdfEvents = extractEventsFromPdfText(text, validYears);
          if (pdfEvents.length > events.length) {
            events = pdfEvents;
          }
          if (pdfEvents.length > 0) break;
        } catch (e) {
          console.log(`  Gagal memuat dokumen ${fullTahunAjaran}: ${e.message}`);
        }
      }
    }

    const itemData = {
      tahun_ajaran: fullTahunAjaran,
      sumber_post: post.link || undefined,
      ...(docLink ? { link_dokumen: docLink } : {}),
      kegiatan: events,
    };

    const prev = bestBySlug.get(shortSlug);
    const shouldReplace =
      !prev ||
      relevance > prev.relevance ||
      (relevance === prev.relevance && events.length > prev.itemData.kegiatan.length);

    if (shouldReplace && events.length > 0) {
      bestBySlug.set(shortSlug, { relevance, itemData });
    }
    console.log(`  [skor=${relevance}] ${fullTahunAjaran}: ${events.length} kegiatan (${title})`);
  }

  const uniqueYears = [...bestBySlug.keys()].sort().reverse();
  for (const [shortSlug, { itemData }] of bestBySlug) {
    fs.writeFileSync(
      path.join(dataDir, `${shortSlug}.json`),
      JSON.stringify(itemData, null, 2),
      'utf8'
    );
  }

  const indexData = {
    sumber: 'Dinas Pendidikan Kabupaten Bandung Barat (Disdik KBB)',
    diambil_pada: new Date().toISOString(),
    jumlah: uniqueYears.length,
    tahun_ajaran: uniqueYears,
  };

  fs.writeFileSync(
    path.join(dataDir, 'kalender.json'),
    JSON.stringify(indexData, null, 2),
    'utf8'
  );
  console.log('Selesai. Data ditulis ke data/');
})().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
