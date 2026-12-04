import React, {useEffect, useState} from 'react';
import {
  Archive,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  EyeOff,
  FileCheck2,
  FilePlus2,
  FileSpreadsheet,
  Lock,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import {
  auth,
  FIREBASE_AUTH_SETTINGS_URL,
  onAuthStateChanged,
  signInWithGooglePopup,
  signOutFirebase,
} from '../firebase';
import {
  fetchRoleAccountsFromFirestore,
  syncRoleSessionToFirestore,
} from '../services/firestoreSync';
import {
  authenticateStandalone,
  BUILTIN_ROLE_PROFILES,
  fetchApiJsonSafe,
  getStandaloneRoleSummaries,
  normalizeRoleUsername,
  saveExpressSession,
  saveSelectedRoleUsername,
  saveVerifiedRoleSession,
  type StandaloneCredentialRecord,
} from '../services/standaloneAuth';
import type {AuthUser, RoleAccountSummary} from '../types';

interface LoginScreenProps {
  onLoginSuccess: (token: string, user: AuthUser) => void;
}

const ROLE_DESCRIPTIONS: Record<string, string> = {
  sekretaris: 'Input surat masuk/keluar, kelola draft/revisi, dan ajukan ke pimpinan',
  pimpinan: 'Periksa surat, tanda tangan digital, setujui/revisi, & buat disposisi',
  pengolah: 'Setujui disposisi, tindak lanjuti tugas, dan teruskan ke arsiparis',
  arsiparis: 'Klasifikasi arsip, lokasi simpan, masa retensi, & jadwal usulan musnah',
};

function renderRoleIcon(role: string, selected: boolean) {
  const cls = `w-4 h-4 shrink-0 ${selected ? 'text-blue-700' : 'text-slate-500'}`;
  if (role === 'sekretaris') return <FilePlus2 className={cls} />;
  if (role === 'pimpinan') return <ShieldCheck className={cls} />;
  if (role === 'pengolah') return <ClipboardCheck className={cls} />;
  return <Archive className={cls} />;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({onLoginSuccess}) => {
  const [roles, setRoles] = useState<RoleAccountSummary[]>([]);
  const [username, setUsername] = useState('sekretaris1');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleConnecting, setGoogleConnecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [needsAuthorizedDomain, setNeedsAuthorizedDomain] = useState(false);
  const [googleUserLabel, setGoogleUserLabel] = useState<string | null>(() => {
    const u = auth.currentUser;
    if (u && !u.isAnonymous && u.emailVerified) {
      return u.email || u.displayName || 'Akun Google terhubung';
    }
    return null;
  });

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (fbUser && !fbUser.isAnonymous && fbUser.emailVerified) {
        setGoogleUserLabel(
          fbUser.email || fbUser.displayName || 'Akun Google terhubung',
        );
      } else {
        setGoogleUserLabel(null);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    let active = true;
    fetchApiJsonSafe('/api/auth/roles').then(async (apiRes) => {
      if (!active) return;
      if (apiRes.available && Array.isArray(apiRes.data.roles)) {
        setRoles(apiRes.data.roles as RoleAccountSummary[]);
        return;
      }
      const fallbackRoles = await getStandaloneRoleSummaries();
      if (active) setRoles(fallbackRoles);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleQuickGoogleConnect = async () => {
    setErrorMsg('');
    setNeedsAuthorizedDomain(false);
    setGoogleConnecting(true);
    const res = await signInWithGooglePopup();
    setGoogleConnecting(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Gagal menghubungkan akun Google.');
      setNeedsAuthorizedDomain(Boolean(res.unauthorizedDomain));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setNeedsAuthorizedDomain(false);
    setLoading(true);

    try {
      const existingGoogleUser =
        auth.currentUser &&
        !auth.currentUser.isAnonymous &&
        auth.currentUser.emailVerified
          ? auth.currentUser
          : null;

      let verifiedGoogleUser = existingGoogleUser;
      if (!verifiedGoogleUser) {
        const gRes = await signInWithGooglePopup();
        if (!gRes.ok || !gRes.user) {
          setErrorMsg(
            gRes.error ||
              'Login Google diperlukan agar data surat tersimpan di cloud.',
          );
          setNeedsAuthorizedDomain(Boolean(gRes.unauthorizedDomain));
          setLoading(false);
          return;
        }
        verifiedGoogleUser = gRes.user;
      }

      const normalized = normalizeRoleUsername(username);
      saveSelectedRoleUsername(normalized);

      // 1. Check Express server auth if available
      const apiRes = await fetchApiJsonSafe('/api/auth/login', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({username, password}),
      });

      if (apiRes.available) {
        if (!apiRes.ok) {
          setErrorMsg(
            String(
              apiRes.data.error ||
                'Nama akun atau kata sandi peran tidak sesuai.',
            ),
          );
          setLoading(false);
          return;
        }
        const expressToken = String(apiRes.data.token);
        const expressUser = apiRes.data.user as AuthUser;
        saveVerifiedRoleSession(normalized);
        saveExpressSession(expressToken, expressUser);
        await syncRoleSessionToFirestore(expressUser).catch(() => {});
        onLoginSuccess(expressToken, expressUser);
        return;
      }

      // 2. Standalone / Static mode: verify role password against Firestore + local defaults
      const docs = await fetchRoleAccountsFromFirestore();
      const cloudAccounts: StandaloneCredentialRecord[] = docs.map((d) => ({
        id: `usr-${d.role}`,
        username: d.username,
        displayName: d.displayName,
        role: d.role,
        roleLabel: d.roleLabel,
        unit: d.unit,
        passwordSalt: d.passwordSalt,
        passwordHash: d.passwordHash,
        hasCustomPassword: d.hasCustomPassword,
      }));

      const authResult = await authenticateStandalone(
        username,
        password,
        cloudAccounts,
      );
      if (!authResult.ok) {
        setErrorMsg(authResult.error);
        setLoading(false);
        return;
      }

      const finalUser: AuthUser = {
        ...authResult.user,
        displayName:
          verifiedGoogleUser.displayName ||
          verifiedGoogleUser.email ||
          authResult.user.displayName,
      };
      saveVerifiedRoleSession(authResult.user.username);
      await syncRoleSessionToFirestore(finalUser);
      onLoginSuccess(`google-${verifiedGoogleUser.uid}`, finalUser);
    } catch {
      setErrorMsg('Gagal memverifikasi akun. Silakan coba lagi.');
    } finally {
      setLoading(false);
    }
  };

  const roleList: RoleAccountSummary[] =
    roles.length > 0
      ? roles
      : BUILTIN_ROLE_PROFILES.map((p) => ({
          username: p.username,
          role: p.role,
          roleLabel: p.roleLabel,
          displayName: p.displayName,
          unit: p.unit,
          hasCustomPassword: false,
        }));

  const normalizedInput = username.trim().toLowerCase().replace(/\s+/g, '');

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Left Institutional Panel */}
      <aside className="lg:w-[44%] bg-slate-950 architectural-grid text-slate-100 p-8 sm:p-12 lg:p-16 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-800">
        <div className="space-y-12">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-blue-600 flex items-center justify-center text-white shrink-0 shadow-sm">
              <Archive className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <span className="text-xl font-bold tracking-tight text-white block leading-none">
                ArsipHub
              </span>
              <span className="text-xs text-slate-400 mt-1 block">
                Sistem Arsip & Persuratan Digital
              </span>
            </div>
          </div>

          <div className="max-w-md space-y-4">
            <p className="text-xs font-semibold tracking-wide text-blue-400">
              Portal Manajemen Naskah Dinas
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight [text-wrap:balance]">
              Kelola surat masuk, disposisi, dan retensi arsip dalam satu ruang kerja tertata.
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              Seluruh registrasi surat, instruksi disposisi pimpinan, hingga jadwal penyusutan tersimpan terpusat di cloud dan terhubung langsung dengan Google Sheets.
            </p>
          </div>
        </div>

        <div className="mt-14 pt-8 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-6 text-sm">
          <div className="space-y-1.5">
            <FileCheck2 className="w-4 h-4 text-blue-400 shrink-0" />
            <p className="font-semibold text-white text-xs sm:text-sm">Pratinjau PDF</p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Lampiran surat dan naskah PDF resmi tampil langsung di browser.
            </p>
          </div>
          <div className="space-y-1.5">
            <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
            <p className="font-semibold text-white text-xs sm:text-sm">Google Sheets</p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Ekspor dan sinkronkan agenda surat langsung ke spreadsheet.
            </p>
          </div>
          <div className="space-y-1.5">
            <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
            <p className="font-semibold text-white text-xs sm:text-sm">Peran & Cloud</p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Akses terpisah per peran dengan verifikasi kata sandi.
            </p>
          </div>
        </div>
      </aside>

      {/* Right Login Panel */}
      <main className="flex-1 flex items-center justify-center p-6 sm:p-12 lg:p-16">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6 shadow-[0_2px_10px_rgba(15,23,42,0.04)]">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="space-y-1">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                Masuk ke Workspace Peran
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                Pilih peran akses dan masukkan kata sandi untuk mulai bekerja.
              </p>
            </div>
            {!googleUserLabel && (
              <button
                type="button"
                onClick={handleQuickGoogleConnect}
                disabled={googleConnecting || loading}
                className="gsi-material-button shrink-0"
              >
                <div className="gsi-material-button-content-wrapper">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    className="gsi-material-button-icon"
                    aria-hidden="true"
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                  <span>
                    {googleConnecting ? 'Menghubungkan...' : 'Sign in with Google'}
                  </span>
                </div>
              </button>
            )}
          </div>

          {googleUserLabel && (
            <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="truncate">
                  Google terhubung:{' '}
                  <strong className="font-semibold">{googleUserLabel}</strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => signOutFirebase()}
                className="text-emerald-800 hover:text-emerald-950 font-semibold underline shrink-0 whitespace-nowrap"
              >
                Ganti Google
              </button>
            </div>
          )}

          {/* Role Quick Selector Grid */}
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-slate-700">
              01. Pilih Peran Akses
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {roleList.map((item) => {
                const selected = normalizedInput === item.username;
                return (
                  <button
                    key={item.username}
                    type="button"
                    onClick={() => {
                      setUsername(item.username);
                      saveSelectedRoleUsername(item.username);
                      setErrorMsg('');
                    }}
                    className={`text-left p-3.5 rounded-lg border transition-colors flex flex-col justify-between space-y-2 ${
                      selected
                        ? 'border-blue-600 bg-blue-50/70 text-slate-900 ring-1 ring-blue-600/20'
                        : 'border-slate-200 bg-slate-50/50 text-slate-700 hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 w-full">
                      <div className="flex items-center gap-2 min-w-0">
                        {renderRoleIcon(item.role, selected)}
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {item.roleLabel}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 shrink-0">
                        {item.username}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      {ROLE_DESCRIPTIONS[item.role] || item.unit}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <form
            onSubmit={handleSubmit}
            autoComplete="off"
            className="space-y-4 pt-2 border-t border-slate-100"
          >
            <p className="text-xs font-semibold text-slate-700">
              02. Verifikasi Akun & Kata Sandi
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="login-username"
                  className="block text-xs font-medium text-slate-700"
                >
                  Nama Akun
                </label>
                <div className="relative">
                  <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="off"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Contoh: sekretaris1"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-slate-700"
                >
                  Kata Sandi
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan kata sandi"
                    className="w-full pl-9 pr-9 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Sembunyikan sandi' : 'Lihat sandi'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 leading-relaxed space-y-2.5"
              >
                <p>{errorMsg}</p>
                {needsAuthorizedDomain && (
                  <a
                    href={FIREBASE_AUTH_SETTINGS_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center px-3 py-1.5 rounded-lg bg-red-700 text-white font-semibold hover:bg-red-800 whitespace-nowrap"
                  >
                    Tambahkan Domain di Firebase Settings
                  </a>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-5 bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap"
            >
              <span>
                {loading
                  ? 'Memverifikasi Sandi & Google...'
                  : googleUserLabel
                    ? 'Masuk ke Workspace'
                    : 'Masuk dengan Sandi & Google'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </div>
      </main>
    </div>
  );
};
