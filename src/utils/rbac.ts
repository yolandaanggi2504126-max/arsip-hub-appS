import type {
  AppNotification,
  AuthUser,
  LetterActivityEntry,
  LetterRecord,
  ProcessStatus,
  UserRole,
  WorkflowActionType,
  WorkflowStatus,
} from '../types';

export type NavView =
  | 'dashboard'
  | 'buat'
  | 'pemeriksaan'
  | 'masuk'
  | 'keluar'
  | 'disposisi'
  | 'arsiparis'
  | 'riwayat';

export const VALID_PROCESS_STATUSES: readonly ProcessStatus[] = [
  'Draft',
  'Menunggu Pemeriksaan Pimpinan',
  'Perlu Revisi',
  'Disetujui Pimpinan',
  'Menunggu Disposisi',
  'Menunggu Persetujuan Pengolah',
  'Sedang Diproses Pengolah',
  'Selesai Diproses',
  'Menunggu Pengelolaan Arsip',
  'Dalam Pengelolaan Arsip',
  'Dalam Masa Retensi',
  'Jadwal Usulan Pemusnahan',
  'Selesai Diarsipkan',
  // Legacy compatibility statuses
  'Sedang Diproses',
  'Selesai',
  'Diarsipkan',
];

export const ROLE_ALLOWED_NAV_VIEWS: Record<UserRole, readonly NavView[]> = {
  sekretaris: ['dashboard', 'buat', 'masuk', 'keluar', 'riwayat'],
  pimpinan: ['dashboard', 'pemeriksaan', 'masuk', 'keluar', 'riwayat'],
  pengolah: ['dashboard', 'disposisi', 'masuk', 'keluar', 'riwayat'],
  arsiparis: ['dashboard', 'arsiparis', 'masuk', 'keluar', 'riwayat'],
};

export function getAllowedNavViews(role: UserRole): readonly NavView[] {
  return ROLE_ALLOWED_NAV_VIEWS[role] || ['dashboard'];
}

export function isNavViewAllowed(role: UserRole, view: NavView): boolean {
  return getAllowedNavViews(role).includes(view);
}

export function getDefaultNavView(role: UserRole): NavView {
  return 'dashboard';
}

export function normalizeCanonicalStatus(status: ProcessStatus): WorkflowStatus {
  if (status === 'Sedang Diproses') return 'Sedang Diproses Pengolah';
  if (status === 'Selesai') return 'Selesai Diproses';
  if (status === 'Diarsipkan') return 'Selesai Diarsipkan';
  return status;
}

export function getWorkflowStageIndex(status: ProcessStatus): 1 | 2 | 3 | 4 {
  const canonical = normalizeCanonicalStatus(status);
  switch (canonical) {
    case 'Draft':
    case 'Perlu Revisi':
      return 1; // Sekretaris
    case 'Menunggu Pemeriksaan Pimpinan':
    case 'Disetujui Pimpinan':
    case 'Menunggu Disposisi':
      return 2; // Pimpinan
    case 'Menunggu Persetujuan Pengolah':
    case 'Sedang Diproses Pengolah':
    case 'Selesai Diproses':
      return 3; // Pengolah
    case 'Menunggu Pengelolaan Arsip':
    case 'Dalam Pengelolaan Arsip':
    case 'Dalam Masa Retensi':
    case 'Jadwal Usulan Pemusnahan':
    case 'Selesai Diarsipkan':
      return 4; // Arsiparis
  }
}

export interface StatusStyleMeta {
  label: string;
  textClass: string;
  bgClass: string;
  borderClass: string;
}

