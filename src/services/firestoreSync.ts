import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {isDeterministicSeedLetterId} from '../data/seedLetters';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import type {
  AppNotification,
  AuthUser,
  DigitalSignatureRecord,
  DispositionPriority,
  LetterActivityEntry,
  LetterRecord,
  UserRole,
  WorkflowActionType,
} from '../types';
import {
  buildActivityEntry,
  buildNotificationForWorkflowAction,
} from '../utils/rbac';

const WORKSPACE_ID = 'arsiphub-main';
const CHUNK_CHAR_LIMIT = 450000;
const MAX_CHUNKS = 20;

export interface CloudLetterRecord extends LetterRecord {
  chunkCount?: number;
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.length > 0) {
    return val;
  }
  return new Date().toISOString();
}

function mapSignature(raw: unknown): DigitalSignatureRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const sig = raw as Record<string, unknown>;
  if (typeof sig.signedBy !== 'string' || typeof sig.verificationCode !== 'string') {
    return null;
  }
  return {
    signedBy: sig.signedBy,
    signerName: String(sig.signerName || sig.signedBy),
    role: 'pimpinan',
    signedAt: String(sig.signedAt || ''),
    verificationCode: sig.verificationCode,
    signatureDataUrl:
      typeof sig.signatureDataUrl === 'string' ? sig.signatureDataUrl : null,
    note: typeof sig.note === 'string' ? sig.note : undefined,
  };
}

