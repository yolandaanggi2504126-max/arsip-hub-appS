import React, {useMemo, useState} from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Table2,
} from 'lucide-react';
import {
  buildDatasetForTab,
  downloadCompleteExcelWorkbook,
  downloadTabCsvFile,
  downloadTabExcelFile,
  type SpreadsheetTabKey,
} from '../services/spreadsheetExport';
import type {LetterRecord} from '../types';

interface SheetsTopBarProps {
  letters: LetterRecord[];
  onNotify: (text: string, type?: 'ok' | 'err') => void;
}

const EXCEL_COL_LETTERS = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
];

export const SheetsTopBar: React.FC<SheetsTopBarProps> = ({
  letters,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<SpreadsheetTabKey>('masuk');
  const [expanded, setExpanded] = useState<boolean>(true);

  const summary = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const masukCount = letters.filter((l) => l.jenis === 'masuk').length;
    const keluarCount = letters.filter((l) => l.jenis === 'keluar').length;
    const menungguDisposisi = letters.filter(
      (l) =>
        l.statusProses === 'Menunggu Disposisi' ||
        l.statusProses === 'Menunggu Pemeriksaan Pimpinan' ||
        l.statusProses === 'Menunggu Persetujuan Pengolah',
    ).length;
    const siapMusnah = letters.filter(
      (l) =>
        l.statusArsip === 'Siap Dimusnahkan' ||
        l.statusProses === 'Jadwal Usulan Pemusnahan' ||
        (l.statusArsip !== 'Dimusnahkan' &&
          l.nasibAkhir === 'Musnah' &&
          l.tahunMusnah <= currentYear),
    ).length;

    return {
      masukCount,
      keluarCount,
      menungguDisposisi,
      siapMusnah,
    };
  }, [letters]);

  const activeDataset = useMemo(
    () => buildDatasetForTab(activeTab, letters),
    [activeTab, letters],
  );

  // Show first 7 columns in compact top preview so it fits cleanly without clutter,
  // while downloaded Excel/CSV always contains ALL columns.
  const previewHeaders = activeDataset.headers.slice(0, 7);
  const previewRows = activeDataset.rows.slice(0, 5);

  const handleDownloadCompleteExcel = () => {
    if (letters.length === 0) {
      onNotify('Belum ada data surat untuk diunduh.', 'err');
      return;
    }
    const filename = downloadCompleteExcelWorkbook(letters);
    onNotify(
      `File Excel "${filename}" (5 sheet: Ringkasan, Surat Masuk, Surat Keluar, Disposisi, Retensi) berhasil diunduh.`,
    );
  };

  const handleDownloadTabExcel = () => {
    if (activeDataset.rows.length === 0) {
      onNotify(`Belum ada baris pada sheet ${activeDataset.label}.`, 'err');
      return;
    }
    const filename = downloadTabExcelFile(activeTab, letters);
    onNotify(
      `File Excel sheet "${activeDataset.label}" (${filename}) berhasil diunduh.`,
    );
  };

  const handleDownloadTabCsv = () => {
    if (activeDataset.rows.length === 0) {
      onNotify(`Belum ada baris pada sheet ${activeDataset.label}.`, 'err');
      return;
    }
    const filename = downloadTabCsvFile(activeTab, letters);
    onNotify(
      `File CSV "${activeDataset.label}" (${filename}) berhasil diunduh.`,
    );
  };

  const tabs: Array<{key: SpreadsheetTabKey; label: string; count: number}> = [
    {key: 'masuk', label: 'Surat Masuk', count: summary.masukCount},
    {key: 'keluar', label: 'Surat Keluar', count: summary.keluarCount},
    {key: 'disposisi', label: 'Disposisi', count: letters.length},
    {key: 'retensi', label: 'Retensi Arsip', count: letters.length},
  ];

  return (
    <section
      aria-label="Output Spreadsheet Real-Time"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
    >
      {/* Top Bar */}
      <div className="px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
            <FileSpreadsheet className="w-4 h-4" />
          </div>

          <div className="min-w-0 space-y-0.5">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900 truncate">
              Output Spreadsheet & Excel Real-Time
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              <span className="font-mono tabular-nums">
                {summary.masukCount} Masuk
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {summary.keluarCount} Keluar
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {summary.menungguDisposisi} Menunggu Disposisi
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {summary.siapMusnah} Retensi Siap Musnah
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadCompleteExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Excel Lengkap (.xlsx)</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadTabCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download CSV ({activeDataset.label})</span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
          >
            <Table2 className="w-3.5 h-3.5 text-slate-500" />
            <span>{expanded ? 'Sembunyikan Sheet' : 'Lihat Output Sheet'}</span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
            )}
          </button>
        </div>
      </div>

      {/* Real-Time Multi-Tab Spreadsheet Preview */}
      {expanded && (
        <div className="border-t border-slate-200">
          <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              {tabs.map((t) => {
                const active = activeTab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setActiveTab(t.key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>{t.label}</span>{' '}
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">
                      ({t.count})
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleDownloadTabExcel}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 underline whitespace-nowrap"
            >
              Unduh Sheet {activeDataset.label} (.xlsx)
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/80 border-b border-slate-200 text-[11px] font-mono text-slate-500">
                  <th className="w-10 py-1 px-2.5 text-center border-r border-slate-200 bg-slate-100">
                    #
                  </th>
                  {previewHeaders.map((_, idx) => (
                    <th
                      key={`col-letter-${idx}`}
                      className="py-1 px-3 text-center border-r border-slate-200 last:border-r-0 font-semibold"
                    >
                      {EXCEL_COL_LETTERS[idx] || idx + 1}
                    </th>
                  ))}
                </tr>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-700">
                  <th className="w-10 py-2 px-2.5 text-center border-r border-slate-200 bg-slate-100/60 font-mono text-slate-500">
                    1
                  </th>
                  {previewHeaders.map((header) => (
                    <th
                      key={header}
                      className="py-2 px-3 border-r border-slate-200 last:border-r-0 whitespace-nowrap"
                    >
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {previewRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={previewHeaders.length + 1}
                      className="py-6 px-4 text-center text-slate-500"
                    >
                      Belum ada data pada kategori {activeDataset.label}.
                    </td>
                  </tr>
                ) : (
                  previewRows.map((row, rowIdx) => (
                    <tr
                      key={`${activeTab}-row-${rowIdx}`}
                      className="hover:bg-emerald-50/30 transition-colors"
                    >
                      <td className="py-2 px-2.5 text-center border-r border-slate-200 bg-slate-50/70 font-mono tabular-nums text-[11px] text-slate-500">
                        {rowIdx + 2}
                      </td>
                      {previewHeaders.map((_, colIdx) => {
                        const cellVal = row[colIdx] ?? '';
                        const isNumericOrDate =
                          colIdx === 0 ||
                          colIdx === 1 ||
                          colIdx === 2 ||
                          colIdx === 3;
                        return (
                          <td
                            key={`cell-${rowIdx}-${colIdx}`}
                            className={`py-2 px-3 border-r border-slate-200 last:border-r-0 max-w-[240px] truncate ${
                              isNumericOrDate
                                ? 'font-mono tabular-nums text-slate-700'
                                : 'text-slate-800'
                            }`}
                            title={cellVal}
                          >
                            {cellVal}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-2.5 bg-slate-50/70 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              Menampilkan{' '}
              <strong className="font-mono tabular-nums text-slate-700">
                {previewRows.length}
              </strong>{' '}
              dari{' '}
              <strong className="font-mono tabular-nums text-slate-700">
                {activeDataset.rows.length}
              </strong>{' '}
              baris real-time pada sheet{' '}
              <strong className="text-slate-700">{activeDataset.label}</strong>
            </span>
            <span>
              File Excel (.xlsx) memuat seluruh {activeDataset.headers.length} kolom dan 5 sheet lengkap tanpa login Google
            </span>
          </div>
        </div>
      )}
    </section>
  );
};
