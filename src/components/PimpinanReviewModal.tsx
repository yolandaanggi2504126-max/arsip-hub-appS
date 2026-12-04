import React, {useEffect, useRef, useState} from 'react';
import {
  CheckCircle2,
  CornerUpLeft,
  Eraser,
  FileCheck2,
  Loader2,
  PenTool,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import {auth} from '../firebase';
import {applyWorkflowUpdateInFirestore} from '../services/firestoreSync';
import {fetchApiJsonSafe, isStandaloneToken} from '../services/standaloneAuth';
import type {
  AuthUser,
  DigitalSignatureRecord,
  DispositionPriority,
  LetterActivityEntry,
  LetterRecord,
} from '../types';
import {buildActivityEntry, checkWorkflowPermission} from '../utils/rbac';

interface PimpinanReviewModalProps {
  letter: LetterRecord | null;
  currentUser: AuthUser;
  token: string;
  initialTab?: 'approve' | 'dispose' | 'revise';
  onClose: () => void;
  onUpdated: (
    letter: LetterRecord,
    message: string,
    activity?: LetterActivityEntry,
  ) => void;
  onOpenPreview?: (letter: LetterRecord) => void;
}

export const PimpinanReviewModal: React.FC<PimpinanReviewModalProps> = ({
  letter,
  currentUser,
  token,
  initialTab = 'dispose',
  onClose,
  onUpdated,
  onOpenPreview,
}) => {
  const [tab, setTab] = useState<'approve' | 'dispose' | 'revise'>(initialTab);
  const [approvalNote, setApprovalNote] = useState('');
  const [revisionNote, setRevisionNote] = useState('');
  const [disposisi, setDisposisi] = useState('');
  const [tujuanDisposisi, setTujuanDisposisi] = useState('Unit Pengolah');
  const [prioritas, setPrioritas] = useState<DispositionPriority>('Normal');
  const [batasWaktu, setBatasWaktu] = useState('');
  const [includeSignOnDispose, setIncludeSignOnDispose] = useState(true);
  const [hasDrawnSignature, setHasDrawnSignature] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (!letter) return;
    setTab(initialTab);
    setApprovalNote(letter.approvalNote || '');
    setRevisionNote(letter.revisionNote || '');
    setDisposisi(letter.disposisi || '');
    setTujuanDisposisi(letter.tujuanDisposisi || 'Unit Pengolah');
    setPrioritas(letter.prioritasDisposisi || 'Normal');
    setBatasWaktu(letter.batasWaktuDisposisi || '');
    setHasDrawnSignature(Boolean(letter.signature));
    setErrorMsg('');
    submitLockRef.current = false;
  }, [letter, initialTab]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }, [letter, tab]);

  if (!letter) return null;

  const startDraw = (
    e: React.PointerEvent<HTMLCanvasElement>,
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawingRef.current = true;
    ctx.beginPath();
    ctx.moveTo(
      (e.clientX - rect.left) * scaleX,
      (e.clientY - rect.top) * scaleY,
    );
    setHasDrawnSignature(true);
  };

  const moveDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.lineTo(
      (e.clientX - rect.left) * scaleX,
      (e.clientY - rect.top) * scaleY,
    );
    ctx.stroke();
  };

  const endDraw = () => {
    drawingRef.current = false;
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasDrawnSignature(Boolean(letter.signature));
  };

  const buildSignaturePayload = (): DigitalSignatureRecord => {
    if (letter.signature && !canvasRef.current) {
      return letter.signature;
    }
    let dataUrl: string | null = letter.signature?.signatureDataUrl || null;
    if (canvasRef.current && hasDrawnSignature) {
      dataUrl = canvasRef.current.toDataURL('image/png');
    }
    const randomCode = Math.random().toString(36).slice(2, 10).toUpperCase();
    return {
      signedBy: currentUser.username,
      signerName: currentUser.displayName,
      role: 'pimpinan',
      signedAt: new Date().toISOString(),
      verificationCode:
        letter.signature?.verificationCode || `TTD-${randomCode}`,
      signatureDataUrl: dataUrl,
      note: approvalNote.trim() || undefined,
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    setErrorMsg('');

    const actionType =
      tab === 'revise'
        ? 'return_for_revision'
        : tab === 'approve'
          ? 'approve_and_sign'
          : 'issue_disposition';

    const perm = checkWorkflowPermission(currentUser.role, actionType, letter);
    if (!perm.allowed) {
      setErrorMsg(perm.reason || 'Anda tidak berwenang melakukan tindakan ini.');
      return;
    }

    if (actionType === 'return_for_revision' && !revisionNote.trim()) {
      setErrorMsg(
        'Catatan alasan revisi wajib diisi agar Sekretaris dapat memperbaiki surat.',
      );
      return;
    }
    if (actionType === 'issue_disposition' && !disposisi.trim()) {
      setErrorMsg(
        'Instruksi atau arahan disposisi wajib diisi untuk Unit Pengolah.',
      );
      return;
    }

    submitLockRef.current = true;
    setSaving(true);

    try {
      let updatedLetter: LetterRecord | null = null;
      let activityEntry: LetterActivityEntry | undefined;

      const sigPayload =
        actionType === 'approve_and_sign' ||
        (actionType === 'issue_disposition' &&
          (includeSignOnDispose || !letter.signature))
          ? buildSignaturePayload()
          : letter.signature || null;

      if (!isStandaloneToken(token)) {
        const body: Record<string, unknown> = {actionType};
        if (actionType === 'return_for_revision') {
          body.revisionNote = revisionNote.trim();
          body.note = revisionNote.trim();
        } else if (actionType === 'approve_and_sign') {
          body.approvalNote = approvalNote.trim();
          body.signature = sigPayload;
          body.note =
            approvalNote.trim() || 'Disetujui & ditandatangani oleh Pimpinan.';
        } else {
          body.disposisi = disposisi.trim();
          body.tujuanDisposisi = tujuanDisposisi;
          body.prioritasDisposisi = prioritas;
          body.batasWaktuDisposisi = batasWaktu;
          body.approvalNote = approvalNote.trim();
          if (sigPayload) body.signature = sigPayload;
        }

        const apiRes = await fetchApiJsonSafe(
          `/api/letters/${encodeURIComponent(letter.id)}/workflow`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(body),
          },
        );
        if (apiRes.available) {
          if (!apiRes.ok) {
            throw new Error(
              String(apiRes.data.error || 'Server menolak tindakan Pimpinan.'),
            );
          }
          updatedLetter = apiRes.data.letter as LetterRecord;
          activityEntry = apiRes.data.activity as
            | LetterActivityEntry
            | undefined;
        }
      }

      const now = new Date().toISOString();
      let noteForActivity = '';
      if (!updatedLetter) {
        if (actionType === 'return_for_revision') {
          noteForActivity = revisionNote.trim();
          updatedLetter = {
            ...letter,
            revisionNote: revisionNote.trim(),
            statusProses: 'Perlu Revisi',
            updatedBy: currentUser.username,
            updatedAt: now,
          };
        } else if (actionType === 'approve_and_sign') {
          noteForActivity =
            approvalNote.trim() ||
            `Surat disetujui dan ditandatangani digital (${sigPayload?.verificationCode}).`;
          updatedLetter = {
            ...letter,
            approvalNote: approvalNote.trim() || undefined,
            signature: sigPayload,
            statusProses: 'Disetujui Pimpinan',
            updatedBy: currentUser.username,
            updatedAt: now,
          };
        } else {
          noteForActivity = `Disposisi ke ${tujuanDisposisi} (${prioritas}): ${disposisi.trim()}`;
          updatedLetter = {
            ...letter,
            disposisi: disposisi.trim(),
            tujuanDisposisi,
            prioritasDisposisi: prioritas,
            batasWaktuDisposisi: batasWaktu || undefined,
            approvalNote: approvalNote.trim() || letter.approvalNote,
            signature: sigPayload || letter.signature,
            statusProses: 'Menunggu Persetujuan Pengolah',
            updatedBy: currentUser.username,
            updatedAt: now,
          };
        }

        activityEntry = buildActivityEntry({
          id: `act-${Date.now()}`,
          letterId: letter.id,
          nomorSurat: letter.nomorSurat,
          actor: currentUser,
          actionType,
          statusBefore: letter.statusProses,
          statusAfter: updatedLetter.statusProses,
          note: noteForActivity,
        });
      } else {
        noteForActivity =
          actionType === 'return_for_revision'
            ? revisionNote.trim()
            : actionType === 'approve_and_sign'
              ? approvalNote.trim() || 'Disetujui & ditandatangani Pimpinan.'
              : `Disposisi ke ${tujuanDisposisi}: ${disposisi.trim()}`;
      }

      if (auth.currentUser) {
        await applyWorkflowUpdateInFirestore({
          updatedLetter,
          actor: currentUser,
          actionType,
          statusBefore: letter.statusProses,
          note: noteForActivity,
        });
      }

      const successMessage =
        actionType === 'return_for_revision'
          ? `Surat ${letter.nomorSurat} dikembalikan ke Sekretaris untuk revisi.`
          : actionType === 'approve_and_sign'
            ? `Surat ${letter.nomorSurat} berhasil disetujui & ditandatangani secara digital.`
            : `Disposisi surat ${letter.nomorSurat} berhasil dikirim ke Unit Pengolah.`;

      onUpdated(updatedLetter, successMessage, activityEntry);
      onClose();
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menyimpan keputusan Pimpinan.';
      setErrorMsg(
        msg.includes('{')
          ? 'Gagal menyimpan perubahan ke database cloud. Pastikan Anda aktif sebagai Pimpinan dan coba lagi.'
          : msg,
      );
    } finally {
      submitLockRef.current = false;
      setSaving(false);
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
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-xs text-blue-700 font-semibold">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Pemeriksaan, Tanda Tangan & Disposisi Pimpinan</span>
            </div>
            <h3 className="text-base font-bold text-slate-900 truncate">
              {letter.nomorSurat} — {letter.perihal}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
            aria-label="Tutup"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto p-6 space-y-5"
        >
          <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="font-semibold text-slate-900">
                {letter.jenis === 'masuk' ? 'Pengirim' : 'Tujuan'}:{' '}
                {letter.asalTujuan}
              </p>
              <p>
                Tanggal: <span className="font-mono">{letter.tanggalSurat}</span> · Sifat:{' '}
                <span className="font-medium text-slate-800">{letter.sifat}</span>
              </p>
            </div>
            {onOpenPreview && (
              <button
                type="button"
                onClick={() => onOpenPreview(letter)}
                className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-blue-200 rounded-lg hover:bg-blue-50 whitespace-nowrap"
              >
                Baca Detail & Lampiran
              </button>
            )}
          </div>

          {/* 3 Action Tabs */}
          <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('approve')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-semibold rounded-md transition-colors ${
                tab === 'approve'
                  ? 'bg-white text-blue-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>Setujui & TTD</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('dispose')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-semibold rounded-md transition-colors ${
                tab === 'dispose'
                  ? 'bg-white text-blue-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              <span>Disposisi Pengolah</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('revise')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-semibold rounded-md transition-colors ${
                tab === 'revise'
                  ? 'bg-white text-red-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CornerUpLeft className="w-3.5 h-3.5" />
              <span>Kembalikan Revisi</span>
            </button>
          </div>

          {tab === 'approve' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">
                    Tanda Tangan Digital Pimpinan (Goreskan pada area di bawah)
                  </label>
                  <button
                    type="button"
                    onClick={clearCanvas}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span>Hapus Goresan</span>
                  </button>
                </div>
                <div className="border border-slate-300 rounded-lg overflow-hidden bg-white">
                  <canvas
                    ref={canvasRef}
                    width={560}
                    height={150}
                    onPointerDown={startDraw}
                    onPointerMove={moveDraw}
                    onPointerUp={endDraw}
                    onPointerLeave={endDraw}
                    className="w-full h-36 cursor-crosshair touch-none"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Kode verifikasi stempel digital otomatis disematkan atas nama{' '}
                  <strong className="text-slate-700">{currentUser.displayName}</strong>.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Catatan Persetujuan Pimpinan (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={approvalNote}
                  onChange={(e) => setApprovalNote(e.target.value)}
                  placeholder="Contoh: Disetujui, silakan lanjutkan proses disposisi kepada unit terkait."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>
          )}

          {tab === 'dispose' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5 sm:col-span-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Tujuan Disposisi
                  </label>
                  <select
                    value={tujuanDisposisi}
                    onChange={(e) => setTujuanDisposisi(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Unit Pengolah">Unit Pengolah (pengolah1)</option>
                    <option value="Bidang Operasional & Tindak Lanjut">
                      Bidang Operasional
                    </option>
                    <option value="Subbagian Umum & Pengolah">
                      Subbagian Umum & Pengolah
                    </option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Prioritas
                  </label>
                  <select
                    value={prioritas}
                    onChange={(e) =>
                      setPrioritas(e.target.value as DispositionPriority)
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Normal">Normal</option>
                    <option value="Tinggi">Tinggi</option>
                    <option value="Mendesak">Mendesak</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Batas Waktu (Opsional)
                  </label>
                  <input
                    type="date"
                    value={batasWaktu}
                    onChange={(e) => setBatasWaktu(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Instruksi / Arahan Disposisi Pimpinan <span className="text-red-600">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={disposisi}
                  onChange={(e) => setDisposisi(e.target.value)}
                  placeholder="Tuliskan arahan kerja yang jelas untuk ditindaklanjuti oleh Unit Pengolah..."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              {letter.signature ? (
                <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
                  <FileCheck2 className="w-4 h-4 shrink-0" />
                  <span>
                    Sudah ditandatangani digital ({letter.signature.verificationCode})
                  </span>
                </div>
              ) : (
                <label className="flex items-center gap-2.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSignOnDispose}
                    onChange={(e) => setIncludeSignOnDispose(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  <span>
                    Sematkan stempel tanda tangan digital Pimpinan sekaligus saat mengirim disposisi
                  </span>
                </label>
              )}
            </div>
          )}

          {tab === 'revise' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 leading-relaxed">
                Surat yang dikembalikan akan berstatus <strong>Perlu Revisi</strong> dan masuk kembali ke antrean Sekretaris untuk diperbaiki.
              </p>
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Alasan & Catatan Revisi untuk Sekretaris <span className="text-red-600">*</span>
                </label>
                <textarea
                  rows={4}
                  required
                  value={revisionNote}
                  onChange={(e) => setRevisionNote(e.target.value)}
                  placeholder="Jelaskan bagian yang belum lengkap atau perlu diperbaiki..."
                  className="w-full px-3.5 py-2 text-sm border border-red-200 rounded-lg leading-relaxed focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg ${
                tab === 'revise'
                  ? 'bg-red-700 hover:bg-red-800 disabled:bg-red-400'
                  : 'bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400'
              }`}
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              <span>
                {saving
                  ? 'Menyimpan...'
                  : tab === 'revise'
                    ? 'Kembalikan ke Sekretaris'
                    : tab === 'approve'
                      ? 'Simpan Persetujuan & TTD'
                      : 'Kirim Disposisi ke Pengolah'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
