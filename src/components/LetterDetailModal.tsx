import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  Archive,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  FileText,
  History,
  PenTool,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {isDeterministicSeedLetterId} from '../data/seedLetters';
import {auth} from '../firebase';
import {fetchLetterFileFromFirestore} from '../services/firestoreSync';
import {generatePdfBufferForLetter} from '../services/localPdf';
import {
  getSessionAttachment,
  isStandaloneToken,
} from '../services/standaloneAuth';
import type {
  AuthUser,
  LetterActivityEntry,
  LetterRecord,
} from '../types';
import {
  canArsiparisManage,
  canPengolahHandle,
  canPimpinanReview,
  canSekretarisEditOrSubmit,
  getStatusStyleMeta,
  getWorkflowStageIndex,
} from '../utils/rbac';
import {PdfCanvasPreview} from './PdfCanvasPreview';

interface LetterDetailModalProps {
  letter: LetterRecord | null;
  activities: LetterActivityEntry[];
  token: string;
  currentUser: AuthUser;
  onClose: () => void;
  onSekretarisEdit?: (letter: LetterRecord) => void;
  onSekretarisDelete?: (letter: LetterRecord) => void;
  onPimpinanAction?: (
    letter: LetterRecord,
    tab: 'approve' | 'dispose' | 'revise',
  ) => void;
  onPengolahAction?: (letter: LetterRecord) => void;
  onArsiparisNavigate?: (letter: LetterRecord) => void;
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

const WORKFLOW_STAGES = [
  {step: 1, title: 'Sekretaris', desc: 'Input & Pengajuan'},
  {step: 2, title: 'Pimpinan', desc: 'Periksa, TTD & Disposisi'},
  {step: 3, title: 'Pengolah', desc: 'Tindak Lanjut'},
  {step: 4, title: 'Arsiparis', desc: 'Klasifikasi & Retensi'},
] as const;

export const LetterDetailModal: React.FC<LetterDetailModalProps> = ({
  letter,
  activities,
  token,
  currentUser,
  onClose,
  onSekretarisEdit,
  onSekretarisDelete,
  onPimpinanAction,
  onPengolahAction,
  onArsiparisNavigate,
}) => {
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState('');
  const [pdfBuffer, setPdfBuffer] = useState<ArrayBuffer | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [downloadBlobUrl, setDownloadBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!letter || !letter.hasFile) {
      setPdfBuffer(null);
      setImageUrl(null);
      setTextContent(null);
      setDownloadBlobUrl(null);
      setFileError('');
      return;
    }

    let cancelled = false;
    let createdObjectUrl: string | null = null;
    let createdDownloadUrl: string | null = null;

    setLoadingFile(true);
    setFileError('');
    setPdfBuffer(null);
    setImageUrl(null);
    setTextContent(null);
    setDownloadBlobUrl(null);

    const loadAttachment = async () => {
      if (auth.currentUser) {
        try {
          const cloudBuf = await fetchLetterFileFromFirestore(letter.id);
          if (cloudBuf && cloudBuf.byteLength > 0) {
            return {
              buf: cloudBuf,
              contentType: letter.mimeType || 'application/pdf',
            };
          }
        } catch {
          // Fallback to local cache or Express endpoint
        }
      }

      const cached = getSessionAttachment(letter.id);
      if (cached && cached.buf.byteLength > 0) {
        return cached;
      }

      if (isDeterministicSeedLetterId(letter.id)) {
        return {
          buf: generatePdfBufferForLetter(letter),
          contentType: 'application/pdf',
        };
      }

      if (isStandaloneToken(token)) {
        throw new Error(
          'Lampiran tersimpan di cloud Firestore atau unggah ulang berkas pada sesi ini.',
        );
      }

      const res = await fetch(
        `/api/letters/${encodeURIComponent(letter.id)}/file`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );
      const ct = res.headers.get('Content-Type') || '';
      if (!res.ok || ct.includes('text/html')) {
        const data = ct.includes('application/json')
          ? await res.json().catch(() => ({}))
          : {};
        throw new Error(
          (data as {error?: string}).error || 'Gagal memuat file lampiran.',
        );
      }
      const contentType =
        ct || letter.mimeType || 'application/octet-stream';
      const buf = await res.arrayBuffer();
      return {buf, contentType};
    };

    loadAttachment()
      .then(({buf, contentType}) => {
        if (cancelled) return;
        const mime = contentType.toLowerCase();
        const blob = new Blob([buf], {type: contentType});
        createdDownloadUrl = URL.createObjectURL(blob);
        setDownloadBlobUrl(createdDownloadUrl);

        if (
          mime.includes('pdf') ||
          (letter.fileName || '').toLowerCase().endsWith('.pdf')
        ) {
          setPdfBuffer(buf);
        } else if (mime.startsWith('image/')) {
          createdObjectUrl = URL.createObjectURL(blob);
          setImageUrl(createdObjectUrl);
        } else if (mime.startsWith('text/')) {
          const decoder = new TextDecoder('utf-8');
          setTextContent(decoder.decode(buf));
        }
        setLoadingFile(false);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setFileError(
            err instanceof Error
              ? err.message
              : 'Lampiran surat tidak dapat dibuka.',
          );
          setLoadingFile(false);
        }
      });