function mapDocToLetter(raw: Record<string, unknown>): CloudLetterRecord {
  const prio = raw.prioritasDisposisi;
  const validPrio: DispositionPriority | undefined =
    prio === 'Normal' || prio === 'Tinggi' || prio === 'Mendesak'
      ? prio
      : undefined;

  return {
    id: String(raw.id || ''),
    jenis: raw.jenis === 'keluar' ? 'keluar' : 'masuk',
    nomorSurat: String(raw.nomorSurat || ''),
    tanggalSurat: String(raw.tanggalSurat || ''),
    tanggalDiterima: String(raw.tanggalDiterima || ''),
    asalTujuan: String(raw.asalTujuan || ''),
    perihal: String(raw.perihal || ''),
    klasifikasi: String(raw.klasifikasi || ''),
    sifat: (raw.sifat as LetterRecord['sifat']) || 'Biasa',
    isiSurat: typeof raw.isiSurat === 'string' ? raw.isiSurat : undefined,
    disposisi: String(raw.disposisi || ''),
    tujuanDisposisi: String(raw.tujuanDisposisi || ''),
    prioritasDisposisi: validPrio,
    batasWaktuDisposisi:
      typeof raw.batasWaktuDisposisi === 'string'
        ? raw.batasWaktuDisposisi
        : undefined,
    disposisiDiterimaAt:
      typeof raw.disposisiDiterimaAt === 'string'
        ? raw.disposisiDiterimaAt
        : undefined,
    catatanPengolah:
      typeof raw.catatanPengolah === 'string' ? raw.catatanPengolah : undefined,
    catatanPenyelesaian:
      typeof raw.catatanPenyelesaian === 'string'
        ? raw.catatanPenyelesaian
        : undefined,
    revisionNote:
      typeof raw.revisionNote === 'string' ? raw.revisionNote : undefined,
    approvalNote:
      typeof raw.approvalNote === 'string' ? raw.approvalNote : undefined,
    signature: mapSignature(raw.signature),
    statusProses:
      (raw.statusProses as LetterRecord['statusProses']) || 'Menunggu Disposisi',
    tahunMulai: Number(raw.tahunMulai) || new Date().getFullYear(),
    masaRetensiTahun: Number(raw.masaRetensiTahun) || 5,
    tahunMusnah: Number(raw.tahunMusnah) || new Date().getFullYear() + 5,
    nasibAkhir: (raw.nasibAkhir as LetterRecord['nasibAkhir']) || 'Musnah',
    statusArsip: (raw.statusArsip as LetterRecord['statusArsip']) || 'Aktif',
    catatanArsiparis: String(raw.catatanArsiparis || ''),
    lokasiPenyimpanan:
      typeof raw.lokasiPenyimpanan === 'string'
        ? raw.lokasiPenyimpanan
        : undefined,
    kategoriArsip:
      typeof raw.kategoriArsip === 'string' ? raw.kategoriArsip : undefined,
    tanggalUsulanPemusnahan:
      typeof raw.tanggalUsulanPemusnahan === 'string'
        ? raw.tanggalUsulanPemusnahan
        : undefined,
    fileName: typeof raw.fileName === 'string' ? raw.fileName : null,
    mimeType: typeof raw.mimeType === 'string' ? raw.mimeType : null,
    fileSize: typeof raw.fileSize === 'number' ? raw.fileSize : null,
    hasFile: Boolean(raw.hasFile),
    chunkCount: typeof raw.chunkCount === 'number' ? raw.chunkCount : 0,
    createdBy: String(raw.createdBy || ''),
    updatedBy: String(raw.updatedBy || ''),
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function syncRoleSessionToFirestore(user: AuthUser): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const docPath = `roleSessions/${uid}`;
  try {
    await setDoc(doc(db, 'roleSessions', uid), {
      uid,
      role: user.role,
      username: user.username,
      displayName: user.displayName.slice(0, 80),
      sharedWorkspace: WORKSPACE_ID,
      verifiedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export function subscribeLettersFromFirestore(
  onUpdate: (letters: CloudLetterRecord[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'letters'),
    where('sharedWorkspace', '==', WORKSPACE_ID),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => mapDocToLetter(d.data()))
        .sort((a, b) => {
          const diff =
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
          if (Math.abs(diff) > 2000) return diff;
          const dateDiff = b.tanggalSurat.localeCompare(a.tanggalSurat);
          if (dateDiff !== 0) return dateDiff;
          return a.id.localeCompare(b.id);
        });
      onUpdate(items);
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.GET, 'letters');
      }
    },
  );
}

export function subscribeActivitiesFromFirestore(
  onUpdate: (activities: LetterActivityEntry[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'activities'),
    where('sharedWorkspace', '==', WORKSPACE_ID),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: LetterActivityEntry[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            letterId: String(data.letterId || ''),
            nomorSurat: String(data.nomorSurat || ''),
            actorUsername: String(data.actorUsername || ''),
            actorName: String(data.actorName || ''),
            actorRole: (data.actorRole as UserRole) || 'sekretaris',
            actionType:
              (data.actionType as WorkflowActionType) || 'create_draft',
            actionLabel: String(data.actionLabel || ''),
            statusBefore: String(data.statusBefore || ''),
            statusAfter: String(data.statusAfter || ''),
            note: String(data.note || ''),
            timestamp: toIsoString(data.timestamp),
          };
        })
        .sort(
          (a, b) =>
            new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
        );
      onUpdate(items);
    },
    (error) => {
      if (onError) onError(error);
    },
  );
}

export function subscribeNotificationsFromFirestore(
  role: UserRole,
  onUpdate: (notifications: AppNotification[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'notifications'),
    where('sharedWorkspace', '==', WORKSPACE_ID),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: AppNotification[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            letterId: String(data.letterId || ''),
            nomorSurat: String(data.nomorSurat || ''),
            perihal: String(data.perihal || ''),
            targetRole: (data.targetRole as UserRole) || 'sekretaris',
            title: String(data.title || ''),
            message: String(data.message || ''),
            actionType:
              (data.actionType as WorkflowActionType) || 'submit_to_pimpinan',
            actorName: String(data.actorName || ''),
            actorRole: (data.actorRole as UserRole) || 'sekretaris',
            readByRoles: Array.isArray(data.readByRoles)
              ? (data.readByRoles as UserRole[])
              : [],
            createdAt: toIsoString(data.createdAt),
          };
        })
        .filter((n) => n.targetRole === role)
        .sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        );
      onUpdate(items);
    },
    (error) => {
      if (onError) onError(error);
    },
  );
}

