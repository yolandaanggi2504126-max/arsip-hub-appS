import * as XLSX from 'xlsx';
import type {LetterRecord} from '../types';
import {normalizeCanonicalStatus} from '../utils/rbac';

export type SpreadsheetTabKey =
  | 'masuk'
  | 'keluar'
  | 'disposisi'
  | 'retensi';

export interface SpreadsheetPreviewDataset {
  key: SpreadsheetTabKey;
  label: string;
  headers: string[];
  rows: string[][];
}

function fitColumnWidths(matrix: string[][]): Array<{wch: number}> {
  if (matrix.length === 0) return [];
  const colCount = matrix[0].length;
  const widths: Array<{wch: number}> = [];
  for (let c = 0; c < colCount; c++) {
    let maxLen = 10;
    for (let r = 0; r < matrix.length; r++) {
      const cell = String(matrix[r]?.[c] ?? '');
      if (cell.length > maxLen) maxLen = cell.length;
    }
    widths.push({wch: Math.min(Math.max(maxLen + 3, 12), 48)});
  }
  return widths;
}

function appendStyledSheet(
  wb: XLSX.WorkBook,
  sheetName: string,
  matrix: string[][],
) {
  const ws = XLSX.utils.aoa_to_sheet(matrix);
  ws['!cols'] = fitColumnWidths(matrix);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
}

export function buildDatasetForTab(
  tab: SpreadsheetTabKey,
  letters: LetterRecord[],
): SpreadsheetPreviewDataset {
  const currentYear = new Date().getFullYear();

  if (tab === 'masuk') {
    const incoming = letters.filter((l) => l.jenis === 'masuk');
    const headers = [
      'No',
      'Nomor Surat',
      'Tanggal Surat',
      'Tanggal Simpan',
      'Asal Surat',
      'Perihal',
      'Kode Klasifikasi',
      'Sifat',
      'Unit Pengolah',
      'Status Proses',
      'Retensi',
    ];
    const rows = incoming.map((item, idx) => [
      String(idx + 1),
      item.nomorSurat,
      item.tanggalSurat,
      item.tanggalDiterima,
      item.asalTujuan,
      item.perihal,
      item.klasifikasi,
      item.sifat,
      item.tujuanDisposisi || 'Sekretariat',
      item.statusProses,
      `${item.tahunMulai}-${item.tahunMusnah} (${item.masaRetensiTahun} thn)`,
    ]);
    return {key: 'masuk', label: 'Surat Masuk', headers, rows};
  }

  if (tab === 'keluar') {
    const outgoing = letters.filter((l) => l.jenis === 'keluar');
    const headers = [
      'No',
      'Nomor Surat',
      'Tanggal Surat',
      'Tanggal Simpan',
      'Tujuan Surat',
      'Perihal',
      'Kode Klasifikasi',
      'Sifat',
      'Unit Pengolah',
      'Status Proses',
      'Retensi',
    ];
    const rows = outgoing.map((item, idx) => [
      String(idx + 1),
      item.nomorSurat,
      item.tanggalSurat,
      item.tanggalDiterima,
      item.asalTujuan,
      item.perihal,
      item.klasifikasi,
      item.sifat,
      item.tujuanDisposisi || 'Sekretariat',
      item.statusProses,
      `${item.tahunMulai}-${item.tahunMusnah} (${item.masaRetensiTahun} thn)`,
    ]);
    return {key: 'keluar', label: 'Surat Keluar', headers, rows};
  }

  if (tab === 'disposisi') {
    const headers = [
      'No',
      'Nomor Surat',
      'Jenis',
      'Tanggal Surat',
      'Asal / Tujuan',
      'Perihal',
      'Unit Tujuan Disposisi',
      'Prioritas',
      'Instruksi Disposisi',
      'TTD Pimpinan',
      'Status Tindak Lanjut',
      'Diperbarui',
    ];
    const rows = letters.map((item, idx) => [
      String(idx + 1),
      item.nomorSurat,
      item.jenis === 'masuk' ? 'Surat Masuk' : 'Surat Keluar',
      item.tanggalSurat,
      item.asalTujuan,
      item.perihal,
      item.tujuanDisposisi || 'Sekretariat',
      item.prioritasDisposisi || 'Normal',
      item.disposisi || 'Menunggu instruksi pimpinan',
      item.signature?.verificationCode
        ? `Tertanda (${item.signature.verificationCode})`
        : '-',
      item.statusProses,
      item.updatedAt.slice(0, 10),
    ]);
    return {key: 'disposisi', label: 'Disposisi', headers, rows};
  }

  // Retensi Arsip
  const headers = [
    'No',
    'Nomor Surat',
    'Jenis',
    'Perihal',
    'Kode Klasifikasi',
    'Lokasi Penyimpanan',
    'Tahun Mulai',
    'Masa Retensi (Thn)',
    'Tahun Musnah',
    'Usulan Pemusnahan',
    'Status Arsip',
    'Nasib Akhir',
    'Catatan Arsiparis',
  ];
  const sortedRetention = [...letters].sort((a, b) => {
    const aDue =
      a.statusArsip === 'Siap Dimusnahkan' ||
      normalizeCanonicalStatus(a.statusProses) === 'Jadwal Usulan Pemusnahan' ||
      (a.statusArsip !== 'Dimusnahkan' &&
        a.nasibAkhir === 'Musnah' &&
        a.tahunMusnah <= currentYear)
        ? 0
        : 1;
    const bDue =
      b.statusArsip === 'Siap Dimusnahkan' ||
      normalizeCanonicalStatus(b.statusProses) === 'Jadwal Usulan Pemusnahan' ||
      (b.statusArsip !== 'Dimusnahkan' &&
        b.nasibAkhir === 'Musnah' &&
        b.tahunMusnah <= currentYear)
        ? 0
        : 1;
    if (aDue !== bDue) return aDue - bDue;
    return a.tahunMusnah - b.tahunMusnah;
  });

  const rows = sortedRetention.map((item, idx) => [
    String(idx + 1),
    item.nomorSurat,
    item.jenis === 'masuk' ? 'Surat Masuk' : 'Surat Keluar',
    item.perihal,
    item.klasifikasi,
    item.lokasiPenyimpanan || '-',
    String(item.tahunMulai),
    String(item.masaRetensiTahun),
    String(item.tahunMusnah),
    item.tanggalUsulanPemusnahan || '-',
    item.statusArsip,
    item.nasibAkhir,
    item.catatanArsiparis || '-',
  ]);
  return {key: 'retensi', label: 'Retensi Arsip', headers, rows};
}

