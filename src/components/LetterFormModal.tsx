import React, {useEffect, useRef, useState} from 'react';
import {AlertCircle, Loader2, Save, Send, Upload, X} from 'lucide-react';
import {auth} from '../firebase';
import {
  applyWorkflowUpdateInFirestore,
  saveNewLetterToFirestore,
} from '../services/firestoreSync';
import {buildValidPdfBytes, wrapLetterContentLines} from '../services/localPdf';
import {
  fetchApiJsonSafe,
  isStandaloneToken,
  setSessionAttachment,
} from '../services/standaloneAuth';
import type {
  AuthUser,
  LetterActivityEntry,
  LetterKind,
  LetterRecord,
  LetterSensitivity,
} from '../types';
import {
  buildActivityEntry,
  canSekretarisEditOrSubmit,
} from '../utils/rbac';

interface LetterFormModalProps {
  open: boolean;
  initialKind: LetterKind;
  editingLetter?: LetterRecord | null;
  token: string;
  currentUser: AuthUser;
  onClose: () => void;
  onSaved: (
    letter: LetterRecord,
    message: string,
    activity?: LetterActivityEntry,
  ) => void;
}

const KLASIFIKASI_OPTIONS = [
  'UM.01 - Tata Usaha & Umum',
  'HM.01 - Kehumasan & Koordinasi',
  'KU.02 - Pengelolaan Keuangan',
  'KP.03 - Administrasi Kepegawaian',
  'OT.01 - Kearsipan & Penyusutan',
  'HK.01 - Produk Hukum & Peraturan',
];

