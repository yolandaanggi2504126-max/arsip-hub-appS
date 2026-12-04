import React, {useMemo} from 'react';
import {
  Archive,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Edit3,
  Eye,
  FileInput,
  FileOutput,
  FilePlus2,
  History,
  PenTool,
} from 'lucide-react';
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
  normalizeCanonicalStatus,
  type NavView,
} from '../utils/rbac';

interface RoleDashboardViewProps {
  currentUser: AuthUser;
  letters: LetterRecord[];
  activities: LetterActivityEntry[];
  onNavigate: (view: NavView) => void;
  onOpenDetail: (letter: LetterRecord) => void;
  onSekretarisEdit: (letter: LetterRecord) => void;
  onPimpinanAction: (
    letter: LetterRecord,
    tab: 'approve' | 'dispose' | 'revise',
  ) => void;
  onPengolahAction: (letter: LetterRecord) => void;
}

function formatShortTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export const RoleDashboardView: React.FC<RoleDashboardViewProps> = ({
  currentUser,
  letters,
  activities,
  onNavigate,
  onOpenDetail,
  onSekretarisEdit,
  onPimpinanAction,
  onPengolahAction,
}) => {
  const stats = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const canonicalList = letters.map((l) => ({
      letter: l,
      st: normalizeCanonicalStatus(l.statusProses),
    }));

    if (currentUser.role === 'sekretaris') {
      const draftsOrRevisions = canonicalList.filter(
        ({st}) => st === 'Draft' || st === 'Perlu Revisi',
      ).length;
      const menungguPimpinan = canonicalList.filter(
        ({st}) =>
          st === 'Menunggu Pemeriksaan Pimpinan' || st === 'Menunggu Disposisi',
      ).length;
      const masuk = letters.filter((l) => l.jenis === 'masuk').length;
      const keluar = letters.filter((l) => l.jenis === 'keluar').length;
      return {
        heading: 'Dashboard Sekretaris — Input & Pengajuan Surat',
        subtitle:
          'Kelola registrasi surat baru, perbaiki draft atau catatan revisi pimpinan, dan pantau status pengajuan.',
        cards: [
          {
            label: 'Draft & Perlu Revisi',
            value: draftsOrRevisions,
            desc: 'Siap diedit / diajukan ulang',
            tone: 'amber' as const,
            icon: <Edit3 className="w-4 h-4 text-amber-700" />,
          },
          {
            label: 'Menunggu Pimpinan',
            value: menungguPimpinan,
            desc: 'Sudah dikirim untuk diperiksa',
            tone: 'blue' as const,
            icon: <Clock className="w-4 h-4 text-blue-700" />,
          },
          {
            label: 'Total Surat Masuk',
            value: masuk,
            desc: 'Teregistrasi dalam sistem',
            tone: 'slate' as const,
            icon: <FileInput className="w-4 h-4 text-slate-600" />,
          },
          {
            label: 'Total Surat Keluar',
            value: keluar,
            desc: 'Teregistrasi dalam sistem',
            tone: 'slate' as const,
            icon: <FileOutput className="w-4 h-4 text-slate-600" />,
          },
        ],
      };
    }

    if (currentUser.role === 'pimpinan') {
      const perluPeriksa = canonicalList.filter(
        ({st}) =>
          st === 'Menunggu Pemeriksaan Pimpinan' || st === 'Menunggu Disposisi',
      ).length;
      const disetujuiSiapDisposisi = canonicalList.filter(
        ({st}) => st === 'Disetujui Pimpinan',
      ).length;
      const dalamPengolah = canonicalList.filter(
        ({st}) =>
          st === 'Menunggu Persetujuan Pengolah' ||
          st === 'Sedang Diproses Pengolah',
      ).length;
      const selesaiArsip = canonicalList.filter(
        ({st}) =>
          st === 'Selesai Diproses' ||
          st === 'Menunggu Pengelolaan Arsip' ||
          st === 'Selesai Diarsipkan',
      ).length;
      return {
        heading: 'Dashboard Pimpinan — Pemeriksaan, TTD Digital & Disposisi',
        subtitle:
          'Periksa surat masuk dari Sekretaris, berikan tanda tangan digital, atau kembalikan revisi dan terbitkan disposisi.',
        cards: [
          {
            label: 'Perlu Pemeriksaan',
            value: perluPeriksa,
            desc: 'Menunggu arahan / persetujuan',
            tone: 'amber' as const,
            icon: <ClipboardCheck className="w-4 h-4 text-amber-700" />,
          },
          {
            label: 'Disetujui / Siap Disposisi',
            value: disetujuiSiapDisposisi,
            desc: 'Sudah disetujui, menunggu disposisi',
            tone: 'blue' as const,
            icon: <PenTool className="w-4 h-4 text-blue-700" />,
          },
          {
            label: 'Ditindaklanjuti Pengolah',
            value: dalamPengolah,
            desc: 'Dalam proses unit pelaksana',
            tone: 'slate' as const,
            icon: <Clock className="w-4 h-4 text-slate-600" />,
          },
          {
            label: 'Selesai & Diarsipkan',
            value: selesaiArsip,
            desc: 'Tuntas hingga tahap arsip',
            tone: 'emerald' as const,
            icon: <CheckCircle2 className="w-4 h-4 text-emerald-700" />,
          },
        ],
      };
    }

    if (currentUser.role === 'pengolah') {
      const menungguTerima = canonicalList.filter(
        ({letter, st}) =>
          st === 'Menunggu Persetujuan Pengolah' ||
          (st === 'Menunggu Disposisi' &&
            letter.tujuanDisposisi.toLowerCase().includes('pengolah')),
      ).length;
      const sedangDiproses = canonicalList.filter(
        ({st}) => st === 'Sedang Diproses Pengolah',
      ).length;
      const selesai = canonicalList.filter(
        ({st}) => st === 'Selesai Diproses',
      ).length;
      const diteruskanArsiparis = canonicalList.filter(
        ({st}) =>
          st === 'Menunggu Pengelolaan Arsip' ||
          st === 'Dalam Pengelolaan Arsip' ||
          st === 'Dalam Masa Retensi' ||
          st === 'Jadwal Usulan Pemusnahan' ||
          st === 'Selesai Diarsipkan',
      ).length;
      return {
        heading: 'Dashboard Pengolah — Tindak Lanjut Disposisi Pimpinan',
        subtitle:
          'Terima disposisi dari Pimpinan, perbarui progres pelaksanaan tugas, dan teruskan surat selesai kepada Arsiparis.',
        cards: [
          {
            label: 'Menunggu Persetujuan',
            value: menungguTerima,
            desc: 'Disposisi baru dari pimpinan',
            tone: 'amber' as const,
            icon: <Clock className="w-4 h-4 text-amber-700" />,
          },
          {
            label: 'Sedang Diproses',
            value: sedangDiproses,
            desc: 'Dalam pengerjaan tindak lanjut',
            tone: 'blue' as const,
            icon: <ClipboardCheck className="w-4 h-4 text-blue-700" />,
          },
          {
            label: 'Selesai Diproses',
            value: selesai,
            desc: 'Siap diteruskan ke Arsiparis',
            tone: 'emerald' as const,
            icon: <CheckCircle2 className="w-4 h-4 text-emerald-700" />,
          },
          {
            label: 'Diteruskan ke Arsiparis',
            value: diteruskanArsiparis,
            desc: 'Sudah masuk tahap kearsipan',
            tone: 'slate' as const,
            icon: <Archive className="w-4 h-4 text-slate-600" />,
          },
        ],
      };
    }

    // Arsiparis
    const menungguKelola = canonicalList.filter(
      ({st}) => st === 'Menunggu Pengelolaan Arsip' || st === 'Selesai Diproses',
    ).length;
    const masaRetensi = canonicalList.filter(
      ({st}) =>
        st === 'Dalam Pengelolaan Arsip' ||
        st === 'Dalam Masa Retensi' ||
        st === 'Selesai Diarsipkan',
    ).length;
    const usulanPemusnahan = letters.filter(
      (l) =>
        normalizeCanonicalStatus(l.statusProses) ===
          'Jadwal Usulan Pemusnahan' ||
        l.statusArsip === 'Siap Dimusnahkan' ||
        (l.statusArsip !== 'Dimusnahkan' &&
          l.nasibAkhir === 'Musnah' &&
          l.tahunMusnah <= currentYear),
    ).length;
    const aktif = letters.filter((l) => l.statusArsip === 'Aktif').length;

    return {
      heading: 'Dashboard Arsiparis — Klasifikasi, Retensi & Penyusutan',
      subtitle:
        'Kelompokkan surat yang telah selesai diproses Pengolah, atur lokasi simpan, masa retensi, dan jadwal usulan pemusnahan.',
      cards: [
        {
          label: 'Menunggu Dikelola',
          value: menungguKelola,
          desc: 'Baru diteruskan oleh Pengolah',
          tone: 'amber' as const,
          icon: <Clock className="w-4 h-4 text-amber-700" />,
        },
        {
          label: 'Arsip Aktif',
          value: aktif,
          desc: 'Masih dalam masa guna aktif',
          tone: 'emerald' as const,
          icon: <Archive className="w-4 h-4 text-emerald-700" />,
        },
        {
          label: 'Masa Retensi & Arsip',
          value: masaRetensi,
          desc: 'Terklasifikasi & tersimpan rapi',
          tone: 'blue' as const,
          icon: <CheckCircle2 className="w-4 h-4 text-blue-700" />,
        },
        {
          label: 'Jadwal Usulan Pemusnahan',
          value: usulanPemusnahan,
          desc: 'Terjadwal usulan (tidak terhapus otomatis)',
          tone: 'amber' as const,
          icon: <CalendarClock className="w-4 h-4 text-amber-700" />,
        },
      ],
    };
  }, [currentUser.role, letters]);

  const actionQueue = useMemo(() => {
    return letters
      .filter((item) => {
        if (currentUser.role === 'sekretaris') {
          return canSekretarisEditOrSubmit(item);
        }
        if (currentUser.role === 'pimpinan') {
          return canPimpinanReview(item);
        }
        if (currentUser.role === 'pengolah') {
          return canPengolahHandle(item);
        }
        const st = normalizeCanonicalStatus(item.statusProses);
        return (
          canArsiparisManage(item) &&
          (st === 'Menunggu Pengelolaan Arsip' ||
            st === 'Selesai Diproses' ||
            st === 'Jadwal Usulan Pemusnahan')
        );
      })
      .slice(0, 8);
  }, [currentUser.role, letters]);

  const recentActivities = useMemo(() => activities.slice(0, 6), [activities]);

  return (
    <div className="space-y-6">
      {/* Role Header Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h2 className="text-base font-bold text-slate-900">
            {stats.heading}
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            {stats.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {currentUser.role === 'sekretaris' && (
            <button
              type="button"
              onClick={() => onNavigate('buat')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <FilePlus2 className="w-4 h-4" />
              <span>Buat Surat Baru</span>
            </button>
          )}
          {currentUser.role === 'pimpinan' && (
            <button
              type="button"
              onClick={() => onNavigate('pemeriksaan')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>Buka Antrean Pemeriksaan</span>
            </button>
          )}
          {currentUser.role === 'pengolah' && (
            <button
              type="button"
              onClick={() => onNavigate('disposisi')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>Buka Tugas Disposisi</span>
            </button>
          )}
          {currentUser.role === 'arsiparis' && (
            <button
              type="button"
              onClick={() => onNavigate('arsiparis')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <Archive className="w-4 h-4" />
              <span>Kelola Arsip & Retensi</span>
            </button>
          )}
        </div>
      </div>

      {/* 4 Role-Specific KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.cards.map((card) => (
          <div
            key={card.label}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          >
            <div className="flex items-center justify-between text-slate-500">
              <p className="text-xs font-medium">{card.label}</p>
              <div
                className={`w-8 h-8 rounded-lg border flex items-center justify-center ${
                  card.tone === 'amber'
                    ? 'bg-amber-50 border-amber-200'
                    : card.tone === 'blue'
                      ? 'bg-blue-50 border-blue-200'
                      : card.tone === 'emerald'
                        ? 'bg-emerald-50 border-emerald-200'
                        : 'bg-slate-50 border-slate-200'
                }`}
              >
                {card.icon}
              </div>
            </div>
            <p className="text-3xl font-bold font-mono tabular-nums text-slate-900">
              {card.value}
            </p>
            <p className="text-[11px] text-slate-500">{card.desc}</p>
          </div>
        ))}
      </div>

      {/* Action Queue + Recent Activities */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Antrean Tindakan Anda ({currentUser.roleLabel})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Surat yang membutuhkan tindak lanjut sesuai wewenang role Anda.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  currentUser.role === 'pimpinan'
                    ? 'pemeriksaan'
                    : currentUser.role === 'pengolah'
                      ? 'disposisi'
                      : currentUser.role === 'arsiparis'
                        ? 'arsiparis'
                        : 'masuk',
                )
              }
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
            >
              <span>Lihat Semua</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-200">
            {actionQueue.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
                <p className="text-sm font-semibold text-slate-800">
                  Tidak ada antrean mendesak saat ini
                </p>
                <p className="text-xs text-slate-500">
                  Semua dokumen dalam tahap kerja Anda sudah ditangani atau
                  menunggu proses dari peran sebelumnya.
                </p>
              </div>
            ) : (
              actionQueue.map((item) => {
                const stMeta = getStatusStyleMeta(item.statusProses);
                return (
                  <div
                    key={item.id}
                    className="p-4 hover:bg-slate-50/70 transition-colors flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-semibold text-slate-800">
                          {item.nomorSurat}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${stMeta.bgClass} ${stMeta.textClass} ${stMeta.borderClass}`}
                        >
                          {stMeta.label}
                        </span>
                        {item.prioritasDisposisi && (
                          <span className="text-[11px] font-medium text-slate-600">
                            Prioritas: {item.prioritasDisposisi}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {item.perihal}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {item.asalTujuan} · Tanggal {item.tanggalSurat}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenDetail(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Detail</span>
                      </button>

                      {currentUser.role === 'sekretaris' && (
                        <button
                          type="button"
                          onClick={() => onSekretarisEdit(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit / Ajukan</span>
                        </button>
                      )}

                      {currentUser.role === 'pimpinan' && (
                        <button
                          type="button"
                          onClick={() => onPimpinanAction(item, 'dispose')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                        >
                          <ClipboardCheck className="w-3.5 h-3.5" />
                          <span>Periksa / Disposisi</span>
                        </button>
                      )}

                      {currentUser.role === 'pengolah' && (
                        <button
                          type="button"
                          onClick={() => onPengolahAction(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Tindak Lanjuti</span>
                        </button>
                      )}

                      {currentUser.role === 'arsiparis' && (
                        <button
                          type="button"
                          onClick={() => onNavigate('arsiparis')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          <span>Kelola Arsip</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Recent Audit Trail Card */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-bold text-slate-900">
                Aktivitas Alur Kerja Terbaru
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('riwayat')}
              className="text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
            >
              Semua Log
            </button>
          </div>

          <div className="divide-y divide-slate-100 flex-1">
            {recentActivities.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Aktivitas persuratan lintas role akan tampil secara real-time di
                sini setelah terjadi tindakan alur kerja.
              </div>
            ) : (
              recentActivities.map((act) => (
                <div key={act.id} className="p-4 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 truncate">
                      {act.actionLabel}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                      {formatShortTime(act.timestamp)}
                    </span>
                  </div>
                  <p className="text-slate-600">
                    <span className="font-medium text-slate-800">
                      {act.actorName}
                    </span>{' '}
                    ({act.actorRole}) ·{' '}
                    <span className="font-mono text-blue-700">
                      {act.nomorSurat}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {act.statusBefore} →{' '}
                    <span className="font-semibold text-slate-700">
                      {act.statusAfter}
                    </span>
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