    return () => {
      cancelled = true;
      if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
      if (createdDownloadUrl) URL.revokeObjectURL(createdDownloadUrl);
    };
  }, [letter, token]);

  const letterActivities = useMemo(() => {
    if (!letter) return [];
    return activities
      .filter((a) => a.letterId === letter.id)
      .sort(
        (a, b) =>
          new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
      );
  }, [activities, letter]);

  if (!letter) return null;

  const stageIndex = getWorkflowStageIndex(letter.statusProses);
  const statusMeta = getStatusStyleMeta(letter.statusProses);

  const allowSekretarisEdit =
    currentUser.role === 'sekretaris' && canSekretarisEditOrSubmit(letter);
  const allowPimpinanReview =
    currentUser.role === 'pimpinan' && canPimpinanReview(letter);
  const allowPengolahTask =
    currentUser.role === 'pengolah' && canPengolahHandle(letter);
  const allowArsiparisManage =
    currentUser.role === 'arsiparis' && canArsiparisManage(letter);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-6xl h-[92vh] bg-white border border-slate-200 rounded-xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 border-b border-slate-200 bg-white">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-medium text-slate-700">
                {letter.jenis === 'masuk' ? 'Surat Masuk' : 'Surat Keluar'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-semibold text-slate-800">
                {letter.nomorSurat}
              </span>
              <span aria-hidden="true">·</span>
              <span>Sifat: {letter.sifat}</span>
              <span aria-hidden="true">·</span>
              <span
                className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${statusMeta.bgClass} ${statusMeta.textClass} ${statusMeta.borderClass}`}
              >
                {statusMeta.label}
              </span>
            </div>
            <h3 className="text-base font-bold text-slate-900 truncate">
              {letter.perihal}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {downloadBlobUrl && (
              <a
                href={downloadBlobUrl}
                download={letter.fileName || `${letter.nomorSurat}.pdf`}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Unduh Berkas</span>
              </a>
            )}

            {allowSekretarisEdit && onSekretarisEdit && (
              <button
                type="button"
                onClick={() => onSekretarisEdit(letter)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit / Ajukan Surat</span>
              </button>
            )}

            {allowSekretarisEdit && onSekretarisDelete && (
              <button
                type="button"
                onClick={() => onSekretarisDelete(letter)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus Draft</span>
              </button>
            )}

            {allowPimpinanReview && onPimpinanAction && (
              <>
                <button
                  type="button"
                  onClick={() => onPimpinanAction(letter, 'approve')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg whitespace-nowrap"
                >
                  <PenTool className="w-3.5 h-3.5" />
                  <span>Setujui & TTD</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPimpinanAction(letter, 'dispose')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  <span>Disposisi Surat</span>
                </button>
              </>
            )}

            {allowPengolahTask && onPengolahAction && (
              <button
                type="button"
                onClick={() => onPengolahAction(letter)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Proses Disposisi</span>
              </button>
            )}

            {allowArsiparisManage && onArsiparisNavigate && (
              <button
                type="button"
                onClick={() => onArsiparisNavigate(letter)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Kelola Arsip & Retensi</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              aria-label="Tutup detail surat"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 4-Stage Workflow Stepper */}
        <div className="px-6 py-3 border-b border-slate-200 bg-slate-50">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {WORKFLOW_STAGES.map((st) => {
              const isCompleted = stageIndex > st.step;
              const isActive = stageIndex === st.step;
              return (
                <div
                  key={st.step}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-xs ${
                    isActive
                      ? 'bg-blue-50 border-blue-300 text-blue-900'
                      : isCompleted
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                        : 'bg-white border-slate-200 text-slate-500'
                  }`}
                >
                  <div
                    className={`w-6 h-6 rounded-md flex items-center justify-center font-mono font-bold text-[11px] shrink-0 ${
                      isActive
                        ? 'bg-blue-700 text-white'
                        : isCompleted
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {st.step}
                  </div>
                  <div className="min-w-0">
                    <p className="font-semibold leading-none truncate">
                      {st.title}
                    </p>
                    <p className="text-[11px] opacity-80 mt-0.5 truncate">
                      {st.desc}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Body: Left Detail + Timeline | Right Document Preview */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          <aside className="lg:w-[400px] border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/60 p-5 overflow-y-auto shrink-0 space-y-5 text-xs">
            {/* Revision Alert if returned by Pimpinan */}
            {letter.revisionNote && (
              <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 space-y-1">
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Catatan Revisi dari Pimpinan</span>
                </p>
                <p className="leading-relaxed">{letter.revisionNote}</p>
              </div>
            )}

            {/* Metadata */}
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="space-y-0.5">
                <p className="text-slate-500">
                  {letter.jenis === 'masuk'
                    ? 'Pengirim / Instansi Asal'
                    : 'Instansi / Penerima Tujuan'}
                </p>
                <p className="text-sm font-semibold text-slate-900 leading-snug">
                  {letter.asalTujuan}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100">
                <div>
                  <p className="text-slate-500">Tanggal Surat</p>
                  <p className="font-mono font-medium text-slate-800 tabular-nums mt-0.5">
                    {letter.tanggalSurat}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Tanggal Diterima</p>
                  <p className="font-mono font-medium text-slate-800 tabular-nums mt-0.5">
                    {letter.tanggalDiterima}
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-1">
                <p className="text-slate-500">Klasifikasi Surat / Arsip</p>
                <p className="font-medium text-slate-800">{letter.klasifikasi}</p>
              </div>

              {letter.isiSurat && (
                <div className="pt-3 border-t border-slate-100 space-y-1">
                  <p className="text-slate-500">Ringkasan Isi Surat</p>
                  <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">
                    {letter.isiSurat}
                  </p>
                </div>
              )}
            </div>

            {/* Digital Signature Verification Card */}
            {letter.signature && (
              <div className="bg-white border border-blue-200 rounded-lg p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-blue-900 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-blue-700" />
                    <span>Tanda Tangan Digital Pimpinan</span>
                  </p>
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
                    {letter.signature.verificationCode}
                  </span>
                </div>
                {letter.signature.signatureDataUrl && (
                  <div className="border border-slate-200 rounded bg-white p-2 flex justify-center">
                    <img
                      src={letter.signature.signatureDataUrl}
                      alt="Tanda tangan digital pimpinan"
                      className="max-h-24 object-contain"
                    />
                  </div>
                )}
                <div className="text-[11px] text-slate-600 space-y-0.5">
                  <p>
                    Penandatangan:{' '}
                    <span className="font-semibold text-slate-900">
                      {letter.signature.signerName}
                    </span>
                  </p>
                  <p className="font-mono tabular-nums">
                    Waktu TTD: {formatTimestamp(letter.signature.signedAt)}
                  </p>
                  {letter.approvalNote && (
                    <p className="text-slate-700 pt-1">
                      Catatan: {letter.approvalNote}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Disposisi & Pengolah Follow-up */}
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
              <p className="font-semibold text-slate-900">
                Disposisi & Tindak Lanjut Pengolah
              </p>
              <div className="space-y-1.5 text-slate-600">
                <p>
                  Unit Tujuan:{' '}
                  <span className="font-semibold text-slate-900">
                    {letter.tujuanDisposisi || 'Belum ditentukan'}
                  </span>
                </p>
                {letter.prioritasDisposisi && (
                  <p>
                    Prioritas:{' '}
                    <span className="font-semibold text-slate-900">
                      {letter.prioritasDisposisi}
                    </span>
                    {letter.batasWaktuDisposisi
                      ? ` (Batas: ${letter.batasWaktuDisposisi})`
                      : ''}
                  </p>
                )}
                <p className="leading-relaxed">
                  Instruksi Pimpinan:{' '}
                  <span className="text-slate-800">
                    {letter.disposisi || 'Belum ada instruksi disposisi.'}
                  </span>
                </p>
                {letter.disposisiDiterimaAt && (
                  <p className="text-[11px] text-emerald-700 font-medium">
                    Disposisi diterima Pengolah pada{' '}
                    {formatTimestamp(letter.disposisiDiterimaAt)}
                  </p>
                )}
                {letter.catatanPengolah && (
                  <p className="pt-1 border-t border-slate-100 leading-relaxed">
                    Progres Pengolah:{' '}
                    <span className="text-slate-800">
                      {letter.catatanPengolah}
                    </span>
                  </p>
                )}
                {letter.catatanPenyelesaian && (
                  <p className="leading-relaxed">
                    Hasil Penyelesaian:{' '}
                    <span className="font-medium text-slate-900">
                      {letter.catatanPenyelesaian}
                    </span>
                  </p>
                )}
              </div>
            </div>

            {/* Archive & Retention */}
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                <CalendarClock className="w-3.5 h-3.5 text-slate-600" />
                <span>Pengelolaan Arsip & Jadwal Retensi</span>
              </p>
              <div className="space-y-1 text-slate-600">
                <p className="font-mono tabular-nums text-slate-800">
                  Periode: {letter.tahunMulai} – {letter.tahunMusnah} (
                  {letter.masaRetensiTahun} tahun)
                </p>
                <p>
                  Nasib Akhir:{' '}
                  <span className="font-medium text-slate-900">
                    {letter.nasibAkhir}
                  </span>{' '}
                  · Status Arsip:{' '}
                  <span className="font-semibold text-slate-900">
                    {letter.statusArsip}
                  </span>
                </p>
                {letter.kategoriArsip && (
                  <p>
                    Kategori:{' '}
                    <span className="font-medium text-slate-800">
                      {letter.kategoriArsip}
                    </span>
                  </p>
                )}
                {letter.lokasiPenyimpanan && (
                  <p>
                    Lokasi Simpan:{' '}
                    <span className="font-medium text-slate-800">
                      {letter.lokasiPenyimpanan}
                    </span>
                  </p>
                )}
                {letter.tanggalUsulanPemusnahan && (
                  <div className="mt-1.5 p-2 rounded bg-orange-50 border border-orange-200 text-orange-800 text-[11px]">
                    <p className="font-semibold font-mono tabular-nums">
                      Jadwal Usulan Pemusnahan: {letter.tanggalUsulanPemusnahan}
                    </p>
                    <p className="mt-0.5">
                      Penanda jadwal resmi (dokumen tidak dihapus otomatis).
                    </p>
                  </div>
                )}
                {letter.catatanArsiparis && (
                  <p className="pt-1 leading-relaxed">
                    Catatan Arsiparis: {letter.catatanArsiparis}
                  </p>
                )}
              </div>
            </div>

            {/* Activity Timeline */}
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-slate-600" />
                  <span>Riwayat Aktivitas Surat</span>
                </p>
                <span className="font-mono tabular-nums text-[11px] text-slate-500">
                  {letterActivities.length} catatan
                </span>
              </div>

              {letterActivities.length === 0 ? (
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Riwayat perubahan status otomatis akan tercatat di sini setiap
                  ada aktivitas dari Sekretaris, Pimpinan, Pengolah, maupun
                  Arsiparis.
                </p>
              ) : (
                <ol className="space-y-3 border-l border-slate-200 ml-1.5 pl-3.5">
                  {letterActivities.map((act) => (
                    <li key={act.id} className="space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {act.actionLabel}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        <span className="font-medium text-slate-700">
                          {act.actorName}
                        </span>{' '}
                        ({act.actorRole}) ·{' '}
                        <span className="font-mono tabular-nums">
                          {formatTimestamp(act.timestamp)}
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Status:{' '}
                        <span className="font-mono">{act.statusBefore}</span> →{' '}
                        <span className="font-mono font-semibold text-blue-700">
                          {act.statusAfter}
                        </span>
                      </p>
                      {act.note && (
                        <p className="text-[11px] text-slate-600 bg-slate-50 px-2 py-1 rounded border border-slate-100 mt-1">
                          {act.note}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="text-[11px] text-slate-500 px-1 space-y-1">
              <p>ID Unik: {letter.id}</p>
              <p>
                Lampiran: {letter.fileName || 'Tidak ada berkas'} (
                {formatBytes(letter.fileSize)})
              </p>
              <p>
                Pembaruan terakhir oleh{' '}
                <span className="font-medium text-slate-700">
                  {letter.updatedBy}
                </span>
              </p>
            </div>
          </aside>

          {/* Right: Document Preview */}
          <div className="flex-1 min-h-0 flex flex-col bg-slate-100">
            {!letter.hasFile ? (
              <div className="flex-1 flex flex-col items-center justify-center p-10 text-center text-slate-500 space-y-2">
                <FileText className="w-10 h-10 text-slate-300 mb-2" />
                <p className="text-sm font-medium text-slate-700">
                  Surat ini belum memiliki lampiran dokumen digital.
                </p>
                <p className="text-xs text-slate-500 max-w-sm leading-relaxed">
                  Sekretaris dapat mengunggah lampiran pada surat berstatus Draft
                  atau Perlu Revisi, sedangkan Arsiparis dapat melengkapi arsip
                  alih media.
                </p>
              </div>
            ) : loadingFile ? (
              <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
                Mengambil berkas dokumen dari server...
              </div>
            ) : fileError ? (
              <div className="flex-1 flex flex-col items-center justify-center p-10 text-center">
                <p className="text-sm font-medium text-red-700">{fileError}</p>
              </div>
            ) : pdfBuffer ? (
              <PdfCanvasPreview
                data={pdfBuffer}
                fileName={letter.fileName || 'dokumen.pdf'}
              />
            ) : imageUrl ? (
              <div className="flex-1 overflow-auto p-6 flex items-center justify-center bg-slate-200/70">
                <img
                  src={imageUrl}
                  alt={letter.fileName || letter.perihal}
                  className="max-w-full max-h-full object-contain bg-white border border-slate-300 rounded shadow-sm"
                  referrerPolicy="no-referrer"
                />
              </div>
            ) : textContent !== null ? (
              <div className="flex-1 overflow-auto p-8 bg-white">
                <pre className="font-mono text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {textContent}
                </pre>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-3">
                <FileText className="w-10 h-10 text-slate-400" />
                <p className="text-sm font-semibold text-slate-800">
                  {letter.fileName}
                </p>
                <p className="text-xs text-slate-500 max-w-sm leading-relaxed">
                  Format dokumen ini tidak mendukung pratinjau langsung di
                  browser. Silakan unduh berkas untuk membukanya.
                </p>
                {downloadBlobUrl && (
                  <a
                    href={downloadBlobUrl}
                    download={letter.fileName || 'dokumen'}
                    className="mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                  >
                    <Download className="w-4 h-4" />
                    <span>Unduh Sekarang</span>
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