export function getStatusStyleMeta(status: ProcessStatus): StatusStyleMeta {
  const canonical = normalizeCanonicalStatus(status);
  switch (canonical) {
    case 'Draft':
      return {
        label: 'Draft',
        textClass: 'text-slate-700',
        bgClass: 'bg-slate-100',
        borderClass: 'border-slate-200',
      };
    case 'Perlu Revisi':
      return {
        label: 'Perlu Revisi',
        textClass: 'text-red-700',
        bgClass: 'bg-red-50',
        borderClass: 'border-red-200',
      };
    case 'Menunggu Pemeriksaan Pimpinan':
    case 'Menunggu Disposisi':
      return {
        label: canonical,
        textClass: 'text-amber-700',
        bgClass: 'bg-amber-50',
        borderClass: 'border-amber-200',
      };
    case 'Disetujui Pimpinan':
      return {
        label: 'Disetujui Pimpinan',
        textClass: 'text-blue-700',
        bgClass: 'bg-blue-50',
        borderClass: 'border-blue-200',
      };
    case 'Menunggu Persetujuan Pengolah':
      return {
        label: 'Menunggu Persetujuan Pengolah',
        textClass: 'text-amber-700',
        bgClass: 'bg-amber-50',
        borderClass: 'border-amber-200',
      };
    case 'Sedang Diproses Pengolah':
      return {
        label: 'Sedang Diproses Pengolah',
        textClass: 'text-blue-700',
        bgClass: 'bg-blue-50',
        borderClass: 'border-blue-200',
      };
    case 'Selesai Diproses':
      return {
        label: 'Selesai Diproses',
        textClass: 'text-emerald-700',
        bgClass: 'bg-emerald-50',
        borderClass: 'border-emerald-200',
      };
    case 'Menunggu Pengelolaan Arsip':
      return {
        label: 'Menunggu Pengelolaan Arsip',
        textClass: 'text-amber-700',
        bgClass: 'bg-amber-50',
        borderClass: 'border-amber-200',
      };
    case 'Dalam Pengelolaan Arsip':
    case 'Dalam Masa Retensi':
      return {
        label: canonical,
        textClass: 'text-indigo-700',
        bgClass: 'bg-indigo-50',
        borderClass: 'border-indigo-200',
      };
    case 'Jadwal Usulan Pemusnahan':
      return {
        label: 'Jadwal Usulan Pemusnahan',
        textClass: 'text-orange-700',
        bgClass: 'bg-orange-50',
        borderClass: 'border-orange-200',
      };
    case 'Selesai Diarsipkan':
      return {
        label: 'Selesai Diarsipkan',
        textClass: 'text-emerald-800',
        bgClass: 'bg-emerald-50',
        borderClass: 'border-emerald-200',
      };
  }
}

export interface ActionCheckResult {
  allowed: boolean;
  reason?: string;
}

export function canSekretarisEditOrSubmit(letter: LetterRecord): boolean {
  const st = normalizeCanonicalStatus(letter.statusProses);
  return st === 'Draft' || st === 'Perlu Revisi';
}

export function canPimpinanReview(letter: LetterRecord): boolean {
  const st = normalizeCanonicalStatus(letter.statusProses);
  return (
    st === 'Menunggu Pemeriksaan Pimpinan' ||
    st === 'Menunggu Disposisi' ||
    st === 'Disetujui Pimpinan'
  );
}

export function canPengolahHandle(letter: LetterRecord): boolean {
  const st = normalizeCanonicalStatus(letter.statusProses);
  return (
    st === 'Menunggu Persetujuan Pengolah' ||
    st === 'Sedang Diproses Pengolah' ||
    st === 'Selesai Diproses' ||
    (st === 'Menunggu Disposisi' &&
      letter.tujuanDisposisi.toLowerCase().includes('pengolah'))
  );
}

export function canArsiparisManage(letter: LetterRecord): boolean {
  const st = normalizeCanonicalStatus(letter.statusProses);
  return (
    st === 'Menunggu Pengelolaan Arsip' ||
    st === 'Dalam Pengelolaan Arsip' ||
    st === 'Dalam Masa Retensi' ||
    st === 'Jadwal Usulan Pemusnahan' ||
    st === 'Selesai Diarsipkan' ||
    st === 'Selesai Diproses'
  );
}

