import React, {useEffect, useRef, useState} from 'react';
import {
  Archive,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Send,
  X,
} from 'lucide-react';
import {auth} from '../firebase';
import {applyWorkflowUpdateInFirestore} from '../services/firestoreSync';
import {fetchApiJsonSafe, isStandaloneToken} from '../services/standaloneAuth';
import type {
  AuthUser,
  LetterActivityEntry,
  LetterRecord,
  WorkflowActionType,
} from '../types';
import {
  buildActivityEntry,
  checkWorkflowPermission,
  normalizeCanonicalStatus,
} from '../utils/rbac';

interface PengolahTaskModalProps {
  letter: LetterRecord | null;
  currentUser: AuthUser;
  token: string;
  onClose: () => void;
  onUpdated: (
    letter: LetterRecord,
    message: string,
    activity?: LetterActivityEntry,
  ) => void;
  onOpenPreview?: (letter: LetterRecord) => void;
}

export const PengolahTaskModal: React.FC<PengolahTaskModalProps> = ({
  letter,
  currentUser,
  token,
  onClose,
  onUpdated,
  onOpenPreview,
}) => {
  const [catatanPengolah, setCatatanPengolah] = useState('');
  const [catatanPenyelesaian, setCatatanPenyelesaian] = useState('');
  const [savingMode, setSavingMode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (!letter) return;
    setCatatanPengolah(letter.catatanPengolah || '');
    setCatatanPenyelesaian(letter.catatanPenyelesaian || '');
    setErrorMsg('');
    setSavingMode(null);
    submitLockRef.current = false;
  }, [letter]);

  if (!letter) return null;

  const canonical = normalizeCanonicalStatus(letter.statusProses);
  const needsAcceptance =
    canonical === 'Menunggu Persetujuan Pengolah' ||
    (canonical === 'Menunggu Disposisi' &&
      letter.tujuanDisposisi.toLowerCase().includes('pengolah'));

  const runAction = async (
    actionType: WorkflowActionType,
    targetStatus?: 'Sedang Diproses Pengolah' | 'Selesai Diproses',
  ) => {
    if (submitLockRef.current) return;
    setErrorMsg('');

    const perm = checkWorkflowPermission(currentUser.role, actionType, letter);
    if (!perm.allowed) {
      setErrorMsg(perm.reason || 'Anda tidak berwenang melakukan tindakan ini.');
      return;
    }

    if (
      actionType === 'forward_to_arsiparis' &&
      !catatanPenyelesaian.trim() &&
      !catatanPengolah.trim()
    ) {
      setErrorMsg(
        'Tuliskan keterangan hasil penyelesaian tindak lanjut sebelum meneruskan surat ke Arsiparis.',
      );
      return;
    }

    submitLockRef.current = true;
    setSavingMode(actionType + (targetStatus || ''));

    try {
      let updatedLetter: LetterRecord | null = null;
      let activityEntry: LetterActivityEntry | undefined;

      const noteText =
        actionType === 'accept_disposition'
          ? catatanPengolah.trim() ||
            'Disposisi diterima & disetujui Unit Pengolah.'
          : actionType === 'forward_to_arsiparis'
            ? catatanPenyelesaian.trim() || catatanPengolah.trim()
            : catatanPenyelesaian.trim() ||
              catatanPengolah.trim() ||
              `Status diperbarui menjadi ${targetStatus}.`;

      if (!isStandaloneToken(token)) {
        const apiRes = await fetchApiJsonSafe(
          `/api/letters/${encodeURIComponent(letter.id)}/workflow`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              actionType,
              targetStatus,
              catatanPengolah: catatanPengolah.trim(),
              catatanPenyelesaian: catatanPenyelesaian.trim(),
              note: noteText,
            }),
          },
        );
        if (apiRes.available) {
          if (!apiRes.ok) {
            throw new Error(
              String(apiRes.data.error || 'Gagal memperbarui status pengolah.'),
            );
          }
          updatedLetter = apiRes.data.letter as LetterRecord;
          activityEntry = apiRes.data.activity as
            | LetterActivityEntry
            | undefined;
        }
      }

      const now = new Date().toISOString();
      if (!updatedLetter) {
        const nextStatus =
          actionType === 'accept_disposition'
            ? 'Sedang Diproses Pengolah'
            : actionType === 'forward_to_arsiparis'
              ? 'Menunggu Pengelolaan Arsip'
              : targetStatus || 'Sedang Diproses Pengolah';

        updatedLetter = {
          ...letter,
          disposisiDiterimaAt:
            actionType === 'accept_disposition'
              ? now
              : letter.disposisiDiterimaAt,
          catatanPengolah: catatanPengolah.trim() || letter.catatanPengolah,
          catatanPenyelesaian:
            catatanPenyelesaian.trim() || letter.catatanPenyelesaian,
          statusProses: nextStatus,
          updatedBy: currentUser.username,
          updatedAt: now,
        };

        activityEntry = buildActivityEntry({
          id: `act-${Date.now()}`,
          letterId: letter.id,
          nomorSurat: letter.nomorSurat,
          actor: currentUser,
          actionType,
          statusBefore: letter.statusProses,
          statusAfter: nextStatus,
          note: noteText,
        });
      }

      if (auth.currentUser) {
        await applyWorkflowUpdateInFirestore({
          updatedLetter,
          actor: currentUser,
          actionType,
          statusBefore: letter.statusProses,
          note: noteText,
        });
      }

      const msg =
        actionType === 'accept_disposition'
          ? `Disposisi surat ${letter.nomorSurat} diterima dan mulai diproses.`
          : actionType === 'forward_to_arsiparis'
            ? `Surat ${letter.nomorSurat} selesai diproses dan diteruskan ke Arsiparis.`
            : `Tindak lanjut surat ${letter.nomorSurat} berhasil disimpan (${updatedLetter.statusProses}).`;

      onUpdated(updatedLetter, msg, activityEntry);
      onClose();
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menyimpan tindak lanjut Pengolah.';
      setErrorMsg(
        msg.includes('{')
          ? 'Gagal menyimpan perubahan ke database cloud. Pastikan Anda masuk sebagai Unit Pengolah.'
          : msg,
      );
    } finally {
      submitLockRef.current = false;
      setSavingMode(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-xl max-h-[92vh] bg-white border border-slate-200 rounded-xl shadow-xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-6 py-5 border-b border-slate-200">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-xs text-blue-700 font-semibold">
              <ClipboardCheck className="w-4 h-4 shrink-0" />
              <span>Tindak Lanjut Disposisi (Unit Pengolah)</span>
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

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Instruction Card from Pimpinan */}
          <div className="p-4 rounded-lg bg-blue-50/70 border border-blue-200 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-blue-900">
                Instruksi Disposisi Pimpinan
              </span>
              <span className="font-mono text-[11px] font-semibold text-blue-800">
                Prioritas: {letter.prioritasDisposisi || 'Normal'}
                {letter.batasWaktuDisposisi
                  ? ` · Tenggat: ${letter.batasWaktuDisposisi}`
                  : ''}
              </span>
            </div>
            <p className="text-slate-800 leading-relaxed">
              {letter.disposisi || 'Tidak ada catatan instruksi tambahan.'}
            </p>
            {onOpenPreview && (
              <button
                type="button"
                onClick={() => onOpenPreview(letter)}
                className="text-blue-700 hover:text-blue-900 font-semibold underline"
              >
                Buka Dokumen & Lampiran Surat
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Catatan Tanggapan / Progres Pengolah
            </label>
            <textarea
              rows={3}
              value={catatanPengolah}
              onChange={(e) => setCatatanPengolah(e.target.value)}
              placeholder="Tuliskan tanggapan penerimaan disposisi atau progres pengerjaan..."
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          {!needsAcceptance && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Ringkasan Penyelesaian (Untuk diteruskan ke Arsiparis)
              </label>
              <textarea
                rows={3}
                value={catatanPenyelesaian}
                onChange={(e) => setCatatanPenyelesaian(e.target.value)}
                placeholder="Tuliskan hasil tindak lanjut atau keputusan akhir sebelum diteruskan ke unit kearsipan..."
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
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

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={savingMode !== null}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Tutup
            </button>

            {needsAcceptance ? (
              <button
                type="button"
                disabled={savingMode !== null}
                onClick={() => runAction('accept_disposition')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg"
              >
                {savingMode === 'accept_disposition' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>Terima & Setujui Disposisi</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={savingMode !== null}
                  onClick={() =>
                    runAction('update_processing', 'Sedang Diproses Pengolah')
                  }
                  className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg"
                >
                  Simpan Progres
                </button>

                <button
                  type="button"
                  disabled={savingMode !== null}
                  onClick={() =>
                    runAction('update_processing', 'Selesai Diproses')
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Tandai Selesai</span>
                </button>

                <button
                  type="button"
                  disabled={savingMode !== null}
                  onClick={() => runAction('forward_to_arsiparis')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg"
                >
                  {savingMode === 'forward_to_arsiparis' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <>
                      <Archive className="w-3.5 h-3.5" />
                      <Send className="w-3 h-3" />
                    </>
                  )}
                  <span>Teruskan ke Arsiparis</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