export function downloadCompleteExcelWorkbook(letters: LetterRecord[]): string {
  const currentYear = new Date().getFullYear();
  const todayStr = new Date().toISOString().slice(0, 10);
  const nowReadable = new Date().toLocaleString('id-ID', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const masuk = buildDatasetForTab('masuk', letters);
  const keluar = buildDatasetForTab('keluar', letters);
  const disposisi = buildDatasetForTab('disposisi', letters);
  const retensi = buildDatasetForTab('retensi', letters);

  const menungguPemeriksaan = letters.filter((l) => {
    const c = normalizeCanonicalStatus(l.statusProses);
    return (
      c === 'Menunggu Pemeriksaan Pimpinan' || c === 'Menunggu Disposisi'
    );
  }).length;
  const diproses = letters.filter((l) => {
    const c = normalizeCanonicalStatus(l.statusProses);
    return (
      c === 'Menunggu Persetujuan Pengolah' || c === 'Sedang Diproses Pengolah'
    );
  }).length;
  const selesai = letters.filter((l) => {
    const c = normalizeCanonicalStatus(l.statusProses);
    return c === 'Selesai Diproses' || c === 'Menunggu Pengelolaan Arsip';
  }).length;
  const diarsipkan = letters.filter((l) => {
    const c = normalizeCanonicalStatus(l.statusProses);
    return (
      c === 'Dalam Pengelolaan Arsip' ||
      c === 'Dalam Masa Retensi' ||
      c === 'Selesai Diarsipkan'
    );
  }).length;
  const siapMusnah = letters.filter(
    (l) =>
      l.statusArsip === 'Siap Dimusnahkan' ||
      normalizeCanonicalStatus(l.statusProses) === 'Jadwal Usulan Pemusnahan' ||
      (l.statusArsip !== 'Dimusnahkan' &&
        l.nasibAkhir === 'Musnah' &&
        l.tahunMusnah <= currentYear),
  ).length;
  const dimusnahkan = letters.filter(
    (l) => l.statusArsip === 'Dimusnahkan',
  ).length;

  const summaryMatrix: string[][] = [
    ['Kategori Data ArsipHub', 'Jumlah', 'Keterangan'],
    ['Waktu Ekspor Real-Time', nowReadable, 'Diunduh langsung dari ArsipHub'],
    ['Total Seluruh Surat', String(letters.length), 'Gabungan surat masuk & keluar'],
    ['Total Surat Masuk', String(masuk.rows.length), 'Teregistrasi pada sistem'],
    ['Total Surat Keluar', String(keluar.rows.length), 'Diterbitkan & terkirim'],
    [
      'Menunggu Pemeriksaan / Disposisi',
      String(menungguPemeriksaan),
      'Menunggu pemeriksaan atau disposisi pimpinan',
    ],
    [
      'Diproses Unit Pengolah',
      String(diproses),
      'Menunggu persetujuan atau sedang ditindaklanjuti pengolah',
    ],
    [
      'Selesai / Siap Dikelola Arsip',
      String(selesai),
      'Selesai diproses dan menunggu pengelolaan arsiparis',
    ],
    [
      'Terkelola & Dalam Masa Retensi',
      String(diarsipkan),
      'Tersimpan dalam arsip aktif/inaktif/retensi',
    ],
    [
      'Jadwal Usulan Pemusnahan',
      String(siapMusnah),
      'Memasuki jadwal atau usulan pemusnahan arsip',
    ],
    ['Arsip Dimusnahkan', String(dimusnahkan), 'Telah selesai penyusutan'],
  ];

  const wb = XLSX.utils.book_new();
  appendStyledSheet(wb, 'Ringkasan', summaryMatrix);
  appendStyledSheet(wb, 'Surat Masuk', [masuk.headers, ...masuk.rows]);
  appendStyledSheet(wb, 'Surat Keluar', [keluar.headers, ...keluar.rows]);
  appendStyledSheet(wb, 'Disposisi', [disposisi.headers, ...disposisi.rows]);
  appendStyledSheet(wb, 'Retensi Arsip', [retensi.headers, ...retensi.rows]);

  const filename = `ArsipHub_Output_Data_${todayStr}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}

export function downloadTabExcelFile(
  tab: SpreadsheetTabKey,
  letters: LetterRecord[],
): string {
  const todayStr = new Date().toISOString().slice(0, 10);
  const dataset = buildDatasetForTab(tab, letters);
  const wb = XLSX.utils.book_new();
  appendStyledSheet(wb, dataset.label, [dataset.headers, ...dataset.rows]);
  const slug = dataset.label.replace(/\s+/g, '_');
  const filename = `ArsipHub_${slug}_${todayStr}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}

function escapeCsvCell(val: string): string {
  const safe = val.replace(/"/g, '""');
  return /[",\n\r]/.test(safe) ? `"${safe}"` : safe;
}

export function downloadTabCsvFile(
  tab: SpreadsheetTabKey,
  letters: LetterRecord[],
): string {
  const todayStr = new Date().toISOString().slice(0, 10);
  const dataset = buildDatasetForTab(tab, letters);
  const lines = [
    dataset.headers.map(escapeCsvCell).join(','),
    ...dataset.rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const slug = dataset.label.replace(/\s+/g, '_');
  const filename = `ArsipHub_${slug}_${todayStr}.csv`;

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);

  return filename;
}