export const LetterFormModal: React.FC<LetterFormModalProps> = ({
  open,
  initialKind,
  editingLetter,
  token,
  currentUser,
  onClose,
  onSaved,
}) => {
  const currentYear = new Date().getFullYear();
  const today = new Date().toISOString().slice(0, 10);

  const [jenis, setJenis] = useState<LetterKind>(initialKind);
  const [nomorSurat, setNomorSurat] = useState('');
  const [tanggalSurat, setTanggalSurat] = useState(today);
  const [tanggalDiterima, setTanggalDiterima] = useState(today);
  const [asalTujuan, setAsalTujuan] = useState('');
  const [perihal, setPerihal] = useState('');
  const [klasifikasi, setKlasifikasi] = useState(KLASIFIKASI_OPTIONS[0]);
  const [sifat, setSifat] = useState<LetterSensitivity>('Biasa');
  const [isiSurat, setIsiSurat] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submittingMode, setSubmittingMode] = useState<
    null | 'draft' | 'submit'
  >(null);
  const [errorMsg, setErrorMsg] = useState('');
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    setSelectedFile(null);
    submitLockRef.current = false;
    setSubmittingMode(null);

    if (editingLetter) {
      setJenis(editingLetter.jenis);
      setNomorSurat(editingLetter.nomorSurat);
      setTanggalSurat(editingLetter.tanggalSurat);
      setTanggalDiterima(editingLetter.tanggalDiterima);
      setAsalTujuan(editingLetter.asalTujuan);
      setPerihal(editingLetter.perihal);
      setKlasifikasi(editingLetter.klasifikasi);
      setSifat(editingLetter.sifat);
      setIsiSurat(editingLetter.isiSurat || '');
    } else {
      setJenis(initialKind);
      setNomorSurat('');
      setTanggalSurat(today);
      setTanggalDiterima(today);
      setAsalTujuan('');
      setPerihal('');
      setKlasifikasi(KLASIFIKASI_OPTIONS[0]);
      setSifat('Biasa');
      setIsiSurat('');
    }
  }, [open, editingLetter, initialKind, today]);

  if (!open) return null;

  const isSekretaris = currentUser.role === 'sekretaris';
  const editableDraft = !editingLetter || canSekretarisEditOrSubmit(editingLetter);

  const handleSave = async (mode: 'draft' | 'submit') => {
    if (submitLockRef.current) return;
    if (!isSekretaris) {
      setErrorMsg('Hanya Sekretaris yang dapat membuat atau mengedit surat.');
      return;
    }
    if (editingLetter && !canSekretarisEditOrSubmit(editingLetter)) {
      setErrorMsg(
        'Surat yang sudah diajukan atau diproses tidak dapat diedit oleh Sekretaris.',
      );
      return;
    }
    if (!nomorSurat.trim() || !asalTujuan.trim() || !perihal.trim()) {
      setErrorMsg('Nomor surat, asal/tujuan, dan perihal wajib diisi.');
      return;
    }

    setErrorMsg('');
    submitLockRef.current = true;
    setSubmittingMode(mode);

    try {
      let savedLetter: LetterRecord | null = null;
      let savedActivity: LetterActivityEntry | undefined;
      let fileBuf: ArrayBuffer | null = selectedFile
        ? await selectedFile.arrayBuffer()
        : null;

      const actionType = editingLetter
        ? mode === 'submit'
          ? 'submit_to_pimpinan'
          : 'edit_draft'
        : mode === 'submit'
          ? 'create_and_submit'
          : 'create_draft';

      if (!isStandaloneToken(token)) {
        const formData = new FormData();
        formData.append('actionType', actionType);
        formData.append('jenis', jenis);
        formData.append('nomorSurat', nomorSurat.trim());
        formData.append('tanggalSurat', tanggalSurat);
        formData.append('tanggalDiterima', tanggalDiterima);
        formData.append('asalTujuan', asalTujuan.trim());
        formData.append('perihal', perihal.trim());
        formData.append('klasifikasi', klasifikasi);
        formData.append('sifat', sifat);
        if (isiSurat.trim()) {
          formData.append('isiSurat', isiSurat.trim());
        }
        if (selectedFile) {
          formData.append('file', selectedFile);
        }

        const url = editingLetter
          ? `/api/letters/${encodeURIComponent(editingLetter.id)}/workflow`
          : '/api/letters';
        const method = 'POST';

        const apiRes = await fetchApiJsonSafe(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: formData,
        });

        if (apiRes.available) {
          if (!apiRes.ok) {
            throw new Error(
              String(apiRes.data.error || 'Server menolak penyimpanan surat.'),
            );
          }
          savedLetter = apiRes.data.letter as LetterRecord;
          savedActivity = apiRes.data.activity as
            | LetterActivityEntry
            | undefined;

          if (!fileBuf && !editingLetter && savedLetter.hasFile) {
            const pdfRes = await fetch(
              `/api/letters/${encodeURIComponent(savedLetter.id)}/file`,
              {headers: {Authorization: `Bearer ${token}`}},
            );
            const ct = pdfRes.headers.get('content-type') || '';
            if (pdfRes.ok && !ct.includes('text/html')) {
              fileBuf = await pdfRes.arrayBuffer();
            }
          }
        }
      }

      if (!savedLetter) {
        const now = new Date().toISOString();
        const tahunMulai =
          Number(tanggalSurat.slice(0, 4)) ||
          editingLetter?.tahunMulai ||
          currentYear;
        const masaRetensi = editingLetter?.masaRetensiTahun || 5;
        const tahunMusnah =
          editingLetter?.tahunMusnah || tahunMulai + masaRetensi;

        if (editingLetter) {
          const targetStatus =
            mode === 'submit'
              ? 'Menunggu Pemeriksaan Pimpinan'
              : editingLetter.statusProses === 'Perlu Revisi'
                ? 'Perlu Revisi'
                : 'Draft';
          savedLetter = {
            ...editingLetter,
            jenis,
            nomorSurat: nomorSurat.trim(),
            tanggalSurat,
            tanggalDiterima,
            asalTujuan: asalTujuan.trim(),
            perihal: perihal.trim(),
            klasifikasi,
            sifat,
            isiSurat: isiSurat.trim() || undefined,
            statusProses: targetStatus,
            fileName: selectedFile ? selectedFile.name : editingLetter.fileName,
            mimeType: selectedFile
              ? selectedFile.type || 'application/octet-stream'
              : editingLetter.mimeType,
            fileSize: fileBuf ? fileBuf.byteLength : editingLetter.fileSize,
            hasFile: Boolean(selectedFile || editingLetter.hasFile),
            updatedBy: currentUser.username,
            updatedAt: now,
          };
          savedActivity = buildActivityEntry({
            id: `act-${Date.now()}`,
            letterId: editingLetter.id,
            nomorSurat: savedLetter.nomorSurat,
            actor: currentUser,
            actionType:
              mode === 'submit' ? 'submit_to_pimpinan' : 'edit_draft',
            statusBefore: editingLetter.statusProses,
            statusAfter: targetStatus,
            note:
              mode === 'submit'
                ? 'Sekretaris mengirim ulang surat yang telah direvisi kepada Pimpinan.'
                : 'Sekretaris memperbarui data draft surat.',
          });
        } else {
          const id = `ltr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          let fileName: string | null = selectedFile ? selectedFile.name : null;
          let mimeType: string | null = selectedFile
            ? selectedFile.type || 'application/octet-stream'
            : null;
          let fileSize: number | null = fileBuf ? fileBuf.byteLength : null;
          let hasFile = Boolean(selectedFile && fileBuf);

          if (!selectedFile && isiSurat.trim()) {
            const lines = wrapLetterContentLines(
              {
                jenis,
                nomorSurat: nomorSurat.trim(),
                tanggalSurat,
                asalTujuan: asalTujuan.trim(),
                sifat,
                perihal: perihal.trim(),
                tahunMulai,
                tahunMusnah,
              },
              isiSurat.trim(),
            );
            const bytes = buildValidPdfBytes(lines);
            fileBuf = bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength,
            ) as ArrayBuffer;
            const slug =
              nomorSurat.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || id;
            fileName = `surat_${slug}.pdf`;
            mimeType = 'application/pdf';
            fileSize = fileBuf.byteLength;
            hasFile = true;
          }

          const targetStatus =
            mode === 'submit' ? 'Menunggu Pemeriksaan Pimpinan' : 'Draft';
          savedLetter = {
            id,
            jenis,
            nomorSurat: nomorSurat.trim(),
            tanggalSurat,
            tanggalDiterima,
            asalTujuan: asalTujuan.trim(),
            perihal: perihal.trim(),
            klasifikasi,
            sifat,
            isiSurat: isiSurat.trim() || undefined,
            disposisi: '',
            tujuanDisposisi: '',
            statusProses: targetStatus,
            tahunMulai,
            masaRetensiTahun: masaRetensi,
            tahunMusnah,
            nasibAkhir: 'Musnah',
            statusArsip: 'Aktif',
            catatanArsiparis: '',
            fileName,
            mimeType,
            fileSize,
            hasFile,
            createdBy: currentUser.username,
            updatedBy: currentUser.username,
            createdAt: now,
            updatedAt: now,
          };
          savedActivity = buildActivityEntry({
            id: `act-${Date.now()}`,
            letterId: id,
            nomorSurat: savedLetter.nomorSurat,
            actor: currentUser,
            actionType:
              mode === 'submit' ? 'create_and_submit' : 'create_draft',
            statusBefore: '-',
            statusAfter: targetStatus,
            note:
              mode === 'submit'
                ? 'Surat dibuat dan langsung dikirim ke Pimpinan.'
                : 'Surat disimpan sebagai Draft.',
          });
        }
      }

      if (auth.currentUser) {
        if (editingLetter) {
          await applyWorkflowUpdateInFirestore({
            updatedLetter: savedLetter,
            actor: currentUser,
            actionType:
              mode === 'submit' ? 'submit_to_pimpinan' : 'edit_draft',
            statusBefore: editingLetter.statusProses,
            note:
              mode === 'submit'
                ? 'Sekretaris mengajukan surat kepada Pimpinan.'
                : 'Sekretaris memperbarui draft/revisi surat.',
            newFileBuffer: fileBuf,
          });
        } else {
          await saveNewLetterToFirestore(
            savedLetter,
            currentUser,
            mode === 'submit' ? 'create_and_submit' : 'create_draft',
            fileBuf,
          );
        }
      }

      if (fileBuf) {
        setSessionAttachment(
          savedLetter.id,
          fileBuf,
          savedLetter.mimeType || 'application/octet-stream',
        );
      }

      onSaved(
        savedLetter,
        mode === 'submit'
          ? `Surat ${savedLetter.nomorSurat} berhasil disimpan dan dikirim ke Pimpinan.`
          : `Draft surat ${savedLetter.nomorSurat} berhasil disimpan ke database.`,
        savedActivity,
      );
      onClose();
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menyimpan surat ke database. Silakan coba lagi.';
      setErrorMsg(
        msg.includes('{')
          ? 'Gagal menyimpan ke database cloud. Pastikan akun Anda aktif sebagai Sekretaris dan ukuran berkas tidak melebihi batas.'
          : msg,
      );
    } finally {
      submitLockRef.current = false;
      setSubmittingMode(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-2xl max-h-[92vh] bg-white border border-slate-200 rounded-xl shadow-xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-6 py-5 border-b border-slate-200">
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-900">
              {editingLetter
                ? 'Edit Draft / Revisi Surat'
                : jenis === 'masuk'
                  ? 'Input Surat Masuk Baru'
                  : 'Buat Surat Keluar Baru'}
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Simpan sebagai Draft atau kirim langsung kepada Pimpinan untuk diperiksa dan ditandatangani.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-800 rounded-lg"
            aria-label="Tutup form"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSave('submit');
          }}
          className="flex-1 overflow-y-auto p-6 sm:p-7 space-y-5"
        >
          {editingLetter?.statusProses === 'Perlu Revisi' &&
            editingLetter.revisionNote && (
              <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-3 text-xs text-amber-900">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">Catatan Revisi dari Pimpinan:</p>
                  <p className="leading-relaxed">{editingLetter.revisionNote}</p>
                </div>
              </div>
            )}

          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              disabled={!editableDraft}
              onClick={() => setJenis('masuk')}
              className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                jenis === 'masuk'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Surat Masuk
            </button>
            <button
              type="button"
              disabled={!editableDraft}
              onClick={() => setJenis('keluar')}
              className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                jenis === 'keluar'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Surat Keluar
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Nomor Surat <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                disabled={!editableDraft}
                value={nomorSurat}
                onChange={(e) => setNomorSurat(e.target.value)}
                placeholder="Contoh: 005/SM-UM/XII/2026"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-50"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Sifat Surat
              </label>
              <select
                disabled={!editableDraft}
                value={sifat}
                onChange={(e) => setSifat(e.target.value as LetterSensitivity)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-50"
              >
                <option value="Biasa">Biasa</option>
                <option value="Penting">Penting</option>
                <option value="Segera">Segera</option>
                <option value="Rahasia">Rahasia</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                {jenis === 'masuk'
                  ? 'Pengirim / Instansi Asal'
                  : 'Instansi / Penerima Tujuan'}{' '}
                <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                disabled={!editableDraft}
                value={asalTujuan}
                onChange={(e) => setAsalTujuan(e.target.value)}
                placeholder="Contoh: Dinas Pendidikan Kota"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-50"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Kode Klasifikasi Awal
              </label>
              <select
                disabled={!editableDraft}
                value={klasifikasi}
                onChange={(e) => setKlasifikasi(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-50"
              >
                {KLASIFIKASI_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Perihal / Ringkasan Isi Surat <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              required
              disabled={!editableDraft}
              value={perihal}
              onChange={(e) => setPerihal(e.target.value)}
              placeholder="Contoh: Permohonan Data Inventarisasi Arsip Inaktif"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-50"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Tanggal Surat
              </label>
              <input
                type="date"
                required
                disabled={!editableDraft}
                value={tanggalSurat}
                onChange={(e) => setTanggalSurat(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-50"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                {jenis === 'masuk' ? 'Tanggal Diterima' : 'Tanggal Dikirim'}
              </label>
              <input
                type="date"
                required
                disabled={!editableDraft}
                value={tanggalDiterima}
                onChange={(e) => setTanggalDiterima(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-50"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Ringkasan / Isi Naskah Surat (Opsional)
            </label>
            <textarea
              rows={3}
              disabled={!editableDraft}
              value={isiSurat}
              onChange={(e) => setIsiSurat(e.target.value)}
              placeholder="Ringkasan pokok surat (jika diisi tanpa unggahan file, otomatis dibuatkan PDF)..."
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-50"
            />
          </div>

          <div className="pt-2 space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              {editingLetter
                ? 'Ganti / Unggah Lampiran Baru (Opsional)'
                : 'Unggah Berkas Surat (PDF, JPG, PNG, DOCX)'}
            </label>
            <label className="flex items-center justify-between gap-4 p-4 border border-dashed border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100/70 cursor-pointer transition-colors">
              <div className="flex items-center gap-3.5 min-w-0">
                <Upload className="w-5 h-5 text-blue-600 shrink-0" />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-semibold text-slate-800 truncate">
                    {selectedFile
                      ? selectedFile.name
                      : editingLetter?.fileName
                        ? `Berkas saat ini: ${editingLetter.fileName}`
                        : 'Klik untuk memilih berkas surat'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {selectedFile
                      ? `${(selectedFile.size / 1024).toFixed(1)} KB · Siap diunggah`
                      : 'Tersimpan permanen di database dan langsung dapat diperiksa Pimpinan'}
                  </p>
                </div>
              </div>
              <span className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-slate-300 rounded-md shrink-0">
                Pilih File
              </span>
              <input
                type="file"
                disabled={!editableDraft}
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx"
                onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
            </label>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={submittingMode !== null}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={submittingMode !== null || !editableDraft}
              onClick={() => handleSave('draft')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              {submittingMode === 'draft' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>
                {submittingMode === 'draft' ? 'Menyimpan...' : 'Simpan Draft'}
              </span>
            </button>
            <button
              type="submit"
              disabled={submittingMode !== null || !editableDraft}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg whitespace-nowrap"
            >
              {submittingMode === 'submit' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>
                {submittingMode === 'submit'
                  ? 'Mengirim...'
                  : 'Kirim ke Pimpinan'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