export function checkWorkflowPermission(
  role: UserRole,
  action: WorkflowActionType,
  letter?: LetterRecord | null,
): ActionCheckResult {
  // 1. Sekretaris-only creation & draft lifecycle
  if (
    action === 'create_draft' ||
    action === 'create_and_submit'
  ) {
    if (role !== 'sekretaris') {
      return {
        allowed: false,
        reason: 'Hanya Sekretaris yang berwenang membuat dan menginput surat baru.',
      };
    }
    return {allowed: true};
  }

  if (!letter) {
    return {allowed: false, reason: 'Data surat tidak ditemukan.'};
  }

  const st = normalizeCanonicalStatus(letter.statusProses);

  if (
    action === 'edit_draft' ||
    action === 'submit_to_pimpinan' ||
    action === 'delete_draft'
  ) {
    if (role !== 'sekretaris') {
      return {
        allowed: false,
        reason:
          'Hanya Sekretaris yang berwenang mengubah, mengajukan, atau menghapus draft surat.',
      };
    }
    if (st !== 'Draft' && st !== 'Perlu Revisi') {
      return {
        allowed: false,
        reason: `Surat dengan status "${letter.statusProses}" tidak dapat diubah atau dihapus oleh Sekretaris karena sudah masuk tahap pemeriksaan/tindak lanjut.`,
      };
    }
    return {allowed: true};
  }

  // 2. Pimpinan-only review, digital signature, & disposition
  if (
    action === 'return_for_revision' ||
    action === 'approve_and_sign' ||
    action === 'issue_disposition'
  ) {
    if (role !== 'pimpinan') {
      return {
        allowed: false,
        reason:
          'Hanya Pimpinan yang berwenang memeriksa, menyetujui, menandatangani, atau mendisposisikan surat.',
      };
    }
    if (action === 'return_for_revision') {
      if (st !== 'Menunggu Pemeriksaan Pimpinan' && st !== 'Menunggu Disposisi') {
        return {
          allowed: false,
          reason: `Surat dengan status "${letter.statusProses}" tidak dapat dikembalikan untuk revisi.`,
        };
      }
      return {allowed: true};
    }
    if (action === 'approve_and_sign') {
      if (
        st !== 'Menunggu Pemeriksaan Pimpinan' &&
        st !== 'Menunggu Disposisi' &&
        st !== 'Disetujui Pimpinan'
      ) {
        return {
          allowed: false,
          reason: `Surat dengan status "${letter.statusProses}" tidak berada dalam antrean pemeriksaan Pimpinan.`,
        };
      }
      return {allowed: true};
    }
    // issue_disposition
    if (
      st !== 'Menunggu Pemeriksaan Pimpinan' &&
      st !== 'Menunggu Disposisi' &&
      st !== 'Disetujui Pimpinan'
    ) {
      return {
        allowed: false,
        reason: `Disposisi hanya dapat diberikan pada surat yang menunggu pemeriksaan, disetujui pimpinan, atau menunggu disposisi.`,
      };
    }
    return {allowed: true};
  }

  // 3. Pengolah-only disposition acceptance, processing, & forwarding to Arsiparis
  if (
    action === 'accept_disposition' ||
    action === 'update_processing' ||
    action === 'forward_to_arsiparis'
  ) {
    if (role !== 'pengolah') {
      return {
        allowed: false,
        reason:
          'Hanya Unit Pengolah yang berwenang menyetujui disposisi, menindaklanjuti, dan meneruskan surat ke Arsiparis.',
      };
    }
    if (action === 'accept_disposition') {
      const legacyTargeted =
        st === 'Menunggu Disposisi' &&
        letter.tujuanDisposisi.toLowerCase().includes('pengolah');
      if (st !== 'Menunggu Persetujuan Pengolah' && !legacyTargeted) {
        return {
          allowed: false,
          reason:
            'Disposisi hanya dapat diterima ketika status surat menunggu persetujuan Pengolah.',
        };
      }
      return {allowed: true};
    }
    if (action === 'update_processing') {
      if (st !== 'Sedang Diproses Pengolah' && st !== 'Selesai Diproses') {
        return {
          allowed: false,
          reason:
            'Tindak lanjut hanya dapat diperbarui setelah Pengolah menerima disposisi.',
        };
      }
      return {allowed: true};
    }
    // forward_to_arsiparis
    if (st !== 'Sedang Diproses Pengolah' && st !== 'Selesai Diproses') {
      return {
        allowed: false,
        reason:
          'Surat harus diproses atau diselesaikan oleh Pengolah terlebih dahulu sebelum diteruskan ke Arsiparis.',
      };
    }
    return {allowed: true};
  }

  // 4. Arsiparis-only archive classification, retention & destruction proposal scheduling
  if (action === 'archive_manage') {
    if (role !== 'arsiparis') {
      return {
        allowed: false,
        reason:
          'Hanya Arsiparis yang berwenang mengelompokkan arsip, menentukan masa retensi, dan menjadwalkan usulan pemusnahan.',
      };
    }
    if (!canArsiparisManage(letter)) {
      return {
        allowed: false,
        reason:
          'Arsip hanya dapat dikelola setelah surat selesai diproses dan diteruskan oleh Unit Pengolah.',
      };
    }
    return {allowed: true};
  }

  return {allowed: false, reason: 'Tindakan tidak dikenali oleh sistem RBAC.'};
}