export async function markNotificationReadInFirestore(
  notificationId: string,
  role: UserRole,
): Promise<void> {
  if (!auth.currentUser) return;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      readByRoles: arrayUnion(role),
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `notifications/${notificationId}`,
    );
  }
}

async function writeActivityAndNotificationToFirestore(
  letter: LetterRecord,
  actor: AuthUser,
  actionType: WorkflowActionType,
  statusBefore: string,
  statusAfter: string,
  note: string,
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;

  const actId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const actEntry = buildActivityEntry({
    id: actId,
    letterId: letter.id,
    nomorSurat: letter.nomorSurat,
    actor,
    actionType,
    statusBefore,
    statusAfter,
    note,
  });

  await setDoc(doc(db, 'activities', actId), {
    ...actEntry,
    note: actEntry.note.slice(0, 600),
    sharedWorkspace: WORKSPACE_ID,
    authorUid: uid,
    timestamp: serverTimestamp(),
  });

  const notifId = `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const notif = buildNotificationForWorkflowAction({
    id: notifId,
    letter,
    actor,
    actionType,
    note,
  });
  if (notif) {
    await setDoc(doc(db, 'notifications', notifId), {
      ...notif,
      sharedWorkspace: WORKSPACE_ID,
      authorUid: uid,
      createdAt: serverTimestamp(),
    });
  }
}

async function uploadAttachmentChunksToFirestore(
  letterId: string,
  buffer: ArrayBuffer,
  uid: string,
): Promise<number> {
  const base64 = arrayBufferToBase64(buffer);
  const chunks: string[] = [];
  for (let i = 0; i < base64.length; i += CHUNK_CHAR_LIMIT) {
    chunks.push(base64.slice(i, i + CHUNK_CHAR_LIMIT));
  }
  if (chunks.length > MAX_CHUNKS) {
    throw new Error('Ukuran berkas melebihi batas penyimpanan cloud (maks 6 MB).');
  }

  for (let i = 0; i < chunks.length; i++) {
    const chunkPath = `letters/${letterId}/chunks/c${i}`;
    try {
      await setDoc(doc(db, 'letters', letterId, 'chunks', `c${i}`), {
        index: i,
        data: chunks[i],
        sharedWorkspace: WORKSPACE_ID,
        authorUid: uid,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, chunkPath);
    }
  }
  return chunks.length;
}

async function clearLetterChunksInFirestore(letterId: string): Promise<void> {
  const chunksCol = collection(db, 'letters', letterId, 'chunks');
  const q = query(chunksCol, where('sharedWorkspace', '==', WORKSPACE_ID));
  const snap = await getDocs(q);
  for (const d of snap.docs) {
    await deleteDoc(d.ref);
  }
}

export async function saveNewLetterToFirestore(
  letter: LetterRecord,
  actor: AuthUser,
  actionType: 'create_draft' | 'create_and_submit',
  fileBuffer?: ArrayBuffer | null,
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sesi cloud belum aktif. Silakan masuk kembali.');
  }

  await syncRoleSessionToFirestore(actor);

  const base64Len = fileBuffer ? Math.ceil((fileBuffer.byteLength * 4) / 3) : 0;
  const expectedChunks = fileBuffer
    ? Math.min(MAX_CHUNKS, Math.ceil(base64Len / CHUNK_CHAR_LIMIT))
    : 0;

  const docPath = `letters/${letter.id}`;
  try {
    await setDoc(doc(db, 'letters', letter.id), {
      id: letter.id,
      sharedWorkspace: WORKSPACE_ID,
      jenis: letter.jenis,
      nomorSurat: letter.nomorSurat.slice(0, 120),
      tanggalSurat: letter.tanggalSurat.slice(0, 20),
      tanggalDiterima: letter.tanggalDiterima.slice(0, 20),
      asalTujuan: letter.asalTujuan.slice(0, 160),
      perihal: letter.perihal.slice(0, 300),
      klasifikasi: letter.klasifikasi.slice(0, 120),
      sifat: letter.sifat,
      isiSurat: (letter.isiSurat || '').slice(0, 4000),
      disposisi: (letter.disposisi || '').slice(0, 600),
      tujuanDisposisi: (letter.tujuanDisposisi || '').slice(0, 120),
      statusProses: letter.statusProses,
      tahunMulai: Math.trunc(letter.tahunMulai),
      masaRetensiTahun: Math.trunc(letter.masaRetensiTahun),
      tahunMusnah: Math.trunc(letter.tahunMusnah),
      nasibAkhir: letter.nasibAkhir,
      statusArsip: letter.statusArsip,
      catatanArsiparis: (letter.catatanArsiparis || '').slice(0, 600),
      fileName: letter.fileName ? letter.fileName.slice(0, 180) : null,
      mimeType: letter.mimeType ? letter.mimeType.slice(0, 120) : null,
      fileSize:
        typeof letter.fileSize === 'number' ? Math.trunc(letter.fileSize) : null,
      hasFile: Boolean(fileBuffer && expectedChunks > 0),
      chunkCount: expectedChunks,
      createdBy: letter.createdBy.slice(0, 64),
      updatedBy: letter.updatedBy.slice(0, 64),
      authorUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (fileBuffer && expectedChunks > 0) {
      await uploadAttachmentChunksToFirestore(letter.id, fileBuffer, uid);
    }

    await writeActivityAndNotificationToFirestore(
      letter,
      actor,
      actionType,
      '-',
      letter.statusProses,
      actionType === 'create_and_submit'
        ? 'Surat dibuat dan langsung dikirim ke Pimpinan untuk pemeriksaan.'
        : 'Surat disimpan sebagai Draft oleh Sekretaris.',
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function applyWorkflowUpdateInFirestore(params: {
  updatedLetter: LetterRecord;
  actor: AuthUser;
  actionType: WorkflowActionType;
  statusBefore: string;
  note: string;
  newFileBuffer?: ArrayBuffer | null;
}): Promise<void> {
  const {updatedLetter, actor, actionType, statusBefore, note, newFileBuffer} =
    params;
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sesi cloud belum aktif. Silakan masuk kembali.');
  }

  await syncRoleSessionToFirestore(actor);

  const docPath = `letters/${updatedLetter.id}`;
  let chunkCountUpdate: number | undefined;
  if (newFileBuffer) {
    await clearLetterChunksInFirestore(updatedLetter.id);
    chunkCountUpdate = await uploadAttachmentChunksToFirestore(
      updatedLetter.id,
      newFileBuffer,
      uid,
    );
  }

  const payload: Record<string, unknown> = {
    statusProses: updatedLetter.statusProses,
    updatedBy: updatedLetter.updatedBy.slice(0, 64),
    updatedAt: serverTimestamp(),
  };

  if (actionType === 'edit_draft' || actionType === 'submit_to_pimpinan') {
    payload.jenis = updatedLetter.jenis;
    payload.nomorSurat = updatedLetter.nomorSurat.slice(0, 120);
    payload.tanggalSurat = updatedLetter.tanggalSurat.slice(0, 20);
    payload.tanggalDiterima = updatedLetter.tanggalDiterima.slice(0, 20);
    payload.asalTujuan = updatedLetter.asalTujuan.slice(0, 160);
    payload.perihal = updatedLetter.perihal.slice(0, 300);
    payload.klasifikasi = updatedLetter.klasifikasi.slice(0, 120);
    payload.sifat = updatedLetter.sifat;
    if (updatedLetter.isiSurat !== undefined) {
      payload.isiSurat = updatedLetter.isiSurat.slice(0, 4000);
    }
    if (newFileBuffer && chunkCountUpdate !== undefined) {
      payload.fileName = updatedLetter.fileName
        ? updatedLetter.fileName.slice(0, 180)
        : null;
      payload.mimeType = updatedLetter.mimeType
        ? updatedLetter.mimeType.slice(0, 120)
        : null;
      payload.fileSize =
        typeof updatedLetter.fileSize === 'number'
          ? Math.trunc(updatedLetter.fileSize)
          : null;
      payload.hasFile = true;
      payload.chunkCount = chunkCountUpdate;
    }
  } else if (actionType === 'return_for_revision') {
    payload.revisionNote = (updatedLetter.revisionNote || '').slice(0, 600);
  } else if (actionType === 'approve_and_sign') {
    payload.approvalNote = (updatedLetter.approvalNote || '').slice(0, 600);
    if (updatedLetter.signature) {
      payload.signature = updatedLetter.signature;
    }
  } else if (actionType === 'issue_disposition') {
    payload.disposisi = (updatedLetter.disposisi || '').slice(0, 600);
    payload.tujuanDisposisi = (updatedLetter.tujuanDisposisi || '').slice(0, 120);
    if (updatedLetter.prioritasDisposisi) {
      payload.prioritasDisposisi = updatedLetter.prioritasDisposisi;
    }
    if (updatedLetter.batasWaktuDisposisi !== undefined) {
      payload.batasWaktuDisposisi = (
        updatedLetter.batasWaktuDisposisi || ''
      ).slice(0, 20);
    }
    if (updatedLetter.approvalNote !== undefined) {
      payload.approvalNote = (updatedLetter.approvalNote || '').slice(0, 600);
    }
    if (updatedLetter.signature) {
      payload.signature = updatedLetter.signature;
    }
  } else if (
    actionType === 'accept_disposition' ||
    actionType === 'update_processing' ||
    actionType === 'forward_to_arsiparis'
  ) {
    if (updatedLetter.disposisiDiterimaAt !== undefined) {
      payload.disposisiDiterimaAt = updatedLetter.disposisiDiterimaAt.slice(0, 40);
    }
    if (updatedLetter.catatanPengolah !== undefined) {
      payload.catatanPengolah = updatedLetter.catatanPengolah.slice(0, 600);
    }
    if (updatedLetter.catatanPenyelesaian !== undefined) {
      payload.catatanPenyelesaian = updatedLetter.catatanPenyelesaian.slice(0, 600);
    }
  } else if (actionType === 'archive_manage') {
    payload.klasifikasi = updatedLetter.klasifikasi.slice(0, 120);
    payload.tahunMulai = Math.trunc(updatedLetter.tahunMulai);
    payload.masaRetensiTahun = Math.trunc(updatedLetter.masaRetensiTahun);
    payload.tahunMusnah = Math.trunc(updatedLetter.tahunMusnah);
    payload.nasibAkhir = updatedLetter.nasibAkhir;
    payload.statusArsip = updatedLetter.statusArsip;
    payload.catatanArsiparis = (updatedLetter.catatanArsiparis || '').slice(
      0,
      600,
    );
    if (updatedLetter.lokasiPenyimpanan !== undefined) {
      payload.lokasiPenyimpanan = updatedLetter.lokasiPenyimpanan.slice(0, 160);
    }
    if (updatedLetter.kategoriArsip !== undefined) {
      payload.kategoriArsip = updatedLetter.kategoriArsip.slice(0, 120);
    }
    if (updatedLetter.tanggalUsulanPemusnahan !== undefined) {
      payload.tanggalUsulanPemusnahan =
        updatedLetter.tanggalUsulanPemusnahan.slice(0, 20);
    }
    if (newFileBuffer && chunkCountUpdate !== undefined) {
      payload.fileName = updatedLetter.fileName
        ? updatedLetter.fileName.slice(0, 180)
        : null;
      payload.mimeType = updatedLetter.mimeType
        ? updatedLetter.mimeType.slice(0, 120)
        : null;
      payload.fileSize =
        typeof updatedLetter.fileSize === 'number'
          ? Math.trunc(updatedLetter.fileSize)
          : null;
      payload.hasFile = true;
      payload.chunkCount = chunkCountUpdate;
    }
  }

  try {
    await updateDoc(doc(db, 'letters', updatedLetter.id), payload);
    await writeActivityAndNotificationToFirestore(
      updatedLetter,
      actor,
      actionType,
      statusBefore,
      updatedLetter.statusProses,
      note,
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deleteLetterFromFirestore(
  letterId: string,
  actor: AuthUser,
): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('Sesi cloud belum aktif. Silakan masuk kembali.');
  }
  await syncRoleSessionToFirestore(actor);
  const docPath = `letters/${letterId}`;
  try {
    await clearLetterChunksInFirestore(letterId);
    await deleteDoc(doc(db, 'letters', letterId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function fetchLetterFileFromFirestore(
  letterId: string,
): Promise<ArrayBuffer | null> {
  if (!auth.currentUser) return null;
  const path = `letters/${letterId}/chunks`;
  try {
    const q = query(
      collection(db, 'letters', letterId, 'chunks'),
      where('sharedWorkspace', '==', WORKSPACE_ID),
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;

    const sorted = snap.docs
      .map((d) => d.data() as {index: number; data: string})
      .sort((a, b) => a.index - b.index);
    const fullBase64 = sorted.map((c) => c.data).join('');
    return base64ToArrayBuffer(fullBase64);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

async function batchSeedMissingLettersToFirestore(
  items: LetterRecord[],
  existingIds: Set<string>,
  uid: string,
): Promise<void> {
  const missing = items.filter((item) => !existingIds.has(item.id));
  if (missing.length === 0) return;

  const BATCH_LIMIT = 200;
  for (let i = 0; i < missing.length; i += BATCH_LIMIT) {
    const slice = missing.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const letter of slice) {
      batch.set(doc(db, 'letters', letter.id), {
        id: letter.id,
        sharedWorkspace: WORKSPACE_ID,
        jenis: letter.jenis,
        nomorSurat: letter.nomorSurat.slice(0, 120),
        tanggalSurat: letter.tanggalSurat.slice(0, 20),
        tanggalDiterima: letter.tanggalDiterima.slice(0, 20),
        asalTujuan: letter.asalTujuan.slice(0, 160),
        perihal: letter.perihal.slice(0, 300),
        klasifikasi: letter.klasifikasi.slice(0, 120),
        sifat: letter.sifat,
        disposisi: (letter.disposisi || '').slice(0, 600),
        tujuanDisposisi: (letter.tujuanDisposisi || '').slice(0, 120),
        statusProses: letter.statusProses,
        tahunMulai: Math.trunc(letter.tahunMulai),
        masaRetensiTahun: Math.trunc(letter.masaRetensiTahun),
        tahunMusnah: Math.trunc(letter.tahunMusnah),
        nasibAkhir: letter.nasibAkhir,
        statusArsip: letter.statusArsip,
        catatanArsiparis: (letter.catatanArsiparis || '').slice(0, 600),
        fileName: letter.fileName ? letter.fileName.slice(0, 180) : null,
        mimeType: letter.mimeType ? letter.mimeType.slice(0, 120) : null,
        fileSize:
          typeof letter.fileSize === 'number'
            ? Math.trunc(letter.fileSize)
            : null,
        hasFile: Boolean(letter.hasFile),
        chunkCount: 0,
        createdBy: letter.createdBy.slice(0, 64),
        updatedBy: letter.updatedBy.slice(0, 64),
        authorUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }
}

export async function seedCloudIfEmpty(
  serverLetters: LetterRecord[],
  authToken: string,
  actor: AuthUser,
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try {
    await syncRoleSessionToFirestore(actor);
    const q = query(
      collection(db, 'letters'),
      where('sharedWorkspace', '==', WORKSPACE_ID),
    );
    const existingSnap = await getDocs(q);
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));
    const hasExpandedDataset = existingSnap.docs.some((d) =>
      d.id.startsWith('ltr-db-'),
    );
    if (!existingSnap.empty && (hasExpandedDataset || existingSnap.size >= 50)) {
      return;
    }

    const seedRecords = serverLetters.filter((item) =>
      isDeterministicSeedLetterId(item.id),
    );
    const customRecords = serverLetters.filter(
      (item) => !isDeterministicSeedLetterId(item.id) && !existingIds.has(item.id),
    );

    await batchSeedMissingLettersToFirestore(seedRecords, existingIds, uid);

    for (const item of customRecords) {
      let buf: ArrayBuffer | null = null;
      if (item.hasFile) {
        try {
          const res = await fetch(
            `/api/letters/${encodeURIComponent(item.id)}/file`,
            {
              headers: {Authorization: `Bearer ${authToken}`},
            },
          );
          if (res.ok) {
            const ct = res.headers.get('content-type') || '';
            if (!ct.includes('text/html')) {
              buf = await res.arrayBuffer();
            }
          }
        } catch {
          // Ignore file fetch error during seed
        }
      }
      await saveNewLetterToFirestore(item, actor, 'create_draft', buf);
    }
  } catch {
    // Seed best-effort only
  }
}

export async function seedStandaloneCloudIfEmpty(
  seedLetters: LetterRecord[],
  actor: AuthUser,
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try {
    await syncRoleSessionToFirestore(actor);
    const q = query(
      collection(db, 'letters'),
      where('sharedWorkspace', '==', WORKSPACE_ID),
    );
    const existingSnap = await getDocs(q);
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));
    const hasExpandedDataset = existingSnap.docs.some((d) =>
      d.id.startsWith('ltr-db-'),
    );
    if (!existingSnap.empty && (hasExpandedDataset || existingSnap.size >= 50)) {
      return;
    }

    await batchSeedMissingLettersToFirestore(seedLetters, existingIds, uid);
  } catch {
    // Best-effort seed
  }
}

export interface FirestoreRoleAccountDoc {
  username: string;
  role: UserRole;
  roleLabel: string;
  displayName: string;
  unit: string;
  passwordSalt: string;
  passwordHash: string;
  hasCustomPassword: boolean;
}

export async function fetchRoleAccountsFromFirestore(): Promise<
  FirestoreRoleAccountDoc[]
> {
  if (!auth.currentUser) return [];
  try {
    const q = query(
      collection(db, 'roleAccounts'),
      where('sharedWorkspace', '==', WORKSPACE_ID),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        username: String(data.username || d.id),
        role: data.role as FirestoreRoleAccountDoc['role'],
        roleLabel: String(data.roleLabel || ''),
        displayName: String(data.displayName || ''),
        unit: String(data.unit || ''),
        passwordSalt: String(data.passwordSalt || ''),
        passwordHash: String(data.passwordHash || ''),
        hasCustomPassword: Boolean(data.hasCustomPassword),
      };
    });
  } catch {
    return [];
  }
}

export async function saveRoleAccountToFirestore(
  account: FirestoreRoleAccountDoc,
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const docPath = `roleAccounts/${account.username}`;
  try {
    await setDoc(doc(db, 'roleAccounts', account.username), {
      username: account.username,
      role: account.role,
      roleLabel: account.roleLabel.slice(0, 40),
      displayName: account.displayName.slice(0, 80),
      unit: account.unit.slice(0, 60),
      passwordSalt: account.passwordSalt.slice(0, 128),
      passwordHash: account.passwordHash.slice(0, 256),
      hasCustomPassword: account.hasCustomPassword,
      sharedWorkspace: WORKSPACE_ID,
      authorUid: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}
