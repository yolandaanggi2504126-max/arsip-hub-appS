import React, {useEffect, useState} from 'react';
import {KeyRound, X} from 'lucide-react';
import {auth} from '../firebase';
import {
  fetchRoleAccountsFromFirestore,
  saveRoleAccountToFirestore,
} from '../services/firestoreSync';
import {
  ensureDefaultRoleCredentials,
  fetchApiJsonSafe,
  generateSaltHex,
  getStandaloneRoleSummaries,
  hashWithSalt,
  isStandaloneToken,
  persistRoleCredentialLocally,
  verifyRolePassword,
  type StandaloneCredentialRecord,
} from '../services/standaloneAuth';
import type {AuthUser, RoleAccountSummary} from '../types';

interface PasswordManagerModalProps {
  open: boolean;
  currentUser: AuthUser;
  token: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export const PasswordManagerModal: React.FC<PasswordManagerModalProps> = ({
  open,
  currentUser,
  token,
  onClose,
  onSuccess,
}) => {
  const [roles, setRoles] = useState<RoleAccountSummary[]>([]);
  const [targetUsername, setTargetUsername] = useState(currentUser.username);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const canManageAll =
    currentUser.role === 'arsiparis' || currentUser.role === 'sekretaris';

  useEffect(() => {
    if (!open) return;
    setTargetUsername(currentUser.username);
    setCurrentPassword('');
    setNewPassword('');
    setErrorMsg('');

    let active = true;
    const loadRoles = async () => {
      if (!isStandaloneToken(token)) {
        const apiRes = await fetchApiJsonSafe('/api/auth/roles');
        if (active && apiRes.available && Array.isArray(apiRes.data.roles)) {
          setRoles(apiRes.data.roles as RoleAccountSummary[]);
          return;
        }
      }
      const cloudDocs = auth.currentUser
        ? await fetchRoleAccountsFromFirestore()
        : [];
      const summaries = await getStandaloneRoleSummaries(
        cloudDocs.map((d) => ({
          id: `usr-${d.role}`,
          username: d.username,
          displayName: d.displayName,
          role: d.role,
          roleLabel: d.roleLabel,
          unit: d.unit,
          passwordSalt: d.passwordSalt,
          passwordHash: d.passwordHash,
          hasCustomPassword: d.hasCustomPassword,
        })),
      );
      if (active) setRoles(summaries);
    };

    loadRoles();
    return () => {
      active = false;
    };
  }, [open, currentUser.username, token]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');

    try {
      if (!isStandaloneToken(token)) {
        const apiRes = await fetchApiJsonSafe('/api/auth/change-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            targetUsername,
            currentPassword,
            newPassword,
          }),
        });
        if (apiRes.available) {
          if (!apiRes.ok) {
            setErrorMsg(
              String(apiRes.data.error || 'Gagal memperbarui kata sandi.'),
            );
            setSaving(false);
            return;
          }
          onSuccess(
            String(apiRes.data.message || 'Kata sandi berhasil diperbarui.'),
          );
          onClose();
          return;
        }
      }

      if (newPassword.trim().length < 3) {
        setErrorMsg('Kata sandi baru minimal 3 karakter.');
        setSaving(false);
        return;
      }

      const localMap = await ensureDefaultRoleCredentials();
      if (auth.currentUser) {
        const cloudDocs = await fetchRoleAccountsFromFirestore();
        for (const d of cloudDocs) {
          if (localMap[d.username] && d.hasCustomPassword) {
            localMap[d.username] = {
              ...localMap[d.username],
              passwordSalt: d.passwordSalt,
              passwordHash: d.passwordHash,
              hasCustomPassword: d.hasCustomPassword,
            };
          }
        }
      }

      const actorCred = localMap[currentUser.username];
      const targetCred = localMap[targetUsername];
      if (!actorCred || !targetCred) {
        setErrorMsg('Akun target tidak ditemukan.');
        setSaving(false);
        return;
      }

      const isActorValid = await verifyRolePassword(actorCred, currentPassword);
      if (!isActorValid) {
        setErrorMsg('Kata sandi Anda saat ini tidak sesuai.');
        setSaving(false);
        return;
      }

      const newSalt = generateSaltHex(16);
      const newHash = await hashWithSalt(newPassword, newSalt);
      const updatedRecord: StandaloneCredentialRecord = {
        ...targetCred,
        passwordSalt: newSalt,
        passwordHash: newHash,
        hasCustomPassword: true,
      };
      persistRoleCredentialLocally(updatedRecord);
      if (auth.currentUser) {
        await saveRoleAccountToFirestore({
          username: updatedRecord.username,
          role: updatedRecord.role,
          roleLabel: updatedRecord.roleLabel,
          displayName: updatedRecord.displayName,
          unit: updatedRecord.unit,
          passwordSalt: updatedRecord.passwordSalt,
          passwordHash: updatedRecord.passwordHash,
          hasCustomPassword: true,
        });
      }

      onSuccess(`Kata sandi akun ${updatedRecord.username} berhasil diperbarui.`);
      onClose();
    } catch {
      setErrorMsg('Gagal memperbarui kata sandi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-6 py-5 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-4 h-4 text-blue-700 shrink-0" />
            <h3 className="text-base font-bold text-slate-900">
              Ubah & Bedakan Sandi Akun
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

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <p className="text-xs text-slate-600 leading-relaxed">
            {canManageAll
              ? 'Sebagai Sekretaris atau Arsiparis, Anda dapat membedakan kata sandi untuk masing-masing akun peran di bawah.'
              : 'Perbarui kata sandi untuk akun peran Anda agar berbeda dengan peran lainnya.'}
          </p>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Akun yang Diubah Sandinya
            </label>
            {canManageAll && roles.length > 0 ? (
              <select
                value={targetUsername}
                onChange={(e) => setTargetUsername(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                {roles.map((r) => (
                  <option key={r.username} value={r.username}>
                    {r.roleLabel} ({r.username})
                    {r.hasCustomPassword ? ' — Sandi Khusus' : ' — Sandi Bawaan'}
                  </option>
                ))}
              </select>
            ) : (
              <div className="px-3.5 py-2 text-sm font-mono bg-slate-100 border border-slate-200 rounded-lg text-slate-800">
                {currentUser.username} ({currentUser.roleLabel})
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Kata Sandi Akun Aktif Anda Saat Ini ({currentUser.username})
            </label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Masukkan sandi Anda saat ini"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Kata Sandi Baru untuk {targetUsername}
            </label>
            <input
              type="password"
              required
              minLength={3}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimal 3 karakter"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg"
            >
              {saving ? 'Menyimpan...' : 'Simpan Sandi Baru'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
