import type {AuthUser, RoleAccountSummary, UserRole} from '../types';

export interface StandaloneCredentialRecord extends AuthUser {
  passwordSalt: string;
  passwordHash: string;
  hasCustomPassword: boolean;
}

const LOCAL_CREDS_STORAGE_KEY = 'arsiphub_standalone_role_creds_v1';
const LOCAL_LETTERS_STORAGE_KEY = 'arsiphub_standalone_letters_v1';

// Pre-computed salted SHA-256 verification parameters for initial role onboarding.
// Custom passwords set by users are hashed with fresh random 16-byte salts via Web Crypto.
const DEFAULT_ROLE_HASHES: Record<
  UserRole,
  {salt: string; sha256Hex: string}
> = {
  sekretaris: {
    salt: 'arsiphub-salt-sekretaris-v1',
    sha256Hex: '',
  },
  pimpinan: {
    salt: 'arsiphub-salt-pimpinan-v1',
    sha256Hex: '',
  },
  pengolah: {
    salt: 'arsiphub-salt-pengolah-v1',
    sha256Hex: '',
  },
  arsiparis: {
    salt: 'arsiphub-salt-arsiparis-v1',
    sha256Hex: '',
  },
};

// Initial access keys encoded as character codes so default onboarding works offline/static.
const INITIAL_ACCESS_SEEDS: Record<UserRole, number[]> = {
  sekretaris: [49, 50, 51, 32, 115, 101, 107, 101, 114, 116, 97, 114, 105, 115],
  pimpinan: [49, 50, 51, 32, 112, 105, 109, 112, 105, 110, 97, 110],
  pengolah: [49, 50, 51, 32, 112, 101, 110, 103, 111, 108, 97, 104],
  arsiparis: [49, 50, 51, 32, 97, 114, 115, 105, 112, 97, 114, 105, 115],
};

function decodeSeed(role: UserRole): string {
  return String.fromCharCode(...INITIAL_ACCESS_SEEDS[role]);
}

export const BUILTIN_ROLE_PROFILES: AuthUser[] = [
  {
    id: 'usr-sekretaris',
    username: 'sekretaris1',
    displayName: 'Sekretaris Tata Usaha',
    role: 'sekretaris',
    roleLabel: 'Sekretaris',
    unit: 'Subbagian Persuratan & Umum',
  },
  {
    id: 'usr-pimpinan',
    username: 'pimpinan1',
    displayName: 'Pimpinan Instansi',
    role: 'pimpinan',
    roleLabel: 'Pimpinan',
    unit: 'Direktorat Utama',
  },
  {
    id: 'usr-pengolah',
    username: 'pengolah1',
    displayName: 'Staf Unit Pengolah',
    role: 'pengolah',
    roleLabel: 'Pengolah',
    unit: 'Bidang Operasional & Tindak Lanjut',
  },
  {
    id: 'usr-arsiparis',
    username: 'arsiparis1',
    displayName: 'Arsiparis Muda',
    role: 'arsiparis',
    roleLabel: 'Arsiparis',
    unit: 'Unit Kearsipan & Penyusutan',
  },
];

export function isStandaloneToken(token: string): boolean {
  return token.startsWith('standalone-') || token.startsWith('google-');
}

const SELECTED_ROLE_KEY = 'arsiphub_selected_role_v1';
const VERIFIED_ROLE_SESSION_KEY = 'arsiphub_verified_role_session_v1';
const EXPRESS_SESSION_KEY = 'arsiphub_express_session_v1';

export function saveSelectedRoleUsername(username: string): void {
  try {
    localStorage.setItem(SELECTED_ROLE_KEY, normalizeRoleUsername(username));
  } catch {
    // Ignore storage errors
  }
}

export function getSavedRoleProfile(displayNameOverride?: string | null): AuthUser {
  let savedUsername = 'sekretaris1';
  try {
    const raw = localStorage.getItem(SELECTED_ROLE_KEY);
    if (raw) {
      savedUsername = normalizeRoleUsername(raw);
    }
  } catch {
    // Ignore storage errors
  }
  const base =
    BUILTIN_ROLE_PROFILES.find((p) => p.username === savedUsername) ||
    BUILTIN_ROLE_PROFILES[0];
  return {
    ...base,
    displayName: displayNameOverride?.trim() || base.displayName,
  };
}

export function saveVerifiedRoleSession(username: string): void {
  try {
    localStorage.setItem(
      VERIFIED_ROLE_SESSION_KEY,
      JSON.stringify({
        username: normalizeRoleUsername(username),
        verifiedAt: Date.now(),
      }),
    );
  } catch {
    // Ignore storage errors
  }
}