export const ACTION_LABELS: Record<WorkflowActionType, string> = {
  create_draft: 'Membuat Draft Surat',
  create_and_submit: 'Membuat & Mengajukan ke Pimpinan',
  edit_draft: 'Memperbarui Draft / Revisi Surat',
  submit_to_pimpinan: 'Mengirim Surat ke Pimpinan',
  delete_draft: 'Menghapus Draft Surat',
  return_for_revision: 'Mengembalikan Surat untuk Revisi',
  approve_and_sign: 'Menyetujui & Menandatangani Surat',
  issue_disposition: 'Memberikan Disposisi ke Pengolah',
  accept_disposition: 'Menerima & Menyetujui Disposisi',
  update_processing: 'Memperbarui Tindak Lanjut Pengolah',
  forward_to_arsiparis: 'Meneruskan Surat ke Arsiparis',
  archive_manage: 'Mengelola Klasifikasi, Retensi & Jadwal Arsip',
};

export function buildActivityEntry(params: {
  id: string;
  letterId: string;
  nomorSurat: string;
  actor: AuthUser;
  actionType: WorkflowActionType;
  statusBefore: string;
  statusAfter: string;
  note: string;
  timestamp?: string;
}): LetterActivityEntry {
  return {
    id: params.id,
    letterId: params.letterId,
    nomorSurat: params.nomorSurat,
    actorUsername: params.actor.username,
    actorName: params.actor.displayName,
    actorRole: params.actor.role,
    actionType: params.actionType,
    actionLabel: ACTION_LABELS[params.actionType],
    statusBefore: params.statusBefore,
    statusAfter: params.statusAfter,
    note: params.note.trim(),
    timestamp: params.timestamp || new Date().toISOString(),
  };
}

export function buildNotificationForWorkflowAction(params: {
  id: string;
  letter: LetterRecord;
  actor: AuthUser;
  actionType: WorkflowActionType;
  note?: string;
  createdAt?: string;
}): AppNotification | null {
  const {letter, actor, actionType, note} = params;
  const createdAt = params.createdAt || new Date().toISOString();

  let targetRole: UserRole | null = null;
  let title = '';
  let message = '';

  switch (actionType) {
    case 'create_and_submit':
    case 'submit_to_pimpinan':
      targetRole = 'pimpinan';
      title = 'Surat Baru Menunggu Pemeriksaan';
      message = `${actor.displayName} mengajukan surat ${letter.nomorSurat} (${letter.perihal}) untuk diperiksa.`;
      break;
    case 'return_for_revision':
      targetRole = 'sekretaris';
      title = 'Surat Dikembalikan untuk Revisi';
      message = `Pimpinan mengembalikan surat ${letter.nomorSurat}${note ? `: "${note}"` : '.'}`;
      break;
    case 'issue_disposition':
      targetRole = 'pengolah';
      title = 'Disposisi Baru dari Pimpinan';
      message = `Pimpinan mendisposisikan surat ${letter.nomorSurat} (${letter.prioritasDisposisi || 'Normal'}) kepada Unit Pengolah.`;
      break;
    case 'accept_disposition':
      targetRole = 'pimpinan';
      title = 'Disposisi Diterima Pengolah';
      message = `${actor.displayName} menerima disposisi untuk surat ${letter.nomorSurat}.`;
      break;
    case 'forward_to_arsiparis':
      targetRole = 'arsiparis';
      title = 'Surat Selesai Siap Diarsipkan';
      message = `${actor.displayName} meneruskan surat ${letter.nomorSurat} untuk klasifikasi dan penentuan retensi.`;
      break;
    case 'archive_manage':
      targetRole = 'sekretaris';
      title = 'Status Arsip Diperbarui';
      message = `Arsiparis memperbarui pengelolaan arsip surat ${letter.nomorSurat} (${letter.statusProses}).`;
      break;
    default:
      return null;
  }

  return {
    id: params.id,
    letterId: letter.id,
    nomorSurat: letter.nomorSurat,
    perihal: letter.perihal,
    targetRole,
    title,
    message,
    actionType,
    actorName: actor.displayName,
    actorRole: actor.role,
    readByRoles: [],
    createdAt,
  };
}
