import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Archive,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileWarning,
  Loader2,
  MapPin,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import {auth} from '../firebase';
import {applyWorkflowUpdateInFirestore} from '../services/firestoreSync';
import {
  fetchApiJsonSafe,
  isStandaloneToken,
  setSessionAttachment,
} from '../services/standaloneAuth';
import type {
  ArchiveStatus,
  AuthUser,
  FinalDisposition,
  LetterActivityEntry,
  LetterRecord,
  ProcessStatus,
} from '../types';
import {
  buildActivityEntry,
  canArsiparisManage,
  checkWorkflowPermission,
  normalizeCanonicalStatus,
} from '../utils/rbac';

interface ArsiparisRetentionViewProps {
  letters: LetterRecord[];
  currentUser: AuthUser;
  token: string;
  onPreview: (letter: LetterRecord) => void;
  onUpdated: (
    letter: LetterRecord,
    message: string,
    activity?: LetterActivityEntry,
  ) => void;
}

const ARCHIVE_STATUS_STYLES: Record<ArchiveStatus, string> = {
  Aktif: 'text-emerald-700 font-semibold',
  Inaktif: 'text-slate-700 font-medium',
  'Siap Dimusnahkan': 'text-amber-700 font-semibold',
  Diperbaiki: 'text-blue-700 font-semibold',
  Dimusnahkan: 'text-red-700 font-semibold',
};

const KLASIFIKASI_OPTIONS = [
  'UM.01 - Tata Usaha & Umum',
  'HM.01 - Kehumasan & Koordinasi',
  'KU.02 - Pengelolaan Keuangan',
  'KP.03 - Administrasi Kepegawaian',
  'OT.01 - Kearsipan & Penyusutan',
  'HK.01 - Produk Hukum & Peraturan',
];

type ArchiveFilterTab =
  | 'Menunggu Dikelola'
  | 'Semua'
  | 'Aktif'
  | 'Inaktif'
  | 'Siap Dimusnahkan'
  | 'Diperbaiki';