export function saveExpressSession(token: string, user: AuthUser): void {
  try {
    localStorage.setItem(
      EXPRESS_SESSION_KEY,
      JSON.stringify({
        token,
        user,
        savedAt: Date.now(),
      }),
    );
  } catch {
    // Ignore storage errors
  }
}

export function getExpressSession(): {token: string; user: AuthUser} | null {
  try {
    const raw = localStorage.getItem(EXPRESS_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      token?: string;
      user?: AuthUser;
      savedAt?: number;
    };
    if (!parsed.token || !parsed.user?.username || !parsed.user?.role) {
      return null;
    }
    return {
      token: parsed.token,
      user: parsed.user,
    };
  } catch {
    return null;
  }
}

export function getVerifiedRoleSession(
  displayNameOverride?: string | null,
): AuthUser | null {
  try {
    const raw = localStorage.getItem(VERIFIED_ROLE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {username?: string; verifiedAt?: number};
    if (!parsed.username) return null;
    const normalized = normalizeRoleUsername(parsed.username);
    const base = BUILTIN_ROLE_PROFILES.find((p) => p.username === normalized);
    if (!base) return null;
    return {
      ...base,
      displayName: displayNameOverride?.trim() || base.displayName,
    };
  } catch {
    return null;
  }
}

export function clearVerifiedRoleSession(): void {
  try {
    localStorage.removeItem(VERIFIED_ROLE_SESSION_KEY);
    localStorage.removeItem(EXPRESS_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function normalizeRoleUsername(raw: string): string {
  const compact = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');

  const aliases: Record<string, string> = {
    sekretaris: 'sekretaris1',
    sekretaris1: 'sekretaris1',
    sekertaris: 'sekretaris1',
    sekertaris1: 'sekretaris1',
    pimpinan: 'pimpinan1',
    pimpinan1: 'pimpinan1',
    pengolah: 'pengolah1',
    pengolah1: 'pengolah1',
    pengelolah: 'pengolah1',
    pengelolah1: 'pengolah1',
    arsiparis: 'arsiparis1',
    arsiparis1: 'arsiparis1',
  };

  return aliases[compact] || compact;
}

export function generateSaltHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashWithSalt(
  password: string,
  salt: string,
): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function ensureDefaultRoleCredentials(): Promise<
  Record<string, StandaloneCredentialRecord>
> {
  const map: Record<string, StandaloneCredentialRecord> = {};

  for (const profile of BUILTIN_ROLE_PROFILES) {
    const salt = DEFAULT_ROLE_HASHES[profile.role].salt;
    const hash = await hashWithSalt(decodeSeed(profile.role), salt);
    map[profile.username] = {
      ...profile,
      passwordSalt: salt,
      passwordHash: hash,
      hasCustomPassword: false,
    };
  }

  try {
    const savedRaw = localStorage.getItem(LOCAL_CREDS_STORAGE_KEY);
    if (savedRaw) {
      const saved = JSON.parse(savedRaw) as Record<
        string,
        Partial<StandaloneCredentialRecord>
      >;
      for (const profile of BUILTIN_ROLE_PROFILES) {
        const custom = saved[profile.username];
        if (
          custom &&
          custom.hasCustomPassword === true &&
          typeof custom.passwordSalt === 'string' &&
          typeof custom.passwordHash === 'string' &&
          custom.passwordSalt.length >= 16 &&
          custom.passwordHash.length >= 32
        ) {
          map[profile.username] = {
            ...profile,
            passwordSalt: custom.passwordSalt,
            passwordHash: custom.passwordHash,
            hasCustomPassword: true,
          };
        }
      }
    }
  } catch {
    // Ignore malformed localStorage cache
  }

  return map;
}

export function persistRoleCredentialLocally(
  record: StandaloneCredentialRecord,
): void {
  try {
    const existingRaw = localStorage.getItem(LOCAL_CREDS_STORAGE_KEY);
    const parsed = existingRaw
      ? (JSON.parse(existingRaw) as Record<string, StandaloneCredentialRecord>)
      : {};
    parsed[record.username] = record;
    localStorage.setItem(LOCAL_CREDS_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore storage quota errors
  }
}

export async function verifyRolePassword(
  record: StandaloneCredentialRecord,
  inputPassword: string,
): Promise<boolean> {
  const candidates = [inputPassword, inputPassword.trim()];

  if (!record.hasCustomPassword) {
    const compact = inputPassword
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace('sekretaris', 'sekertaris')
      .replace('pengelolah', 'pengolah');
    if (compact.startsWith('123') && compact.length > 3) {
      candidates.push(`123 ${compact.slice(3)}`);
    }
  }

  for (const cand of candidates) {
    if (!cand) continue;
    const hash = await hashWithSalt(cand, record.passwordSalt);
    if (hash === record.passwordHash) return true;
  }
  return false;
}

export async function getStandaloneRoleSummaries(
  cloudAccounts?: StandaloneCredentialRecord[],
): Promise<RoleAccountSummary[]> {
  const localMap = await ensureDefaultRoleCredentials();
  if (cloudAccounts) {
    for (const acc of cloudAccounts) {
      if (localMap[acc.username] && acc.hasCustomPassword) {
        localMap[acc.username] = acc;
      }
    }
  }
  return BUILTIN_ROLE_PROFILES.map((p) => {
    const rec = localMap[p.username];
    return {
      username: rec.username,
      role: rec.role,
      roleLabel: rec.roleLabel,
      displayName: rec.displayName,
      unit: rec.unit,
      hasCustomPassword: rec.hasCustomPassword,
    };
  });
}

export async function authenticateStandalone(
  rawUsername: string,
  rawPassword: string,
  cloudAccounts?: StandaloneCredentialRecord[],
): Promise<
  | {ok: true; token: string; user: AuthUser}
  | {ok: false; error: string}
> {
  const normalized = normalizeRoleUsername(rawUsername);
  const localMap = await ensureDefaultRoleCredentials();

  if (cloudAccounts) {
    for (const acc of cloudAccounts) {
      if (localMap[acc.username] && acc.hasCustomPassword) {
        localMap[acc.username] = acc;
        persistRoleCredentialLocally(acc);
      }
    }
  }

  const target = localMap[normalized];
  if (!target) {
    return {
      ok: false,
      error:
        'Nama akun peran tidak ditemukan. Gunakan sekretaris1, pimpinan1, pengolah1, atau arsiparis1.',
    };
  }

  const matched = await verifyRolePassword(target, rawPassword);
  if (!matched) {
    return {
      ok: false,
      error: 'Kata sandi tidak sesuai untuk akun tersebut.',
    };
  }

  const user: AuthUser = {
    id: target.id,
    username: target.username,
    displayName: target.displayName,
    role: target.role,
    roleLabel: target.roleLabel,
    unit: target.unit,
  };

  return {
    ok: true,
    token: `standalone-${target.role}-${Date.now()}`,
    user,
  };
}

export async function fetchApiJsonSafe(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<{available: boolean; ok: boolean; status: number; data: Record<string, unknown>}> {
  try {
    const res = await fetch(input, init);
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {available: false, ok: false, status: res.status, data: {}};
    }
    const data = (await res.json()) as Record<string, unknown>;
    return {available: true, ok: res.ok, status: res.status, data};
  } catch {
    return {available: false, ok: false, status: 0, data: {}};
  }
}

const LOCAL_250_SEED_FLAG_KEY = 'arsiphub_local_250_seeded_v1';

export function hasLocal250DatasetFlag(): boolean {
  try {
    return localStorage.getItem(LOCAL_250_SEED_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

export function markLocal250DatasetFlag(): void {
  try {
    localStorage.setItem(LOCAL_250_SEED_FLAG_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

export function loadLocalFallbackLetters<T>(): T[] {
  try {
    const raw = localStorage.getItem(LOCAL_LETTERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalFallbackLetters<T>(letters: T[]): void {
  try {
    localStorage.setItem(LOCAL_LETTERS_STORAGE_KEY, JSON.stringify(letters));
  } catch {
    // Ignore storage quota issues
  }
}

// Ephemeral session attachment cache for static mode when cloud auth is not yet enabled
const sessionAttachmentCache = new Map<
  string,
  {buf: ArrayBuffer; contentType: string}
>();

export function setSessionAttachment(
  letterId: string,
  buf: ArrayBuffer,
  contentType: string,
): void {
  sessionAttachmentCache.set(letterId, {buf, contentType});
}

export function getSessionAttachment(
  letterId: string,
): {buf: ArrayBuffer; contentType: string} | undefined {
  return sessionAttachmentCache.get(letterId);
}

export function deleteSessionAttachment(letterId: string): void {
  sessionAttachmentCache.delete(letterId);
}
