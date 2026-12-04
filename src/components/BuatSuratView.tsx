import React, {useRef, useState} from 'react';
import {
  FilePlus2,
  Loader2,
  Save,
  Send,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import {auth} from '../firebase';
import {saveNewLetterToFirestore} from '../services/firestoreSync';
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
import {buildActivityEntry} from '../utils/rbac';

interface BuatSuratViewProps {
  token: string;
  currentUser: AuthUser;
  onCreated: (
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

export const BuatSuratView: React.FC<BuatSuratViewProps> = ({
  token,
  currentUser,
  onCreated,
}) => {
  const currentYear = new Date().getFullYear();
  const today = new Date().toISOString().slice(0, 10);

  const [jenis, setJenis] = useState<LetterKind>('keluar');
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
    null | 'create_draft' | 'create_and_submit'
  >(null);
  const [errorMsg, setErrorMsg] = useState('');
  const submitLockRef = useRef(false);

  if (currentUser.role !== 'sekretaris') {
    return (
      <div className="max-w-2xl bg-white border border-red-200 rounded-xl p-8 text-center space-y-3">
        <ShieldAlert className="w-8 h-8 text-red-600 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">
          Akses Terbatas — Khusus Sekretaris
        </h2>
        <p className="text-xs text-slate-600 leading-relaxed">
          Pembuatan dan penginputan surat baru hanya dapat dilakukan oleh peran Sekretaris.
        </p>
      </div>
    );
  }

  const handleCreate = async (
    actionType: 'create_draft' | 'create_and_submit',
  ) => {
    if (submitLockRef.current) return;
    setErrorMsg('');

    if (!nomorSurat.trim() || !asalTujuan.trim() || !perihal.trim()) {
      setErrorMsg(
        'Nomor surat, pengirim/penerima, dan perihal surat wajib diisi.',
      );
      return;
    }

    submitLockRef.current = true;
    setSubmittingMode(actionType);

    try {
      let createdLetter: LetterRecord | null = null;
      let createdActivity: LetterActivityEntry | undefined;
      let fileBuf: ArrayBuffer | null = null;

      const tahunMulai = Number(tanggalSurat.slice(0, 4)) || currentYear;
      const masaRetensi = 5;
      const tahunMusnah = tahunMulai + masaRetensi;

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
        formData.append('tahunMulai', String(tahunMulai));
        if (isiSurat.trim()) {
          formData.append('isiSurat', isiSurat.trim());
        }
        if (selectedFile) {
          formData.append('file', selectedFile);
        }

        const apiRes = await fetchApiJsonSafe('/api/letters', {
          method: 'POST',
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
          createdLetter = apiRes.data.letter as LetterRecord;
          createdActivity = apiRes.data.activity as
            | LetterActivityEntry
            | undefined;

          if (selectedFile) {
            fileBuf = await selectedFile.arrayBuffer();
          } else if (createdLetter.hasFile) {
            const pdfRes = await fetch(
              `/api/letters/${encodeURIComponent(createdLetter.id)}/file`,
              {headers: {Authorization: `Bearer ${token}`}},
            );
            const ct = pdfRes.headers.get('content-type') || '';
            if (pdfRes.ok && !ct.includes('text/html')) {
              fileBuf = await pdfRes.arrayBuffer();
            }
          }
        }
      }

      if (!createdLetter) {
        const now = new Date().toISOString();
        const id = `ltr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        let fileName: string | null = null;
        let mimeType: string | null = null;
        let fileSize: number | null = null;
        let hasFile = false;

        if (selectedFile) {
          fileBuf = await selectedFile.arrayBuffer();
          fileName = selectedFile.name;
          mimeType = selectedFile.type || 'application/octet-stream';
          fileSize = fileBuf.byteLength;
          hasFile = true;
        } else if (isiSurat.trim()) {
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

        const initialStatus =
          actionType === 'create_draft'
            ? 'Draft'
            : 'Menunggu Pemeriksaan Pimpinan';

        createdLetter = {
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
          statusProses: initialStatus,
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

        createdActivity = buildActivityEntry({
          id: `act-${Date.now()}`,
          letterId: id,
          nomorSurat: createdLetter.nomorSurat,
          actor: currentUser,
          actionType,
          statusBefore: '-',
          statusAfter: initialStatus,
          note:
            actionType === 'create_and_submit'
              ? 'Surat dibuat dan langsung dikirim ke Pimpinan untuk diperiksa.'
              : 'Surat disimpan sebagai Draft oleh Sekretaris.',
        });
      }

      if (auth.currentUser) {
        await saveNewLetterToFirestore(
          createdLetter,
          currentUser,
          actionType,
          fileBuf,
        );
      }

      if (fileBuf && createdLetter.hasFile) {
        setSessionAttachment(
          createdLetter.id,
          fileBuf,
          createdLetter.mimeType || 'application/pdf',
        );
      }

      // Reset form ONLY after database confirmation succeeded
      setNomorSurat('');
      setAsalTujuan('');
      setPerihal('');
      setIsiSurat('');
      setSelectedFile(null);

      onCreated(
        createdLetter,
        actionType === 'create_draft'
          ? `Draft surat (${createdLetter.nomorSurat}) berhasil disimpan ke database.`
          : `Surat (${createdLetter.nomorSurat}) berhasil disimpan dan dikirim ke Pimpinan.`,
        createdActivity,
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menyimpan surat ke database utama. Data formulir tetap dipertahankan.';
      setErrorMsg(
        msg.includes('{')
          ? 'Gagal menyimpan ke database cloud. Periksa ukuran berkas (maks 6 MB) atau koneksi Anda lalu coba lagi.'
          : msg,
      );
    } finally {
      submitLockRef.current = false;
      setSubmittingMode(null);
    }
  };

  return (
    <div className="max-w-4xl bg-white border border-slate-200 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="px-6 py-5 border-b border-slate-200 bg-slate-50/70 flex items-start gap-3.5">
        <div className="w-9 h-9 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0 mt-0.5">
          <FilePlus2 className="w-4 h-4" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-bold text-slate-900">
            Buat & Registrasi Surat Baru (Sekretaris)
          </h2>
          <p className="text-xs text-slate-500 leading-relaxed">
            Lengkapi identitas surat, tulis naskah atau unggah berkas lampiran. Anda dapat menyimpan sebagai Draft terlebih dahulu atau langsung mengirim ke Pimpinan untuk diperiksa.
          </p>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleCreate('create_and_submit');
        }}
        className="p-6 sm:p-8 space-y-7"
      >
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h3 className="text-sm font-semibold text-slate-900">
              01. Identitas & Klasifikasi Surat
            </h3>

            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setJenis('keluar')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  jenis === 'keluar'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Surat Keluar
              </button>
              <button
                type="button"
                onClick={() => setJenis('masuk')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  jenis === 'masuk'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Surat Masuk
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Nomor Surat <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                value={nomorSurat}
                onChange={(e) => setNomorSurat(e.target.value)}
                placeholder="Contoh: 024/SK-TU/XII/2026"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Sifat Surat
              </label>
              <select
                value={sifat}
                onChange={(e) => setSifat(e.target.value as LetterSensitivity)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              >
                <option value="Biasa">Biasa</option>
                <option value="Penting">Penting</option>
                <option value="Segera">Segera</option>
                <option value="Rahasia">Rahasia</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                {jenis === 'masuk'
                  ? 'Pengirim / Instansi Asal'
                  : 'Penerima / Instansi Tujuan'}{' '}
                <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                value={asalTujuan}
                onChange={(e) => setAsalTujuan(e.target.value)}
                placeholder="Contoh: Dinas Pendidikan Kota"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Kode Klasifikasi Awal
              </label>
              <select
                value={klasifikasi}
                onChange={(e) => setKlasifikasi(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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
              Perihal Surat <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              required
              value={perihal}
              onChange={(e) => setPerihal(e.target.value)}
              placeholder="Contoh: Undangan Rapat Evaluasi Kearsipan Semester II"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Tanggal Surat
              </label>
              <input
                type="date"
                required
                value={tanggalSurat}
                onChange={(e) => setTanggalSurat(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                {jenis === 'masuk'
                  ? 'Tanggal Diterima'
                  : 'Tanggal Registrasi / Kirim'}
              </label>
              <input
                type="date"
                required
                value={tanggalDiterima}
                onChange={(e) => setTanggalDiterima(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
          </div>
        </section>

        <section className="pt-6 border-t border-slate-200 space-y-5">
          <h3 className="text-sm font-semibold text-slate-900">
            02. Naskah & Berkas Lampiran
          </h3>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Isi / Ringkasan Naskah Surat (Opsional — jika diisi tanpa file, sistem membuat PDF otomatis)
            </label>
            <textarea
              rows={4}
              value={isiSurat}
              onChange={(e) => setIsiSurat(e.target.value)}
              placeholder="Tuliskan isi pokok surat di sini..."
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Unggah Berkas Surat (PDF, JPG, PNG, WEBP, DOCX — Maks 6 MB untuk sinkronisasi cloud)
            </label>
            <label className="flex items-center justify-between gap-4 p-4 border border-dashed border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100/70 cursor-pointer transition-colors">
              <div className="flex items-center gap-3.5 min-w-0">
                <Upload className="w-5 h-5 text-blue-600 shrink-0" />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-semibold text-slate-800 truncate">
                    {selectedFile
                      ? selectedFile.name
                      : 'Klik untuk memilih berkas lampiran surat'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {selectedFile
                      ? `${(selectedFile.size / 1024).toFixed(1)} KB · Siap disimpan`
                      : 'Berkas tersimpan permanen dan dapat dibuka langsung oleh Pimpinan, Pengolah & Arsiparis'}
                  </p>
                </div>
              </div>
              <span className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-slate-300 rounded-md shrink-0 whitespace-nowrap">
                Pilih File
              </span>
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx"
                onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
            </label>
          </div>
        </section>

        {errorMsg && (
          <div
            role="alert"
            className="p-4 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex flex-wrap items-center justify-between gap-3"
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => handleCreate('create_and_submit')}
              className="px-3 py-1.5 bg-red-700 text-white font-semibold rounded-md hover:bg-red-800 whitespace-nowrap"
            >
              Coba Simpan Lagi
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-5 border-t border-slate-200">
          <p className="text-[11px] text-slate-500">
            Alur otomatis: Sekretaris → Pimpinan → Pengolah → Arsiparis
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={submittingMode !== null}
              onClick={() => handleCreate('create_draft')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              {submittingMode === 'create_draft' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>
                {submittingMode === 'create_draft'
                  ? 'Menyimpan Draft...'
                  : 'Simpan sebagai Draft'}
              </span>
            </button>

            <button
              type="submit"
              disabled={submittingMode !== null}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg whitespace-nowrap"
            >
              {submittingMode === 'create_and_submit' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>
                {submittingMode === 'create_and_submit'
                  ? 'Mengirim ke Pimpinan...'
                  : 'Simpan & Kirim ke Pimpinan'}
              </span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
