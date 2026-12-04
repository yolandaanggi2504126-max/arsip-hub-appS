import React, {useMemo, useState} from 'react';
import {Eye, History, Search} from 'lucide-react';
import type {LetterActivityEntry, LetterRecord, UserRole} from '../types';

interface ActivityHistoryViewProps {
  activities: LetterActivityEntry[];
  letters: LetterRecord[];
  onOpenLetterDetail: (letter: LetterRecord) => void;
}

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

const ROLE_LABELS: Record<UserRole, string> = {
  sekretaris: 'Sekretaris',
  pimpinan: 'Pimpinan',
  pengolah: 'Pengolah',
  arsiparis: 'Arsiparis',
};

export const ActivityHistoryView: React.FC<ActivityHistoryViewProps> = ({
  activities,
  letters,
  onOpenLetterDetail,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'Semua' | UserRole>('Semua');

  const letterMap = useMemo(() => {
    const map = new Map<string, LetterRecord>();
    for (const l of letters) {
      map.set(l.id, l);
    }
    return map;
  }, [letters]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activities.filter((act) => {
      if (roleFilter !== 'Semua' && act.actorRole !== roleFilter) return false;
      if (!q) return true;
      return (
        act.nomorSurat.toLowerCase().includes(q) ||
        act.actorName.toLowerCase().includes(q) ||
        act.actionLabel.toLowerCase().includes(q) ||
        act.statusAfter.toLowerCase().includes(q) ||
        act.note.toLowerCase().includes(q)
      );
    });
  }, [activities, roleFilter, searchQuery]);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 shrink-0">
            <History className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Riwayat Aktivitas & Jejak Audit Alur Surat
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Setiap perubahan status dari Sekretaris → Pimpinan → Pengolah →
              Arsiparis tercatat otomatis lengkap dengan nama pengguna, role,
              waktu, dan catatan.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
          <select
            aria-label="Filter role pelaku aktivitas"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'Semua' | UserRole)}
            className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
          >
            <option value="Semua">Semua Role</option>
            <option value="sekretaris">Sekretaris</option>
            <option value="pimpinan">Pimpinan</option>
            <option value="pengolah">Pengolah</option>
            <option value="arsiparis">Arsiparis</option>
          </select>

          <div className="relative flex-1 sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nomor surat, pengguna, atau catatan..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap">Waktu</th>
                <th className="py-3 px-4 whitespace-nowrap">Pelaku & Role</th>
                <th className="py-3 px-4 whitespace-nowrap">Nomor Surat</th>
                <th className="py-3 px-4 whitespace-nowrap">Tindakan</th>
                <th className="py-3 px-4 whitespace-nowrap">
                  Perubahan Status
                </th>
                <th className="py-3 px-4">Catatan</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">
                  Detail
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="py-14 px-5 text-center text-slate-500"
                  >
                    Belum ada catatan aktivitas yang sesuai dengan filter.
                  </td>
                </tr>
              ) : (
                filtered.map((act) => {
                  const targetLetter = letterMap.get(act.letterId);
                  return (
                    <tr key={act.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 align-top font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatDateTime(act.timestamp)}
                      </td>
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <p className="font-semibold text-slate-900">
                          {act.actorName}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {ROLE_LABELS[act.actorRole]} ·{' '}
                          <span className="font-mono">{act.actorUsername}</span>
                        </p>
                      </td>
                      <td className="py-3 px-4 align-top font-mono font-semibold text-slate-800 whitespace-nowrap">
                        {act.nomorSurat}
                      </td>
                      <td className="py-3 px-4 align-top font-medium text-slate-800">
                        {act.actionLabel}
                      </td>
                      <td className="py-3 px-4 align-top">
                        <div className="space-y-0.5">
                          <span className="text-[11px] text-slate-500 block">
                            Dari: {act.statusBefore}
                          </span>
                          <span className="text-[11px] font-semibold text-blue-700 block">
                            Ke: {act.statusAfter}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 align-top text-slate-600 max-w-xs">
                        {act.note || '-'}
                      </td>
                      <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                        {targetLetter ? (
                          <button
                            type="button"
                            onClick={() => onOpenLetterDetail(targetLetter)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Buka</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            Dihapus
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
