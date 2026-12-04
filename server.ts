import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import dotenv from 'dotenv';
import express, {type NextFunction, type Request, type Response} from 'express';
import multer from 'multer';
import {createServer as createViteServer} from 'vite';
import {
  buildAll250SeedLetters,
  buildSeedPdfLinesForLetter,
  isDeterministicSeedLetterId,
} from './src/data/seedLetters.ts';
import type {
  AppNotification,
  ArchiveStatus,
  AuthUser,
  DigitalSignatureRecord,
  DispositionPriority,
  FinalDisposition,
  LetterActivityEntry,
  LetterKind,
  LetterRecord,
  LetterSensitivity,
  ProcessStatus,
  UserRole,
  WorkflowActionType,
} from './src/types.ts';
import {
  buildActivityEntry,
  buildNotificationForWorkflowAction,
  checkWorkflowPermission,
  normalizeCanonicalStatus,
} from './src/utils/rbac.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(__dirname, 'data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_FILE = path.resolve(DATA_DIR, 'arsiphub-db.json');
const SESSION_SECRET_FILE = path.resolve(DATA_DIR, '.session-secret');

function ensureDirectories() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, {recursive: true});
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, {recursive: true});
  }
}

function resolvePersistentSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  ensureDirectories();
  try {
    if (fs.existsSync(SESSION_SECRET_FILE)) {
      const existing = fs.readFileSync(SESSION_SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) {
        return existing;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SESSION_SECRET_FILE, generated, {mode: 0o600});
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = resolvePersistentSessionSecret();

const DEFAULT_ROLE_PASSWORDS: Record<UserRole, string> = {
  sekretaris: process.env.DEFAULT_SEKRETARIS_PASSWORD || '123 sekertaris',
  pimpinan: process.env.DEFAULT_PIMPINAN_PASSWORD || '123 pimpinan',
  pengolah: process.env.DEFAULT_PENGOLAH_PASSWORD || '123 pengolah',
  arsiparis: process.env.DEFAULT_ARSIPARIS_PASSWORD || '123 arsiparis',
};

interface StoredUser extends AuthUser {
  passwordHash: string;
  passwordSalt: string;
  hasCustomPassword: boolean;
}

interface StoredLetter extends LetterRecord {
  storedFileName: string | null;
}

interface DatabaseState {
  version: number;
  seeded250?: boolean;
  updatedAt: string;
  users: StoredUser[];
  letters: StoredLetter[];
  activities?: LetterActivityEntry[];
  notifications?: AppNotification[];
}

interface SessionPayload {
  userId: string;
  username: string;
  role: UserRole;
  exp: number;
}

interface AuthedRequest extends Request {
  authUser?: AuthUser;
}

const VALID_KINDS: readonly LetterKind[] = ['masuk', 'keluar'];
const VALID_SENSITIVITIES: readonly LetterSensitivity[] = [
  'Biasa',
  'Penting',
  'Segera',
  'Rahasia',
];
const VALID_FINAL_DISPOSITIONS: readonly FinalDisposition[] = [
  'Musnah',
  'Permanen',
  'Dinilai Kembali',
];
const VALID_ARCHIVE_STATUSES: readonly ArchiveStatus[] = [
  'Aktif',
  'Inaktif',
  'Siap Dimusnahkan',
  'Diperbaiki',
  'Dimusnahkan',
];
const VALID_DISPOSITION_PRIORITIES: readonly DispositionPriority[] = [
  'Normal',
  'Tinggi',
  'Mendesak',
];
const VALID_ARCHIVE_PROCESS_STATUSES: readonly ProcessStatus[] = [
  'Dalam Pengelolaan Arsip',
  'Dalam Masa Retensi',
  'Jadwal Usulan Pemusnahan',
  'Selesai Diarsipkan',
];

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

const EXT_TO_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.doc': 'application/msword',
  '.docx':
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

function hashPassword(password: string, salt?: string) {
  const usedSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, usedSalt, 64).toString('hex');
  return {salt: usedSalt, hash: derived};
}

function verifyPassword(password: string, salt: string, expectedHash: string) {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function signToken(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url',
  );
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as SessionPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function escapePdfText(input: string): string {
  return input
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildValidPdfBuffer(lines: string[]): Buffer {
  const contentOps = [
    'BT',
    '/F1 15 Tf',
    '56 760 Td',
    `(${escapePdfText(lines[0] || 'ARSIPHUB DOKUMEN')}) Tj`,
    '/F1 10 Tf',
    '0 -24 Td',
  ];

  for (let i = 1; i < lines.length; i++) {
    contentOps.push(`(${escapePdfText(lines[i])}) Tj`);
    contentOps.push('0 -18 Td');
  }
  contentOps.push('ET');
  const streamBody = contentOps.join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'utf8')} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

function createSeedDatabase(): DatabaseState {
  ensureDirectories();
  const now = new Date().toISOString();

  const defaultCreds = (
    username: string,
    displayName: string,
    role: UserRole,
    roleLabel: string,
    unit: string,
  ): StoredUser => {
    const {salt, hash} = hashPassword(DEFAULT_ROLE_PASSWORDS[role]);
    return {
      id: `usr-${role}`,
      username,
      displayName,
      role,
      roleLabel,
      unit,
      passwordHash: hash,
      passwordSalt: salt,
      hasCustomPassword: false,
    };
  };

  const users: StoredUser[] = [
    defaultCreds(
      'sekretaris1',
      'Sekretaris Tata Usaha',
      'sekretaris',
      'Sekretaris',
      'Subbagian Persuratan & Umum',
    ),
    defaultCreds(
      'pimpinan1',
      'Pimpinan Instansi',
      'pimpinan',
      'Pimpinan',
      'Direktorat Utama',
    ),
    defaultCreds(
      'pengolah1',
      'Staf Unit Pengolah',
      'pengolah',
      'Pengolah',
      'Bidang Operasional & Tindak Lanjut',
    ),
    defaultCreds(
      'arsiparis1',
      'Arsiparis Muda',
      'arsiparis',
      'Arsiparis',
      'Unit Kearsipan & Penyusutan',
    ),
  ];

  const seedRecords = buildAll250SeedLetters();
  const letters: StoredLetter[] = seedRecords.map((rec) => {
    const storedName = `${rec.id}.pdf`;
    const targetPath = path.resolve(UPLOADS_DIR, storedName);
    const pdfBuf = buildValidPdfBuffer(buildSeedPdfLinesForLetter(rec));
    fs.writeFileSync(targetPath, pdfBuf);

    return {
      ...rec,
      storedFileName: storedName,
      mimeType: 'application/pdf',
      fileSize: pdfBuf.length,
      hasFile: true,
    };
  });

  const db: DatabaseState = {
    version: 1,
    seeded250: true,
    updatedAt: now,
    users,
    letters,
    activities: [],
    notifications: [],
  };
  saveDatabase(db);
  return db;
}

function saveDatabase(db: DatabaseState) {
  ensureDirectories();
  const tempPath = `${DB_FILE}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tempPath, DB_FILE);
}

function loadDatabase(): DatabaseState {
  ensureDirectories();
  if (!fs.existsSync(DB_FILE)) {
    return createSeedDatabase();
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as DatabaseState;
    if (!Array.isArray(parsed.users) || !Array.isArray(parsed.letters)) {
      return createSeedDatabase();
    }
    let changed = false;
    if (!Array.isArray(parsed.activities)) {
      parsed.activities = [];
      changed = true;
    }
    if (!Array.isArray(parsed.notifications)) {
      parsed.notifications = [];
      changed = true;
    }

    for (const user of parsed.users) {
      if (!user.hasCustomPassword) {
        const expectedDefault = DEFAULT_ROLE_PASSWORDS[user.role];
        if (
          expectedDefault &&
          !verifyPassword(expectedDefault, user.passwordSalt, user.passwordHash)
        ) {
          const {salt, hash} = hashPassword(expectedDefault);
          user.passwordSalt = salt;
          user.passwordHash = hash;
          changed = true;
        }
      }
    }

    if (!parsed.seeded250) {
      const existingIds = new Set(parsed.letters.map((l) => l.id));
      const fullSeed = buildAll250SeedLetters();
      for (const rec of fullSeed) {
        if (!existingIds.has(rec.id)) {
          const storedName = `${rec.id}.pdf`;
          const targetPath = path.resolve(UPLOADS_DIR, storedName);
          const pdfBuf = buildValidPdfBuffer(buildSeedPdfLinesForLetter(rec));
          if (!fs.existsSync(targetPath)) {
            fs.writeFileSync(targetPath, pdfBuf);
          }
          parsed.letters.push({
            ...rec,
            storedFileName: storedName,
            mimeType: 'application/pdf',
            fileSize: pdfBuf.length,
            hasFile: true,
          });
          changed = true;
        }
      }
      parsed.seeded250 = true;
      parsed.version = (parsed.version || 1) + 1;
      parsed.updatedAt = new Date().toISOString();
      changed = true;
    }

    if (changed) {
      saveDatabase(parsed);
    }
    return parsed;
  } catch {
    return createSeedDatabase();
  }
}

let dbState: DatabaseState = loadDatabase();

function bumpVersion() {
  dbState.version += 1;
  dbState.updatedAt = new Date().toISOString();
  saveDatabase(dbState);
}

function recordActivityAndNotification(
  letter: StoredLetter,
  actor: AuthUser,
  actionType: WorkflowActionType,
  statusBefore: string,
  statusAfter: string,
  note: string,
) {
  if (!dbState.activities) dbState.activities = [];
  if (!dbState.notifications) dbState.notifications = [];

  const actId = `act-${crypto.randomUUID().slice(0, 12)}`;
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
  dbState.activities.unshift(actEntry);
  if (dbState.activities.length > 2000) {
    dbState.activities = dbState.activities.slice(0, 2000);
  }

  const notifId = `ntf-${crypto.randomUUID().slice(0, 12)}`;
  const notif = buildNotificationForWorkflowAction({
    id: notifId,
    letter: sanitizePublicLetter(letter),
    actor,
    actionType,
    note,
  });
  if (notif) {
    dbState.notifications.unshift(notif);
    if (dbState.notifications.length > 500) {
      dbState.notifications = dbState.notifications.slice(0, 500);
    }
  }
  return {actEntry, notif};
}

function sanitizePublicUser(user: StoredUser): AuthUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    roleLabel: user.roleLabel,
    unit: user.unit,
  };
}

function sanitizePublicLetter(letter: StoredLetter): LetterRecord {
  const {storedFileName: _omit, ...rest} = letter;
  return rest;
}

function normalizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, '');
  const aliases: Record<string, string> = {
    sekretaris: 'sekretaris1',
    sekertaris: 'sekretaris1',
    sekertaris1: 'sekretaris1',
    pimpinan: 'pimpinan1',
    pengolah: 'pengolah1',
    pengelolah: 'pengolah1',
    pengelolah1: 'pengolah1',
    arsiparis: 'arsiparis1',
  };
  return aliases[cleaned] || cleaned;
}

function safeUploadPath(storedFileName: string): string | null {
  if (
    !storedFileName ||
    storedFileName.includes('..') ||
    storedFileName.includes('/') ||
    storedFileName.includes('\\')
  ) {
    return null;
  }
  const resolved = path.resolve(UPLOADS_DIR, storedFileName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function removeStoredFile(storedFileName: string | null) {
  if (!storedFileName) return;
  const fullPath = safeUploadPath(storedFileName);
  if (fullPath && fs.existsSync(fullPath)) {
    try {
      fs.unlinkSync(fullPath);
    } catch {
      // Ignore cleanup error
    }
  }
}

function resolveMimeType(file: Express.Multer.File): string {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (EXT_TO_MIME[ext]) {
    return EXT_TO_MIME[ext];
  }
  if (file.mimetype && ALLOWED_MIME_TYPES.has(file.mimetype)) {
    return file.mimetype;
  }
  return 'application/octet-stream';
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({error: 'Sesi tidak valid. Silakan login kembali.'});
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res
      .status(401)
      .json({error: 'Sesi telah berakhir. Silakan login kembali.'});
    return;
  }
  const user = dbState.users.find((u) => u.id === payload.userId);
  if (!user) {
    res.status(401).json({error: 'Akun pengguna tidak ditemukan.'});
    return;
  }
  req.authUser = sanitizePublicUser(user);
  next();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024, // 20 MB
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_MIME_TYPES.has(file.mimetype) || Boolean(EXT_TO_MIME[ext])) {
      cb(null, true);
      return;
    }
    cb(
      new Error(
        'Format file tidak didukung. Gunakan PDF, JPG, PNG, WEBP, GIF, TXT, CSV, atau DOC/DOCX.',
      ),
    );
  },
});

function parseBoundedInt(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  const intVal = Math.trunc(num);
  if (intVal < min) return min;
  if (intVal > max) return max;
  return intVal;
}

function parseSafeString(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.trim().slice(0, maxLen);
}

function parseSignatureFromBody(
  rawSignature: unknown,
  actor: AuthUser,
  note?: string,
): DigitalSignatureRecord | null {
  if (!rawSignature) return null;
  let parsedObj: Record<string, unknown> | null = null;
  if (typeof rawSignature === 'string') {
    try {
      parsedObj = JSON.parse(rawSignature) as Record<string, unknown>;
    } catch {
      return null;
    }
  } else if (typeof rawSignature === 'object') {
    parsedObj = rawSignature as Record<string, unknown>;
  }
  if (!parsedObj) return null;

  const dataUrl =
    typeof parsedObj.signatureDataUrl === 'string' &&
    parsedObj.signatureDataUrl.startsWith('data:image/')
      ? parsedObj.signatureDataUrl.slice(0, 180000)
      : null;

  return {
    signedBy: actor.username,
    signerName: actor.displayName,
    role: 'pimpinan',
    signedAt: new Date().toISOString(),
    verificationCode:
      typeof parsedObj.verificationCode === 'string' &&
      parsedObj.verificationCode.trim()
        ? parsedObj.verificationCode.trim().slice(0, 64)
        : `SIG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    signatureDataUrl: dataUrl,
    note: note ? note.slice(0, 300) : undefined,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({limit: '4mb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true, version: dbState.version});
  });

  app.get('/api/auth/roles', (_req, res) => {
    res.json({
      roles: dbState.users.map((u) => ({
        username: u.username,
        displayName: u.displayName,
        role: u.role,
        roleLabel: u.roleLabel,
        unit: u.unit,
        hasCustomPassword: u.hasCustomPassword,
      })),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const normalizedUsername = normalizeUsername(req.body?.username);
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';

    if (!normalizedUsername || !password) {
      res
        .status(400)
        .json({error: 'Nama akun dan kata sandi wajib diisi.'});
      return;
    }

    const user = dbState.users.find(
      (u) => normalizeUsername(u.username) === normalizedUsername,
    );

    const candidatePasswords = [password, password.trim()];
    if (user && !user.hasCustomPassword) {
      const compact = password
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '')
        .replace('sekretaris', 'sekertaris')
        .replace('pengelolah', 'pengolah');
      if (compact.startsWith('123') && compact.length > 3) {
        candidatePasswords.push(`123 ${compact.slice(3)}`);
      }
    }

    const passwordMatches =
      user &&
      candidatePasswords.some(
        (cand) =>
          cand.length > 0 &&
          verifyPassword(cand, user.passwordSalt, user.passwordHash),
      );

    if (!user || !passwordMatches) {
      res
        .status(401)
        .json({error: 'Nama akun atau kata sandi tidak sesuai.'});
      return;
    }

    const token = signToken({
      userId: user.id,
      username: user.username,
      role: user.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 30, // 30 days
    });

    res.json({
      token,
      user: sanitizePublicUser(user),
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({user: req.authUser});
  });

  app.post(
    '/api/auth/change-password',
    requireAuth,
    (req: AuthedRequest, res) => {
      const currentActor = req.authUser!;
      const targetUsername = normalizeUsername(
        req.body?.targetUsername || currentActor.username,
      );
      const currentPassword =
        typeof req.body?.currentPassword === 'string'
          ? req.body.currentPassword
          : '';
      const newPassword =
        typeof req.body?.newPassword === 'string'
          ? req.body.newPassword.trim()
          : '';

      if (!newPassword || newPassword.length < 3 || newPassword.length > 64) {
        res.status(400).json({
          error: 'Kata sandi baru minimal 3 karakter dan maksimal 64 karakter.',
        });
        return;
      }

      const actorRecord = dbState.users.find((u) => u.id === currentActor.id);
      if (!actorRecord) {
        res.status(401).json({error: 'Akun aktif tidak valid.'});
        return;
      }

      const isSelf =
        normalizeUsername(actorRecord.username) === targetUsername;
      const canManageOthers =
        currentActor.role === 'arsiparis' ||
        currentActor.role === 'sekretaris';

      if (!isSelf && !canManageOthers) {
        res.status(403).json({
          error:
            'Hanya Sekretaris atau Arsiparis yang dapat mengubah sandi akun peran lain.',
        });
        return;
      }

      if (
        !verifyPassword(
          currentPassword,
          actorRecord.passwordSalt,
          actorRecord.passwordHash,
        )
      ) {
        res.status(400).json({error: 'Kata sandi Anda saat ini salah.'});
        return;
      }

      const targetRecord = dbState.users.find(
        (u) => normalizeUsername(u.username) === targetUsername,
      );
      if (!targetRecord) {
        res.status(404).json({error: 'Akun target tidak ditemukan.'});
        return;
      }

      const {salt, hash} = hashPassword(newPassword);
      targetRecord.passwordSalt = salt;
      targetRecord.passwordHash = hash;
      targetRecord.hasCustomPassword = true;
      bumpVersion();

      res.json({
        ok: true,
        message: `Kata sandi untuk akun ${targetRecord.username} berhasil diperbarui.`,
        roles: dbState.users.map((u) => ({
          username: u.username,
          displayName: u.displayName,
          role: u.role,
          roleLabel: u.roleLabel,
          unit: u.unit,
          hasCustomPassword: u.hasCustomPassword,
        })),
      });
    },
  );

  app.get('/api/sync-version', requireAuth, (_req, res) => {
    res.json({
      version: dbState.version,
      updatedAt: dbState.updatedAt,
    });
  });

  app.get('/api/letters', requireAuth, (_req, res) => {
    const sorted = [...dbState.letters]
      .sort(
        (a, b) =>
          new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      )
      .map(sanitizePublicLetter);
    res.json({
      version: dbState.version,
      updatedAt: dbState.updatedAt,
      letters: sorted,
    });
  });

  app.get('/api/activities', requireAuth, (req: AuthedRequest, res) => {
    const letterId =
      typeof req.query.letterId === 'string' ? req.query.letterId : '';
    const list = (dbState.activities || []).filter((a) =>
      letterId ? a.letterId === letterId : true,
    );
    res.json({activities: list});
  });

  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const list = (dbState.notifications || []).filter(
      (n) => n.targetRole === actor.role,
    );
    res.json({notifications: list});
  });

  app.post(
    '/api/notifications/:id/read',
    requireAuth,
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      const notif = (dbState.notifications || []).find(
        (n) => n.id === req.params.id,
      );
      if (notif && !notif.readByRoles.includes(actor.role)) {
        notif.readByRoles.push(actor.role);
        bumpVersion();
      }
      res.json({ok: true});
    },
  );

  // STRICT RBAC: Only Sekretaris can create/input new letters
  app.post(
    '/api/letters',
    requireAuth,
    (req: AuthedRequest, res: Response, next: NextFunction) => {
      const actor = req.authUser!;
      const actionTypeRaw = parseSafeString(
        req.body?.actionType,
        40,
        'create_and_submit',
      );
      const actionType: WorkflowActionType =
        actionTypeRaw === 'create_draft' ? 'create_draft' : 'create_and_submit';
      const check = checkWorkflowPermission(actor.role, actionType);
      if (!check.allowed) {
        res.status(403).json({error: check.reason});
        return;
      }
      upload.single('file')(req, res, (err) => {
        if (err) {
          res.status(400).json({error: err.message || 'Gagal mengunggah file.'});
          return;
        }
        next();
      });
    },
    (req: AuthedRequest, res: Response) => {
      const actor = req.authUser!;
      const body = req.body || {};
      const actionType: 'create_draft' | 'create_and_submit' =
        body.actionType === 'create_draft'
          ? 'create_draft'
          : 'create_and_submit';

      const check = checkWorkflowPermission(actor.role, actionType);
      if (!check.allowed) {
        res.status(403).json({error: check.reason});
        return;
      }

      const jenisRaw = parseSafeString(body.jenis, 20, 'masuk') as LetterKind;
      const jenis: LetterKind = VALID_KINDS.includes(jenisRaw)
        ? jenisRaw
        : 'masuk';

      const nomorSurat = parseSafeString(body.nomorSurat, 120);
      const asalTujuan = parseSafeString(body.asalTujuan, 160);
      const perihal = parseSafeString(body.perihal, 300);

      if (!nomorSurat || !asalTujuan || !perihal) {
        res.status(400).json({
          error: 'Nomor surat, asal/tujuan, dan perihal wajib diisi.',
        });
        return;
      }

      const today = new Date().toISOString().slice(0, 10);
      const tanggalSurat = parseSafeString(body.tanggalSurat, 20, today) || today;
      const tanggalDiterima =
        parseSafeString(body.tanggalDiterima, 20, today) || today;
      const klasifikasi =
        parseSafeString(body.klasifikasi, 120, 'UM.01 - Umum') ||
        'UM.01 - Umum';

      const sifatRaw = parseSafeString(
        body.sifat,
        20,
        'Biasa',
      ) as LetterSensitivity;
      const sifat: LetterSensitivity = VALID_SENSITIVITIES.includes(sifatRaw)
        ? sifatRaw
        : 'Biasa';

      const defaultYear =
        Number(tanggalSurat.slice(0, 4)) || new Date().getFullYear();
      const tahunMulai = parseBoundedInt(body.tahunMulai, defaultYear, 1970, 2150);
      const masaRetensiTahun = 5;
      const tahunMusnah = tahunMulai + masaRetensiTahun;

      // Sekretaris CANNOT set final archive destruction date/status or manually override status outside Draft / Menunggu Pemeriksaan Pimpinan
      const statusProses: ProcessStatus =
        actionType === 'create_draft'
          ? 'Draft'
          : 'Menunggu Pemeriksaan Pimpinan';
      const isiSurat = parseSafeString(body.isiSurat, 4000);

      let storedFileName: string | null = null;
      let fileName: string | null = null;
      let mimeType: string | null = null;
      let fileSize: number | null = null;

      if (req.file) {
        const ext =
          path.extname(req.file.originalname || '').toLowerCase() || '.bin';
        const safeExt = /^[.a-z0-9]{2,10}$/.test(ext) ? ext : '.bin';
        const generatedName = `${crypto.randomUUID()}${safeExt}`;
        const destPath = safeUploadPath(generatedName);
        if (!destPath) {
          res.status(400).json({error: 'Nama file tidak valid.'});
          return;
        }
        fs.writeFileSync(destPath, req.file.buffer);
        storedFileName = generatedName;
        fileName = req.file.originalname.slice(0, 180) || generatedName;
        mimeType = resolveMimeType(req.file);
        fileSize = req.file.size;
      } else if (isiSurat) {
        const generatedName = `${crypto.randomUUID()}.pdf`;
        const destPath = safeUploadPath(generatedName);
        if (destPath) {
          const wrappedLines: string[] = [
            jenis === 'masuk'
              ? 'ARSIPHUB - DOKUMEN SURAT MASUK'
              : 'ARSIPHUB - SURAT KELUAR RESMI',
            `Nomor Surat : ${nomorSurat}`,
            `Tanggal     : ${tanggalSurat}`,
            `${jenis === 'masuk' ? 'Pengirim' : 'Tujuan'}      : ${asalTujuan}`,
            `Sifat       : ${sifat}`,
            `Perihal     : ${perihal}`,
            '----------------------------------------------------------------',
          ];
          for (const rawLine of isiSurat.split(/\r?\n/)) {
            const trimmed = rawLine.trim();
            if (!trimmed) {
              wrappedLines.push(' ');
              continue;
            }
            for (let i = 0; i < trimmed.length; i += 74) {
              wrappedLines.push(trimmed.slice(i, i + 74));
            }
          }
          const pdfBuf = buildValidPdfBuffer(wrappedLines.slice(0, 36));
          fs.writeFileSync(destPath, pdfBuf);
          storedFileName = generatedName;
          const safeSlug = nomorSurat
            .replace(/[^a-zA-Z0-9_-]+/g, '_')
            .slice(0, 40);
          fileName = `surat_${safeSlug || 'dokumen'}.pdf`;
          mimeType = 'application/pdf';
          fileSize = pdfBuf.length;
        }
      }

      const now = new Date().toISOString();
      const created: StoredLetter = {
        id: `ltr-${crypto.randomUUID().slice(0, 8)}`,
        jenis,
        nomorSurat,
        tanggalSurat,
        tanggalDiterima,
        asalTujuan,
        perihal,
        klasifikasi,
        sifat,
        isiSurat: isiSurat || undefined,
        disposisi: '',
        tujuanDisposisi: '',
        statusProses,
        tahunMulai,
        masaRetensiTahun,
        tahunMusnah,
        nasibAkhir: 'Musnah',
        statusArsip: 'Aktif',
        catatanArsiparis: '',
        storedFileName,
        fileName,
        mimeType,
        fileSize,
        hasFile: Boolean(storedFileName),
        createdBy: actor.username,
        updatedBy: actor.username,
        createdAt: now,
        updatedAt: now,
      };

      dbState.letters.unshift(created);
      const {actEntry, notif} = recordActivityAndNotification(
        created,
        actor,
        actionType,
        '-',
        statusProses,
        actionType === 'create_and_submit'
          ? 'Surat baru dibuat dan langsung diajukan ke Pimpinan.'
          : 'Draft surat baru disimpan oleh Sekretaris.',
      );
      bumpVersion();

      res.status(201).json({
        letter: sanitizePublicLetter(created),
        activity: actEntry,
        notification: notif,
        version: dbState.version,
      });
    },
  );

  // STRICT RBAC WORKFLOW ACTION ENDPOINT (and strict PATCH alias)
  const handleWorkflowMutation = (req: AuthedRequest, res: Response) => {
    const actor = req.authUser!;
    const letter = dbState.letters.find((l) => l.id === req.params.id);
    if (!letter) {
      res.status(404).json({error: 'Surat atau arsip tidak ditemukan.'});
      return;
    }

    const body = req.body || {};
    const actionType = parseSafeString(
      body.actionType,
      40,
    ) as WorkflowActionType;

    if (!actionType) {
      res.status(400).json({
        error:
          'Jenis tindakan workflow (actionType) wajib disertakan dan harus sesuai hak akses peran.',
      });
      return;
    }

    const perm = checkWorkflowPermission(actor.role, actionType, letter);
    if (!perm.allowed) {
      res.status(403).json({error: perm.reason});
      return;
    }

    const statusBefore = letter.statusProses;
    let activityNote = parseSafeString(body.note, 600);

    // 1. SEKRETARIS: Edit Draft / Revisi OR Submit to Pimpinan
    if (actionType === 'edit_draft' || actionType === 'submit_to_pimpinan') {
      if (
        typeof body.jenis === 'string' &&
        VALID_KINDS.includes(body.jenis as LetterKind)
      ) {
        letter.jenis = body.jenis as LetterKind;
      }
      if (typeof body.nomorSurat === 'string' && body.nomorSurat.trim()) {
        letter.nomorSurat = parseSafeString(
          body.nomorSurat,
          120,
          letter.nomorSurat,
        );
      }
      if (typeof body.tanggalSurat === 'string' && body.tanggalSurat.trim()) {
        letter.tanggalSurat = parseSafeString(
          body.tanggalSurat,
          20,
          letter.tanggalSurat,
        );
      }
      if (
        typeof body.tanggalDiterima === 'string' &&
        body.tanggalDiterima.trim()
      ) {
        letter.tanggalDiterima = parseSafeString(
          body.tanggalDiterima,
          20,
          letter.tanggalDiterima,
        );
      }
      if (typeof body.asalTujuan === 'string' && body.asalTujuan.trim()) {
        letter.asalTujuan = parseSafeString(
          body.asalTujuan,
          160,
          letter.asalTujuan,
        );
      }
      if (typeof body.perihal === 'string' && body.perihal.trim()) {
        letter.perihal = parseSafeString(body.perihal, 300, letter.perihal);
      }
      if (typeof body.klasifikasi === 'string' && body.klasifikasi.trim()) {
        letter.klasifikasi = parseSafeString(
          body.klasifikasi,
          120,
          letter.klasifikasi,
        );
      }
      if (
        typeof body.sifat === 'string' &&
        VALID_SENSITIVITIES.includes(body.sifat as LetterSensitivity)
      ) {
        letter.sifat = body.sifat as LetterSensitivity;
      }
      if (typeof body.isiSurat === 'string') {
        letter.isiSurat = parseSafeString(body.isiSurat, 4000);
      }

      if (req.file) {
        const ext =
          path.extname(req.file.originalname || '').toLowerCase() || '.bin';
        const safeExt = /^[.a-z0-9]{2,10}$/.test(ext) ? ext : '.bin';
        const generatedName = `${crypto.randomUUID()}${safeExt}`;
        const destPath = safeUploadPath(generatedName);
        if (!destPath) {
          res.status(400).json({error: 'Nama file tidak valid.'});
          return;
        }
        fs.writeFileSync(destPath, req.file.buffer);
        removeStoredFile(letter.storedFileName);
        letter.storedFileName = generatedName;
        letter.fileName = req.file.originalname.slice(0, 180) || generatedName;
        letter.mimeType = resolveMimeType(req.file);
        letter.fileSize = req.file.size;
        letter.hasFile = true;
      }

      if (actionType === 'submit_to_pimpinan') {
        letter.statusProses = 'Menunggu Pemeriksaan Pimpinan';
        activityNote =
          activityNote ||
          'Sekretaris mengirim surat ke Pimpinan untuk diperiksa.';
      } else {
        letter.statusProses =
          normalizeCanonicalStatus(letter.statusProses) === 'Perlu Revisi'
            ? 'Perlu Revisi'
            : 'Draft';
        activityNote =
          activityNote || 'Sekretaris memperbarui data draft/revisi surat.';
      }
    }

    // 2. PIMPINAN: Return for Revision
    else if (actionType === 'return_for_revision') {
      const revisionNote = parseSafeString(
        body.revisionNote || body.note,
        600,
      );
      if (!revisionNote) {
        res.status(400).json({
          error:
            'Catatan atau alasan revisi wajib diisi saat mengembalikan surat ke Sekretaris.',
        });
        return;
      }
      letter.revisionNote = revisionNote;
      letter.statusProses = 'Perlu Revisi';
      activityNote = revisionNote;
    }

    // 3. PIMPINAN: Approve & Apply Digital Signature
    else if (actionType === 'approve_and_sign') {
      const approvalNote = parseSafeString(body.approvalNote || body.note, 600);
      const sig = parseSignatureFromBody(body.signature, actor, approvalNote);
      if (!sig) {
        res.status(400).json({
          error: 'Data tanda tangan digital Pimpinan wajib disertakan.',
        });
        return;
      }
      letter.approvalNote = approvalNote;
      letter.signature = sig;
      letter.statusProses = 'Disetujui Pimpinan';
      activityNote =
        approvalNote ||
        `Surat disetujui dan ditandatangani secara digital (${sig.verificationCode}).`;
    }

    // 4. PIMPINAN: Issue Disposition to Pengolah
    else if (actionType === 'issue_disposition') {
      const disposisi = parseSafeString(body.disposisi, 600);
      const tujuanDisposisi = parseSafeString(
        body.tujuanDisposisi,
        120,
        'Unit Pengolah',
      );
      if (!disposisi) {
        res.status(400).json({
          error: 'Instruksi atau arahan disposisi wajib diisi.',
        });
        return;
      }
      const prioRaw = parseSafeString(
        body.prioritasDisposisi,
        20,
        'Normal',
      ) as DispositionPriority;
      const prioritasDisposisi: DispositionPriority =
        VALID_DISPOSITION_PRIORITIES.includes(prioRaw) ? prioRaw : 'Normal';
      const batasWaktuDisposisi = parseSafeString(body.batasWaktuDisposisi, 20);
      const approvalNote = parseSafeString(body.approvalNote, 600);

      if (body.signature) {
        const sig = parseSignatureFromBody(body.signature, actor, approvalNote);
        if (sig) letter.signature = sig;
      }
      if (approvalNote) {
        letter.approvalNote = approvalNote;
      }
      letter.disposisi = disposisi;
      letter.tujuanDisposisi = tujuanDisposisi || 'Unit Pengolah';
      letter.prioritasDisposisi = prioritasDisposisi;
      letter.batasWaktuDisposisi = batasWaktuDisposisi || undefined;
      letter.statusProses = 'Menunggu Persetujuan Pengolah';
      activityNote = `Disposisi ke ${letter.tujuanDisposisi} (${prioritasDisposisi}): ${disposisi}`;
    }

    // 5. PENGOLAH: Accept/Approve Disposition
    else if (actionType === 'accept_disposition') {
      const catatanPengolah = parseSafeString(
        body.catatanPengolah || body.note,
        600,
      );
      letter.disposisiDiterimaAt = new Date().toISOString();
      if (catatanPengolah) {
        letter.catatanPengolah = catatanPengolah;
      }
      letter.statusProses = 'Sedang Diproses Pengolah';
      activityNote =
        catatanPengolah ||
        'Pengolah menyetujui disposisi dan mulai menindaklanjuti surat.';
    }

    // 6. PENGOLAH: Update Processing Status / Completion Notes
    else if (actionType === 'update_processing') {
      const catatanPengolah = parseSafeString(body.catatanPengolah, 600);
      const catatanPenyelesaian = parseSafeString(body.catatanPenyelesaian, 600);
      const target =
        body.targetStatus === 'Selesai Diproses'
          ? 'Selesai Diproses'
          : 'Sedang Diproses Pengolah';
      if (catatanPengolah) letter.catatanPengolah = catatanPengolah;
      if (catatanPenyelesaian) letter.catatanPenyelesaian = catatanPenyelesaian;
      letter.statusProses = target;
      activityNote =
        catatanPenyelesaian ||
        catatanPengolah ||
        `Status pekerjaan diperbarui menjadi ${target}.`;
    }

    // 7. PENGOLAH: Forward Completed Work to Arsiparis
    else if (actionType === 'forward_to_arsiparis') {
      const catatanPenyelesaian = parseSafeString(
        body.catatanPenyelesaian || body.note,
        600,
      );
      if (catatanPenyelesaian) {
        letter.catatanPenyelesaian = catatanPenyelesaian;
      }
      letter.statusProses = 'Menunggu Pengelolaan Arsip';
      activityNote =
        catatanPenyelesaian ||
        'Pengolah meneruskan surat yang telah selesai diproses kepada Arsiparis.';
    }

    // 8. ARSIPARIS: Classify, Storage Location, Retention & Destruction Proposal Schedule (NEVER deletes!)
    else if (actionType === 'archive_manage') {
      if (typeof body.klasifikasi === 'string' && body.klasifikasi.trim()) {
        letter.klasifikasi = parseSafeString(
          body.klasifikasi,
          120,
          letter.klasifikasi,
        );
      }
      if (typeof body.kategoriArsip === 'string') {
        letter.kategoriArsip = parseSafeString(body.kategoriArsip, 120);
      }
      if (typeof body.lokasiPenyimpanan === 'string') {
        letter.lokasiPenyimpanan = parseSafeString(body.lokasiPenyimpanan, 160);
      }
      if (body.tahunMulai !== undefined) {
        letter.tahunMulai = parseBoundedInt(
          body.tahunMulai,
          letter.tahunMulai,
          1970,
          2150,
        );
      }
      if (body.tahunMusnah !== undefined) {
        letter.tahunMusnah = parseBoundedInt(
          body.tahunMusnah,
          letter.tahunMusnah,
          1970,
          2200,
        );
        letter.masaRetensiTahun = Math.max(
          0,
          letter.tahunMusnah - letter.tahunMulai,
        );
      } else if (body.masaRetensiTahun !== undefined) {
        letter.masaRetensiTahun = parseBoundedInt(
          body.masaRetensiTahun,
          letter.masaRetensiTahun,
          0,
          100,
        );
        letter.tahunMusnah = letter.tahunMulai + letter.masaRetensiTahun;
      }
      if (
        typeof body.nasibAkhir === 'string' &&
        VALID_FINAL_DISPOSITIONS.includes(body.nasibAkhir as FinalDisposition)
      ) {
        letter.nasibAkhir = body.nasibAkhir as FinalDisposition;
      }
      if (
        typeof body.statusArsip === 'string' &&
        VALID_ARCHIVE_STATUSES.includes(body.statusArsip as ArchiveStatus)
      ) {
        letter.statusArsip = body.statusArsip as ArchiveStatus;
      }
      if (typeof body.tanggalUsulanPemusnahan === 'string') {
        letter.tanggalUsulanPemusnahan = parseSafeString(
          body.tanggalUsulanPemusnahan,
          20,
        );
      }
      if (typeof body.catatanArsiparis === 'string') {
        letter.catatanArsiparis = parseSafeString(body.catatanArsiparis, 600);
      }

      if (
        typeof body.statusProses === 'string' &&
        VALID_ARCHIVE_PROCESS_STATUSES.includes(body.statusProses as ProcessStatus)
      ) {
        letter.statusProses = body.statusProses as ProcessStatus;
      } else if (letter.tanggalUsulanPemusnahan) {
        letter.statusProses = 'Jadwal Usulan Pemusnahan';
      } else {
        letter.statusProses = 'Dalam Masa Retensi';
      }

      if (req.file) {
        const ext =
          path.extname(req.file.originalname || '').toLowerCase() || '.bin';
        const safeExt = /^[.a-z0-9]{2,10}$/.test(ext) ? ext : '.bin';
        const generatedName = `${crypto.randomUUID()}${safeExt}`;
        const destPath = safeUploadPath(generatedName);
        if (!destPath) {
          res.status(400).json({error: 'Nama file tidak valid.'});
          return;
        }
        fs.writeFileSync(destPath, req.file.buffer);
        removeStoredFile(letter.storedFileName);
        letter.storedFileName = generatedName;
        letter.fileName = req.file.originalname.slice(0, 180) || generatedName;
        letter.mimeType = resolveMimeType(req.file);
        letter.fileSize = req.file.size;
        letter.hasFile = true;
      }

      activityNote =
        activityNote ||
        letter.catatanArsiparis ||
        `Pengelolaan arsip diperbarui (${letter.statusProses}).`;
    }

    letter.updatedBy = actor.username;
    letter.updatedAt = new Date().toISOString();

    const {actEntry, notif} = recordActivityAndNotification(
      letter,
      actor,
      actionType,
      statusBefore,
      letter.statusProses,
      activityNote,
    );
    bumpVersion();

    res.json({
      letter: sanitizePublicLetter(letter),
      activity: actEntry,
      notification: notif,
      version: dbState.version,
    });
  };

  const handleUploadMiddleware = (
    req: AuthedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        res.status(400).json({error: err.message || 'Gagal mengunggah file.'});
        return;
      }
      next();
    });
  };

  app.patch(
    '/api/letters/:id',
    requireAuth,
    handleUploadMiddleware,
    handleWorkflowMutation,
  );
  app.post(
    '/api/letters/:id/workflow',
    requireAuth,
    handleUploadMiddleware,
    handleWorkflowMutation,
  );

  // Stream / view uploaded file securely
  app.get('/api/letters/:id/file', requireAuth, (req: AuthedRequest, res) => {
    const letter = dbState.letters.find((l) => l.id === req.params.id);
    if (!letter || !letter.hasFile) {
      res.status(404).json({error: 'Lampiran file tidak ditemukan.'});
      return;
    }

    const download = req.query.download === '1';
    const safeName = (letter.fileName || 'dokumen.pdf').replace(/["\r\n]/g, '_');
    const fullPath = letter.storedFileName
      ? safeUploadPath(letter.storedFileName)
      : null;

    if (!fullPath || !fs.existsSync(fullPath)) {
      if (isDeterministicSeedLetterId(letter.id)) {
        const pdfBuf = buildValidPdfBuffer(buildSeedPdfLinesForLetter(letter));
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
          'Content-Disposition',
          `${download ? 'attachment' : 'inline'}; filename="${safeName}"`,
        );
        res.send(pdfBuf);
        return;
      }
      res.status(404).json({error: 'File fisik tidak tersedia di server.'});
      return;
    }

    res.setHeader(
      'Content-Type',
      letter.mimeType || 'application/octet-stream',
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${safeName}"`,
    );
    res.sendFile(fullPath);
  });

  // STRICT RBAC: Only Sekretaris can delete Draft / Perlu Revisi letters
  app.delete('/api/letters/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const idx = dbState.letters.findIndex((l) => l.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({error: 'Surat tidak ditemukan.'});
      return;
    }

    const target = dbState.letters[idx];
    const check = checkWorkflowPermission(actor.role, 'delete_draft', target);
    if (!check.allowed) {
      res.status(403).json({error: check.reason});
      return;
    }

    removeStoredFile(target.storedFileName);
    dbState.letters.splice(idx, 1);
    bumpVersion();

    res.json({
      ok: true,
      deletedId: target.id,
      version: dbState.version,
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');
  if (isProd && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ArsipHub server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ArsipHub server:', err);
  process.exit(1);
});
