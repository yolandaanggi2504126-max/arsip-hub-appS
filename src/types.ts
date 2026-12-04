export type UserRole = 'sekretaris' | 'pimpinan' | 'pengolah' | 'arsiparis';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  roleLabel: string;
  unit: string;
}

export type LetterKind = 'masuk' | 'keluar';

export type LetterSensitivity = 'Biasa' | 'Penting' | 'Segera' | 'Rahasia';

export type WorkflowStatus =
  | 'Draft'
  | 'Menunggu Pemeriksaan Pimpinan'
  | 'Perlu Revisi'
  | 'Disetujui Pimpinan'
  | 'Menunggu Disposisi'
  | 'Menunggu Persetujuan Pengolah'
  | 'Sedang Diproses Pengolah'
  | 'Selesai Diproses'
  | 'Menunggu Pengelolaan Arsip'
  | 'Dalam Pengelolaan Arsip'
  | 'Dalam Masa Retensi'
  | 'Jadwal Usulan Pemusnahan'
  | 'Selesai Diarsipkan';

export type LegacyProcessStatus =
  | 'Menunggu Disposisi'
  | 'Sedang Diproses'
  | 'Selesai'
  | 'Diarsipkan';

export type ProcessStatus = WorkflowStatus | LegacyProcessStatus;

export type DispositionPriority = 'Normal' | 'Tinggi' | 'Mendesak';

export type FinalDisposition = 'Musnah' | 'Permanen' | 'Dinilai Kembali';

export type ArchiveStatus =
  | 'Aktif'
  | 'Inaktif'
  | 'Siap Dimusnahkan'
  | 'Diperbaiki'
  | 'Dimusnahkan';

export interface DigitalSignatureRecord {
  signedBy: string;
  signerName: string;
  role: 'pimpinan';
  signedAt: string;
  verificationCode: string;
  signatureDataUrl?: string | null;
  note?: string;
}

export type WorkflowActionType =
  | 'create_draft'
  | 'create_and_submit'
  | 'edit_draft'
  | 'submit_to_pimpinan'
  | 'delete_draft'
  | 'return_for_revision'
  | 'approve_and_sign'
  | 'issue_disposition'
  | 'accept_disposition'
  | 'update_processing'
  | 'forward_to_arsiparis'
  | 'archive_manage';

export interface LetterActivityEntry {
  id: string;
  letterId: string;
  nomorSurat: string;
  actorUsername: string;
  actorName: string;
  actorRole: UserRole;
  actionType: WorkflowActionType;
  actionLabel: string;
  statusBefore: string;
  statusAfter: string;
  note: string;
  timestamp: string;
}

export interface AppNotification {
  id: string;
  letterId: string;
  nomorSurat: string;
  perihal: string;
  targetRole: UserRole;
  title: string;
  message: string;
  actionType: WorkflowActionType;
  actorName: string;
  actorRole: UserRole;
  readByRoles: UserRole[];
  createdAt: string;
}

export interface LetterRecord {
  id: string;
  jenis: LetterKind;
  nomorSurat: string;
  tanggalSurat: string;
  tanggalDiterima: string;
  asalTujuan: string;
  perihal: string;
  klasifikasi: string;
  sifat: LetterSensitivity;
  isiSurat?: string;
  disposisi: string;
  tujuanDisposisi: string;
  prioritasDisposisi?: DispositionPriority;
  batasWaktuDisposisi?: string;
  disposisiDiterimaAt?: string;
  catatanPengolah?: string;
  catatanPenyelesaian?: string;
  revisionNote?: string;
  approvalNote?: string;
  signature?: DigitalSignatureRecord | null;
  statusProses: ProcessStatus;
  tahunMulai: number;
  masaRetensiTahun: number;
  tahunMusnah: number;
  nasibAkhir: FinalDisposition;
  statusArsip: ArchiveStatus;
  catatanArsiparis: string;
  lokasiPenyimpanan?: string;
  kategoriArsip?: string;
  tanggalUsulanPemusnahan?: string;
  fileName: string | null;
  mimeType: string | null;
  fileSize: number | null;
  hasFile: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoleAccountSummary {
  username: string;
  displayName: string;
  role: UserRole;
  roleLabel: string;
  unit: string;
  hasCustomPassword: boolean;
}