export const ArsiparisRetentionView: React.FC<ArsiparisRetentionViewProps> = ({
  letters,
  currentUser,
  token,
  onPreview,
  onUpdated,
}) => {
  const [statusFilter, setStatusFilter] =
    useState<ArchiveFilterTab>('Menunggu Dikelola');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 15;
  const [editingItem, setEditingItem] = useState<LetterRecord | null>(null);

  const [klasifikasi, setKlasifikasi] = useState(KLASIFIKASI_OPTIONS[0]);
  const [kategoriArsip, setKategoriArsip] = useState('Arsip Administrasi');
  const [lokasiPenyimpanan, setLokasiPenyimpanan] = useState('');
  const [tahunMulai, setTahunMulai] = useState<number>(2026);
  const [tahunMusnah, setTahunMusnah] = useState<number>(2031);
  const [nasibAkhir, setNasibAkhir] = useState<FinalDisposition>('Musnah');
  const [statusArsip, setStatusArsip] = useState<ArchiveStatus>('Aktif');
  const [workflowStatus, setWorkflowStatus] = useState<ProcessStatus>(
    'Dalam Masa Retensi',
  );
  const [tanggalUsulanPemusnahan, setTanggalUsulanPemusnahan] = useState('');
  const [catatanArsiparis, setCatatanArsiparis] = useState('');
  const [replacementFile, setReplacementFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const submitLockRef = useRef(false);

  const currentYear = new Date().getFullYear();

  const archiveScopeLetters = useMemo(
    () => letters.filter((l) => canArsiparisManage(l)),
    [letters],
  );

  const stats = useMemo(() => {
    const waiting = archiveScopeLetters.filter((l) => {
      const c = normalizeCanonicalStatus(l.statusProses);
      return c === 'Menunggu Pengelolaan Arsip' || c === 'Selesai Diproses';
    }).length;
    const total = archiveScopeLetters.length;
    const siapMusnah = archiveScopeLetters.filter(
      (l) =>
        l.statusArsip === 'Siap Dimusnahkan' ||
        normalizeCanonicalStatus(l.statusProses) === 'Jadwal Usulan Pemusnahan' ||
        (l.statusArsip !== 'Dimusnahkan' &&
          l.nasibAkhir === 'Musnah' &&
          l.tahunMusnah <= currentYear),
    ).length;
    const diperbaiki = archiveScopeLetters.filter(
      (l) => l.statusArsip === 'Diperbaiki',
    ).length;
    const aktifInaktif = archiveScopeLetters.filter(
      (l) => l.statusArsip === 'Aktif' || l.statusArsip === 'Inaktif',
    ).length;

    return {waiting, total, aktifInaktif, siapMusnah, diperbaiki};
  }, [archiveScopeLetters, currentYear]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return archiveScopeLetters.filter((l) => {
      const canonical = normalizeCanonicalStatus(l.statusProses);
      if (statusFilter === 'Menunggu Dikelola') {
        if (
          canonical !== 'Menunggu Pengelolaan Arsip' &&
          canonical !== 'Selesai Diproses'
        ) {
          return false;
        }
      } else if (statusFilter === 'Siap Dimusnahkan') {
        const isScheduled =
          l.statusArsip === 'Siap Dimusnahkan' ||
          canonical === 'Jadwal Usulan Pemusnahan' ||
          (l.nasibAkhir === 'Musnah' && l.tahunMusnah <= currentYear);
        if (!isScheduled) return false;
      } else if (statusFilter !== 'Semua' && l.statusArsip !== statusFilter) {
        return false;
      }

      if (!q) return true;
      return (
        l.nomorSurat.toLowerCase().includes(q) ||
        l.perihal.toLowerCase().includes(q) ||
        l.asalTujuan.toLowerCase().includes(q) ||
        l.klasifikasi.toLowerCase().includes(q) ||
        (l.lokasiPenyimpanan || '').toLowerCase().includes(q)
      );
    });
  }, [archiveScopeLetters, statusFilter, searchQuery, currentYear]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paged = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, searchQuery]);

  if (currentUser.role !== 'arsiparis') {
    return (
      <div className="max-w-2xl bg-white border border-red-200 rounded-xl p-8 text-center space-y-3">
        <ShieldAlert className="w-8 h-8 text-red-600 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">
          Akses Terbatas — Khusus Arsiparis
        </h2>
        <p className="text-xs text-slate-600 leading-relaxed">
          Klasifikasi arsip, pengelolaan lokasi penyimpanan, masa retensi, dan jadwal usulan pemusnahan hanya dapat diakses oleh peran Arsiparis.
        </p>
      </div>
    );
  }

  const openRetentionEditor = (item: LetterRecord) => {
    setEditingItem(item);
    setKlasifikasi(item.klasifikasi || KLASIFIKASI_OPTIONS[0]);
    setKategoriArsip(item.kategoriArsip || 'Arsip Administrasi');
    setLokasiPenyimpanan(item.lokasiPenyimpanan || '');
    setTahunMulai(item.tahunMulai);
    setTahunMusnah(item.tahunMusnah);
    setNasibAkhir(item.nasibAkhir);
    setStatusArsip(item.statusArsip);
    setTanggalUsulanPemusnahan(item.tanggalUsulanPemusnahan || '');
    const c = normalizeCanonicalStatus(item.statusProses);
    setWorkflowStatus(
      c === 'Jadwal Usulan Pemusnahan' ||
        c === 'Selesai Diarsipkan' ||
        c === 'Dalam Pengelolaan Arsip' ||
        c === 'Dalam Masa Retensi'
        ? c
        : 'Dalam Masa Retensi',
    );
    setCatatanArsiparis(item.catatanArsiparis || '');
    setReplacementFile(null);
    setFormError('');
    submitLockRef.current = false;
  };

  const handleSaveRetention = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || submitLockRef.current) return;

    const perm = checkWorkflowPermission(
      currentUser.role,
      'archive_manage',
      editingItem,
    );
    if (!perm.allowed) {
      setFormError(perm.reason || 'Akses ditolak.');
      return;
    }

    submitLockRef.current = true;
    setSaving(true);
    setFormError('');

    try {
      let updatedLetter: LetterRecord | null = null;
      let activityEntry: LetterActivityEntry | undefined;
      const fileBuf = replacementFile
        ? await replacementFile.arrayBuffer()
        : null;

      const resolvedStatusProses: ProcessStatus = tanggalUsulanPemusnahan
        ? 'Jadwal Usulan Pemusnahan'
        : workflowStatus;

      const noteText =
        catatanArsiparis.trim() ||
        (tanggalUsulanPemusnahan
          ? `Dijadwalkan usulan pemusnahan pada ${tanggalUsulanPemusnahan} (penanda jadwal, tidak dihapus otomatis).`
          : `Klasifikasi & retensi diperbarui (${tahunMulai}–${tahunMusnah}).`);

      if (!isStandaloneToken(token)) {
        const formData = new FormData();
        formData.append('actionType', 'archive_manage');
        formData.append('klasifikasi', klasifikasi);
        formData.append('kategoriArsip', kategoriArsip.trim());
        formData.append('lokasiPenyimpanan', lokasiPenyimpanan.trim());
        formData.append('tahunMulai', String(tahunMulai));
        formData.append('tahunMusnah', String(tahunMusnah));
        formData.append(
          'masaRetensiTahun',
          String(Math.max(0, tahunMusnah - tahunMulai)),
        );
        formData.append('nasibAkhir', nasibAkhir);
        formData.append('statusArsip', statusArsip);
        formData.append('statusProses', resolvedStatusProses);
        formData.append(
          'tanggalUsulanPemusnahan',
          tanggalUsulanPemusnahan.trim(),
        );
        formData.append('catatanArsiparis', catatanArsiparis.trim());
        formData.append('note', noteText);
        if (replacementFile) {
          formData.append('file', replacementFile);
        }

        const apiRes = await fetchApiJsonSafe(
          `/api/letters/${encodeURIComponent(editingItem.id)}/workflow`,
          {
            method: 'POST',
            headers: {Authorization: `Bearer ${token}`},
            body: formData,
          },
        );
        if (apiRes.available) {
          if (!apiRes.ok) {
            throw new Error(
              String(apiRes.data.error || 'Gagal menyimpan pengelolaan arsip.'),
            );
          }
          updatedLetter = apiRes.data.letter as LetterRecord;
          activityEntry = apiRes.data.activity as
            | LetterActivityEntry
            | undefined;
        }
      }

      if (!updatedLetter) {
        updatedLetter = {
          ...editingItem,
          klasifikasi,
          kategoriArsip: kategoriArsip.trim() || undefined,
          lokasiPenyimpanan: lokasiPenyimpanan.trim() || undefined,
          tahunMulai,
          tahunMusnah,
          masaRetensiTahun: Math.max(0, tahunMusnah - tahunMulai),
          nasibAkhir,
          statusArsip,
          statusProses: resolvedStatusProses,
          tanggalUsulanPemusnahan: tanggalUsulanPemusnahan.trim() || undefined,
          catatanArsiparis: catatanArsiparis.trim(),
          fileName: replacementFile
            ? replacementFile.name
            : editingItem.fileName,
          mimeType: replacementFile
            ? replacementFile.type || 'application/octet-stream'
            : editingItem.mimeType,
          fileSize: fileBuf ? fileBuf.byteLength : editingItem.fileSize,
          hasFile: Boolean(replacementFile || editingItem.hasFile),
          updatedBy: currentUser.username,
          updatedAt: new Date().toISOString(),
        };

        activityEntry = buildActivityEntry({
          id: `act-${Date.now()}`,
          letterId: editingItem.id,
          nomorSurat: editingItem.nomorSurat,
          actor: currentUser,
          actionType: 'archive_manage',
          statusBefore: editingItem.statusProses,
          statusAfter: resolvedStatusProses,
          note: noteText,
        });
      }

      if (auth.currentUser) {
        await applyWorkflowUpdateInFirestore({
          updatedLetter,
          actor: currentUser,
          actionType: 'archive_manage',
          statusBefore: editingItem.statusProses,
          note: noteText,
          newFileBuffer: fileBuf,
        });
      }

      if (fileBuf) {
        setSessionAttachment(
          updatedLetter.id,
          fileBuf,
          updatedLetter.mimeType || 'application/octet-stream',
        );
      }

      onUpdated(
        updatedLetter,
        tanggalUsulanPemusnahan
          ? `Jadwal usulan pemusnahan (${tanggalUsulanPemusnahan}) ditandai. Arsip tetap tersimpan aman untuk prosedur persetujuan.`
          : `Pengelolaan arsip & retensi (${updatedLetter.tahunMulai}–${updatedLetter.tahunMusnah}) berhasil disimpan.`,
        activityEntry,
      );
      setEditingItem(null);
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menyimpan pengaturan retensi arsip.';
      setFormError(
        msg.includes('{')
          ? 'Gagal menyimpan ke database cloud. Pastikan akun Anda aktif sebagai Arsiparis dan coba lagi.'
          : msg,
      );
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500">
            Menunggu Dikelola
          </p>
          <p className="text-2xl font-bold font-mono tabular-nums text-amber-700">
            {stats.waiting}
          </p>
          <p className="text-[11px] text-slate-400">Diteruskan Pengolah</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500">Total Arsip Masuk Unit</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.total}
          </p>
          <p className="text-[11px] text-slate-400">Siap & sudah dikelola</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500">Aktif & Inaktif</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
            {stats.aktifInaktif}
          </p>
          <p className="text-[11px] text-slate-400">Dalam masa simpan</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500">
            Usulan Pemusnahan
          </p>
          <p className="text-2xl font-bold font-mono tabular-nums text-orange-700">
            {stats.siapMusnah}
          </p>
          <p className="text-[11px] text-slate-400">Penanda jadwal retensi</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5 col-span-2 lg:col-span-1">
          <p className="text-xs font-medium text-slate-500">Dalam Perbaikan</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-blue-700">
            {stats.diperbaiki}
          </p>
          <p className="text-[11px] text-slate-400">Restorasi & alih media</p>
        </div>
      </div>

      {/* Info banner */}
      <div className="px-4 py-3 rounded-xl bg-blue-50/70 border border-blue-200 text-xs text-blue-900 flex items-start gap-2.5">
        <CalendarClock className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Penentuan <strong>Tanggal Usulan Pemusnahan</strong> hanya memberikan penanda jadwal pada sistem dan{' '}
          <strong>tidak menghapus arsip secara otomatis</strong>. Penghapusan fisik mengikuti prosedur berita acara kearsipan.
        </p>
      </div>

      {/* Filter Bar + Table Section */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(
              [
                'Menunggu Dikelola',
                'Aktif',
                'Inaktif',
                'Siap Dimusnahkan',
                'Diperbaiki',
                'Semua',
              ] as const
            ).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === tab
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari arsip, nomor, lokasi simpan..."
              className="w-full pl-9 pr-3.5 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="font-semibold text-slate-700">
              Daftar Pengelolaan Arsip & Retensi{' '}
              <span className="font-mono tabular-nums font-normal text-slate-500">
                ({filtered.length} arsip)
              </span>
            </span>
            <span className="text-slate-500">
              Tahun berjalan:{' '}
              <span className="font-mono tabular-nums font-semibold text-slate-800">
                {currentYear}
              </span>
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">Nomor & Perihal Surat</th>
                  <th className="py-3 px-4 whitespace-nowrap">Klasifikasi & Lokasi</th>
                  <th className="py-3 px-4 whitespace-nowrap">Rentang Retensi</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status Arsip & Jadwal</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Aksi Arsiparis</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {paged.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-14 px-5 text-center text-slate-500">
                      Belum ada arsip pada kategori ini.
                    </td>
                  </tr>
                ) : (
                  paged.map((item) => {
                    const dueForDestruction =
                      item.statusArsip !== 'Dimusnahkan' &&
                      item.nasibAkhir === 'Musnah' &&
                      item.tahunMusnah <= currentYear;

                    return (
                      <tr
                        key={item.id}
                        className="hover:bg-slate-50/80 transition-colors"
                      >
                        <td className="py-3.5 px-4 align-top max-w-sm space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-slate-500">
                            <span className="font-mono font-medium text-slate-800">
                              {item.nomorSurat}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {item.jenis === 'masuk' ? 'Masuk' : 'Keluar'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-blue-700 font-medium">
                              {item.statusProses}
                            </span>
                          </div>
                          <p className="text-sm font-semibold text-slate-900 leading-snug">
                            {item.perihal}
                          </p>
                          <p className="text-slate-500 leading-relaxed">
                            {item.asalTujuan}
                            {item.catatanPenyelesaian
                              ? ` · Penyelesaian: ${item.catatanPenyelesaian}`
                              : ''}
                          </p>
                        </td>

                        <td className="py-3.5 px-4 align-top space-y-1 max-w-[220px]">
                          <p className="font-medium text-slate-800">
                            {item.klasifikasi}
                          </p>
                          <p className="text-slate-500 flex items-center gap-1">
                            <MapPin className="w-3 h-3 shrink-0 text-slate-400" />
                            <span>
                              {item.lokasiPenyimpanan || 'Lokasi belum diatur'}
                            </span>
                          </p>
                        </td>

                        <td className="py-3.5 px-4 align-top whitespace-nowrap space-y-0.5">
                          <div className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                            {item.tahunMulai} → {item.tahunMusnah}
                          </div>
                          <div className="text-slate-500 font-mono tabular-nums">
                            {item.masaRetensiTahun} thn · {item.nasibAkhir}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 align-top whitespace-nowrap space-y-1">
                          <div className={ARCHIVE_STATUS_STYLES[item.statusArsip]}>
                            {item.statusArsip}
                          </div>
                          {item.tanggalUsulanPemusnahan && (
                            <div className="text-[11px] font-mono text-orange-700 font-medium">
                              Usul Musnah: {item.tanggalUsulanPemusnahan}
                            </div>
                          )}
                          {dueForDestruction && !item.tanggalUsulanPemusnahan && (
                            <div className="flex items-center gap-1.5 text-[11px] text-amber-700">
                              <FileWarning className="w-3.5 h-3.5 shrink-0" />
                              <span>Memasuki masa retensi</span>
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 align-top whitespace-nowrap text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onPreview(item)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Detail</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => openRetentionEditor(item)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 whitespace-nowrap"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                              <span>Kelola Arsip & Retensi</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {filtered.length > 0 && (
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
              <span className="font-mono tabular-nums">
                Menampilkan {(safePage - 1) * PAGE_SIZE + 1}–
                {Math.min(safePage * PAGE_SIZE, filtered.length)} dari{' '}
                {filtered.length} arsip
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Sebelumnya</span>
                </button>
                <span className="font-mono tabular-nums px-2 text-slate-700">
                  Hal {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() =>
                    setCurrentPage((p) => Math.min(totalPages, p + 1))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                >
                  <span>Berikutnya</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal Kelola Arsip, Klasifikasi, Lokasi Simpan, Retensi & Usulan Pemusnahan */}
      {editingItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[92vh] bg-white border border-slate-200 rounded-xl shadow-xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-200">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-blue-700">
                  <Archive className="w-4 h-4" />
                  <span>Pengelolaan Arsip & Jadwal Retensi</span>
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  {editingItem.nomorSurat} — {editingItem.perihal}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="p-1.5 text-slate-400 hover:text-slate-800 rounded-lg"
                aria-label="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveRetention}
              className="flex-1 overflow-y-auto p-6 sm:p-7 space-y-5"
            >
              {/* Klasifikasi & Penyimpanan */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Klasifikasi Arsip
                  </label>
                  <select
                    value={klasifikasi}
                    onChange={(e) => setKlasifikasi(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    {KLASIFIKASI_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Kategori Arsip
                  </label>
                  <input
                    type="text"
                    value={kategoriArsip}
                    onChange={(e) => setKategoriArsip(e.target.value)}
                    placeholder="Contoh: Arsip Keuangan / Vital / Umum"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Lokasi Penyimpanan Fisik / Digital
                </label>
                <input
                  type="text"
                  value={lokasiPenyimpanan}
                  onChange={(e) => setLokasiPenyimpanan(e.target.value)}
                  placeholder="Contoh: Ruang Arsip Lt.2 · Lemari B · Boks 04"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              {/* Masa Retensi */}
              <div className="p-4 sm:p-5 bg-slate-50 border border-slate-200 rounded-lg space-y-4">
                <p className="text-xs font-semibold text-slate-800">
                  Pengaturan Masa Retensi & Jadwal Usulan Pemusnahan
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-600">
                      Tahun Awal Arsip
                    </label>
                    <input
                      type="number"
                      min={1970}
                      max={2150}
                      value={tahunMulai}
                      onChange={(e) =>
                        setTahunMulai(Number(e.target.value) || currentYear)
                      }
                      className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-600">
                      Tahun Retensi Berakhir
                    </label>
                    <input
                      type="number"
                      min={1970}
                      max={2200}
                      value={tahunMusnah}
                      onChange={(e) =>
                        setTahunMusnah(
                          Number(e.target.value) || currentYear + 1,
                        )
                      }
                      className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-600">
                      Masa Simpan
                    </label>
                    <div className="px-3.5 py-2 text-sm font-mono tabular-nums bg-slate-100 border border-slate-200 rounded-lg text-slate-700">
                      {Math.max(0, tahunMusnah - tahunMulai)} Tahun
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-slate-200">
                  <label className="block text-xs font-semibold text-slate-700">
                    Tanggal Usulan Pemusnahan Arsip (Opsional — Penanda Jadwal)
                  </label>
                  <input
                    type="date"
                    value={tanggalUsulanPemusnahan}
                    onChange={(e) => setTanggalUsulanPemusnahan(e.target.value)}
                    className="w-full sm:w-64 px-3.5 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                  />
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Mengisi tanggal ini menandai arsip masuk ke jadwal usulan pemusnahan tanpa menghapus data surat dari database.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Status Arsip
                  </label>
                  <select
                    value={statusArsip}
                    onChange={(e) =>
                      setStatusArsip(e.target.value as ArchiveStatus)
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="Aktif">Aktif</option>
                    <option value="Inaktif">Inaktif</option>
                    <option value="Siap Dimusnahkan">Siap Dimusnahkan</option>
                    <option value="Diperbaiki">Diperbaiki (Alih Media)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Nasib Akhir
                  </label>
                  <select
                    value={nasibAkhir}
                    onChange={(e) =>
                      setNasibAkhir(e.target.value as FinalDisposition)
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="Musnah">Musnah</option>
                    <option value="Permanen">Permanen</option>
                    <option value="Dinilai Kembali">Dinilai Kembali</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Tahap Pengarsipan
                  </label>
                  <select
                    value={workflowStatus}
                    onChange={(e) =>
                      setWorkflowStatus(e.target.value as ProcessStatus)
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="Dalam Pengelolaan Arsip">
                      Dalam Pengelolaan Arsip
                    </option>
                    <option value="Dalam Masa Retensi">Dalam Masa Retensi</option>
                    <option value="Jadwal Usulan Pemusnahan">
                      Jadwal Usulan Pemusnahan
                    </option>
                    <option value="Selesai Diarsipkan">Selesai Diarsipkan</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Catatan Kearsipan (Restorasi / Keterangan Retensi)
                </label>
                <textarea
                  rows={2}
                  value={catatanArsiparis}
                  onChange={(e) => setCatatanArsiparis(e.target.value)}
                  placeholder="Catat kondisi fisik arsip, nomor boks, atau keterangan retensi..."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg leading-relaxed"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Alih Media / Perbaiki Salinan Digital Lampiran (Opsional)
                </label>
                <label className="flex items-center justify-between gap-4 p-4 border border-dashed border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 cursor-pointer">
                  <div className="flex items-center gap-3 min-w-0">
                    <Upload className="w-4 h-4 text-blue-600 shrink-0" />
                    <span className="text-xs text-slate-700 truncate">
                      {replacementFile
                        ? replacementFile.name
                        : editingItem.fileName
                          ? `Berkas saat ini: ${editingItem.fileName}`
                          : 'Pilih file PDF atau gambar alih media'}
                    </span>
                  </div>
                  <span className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-slate-300 rounded-md shrink-0">
                    Pilih File
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx"
                    onChange={(e) =>
                      setReplacementFile(e.target.files?.[0] || null)
                    }
                    className="sr-only"
                  />
                </label>
              </div>

              {formError && (
                <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {saving ? 'Menyimpan...' : 'Simpan Pengelolaan Arsip'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
