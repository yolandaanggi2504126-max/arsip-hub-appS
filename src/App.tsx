import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Archive,
  Bell,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Edit3,
  Eye,
  FileInput,
  FileOutput,
  FilePlus2,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {ActivityHistoryView} from './components/ActivityHistoryView';
import {ArsiparisRetentionView} from './components/ArsiparisRetentionView';
import {BuatSuratView} from './components/BuatSuratView';
import {ConfirmDeleteModal} from './components/ConfirmDeleteModal';
import {LetterDetailModal} from './components/LetterDetailModal';
import {LetterFormModal} from './components/LetterFormModal';
import {LoginScreen} from './components/LoginScreen';
import {PasswordManagerModal} from './components/PasswordManagerModal';
import {PengolahTaskModal} from './components/PengolahTaskModal';
import {PimpinanReviewModal} from './components/PimpinanReviewModal';
import {RoleDashboardView} from './components/RoleDashboardView';
import {SheetsTopBar} from './components/SheetsTopBar';
import {auth, onAuthStateChanged, signOutFirebase} from './firebase';
import {
  deleteLetterFromFirestore,
  markNotificationReadInFirestore,
  seedCloudIfEmpty,
  seedStandaloneCloudIfEmpty,
  subscribeActivitiesFromFirestore,
  subscribeLettersFromFirestore,
  subscribeNotificationsFromFirestore,
  syncRoleSessionToFirestore,
} from './services/firestoreSync';
import {
  buildStandaloneSeedLetters,
  generatePdfBufferForLetter,
} from './services/localPdf';
import {
  clearVerifiedRoleSession,
  deleteSessionAttachment,
  fetchApiJsonSafe,
  getExpressSession,
  getVerifiedRoleSession,
  hasLocal250DatasetFlag,
  isStandaloneToken,
  loadLocalFallbackLetters,
  markLocal250DatasetFlag,
  saveExpressSession,
  saveLocalFallbackLetters,
  setSessionAttachment,
} from './services/standaloneAuth';
import type {
  AppNotification,
  AuthUser,
  LetterActivityEntry,
  LetterKind,
  LetterRecord,
  ProcessStatus,
} from './types';
import {
  buildNotificationForWorkflowAction,
  canArsiparisManage,
  canPengolahHandle,
  canPimpinanReview,
  canSekretarisEditOrSubmit,
  checkWorkflowPermission,
  getAllowedNavViews,
  getStatusStyleMeta,
  isNavViewAllowed,
  normalizeCanonicalStatus,
  type NavView,
} from './utils/rbac';

const VIEW_LABELS: Record<NavView, string> = {
  dashboard: 'Dashboard Operasional',
  buat: 'Buat Surat Baru',
  pemeriksaan: 'Pemeriksaan & Disposisi Pimpinan',
  masuk: 'Daftar Surat Masuk',
  keluar: 'Daftar Surat Keluar',
  disposisi: 'Tugas Disposisi Pengolah',
  arsiparis: 'Pengelolaan Arsip & Retensi',
  riwayat: 'Riwayat Aktivitas Alur Surat',
};

const KLASIFIKASI_FILTER_OPTIONS = [
  {value: 'Semua', label: 'Semua Klasifikasi'},
  {value: 'UM.01', label: 'UM.01 — Tata Usaha & Umum'},
  {value: 'HM.01', label: 'HM.01 — Kehumasan'},
  {value: 'KU.02', label: 'KU.02 — Keuangan'},
  {value: 'KP.03', label: 'KP.03 — Kepegawaian'},
  {value: 'OT.01', label: 'OT.01 — Kearsipan'},
  {value: 'HK.01', label: 'HK.01 — Hukum & Peraturan'},
] as const;

const STATUS_FILTER_OPTIONS: Array<{value: 'Semua' | ProcessStatus; label: string}> =
  [
    {value: 'Semua', label: 'Semua Status'},
    {value: 'Draft', label: 'Draft'},
    {value: 'Menunggu Pemeriksaan Pimpinan', label: 'Menunggu Pemeriksaan Pimpinan'},
    {value: 'Perlu Revisi', label: 'Perlu Revisi'},
    {value: 'Disetujui Pimpinan', label: 'Disetujui Pimpinan'},
    {value: 'Menunggu Persetujuan Pengolah', label: 'Menunggu Persetujuan Pengolah'},
    {value: 'Sedang Diproses Pengolah', label: 'Sedang Diproses Pengolah'},
    {value: 'Selesai Diproses', label: 'Selesai Diproses'},
    {value: 'Menunggu Pengelolaan Arsip', label: 'Menunggu Pengelolaan Arsip'},
    {value: 'Dalam Pengelolaan Arsip', label: 'Dalam Pengelolaan Arsip'},
    {value: 'Dalam Masa Retensi', label: 'Dalam Masa Retensi'},
    {value: 'Jadwal Usulan Pemusnahan', label: 'Jadwal Usulan Pemusnahan'},
    {value: 'Selesai Diarsipkan', label: 'Selesai Diarsipkan'},
    {value: 'Menunggu Disposisi', label: 'Menunggu Disposisi (Arsip Awal)'},
  ];

type SortMode = 'terbaru' | 'tanggal_desc' | 'tanggal_asc' | 'nomor';

function formatNotifTime(iso: string): string {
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

export default function App() {
  const [token, setToken] = useState<string>('');
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [activeView, setActiveView] = useState<NavView>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [letters, setLetters] = useState<LetterRecord[]>([]);
  const [activities, setActivities] = useState<LetterActivityEntry[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [syncVersion, setSyncVersion] = useState<number>(0);
  const [loadingLetters, setLoadingLetters] = useState(false);

  // Table Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [jenisFilter, setJenisFilter] = useState<'Semua' | LetterKind>('Semua');
  const [processFilter, setProcessFilter] = useState<'Semua' | ProcessStatus>(
    'Semua',
  );
  const [klasifikasiFilter, setKlasifikasiFilter] = useState<string>('Semua');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<SortMode>('terbaru');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const PAGE_SIZE = 15;

  // Modals & Popovers
  const [detailLetter, setDetailLetter] = useState<LetterRecord | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formKind, setFormKind] = useState<LetterKind>('masuk');
  const [editingLetter, setEditingLetter] = useState<LetterRecord | null>(null);
  const [pimpinanTarget, setPimpinanTarget] = useState<{
    letter: LetterRecord;
    tab: 'approve' | 'dispose' | 'revise';
  } | null>(null);
  const [pengolahTarget, setPengolahTarget] = useState<LetterRecord | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<LetterRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement | null>(null);

  const [cloudReady, setCloudReady] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [sessionWarning, setSessionWarning] = useState(false);

  const [toast, setToast] = useState<{type: 'ok' | 'err'; text: string} | null>(
    null,
  );

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({type, text});
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Close notification dropdown on outside click
  useEffect(() => {
    if (!notifOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [notifOpen]);

  // Strict RBAC view guard
  useEffect(() => {
    if (!currentUser) return;
    if (!isNavViewAllowed(currentUser.role, activeView)) {
      setActiveView('dashboard');
    }
  }, [currentUser, activeView]);

  const loadStandaloneFallbackLetters = useCallback(() => {
    const existing = loadLocalFallbackLetters<LetterRecord>();
    const needs250Upgrade =
      !hasLocal250DatasetFlag() &&
      existing.length < 50 &&
      !existing.some((item) => item.id.startsWith('ltr-db-'));

    if (existing.length > 0 && !needs250Upgrade) {
      setLetters(existing);
      return existing;
    }

    const seeds = buildStandaloneSeedLetters();
    const existingIds = new Set(existing.map((item) => item.id));
    const merged = [
      ...existing,
      ...seeds.filter((item) => !existingIds.has(item.id)),
    ].sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );

    for (const s of seeds.slice(0, 8)) {
      setSessionAttachment(
        s.id,
        generatePdfBufferForLetter(s),
        'application/pdf',
      );
    }
    saveLocalFallbackLetters(merged);
    markLocal250DatasetFlag();
    setLetters(merged);
    return merged;
  }, []);

  const upsertLetterInState = useCallback((updated: LetterRecord) => {
    setLetters((prev) => {
      const exists = prev.some((item) => item.id === updated.id);
      const next = exists
        ? prev.map((item) => (item.id === updated.id ? updated : item))
        : [updated, ...prev];
      saveLocalFallbackLetters(next);
      return next;
    });
    setDetailLetter((prev) => (prev?.id === updated.id ? updated : prev));
  }, []);

  const upsertActivityAndNotificationInState = useCallback(
    (
      updated: LetterRecord,
      actor: AuthUser,
      activity?: LetterActivityEntry,
    ) => {
      if (activity) {
        setActivities((prev) =>
          prev.some((a) => a.id === activity.id) ? prev : [activity, ...prev],
        );
        const generatedNotif = buildNotificationForWorkflowAction({
          id: `ntf-local-${Date.now()}`,
          letter: updated,
          actor,
          actionType: activity.actionType,
          note: activity.note,
        });
        if (generatedNotif && generatedNotif.targetRole === actor.role) {
          setNotifications((prev) => [generatedNotif, ...prev]);
        }
      }
    },
    [],
  );

  const fetchActivitiesAndNotifications = useCallback(
    async (authToken: string) => {
      if (!authToken || isStandaloneToken(authToken)) return;
      try {
        const [actRes, ntfRes] = await Promise.all([
          fetchApiJsonSafe('/api/activities', {
            headers: {Authorization: `Bearer ${authToken}`},
          }),
          fetchApiJsonSafe('/api/notifications', {
            headers: {Authorization: `Bearer ${authToken}`},
          }),
        ]);
        if (actRes.available && actRes.ok && Array.isArray(actRes.data.activities)) {
          if (!cloudReady) {
            setActivities(actRes.data.activities as LetterActivityEntry[]);
          }
        }
        if (
          ntfRes.available &&
          ntfRes.ok &&
          Array.isArray(ntfRes.data.notifications)
        ) {
          if (!cloudReady) {
            setNotifications(ntfRes.data.notifications as AppNotification[]);
          }
        }
      } catch {
        // Non-fatal background fetch
      }
    },
    [cloudReady],
  );

  const fetchLetters = useCallback(
    async (authToken: string, silent = false) => {
      if (isStandaloneToken(authToken)) {
        if (!cloudReady) {
          return loadStandaloneFallbackLetters();
        }
        return [];
      }
      if (!silent) setLoadingLetters(true);
      try {
        const apiRes = await fetchApiJsonSafe('/api/letters', {
          headers: {Authorization: `Bearer ${authToken}`},
        });
        if (!apiRes.available) {
          if (!cloudReady) {
            return loadStandaloneFallbackLetters();
          }
          return [];
        }
        if (apiRes.status === 401) {
          setSessionWarning(true);
          return [];
        }
        setSessionWarning(false);
        if (Array.isArray(apiRes.data.letters)) {
          const serverList = apiRes.data.letters as LetterRecord[];
          if (!cloudReady) {
            setLetters(serverList);
          }
          if (typeof apiRes.data.version === 'number') {
            setSyncVersion(apiRes.data.version);
          }
          return serverList;
        }
      } catch {
        if (!silent && !cloudReady) {
          showToast('Gagal memuat daftar surat dari server.', 'err');
        }
      } finally {
        if (!silent) setLoadingLetters(false);
      }
      return [];
    },
    [showToast, cloudReady, loadStandaloneFallbackLetters],
  );

  const initCloudSync = useCallback(
    async (authToken: string, user: AuthUser) => {
      if (auth.currentUser) {
        await syncRoleSessionToFirestore(user).catch(() => {});
        if (isStandaloneToken(authToken)) {
          await seedStandaloneCloudIfEmpty(buildStandaloneSeedLetters(), user);
        } else {
          const serverLetters = await fetchLetters(authToken, true);
          if (serverLetters.length > 0) {
            await seedCloudIfEmpty(serverLetters, authToken, user);
          }
        }
        setCloudReady(true);
      } else {
        setCloudReady(false);
        if (isStandaloneToken(authToken)) {
          loadStandaloneFallbackLetters();
        }
      }
    },
    [fetchLetters, loadStandaloneFallbackLetters],
  );

  const handleLoginSuccess = useCallback(
    (newToken: string, user: AuthUser) => {
      setSessionWarning(false);
      setToken(newToken);
      setCurrentUser(user);
      setActiveView('dashboard');
      if (!isStandaloneToken(newToken)) {
        saveExpressSession(newToken, user);
      }
      fetchLetters(newToken);
      fetchActivitiesAndNotifications(newToken);
      initCloudSync(newToken, user);
    },
    [fetchLetters, fetchActivitiesAndNotifications, initCloudSync],
  );

  // Resilient session restoration on boot (prevents unexpected auto-logouts)
  useEffect(() => {
    let active = true;

    const restoreSession = async () => {
      try {
        if (typeof auth.authStateReady === 'function') {
          await auth.authStateReady();
        }
      } catch {
        // Proceed gracefully if authStateReady is unavailable
      }

      if (!active) return;

      const expressSaved = getExpressSession();
      if (expressSaved) {
        const meRes = await fetchApiJsonSafe('/api/auth/me', {
          headers: {Authorization: `Bearer ${expressSaved.token}`},
        });
        if (!active) return;

        if (meRes.available && meRes.ok && meRes.data.user) {
          const verifiedUser = meRes.data.user as AuthUser;
          saveExpressSession(expressSaved.token, verifiedUser);
          setToken(expressSaved.token);
          setCurrentUser(verifiedUser);
          setActiveView('dashboard');
          fetchLetters(expressSaved.token);
          fetchActivitiesAndNotifications(expressSaved.token);
          initCloudSync(expressSaved.token, verifiedUser);
          setAuthChecking(false);
          return;
        }

        if (!meRes.available) {
          // Server not reachable (static mode) — keep user signed in locally instead of kicking out
          setToken(expressSaved.token);
          setCurrentUser(expressSaved.user);
          setActiveView('dashboard');
          loadStandaloneFallbackLetters();
          initCloudSync(expressSaved.token, expressSaved.user);
          setAuthChecking(false);
          return;
        }

        // Token genuinely rejected (401)
        if (meRes.status === 401) {
          clearVerifiedRoleSession();
        }
      }

      const fbUser = auth.currentUser;
      if (fbUser && !fbUser.isAnonymous && fbUser.emailVerified) {
        const verifiedProfile = getVerifiedRoleSession(
          fbUser.displayName || fbUser.email || undefined,
        );
        if (verifiedProfile) {
          const nextToken = `google-${fbUser.uid}`;
          setToken(nextToken);
          setCurrentUser(verifiedProfile);
          setActiveView('dashboard');
          initCloudSync(nextToken, verifiedProfile);
          setAuthChecking(false);
          return;
        }
      }

      setAuthChecking(false);
    };

    restoreSession();

    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      if (!active) return;
      if (fbUser && !fbUser.isAnonymous && fbUser.emailVerified) {
        const verifiedProfile = getVerifiedRoleSession(
          fbUser.displayName || fbUser.email || undefined,
        );
        if (verifiedProfile) {
          setToken((prev) => {
            if (prev) return prev;
            const nextToken = `google-${fbUser.uid}`;
            setCurrentUser(verifiedProfile);
            setActiveView('dashboard');
            initCloudSync(nextToken, verifiedProfile);
            return nextToken;
          });
        }
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [
    fetchLetters,
    fetchActivitiesAndNotifications,
    initCloudSync,
    loadStandaloneFallbackLetters,
  ]);

  // Real-time Firestore subscriptions (letters, activities, role notifications)
  useEffect(() => {
    if (!token || !cloudReady || !currentUser) return;
    const unsubLetters = subscribeLettersFromFirestore(
      (cloudLetters) => {
        setLetters(cloudLetters);
        saveLocalFallbackLetters(cloudLetters);
        setLoadingLetters(false);
      },
      () => {
        // Keep local/server cache active on transient error
      },
    );
    const unsubActivities = subscribeActivitiesFromFirestore(
      (cloudActivities) => {
        setActivities(cloudActivities);
      },
    );
    const unsubNotifs = subscribeNotificationsFromFirestore(
      currentUser.role,
      (cloudNotifs) => {
        setNotifications(cloudNotifs);
      },
    );
    return () => {
      unsubLetters();
      unsubActivities();
      unsubNotifs();
    };
  }, [token, cloudReady, currentUser]);

  // Real-time polling for Express mode
  useEffect(() => {
    if (!token || cloudReady || isStandaloneToken(token)) return;
    const interval = window.setInterval(async () => {
      try {
        const apiRes = await fetchApiJsonSafe('/api/sync-version', {
          headers: {Authorization: `Bearer ${token}`},
        });
        if (!apiRes.available) return;
        if (apiRes.status === 401) {
          setSessionWarning(true);
          return;
        }
        setSessionWarning(false);
        if (
          typeof apiRes.data.version === 'number' &&
          apiRes.data.version !== syncVersion
        ) {
          fetchLetters(token, true);
          fetchActivitiesAndNotifications(token);
        }
      } catch {
        // Silent retry
      }
    }, 3000);

    return () => window.clearInterval(interval);
  }, [
    token,
    cloudReady,
    syncVersion,
    fetchLetters,
    fetchActivitiesAndNotifications,
  ]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !token || !currentUser) return;

    const perm = checkWorkflowPermission(
      currentUser.role,
      'delete_draft',
      deleteTarget,
    );
    if (!perm.allowed) {
      showToast(
        perm.reason ||
          'Hanya Sekretaris yang dapat menghapus surat berstatus Draft atau Perlu Revisi.',
        'err',
      );
      setDeleteTarget(null);
      return;
    }

    setDeleting(true);
    try {
      if (!isStandaloneToken(token)) {
        const apiRes = await fetchApiJsonSafe(
          `/api/letters/${encodeURIComponent(deleteTarget.id)}`,
          {
            method: 'DELETE',
            headers: {Authorization: `Bearer ${token}`},
          },
        );
        if (apiRes.available && !apiRes.ok) {
          showToast(
            String(apiRes.data.error || 'Gagal menghapus surat dari server.'),
            'err',
          );
          setDeleting(false);
          return;
        }
      }

      if (cloudReady && auth.currentUser) {
        await deleteLetterFromFirestore(deleteTarget.id, currentUser);
      }
      deleteSessionAttachment(deleteTarget.id);
      setLetters((prev) => {
        const next = prev.filter((item) => item.id !== deleteTarget.id);
        saveLocalFallbackLetters(next);
        return next;
      });
      if (detailLetter?.id === deleteTarget.id) {
        setDetailLetter(null);
      }
      showToast(`Draft surat ${deleteTarget.nomorSurat} berhasil dihapus permanen.`);
      setDeleteTarget(null);
      if (!isStandaloneToken(token)) {
        fetchLetters(token, true);
        fetchActivitiesAndNotifications(token);
      }
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Terjadi kesalahan saat menghapus surat.',
        'err',
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleLogout = async () => {
    clearVerifiedRoleSession();
    await signOutFirebase();
    setToken('');
    setCurrentUser(null);
    setLetters([]);
    setActivities([]);
    setNotifications([]);
    setDetailLetter(null);
    setCloudReady(false);
    setSessionWarning(false);
  };

  const handleMarkNotificationRead = async (notif: AppNotification) => {
    if (!currentUser) return;
    setNotifications((prev) =>
      prev.map((n) =>
        n.id === notif.id && !n.readByRoles.includes(currentUser.role)
          ? {...n, readByRoles: [...n.readByRoles, currentUser.role]}
          : n,
      ),
    );
    if (cloudReady && auth.currentUser) {
      await markNotificationReadInFirestore(notif.id, currentUser.role).catch(
        () => {},
      );
    }
    if (!isStandaloneToken(token)) {
      fetchApiJsonSafe(`/api/notifications/${encodeURIComponent(notif.id)}/read`, {
        method: 'POST',
        headers: {Authorization: `Bearer ${token}`},
      });
    }
    const target = letters.find((l) => l.id === notif.letterId);
    if (target) {
      setDetailLetter(target);
      setNotifOpen(false);
    }
  };

  const filteredLetters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = letters.filter((item) => {
      if (activeView === 'masuk' && item.jenis !== 'masuk') return false;
      if (activeView === 'keluar' && item.jenis !== 'keluar') return false;
      if (
        (activeView === 'pemeriksaan' || activeView === 'disposisi') &&
        jenisFilter !== 'Semua' &&
        item.jenis !== jenisFilter
      ) {
        return false;
      }
      if (activeView === 'pemeriksaan' && !canPimpinanReview(item)) {
        // Show letters in Pimpinan queue unless user explicitly picks another status filter
        if (processFilter === 'Semua') {
          const canonical = normalizeCanonicalStatus(item.statusProses);
          if (
            canonical !== 'Menunggu Pemeriksaan Pimpinan' &&
            canonical !== 'Disetujui Pimpinan' &&
            canonical !== 'Menunggu Disposisi' &&
            canonical !== 'Menunggu Persetujuan Pengolah' &&
            canonical !== 'Sedang Diproses Pengolah'
          ) {
            return false;
          }
        }
      }
      if (activeView === 'disposisi' && processFilter === 'Semua') {
        if (!canPengolahHandle(item)) return false;
      }
      if (processFilter !== 'Semua' && item.statusProses !== processFilter) {
        return false;
      }
      if (
        klasifikasiFilter !== 'Semua' &&
        !item.klasifikasi.startsWith(klasifikasiFilter)
      ) {
        return false;
      }
      if (dateFrom && item.tanggalSurat < dateFrom) return false;
      if (dateTo && item.tanggalSurat > dateTo) return false;
      if (!q) return true;
      return (
        item.nomorSurat.toLowerCase().includes(q) ||
        item.perihal.toLowerCase().includes(q) ||
        item.asalTujuan.toLowerCase().includes(q) ||
        item.klasifikasi.toLowerCase().includes(q) ||
        (item.tujuanDisposisi || '').toLowerCase().includes(q)
      );
    });

    if (sortBy === 'tanggal_desc') {
      return [...matched].sort((a, b) =>
        b.tanggalSurat.localeCompare(a.tanggalSurat),
      );
    }
    if (sortBy === 'tanggal_asc') {
      return [...matched].sort((a, b) =>
        a.tanggalSurat.localeCompare(b.tanggalSurat),
      );
    }
    if (sortBy === 'nomor') {
      return [...matched].sort((a, b) =>
        a.nomorSurat.localeCompare(b.nomorSurat),
      );
    }
    return matched;
  }, [
    letters,
    activeView,
    jenisFilter,
    processFilter,
    klasifikasiFilter,
    dateFrom,
    dateTo,
    sortBy,
    searchQuery,
  ]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    activeView,
    jenisFilter,
    processFilter,
    klasifikasiFilter,
    dateFrom,
    dateTo,
    sortBy,
    searchQuery,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredLetters.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedLetters = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredLetters.slice(start, start + PAGE_SIZE);
  }, [filteredLetters, safePage]);

  const navBadges = useMemo(() => {
    const currentYear = new Date().getFullYear();
    return {
      masuk: letters.filter((l) => l.jenis === 'masuk').length,
      keluar: letters.filter((l) => l.jenis === 'keluar').length,
      pemeriksaan: letters.filter((l) => canPimpinanReview(l)).length,
      disposisi: letters.filter((l) => canPengolahHandle(l)).length,
      arsiparis: letters.filter(
        (l) =>
          normalizeCanonicalStatus(l.statusProses) ===
            'Menunggu Pengelolaan Arsip' ||
          normalizeCanonicalStatus(l.statusProses) === 'Selesai Diproses' ||
          l.statusArsip === 'Siap Dimusnahkan' ||
          (l.statusArsip !== 'Dimusnahkan' &&
            l.nasibAkhir === 'Musnah' &&
            l.tahunMusnah <= currentYear),
      ).length,
      riwayat: activities.length,
    };
  }, [letters, activities.length]);

  const unreadCount = useMemo(() => {
    if (!currentUser) return 0;
    return notifications.filter(
      (n) => !n.readByRoles.includes(currentUser.role),
    ).length;
  }, [notifications, currentUser]);

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-500">
          Memverifikasi sesi & hak akses ArsipHub...
        </p>
      </div>
    );
  }

  if (!token || !currentUser) {
    return <LoginScreen onLoginSuccess={handleLoginSuccess} />;
  }

  const allowedNavs = getAllowedNavViews(currentUser.role);

  const navConfig: Record<
    NavView,
    {label: string; icon: React.ReactNode; badge?: number}
  > = {
    dashboard: {
      label: 'Dashboard',
      icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
    },
    buat: {
      label: 'Buat Surat',
      icon: <FilePlus2 className="w-4 h-4 shrink-0" />,
    },
    pemeriksaan: {
      label: 'Pemeriksaan & Disposisi',
      icon: <ShieldCheck className="w-4 h-4 shrink-0" />,
      badge: navBadges.pemeriksaan,
    },
    masuk: {
      label: 'Surat Masuk',
      icon: <FileInput className="w-4 h-4 shrink-0" />,
      badge: navBadges.masuk,
    },
    keluar: {
      label: 'Surat Keluar',
      icon: <FileOutput className="w-4 h-4 shrink-0" />,
      badge: navBadges.keluar,
    },
    disposisi: {
      label: 'Tugas Disposisi',
      icon: <ClipboardCheck className="w-4 h-4 shrink-0" />,
      badge: navBadges.disposisi,
    },
    arsiparis: {
      label: 'Pengelolaan Arsip & Retensi',
      icon: <Archive className="w-4 h-4 shrink-0" />,
      badge: navBadges.arsiparis,
    },
    riwayat: {
      label: 'Riwayat Aktivitas',
      icon: <History className="w-4 h-4 shrink-0" />,
      badge: navBadges.riwayat,
    },
  };

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    jenisFilter !== 'Semua' ||
    processFilter !== 'Semua' ||
    klasifikasiFilter !== 'Semua' ||
    dateFrom !== '' ||
    dateTo !== '' ||
    sortBy !== 'terbaru';

  const resetTableFilters = () => {
    setSearchQuery('');
    setJenisFilter('Semua');
    setProcessFilter('Semua');
    setKlasifikasiFilter('Semua');
    setDateFrom('');
    setDateTo('');
    setSortBy('terbaru');
  };

  const renderLetterTable = (rows: LetterRecord[], totalCount: number) => (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-slate-700 font-semibold">
          <span>{VIEW_LABELS[activeView]}</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span className="font-mono tabular-nums font-normal text-slate-500">
            {totalCount} dokumen
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(activeView === 'pemeriksaan' || activeView === 'disposisi') && (
            <select
              aria-label="Filter jenis surat"
              value={jenisFilter}
              onChange={(e) =>
                setJenisFilter(e.target.value as 'Semua' | LetterKind)
              }
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
            >
              <option value="Semua">Semua Jenis</option>
              <option value="masuk">Surat Masuk</option>
              <option value="keluar">Surat Keluar</option>
            </select>
          )}

          <select
            aria-label="Filter status proses"
            value={processFilter}
            onChange={(e) =>
              setProcessFilter(e.target.value as 'Semua' | ProcessStatus)
            }
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700 max-w-[220px]"
          >
            {STATUS_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter kode klasifikasi"
            value={klasifikasiFilter}
            onChange={(e) => setKlasifikasiFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
          >
            {KLASIFIKASI_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5">
            <input
              type="date"
              aria-label="Tanggal mulai"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-2 py-1 text-xs bg-white border border-slate-300 rounded-md text-slate-700 font-mono"
            />
            <span className="text-slate-400">–</span>
            <input
              type="date"
              aria-label="Tanggal akhir"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-2 py-1 text-xs bg-white border border-slate-300 rounded-md text-slate-700 font-mono"
            />
          </div>

          <select
            aria-label="Urutkan surat"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortMode)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
          >
            <option value="terbaru">Urutan: Pembaruan Terbaru</option>
            <option value="tanggal_desc">Urutan: Tanggal Terbaru</option>
            <option value="tanggal_asc">Urutan: Tanggal Terlama</option>
            <option value="nomor">Urutan: Nomor Surat (A–Z)</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetTableFilters}
              className="px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:text-blue-900 underline whitespace-nowrap"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="py-3 px-4 whitespace-nowrap w-12">No</th>
              <th className="py-3 px-4 whitespace-nowrap">Nomor & Tanggal</th>
              <th className="py-3 px-4 whitespace-nowrap">Perihal & Jenis</th>
              <th className="py-3 px-4 whitespace-nowrap">
                Pengirim / Penerima
              </th>
              <th className="py-3 px-4 whitespace-nowrap">Status & Unit</th>
              <th className="py-3 px-4 text-right whitespace-nowrap">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {loadingLetters ? (
              Array.from({length: 5}).map((_, i) => (
                <tr key={`skel-${i}`}>
                  <td colSpan={6} className="py-4 px-4">
                    <div className="h-4 bg-slate-100 rounded w-3/4 animate-pulse" />
                  </td>
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-14 px-5 text-center space-y-3">
                  <p className="text-sm font-medium text-slate-700">
                    Belum ada surat yang sesuai dengan filter atau antrean role
                    Anda.
                  </p>
                  <div className="flex items-center justify-center gap-2.5">
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={resetTableFilters}
                        className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                      >
                        Reset Filter
                      </button>
                    )}
                    {currentUser.role === 'sekretaris' && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingLetter(null);
                          setFormKind(
                            activeView === 'keluar' ? 'keluar' : 'masuk',
                          );
                          setFormOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Buat Surat Baru</span>
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              rows.map((item, idx) => {
                const rowNum = (safePage - 1) * PAGE_SIZE + idx + 1;
                const statusMeta = getStatusStyleMeta(item.statusProses);
                const allowSekEdit =
                  currentUser.role === 'sekretaris' &&
                  canSekretarisEditOrSubmit(item);
                const allowPimp =
                  currentUser.role === 'pimpinan' && canPimpinanReview(item);
                const allowPeng =
                  currentUser.role === 'pengolah' && canPengolahHandle(item);
                const allowArsip =
                  currentUser.role === 'arsiparis' && canArsiparisManage(item);

                return (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-50/80 transition-colors"
                  >
                    <td className="py-3.5 px-4 align-top font-mono tabular-nums text-slate-500">
                      {rowNum}
                    </td>

                    <td className="py-3.5 px-4 align-top whitespace-nowrap space-y-1">
                      <div className="font-mono font-semibold text-slate-900">
                        {item.nomorSurat}
                      </div>
                      <div className="font-mono tabular-nums text-[11px] text-slate-500">
                        Surat: {item.tanggalSurat}
                      </div>
                      {item.signature && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700">
                          <ShieldCheck className="w-3 h-3" />
                          <span>TTD Digital</span>
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 px-4 align-top max-w-sm space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-700">
                          {item.jenis === 'masuk'
                            ? 'Surat Masuk'
                            : 'Surat Keluar'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.sifat}</span>
                        {item.hasFile && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-blue-700 font-medium">
                              Lampiran
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                        {item.perihal}
                      </p>
                      {item.revisionNote &&
                        normalizeCanonicalStatus(item.statusProses) ===
                          'Perlu Revisi' && (
                          <p className="text-[11px] text-red-700 line-clamp-1">
                            Revisi: {item.revisionNote}
                          </p>
                        )}
                    </td>

                    <td className="py-3.5 px-4 align-top text-slate-700 max-w-[230px] space-y-1">
                      <p className="font-medium text-slate-800 leading-snug">
                        {item.asalTujuan}
                      </p>
                      <p className="text-[11px] text-slate-500 leading-snug">
                        {item.klasifikasi}
                      </p>
                    </td>

                    <td className="py-3.5 px-4 align-top whitespace-nowrap space-y-1.5">
                      <span
                        className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold ${statusMeta.bgClass} ${statusMeta.textClass} ${statusMeta.borderClass}`}
                      >
                        {statusMeta.label}
                      </span>
                      <p className="text-[11px] text-slate-500">
                        Unit: {item.tujuanDisposisi || 'Sekretariat'}
                      </p>
                    </td>

                    <td className="py-3.5 px-4 align-top whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailLetter(item)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Detail</span>
                        </button>

                        {allowSekEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingLetter(item);
                                setFormKind(item.jenis);
                                setFormOpen(true);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Edit / Ajukan</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(item)}
                              className="p-1.5 text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100"
                              aria-label={`Hapus draft ${item.nomorSurat}`}
                              title="Hapus Draft"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}

                        {allowPimp && (
                          <button
                            type="button"
                            onClick={() =>
                              setPimpinanTarget({letter: item, tab: 'dispose'})
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                          >
                            <ClipboardCheck className="w-3.5 h-3.5" />
                            <span>Periksa / Disposisi</span>
                          </button>
                        )}

                        {allowPeng && (
                          <button
                            type="button"
                            onClick={() => setPengolahTarget(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Proses Disposisi</span>
                          </button>
                        )}

                        {allowArsip && (
                          <button
                            type="button"
                            onClick={() => setActiveView('arsiparis')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            <span>Kelola Arsip</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {totalCount > 0 && (
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <span className="font-mono tabular-nums">
            Menampilkan {(safePage - 1) * PAGE_SIZE + 1}–
            {Math.min(safePage * PAGE_SIZE, totalCount)} dari {totalCount} surat
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Sebelumnya</span>
            </button>
            <span className="font-mono tabular-nums px-2 text-slate-700">
              Hal {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() =>
                setCurrentPage((p) => Math.min(totalPages, p + 1))
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
            >
              <span>Berikutnya</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Collapsible RBAC Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 bg-slate-950 text-slate-100 flex flex-col justify-between border-r border-slate-800 transition-all duration-200 lg:static lg:translate-x-0 shrink-0 ${
          sidebarCollapsed ? 'lg:w-20' : 'w-68'
        } ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div>
          <div
            className={`flex items-center justify-between py-5 border-b border-slate-800 ${
              sidebarCollapsed ? 'px-4 justify-center' : 'px-6'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white shrink-0 shadow-sm">
                <Archive className="w-4 h-4" />
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <span className="text-base font-bold tracking-tight text-white block leading-none">
                    ArsipHub
                  </span>
                  <span className="text-[11px] text-slate-400 mt-1 block">
                    RBAC · Persuratan & Arsip
                  </span>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="p-1.5 text-slate-400 hover:text-white lg:hidden"
              aria-label="Tutup menu"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-3 space-y-1.5">
            {!sidebarCollapsed && (
              <p className="px-3 pt-1 pb-1.5 text-[11px] font-medium text-slate-400">
                Menu {currentUser.roleLabel}
              </p>
            )}
            {allowedNavs.map((navId) => {
              const cfg = navConfig[navId];
              const active = activeView === navId;
              return (
                <button
                  key={navId}
                  type="button"
                  title={cfg.label}
                  onClick={() => {
                    setActiveView(navId);
                    setProcessFilter('Semua');
                    setJenisFilter('Semua');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center ${
                    sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3.5'
                  } gap-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                    active
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    {cfg.icon}
                    {!sidebarCollapsed && (
                      <span className="truncate">{cfg.label}</span>
                    )}
                  </span>
                  {!sidebarCollapsed && typeof cfg.badge === 'number' && (
                    <span
                      className={`font-mono tabular-nums text-xs shrink-0 ${
                        active ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      {cfg.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Account Footer */}
        <div className="p-4 border-t border-slate-800 space-y-3">
          {!sidebarCollapsed && (
            <div className="text-xs space-y-1 px-1">
              <p className="font-semibold text-white truncate">
                {currentUser.displayName}
              </p>
              <p className="text-slate-400 truncate">
                <span className="font-mono text-slate-300">
                  {currentUser.username}
                </span>{' '}
                · {currentUser.roleLabel}
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                {currentUser.unit}
              </p>
            </div>
          )}

          <div
            className={`grid gap-2 ${
              sidebarCollapsed ? 'grid-cols-1' : 'grid-cols-2'
            }`}
          >
            <button
              type="button"
              onClick={() => setPasswordModalOpen(true)}
              title="Ubah Sandi"
              className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              {!sidebarCollapsed && <span>Ubah Sandi</span>}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              title="Keluar"
              className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-red-900/70 rounded-lg transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              {!sidebarCollapsed && <span>Keluar</span>}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-5 sm:px-8 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="p-2 -ml-2 text-slate-600 hover:text-slate-900 lg:hidden"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="hidden lg:inline-flex p-2 -ml-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              aria-label={
                sidebarCollapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'
              }
              title={sidebarCollapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>

            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>ArsipHub</span>
                <span aria-hidden="true">/</span>
                <span className="truncate font-medium text-slate-700">
                  {currentUser.roleLabel}
                </span>
              </div>
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 truncate">
                {VIEW_LABELS[activeView]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Real-time Notification Bell */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                className="relative inline-flex items-center justify-center p-2 text-slate-600 hover:text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                aria-label="Notifikasi peran"
                title="Notifikasi masuk untuk role Anda"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="ml-1 font-mono tabular-nums text-[11px] font-bold text-blue-700">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-xl z-40 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">
                      Notifikasi {currentUser.roleLabel}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">
                      {unreadCount} belum dibaca
                    </span>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        Belum ada notifikasi baru untuk peran Anda.
                      </div>
                    ) : (
                      notifications.slice(0, 12).map((ntf) => {
                        const isUnread = !ntf.readByRoles.includes(
                          currentUser.role,
                        );
                        return (
                          <button
                            key={ntf.id}
                            type="button"
                            onClick={() => handleMarkNotificationRead(ntf)}
                            className={`w-full text-left p-3.5 hover:bg-slate-50 transition-colors space-y-1 ${
                              isUnread ? 'bg-blue-50/50' : 'bg-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-slate-900 truncate">
                                {ntf.title}
                              </span>
                              <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                                {formatNotifTime(ntf.createdAt)}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 leading-relaxed">
                              {ntf.message}
                            </p>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                fetchLetters(token);
                fetchActivitiesAndNotifications(token);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              aria-label="Segarkan data"
              title="Sinkronkan data terbaru"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Segarkan</span>
            </button>

            {/* Primary Creation CTA: Strictly Sekretaris only */}
            {currentUser.role === 'sekretaris' && (
              <button
                type="button"
                onClick={() => {
                  setEditingLetter(null);
                  setFormKind(activeView === 'keluar' ? 'keluar' : 'masuk');
                  setFormOpen(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Buat Surat Baru</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-5 py-5 sm:px-8 sm:py-6 max-w-[1440px] w-full mx-auto space-y-6">
          <SheetsTopBar letters={letters} onNotify={showToast} />

          {sessionWarning && (
            <div className="px-5 py-3 rounded-lg border bg-amber-50 border-amber-200 text-amber-800 text-xs flex flex-wrap items-center justify-between gap-3">
              <span>
                Sesi token server memerlukan verifikasi ulang agar sinkronisasi
                server tetap berjalan. Data lokal Anda tetap aman.
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="px-3 py-1.5 font-semibold bg-amber-700 text-white rounded-md hover:bg-amber-800"
              >
                Masuk Ulang Sekarang
              </button>
            </div>
          )}

          {toast && (
            <div
              role="status"
              className={`px-5 py-3.5 rounded-lg border text-xs font-medium flex items-center justify-between gap-4 ${
                toast.type === 'err'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{toast.text}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-current opacity-70 hover:opacity-100"
                aria-label="Tutup notifikasi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Role-Specific Dashboard */}
          {activeView === 'dashboard' && (
            <RoleDashboardView
              currentUser={currentUser}
              letters={letters}
              activities={activities}
              onNavigate={(v) => setActiveView(v)}
              onOpenDetail={(item) => setDetailLetter(item)}
              onSekretarisEdit={(item) => {
                setEditingLetter(item);
                setFormKind(item.jenis);
                setFormOpen(true);
              }}
              onPimpinanAction={(item, tab) =>
                setPimpinanTarget({letter: item, tab})
              }
              onPengolahAction={(item) => setPengolahTarget(item)}
            />
          )}

          {/* Buat Surat View (Sekretaris only) */}
          {activeView === 'buat' && (
            <BuatSuratView
              token={token}
              currentUser={currentUser}
              onCreated={(created, msg, activity) => {
                upsertLetterInState(created);
                upsertActivityAndNotificationInState(
                  created,
                  currentUser,
                  activity,
                );
                showToast(msg);
                fetchLetters(token, true);
                fetchActivitiesAndNotifications(token);
                setActiveView(created.jenis === 'masuk' ? 'masuk' : 'keluar');
              }}
            />
          )}

          {/* Table Views: Masuk, Keluar, Pemeriksaan Pimpinan, Tugas Disposisi Pengolah */}
          {(activeView === 'masuk' ||
            activeView === 'keluar' ||
            activeView === 'pemeriksaan' ||
            activeView === 'disposisi') && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <Clock className="w-4 h-4 text-blue-700" />
                  <span>
                    {activeView === 'pemeriksaan'
                      ? 'Menampilkan surat yang perlu diperiksa, disetujui, ditandatangani, atau didisposisikan oleh Pimpinan.'
                      : activeView === 'disposisi'
                        ? 'Menampilkan disposisi yang ditujukan kepada Unit Pengolah untuk diterima dan ditindaklanjuti.'
                        : 'Gunakan pencarian dan filter untuk menelusuri arsip persuratan secara real-time.'}
                  </span>
                </div>

                <div className="relative w-full sm:w-80">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nomor surat, perihal, pengirim/tujuan..."
                    className="w-full pl-10 pr-4 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              {renderLetterTable(pagedLetters, filteredLetters.length)}
            </div>
          )}

          {/* Arsiparis View (Arsiparis only) */}
          {activeView === 'arsiparis' && (
            <ArsiparisRetentionView
              letters={letters}
              currentUser={currentUser}
              token={token}
              onPreview={(item) => setDetailLetter(item)}
              onUpdated={(updated, msg, activity) => {
                upsertLetterInState(updated);
                upsertActivityAndNotificationInState(
                  updated,
                  currentUser,
                  activity,
                );
                showToast(msg);
                fetchLetters(token, true);
                fetchActivitiesAndNotifications(token);
              }}
            />
          )}

          {/* Riwayat Aktivitas View */}
          {activeView === 'riwayat' && (
            <ActivityHistoryView
              activities={activities}
              letters={letters}
              onOpenLetterDetail={(item) => setDetailLetter(item)}
            />
          )}
        </main>
      </div>

      {/* Unified Letter Detail + Stepper + Timeline + Embedded PDF/Image Viewer */}
      <LetterDetailModal
        letter={detailLetter}
        activities={activities}
        token={token}
        currentUser={currentUser}
        onClose={() => setDetailLetter(null)}
        onSekretarisEdit={(item) => {
          setEditingLetter(item);
          setFormKind(item.jenis);
          setFormOpen(true);
        }}
        onSekretarisDelete={(item) => setDeleteTarget(item)}
        onPimpinanAction={(item, tab) => setPimpinanTarget({letter: item, tab})}
        onPengolahAction={(item) => setPengolahTarget(item)}
        onArsiparisNavigate={() => {
          setDetailLetter(null);
          setActiveView('arsiparis');
        }}
      />

      {/* Sekretaris Draft/Revision Form Modal */}
      <LetterFormModal
        open={formOpen}
        initialKind={formKind}
        editingLetter={editingLetter}
        token={token}
        currentUser={currentUser}
        onClose={() => {
          setFormOpen(false);
          setEditingLetter(null);
        }}
        onSaved={(saved, msg, activity) => {
          upsertLetterInState(saved);
          upsertActivityAndNotificationInState(saved, currentUser, activity);
          showToast(msg);
          fetchLetters(token, true);
          fetchActivitiesAndNotifications(token);
        }}
      />

      {/* Pimpinan Review, Digital Signature, Revision & Disposition Modal */}
      <PimpinanReviewModal
        letter={pimpinanTarget?.letter || null}
        initialTab={pimpinanTarget?.tab || 'dispose'}
        currentUser={currentUser}
        token={token}
        onClose={() => setPimpinanTarget(null)}
        onOpenPreview={(item) => setDetailLetter(item)}
        onUpdated={(updated, msg, activity) => {
          upsertLetterInState(updated);
          upsertActivityAndNotificationInState(updated, currentUser, activity);
          showToast(msg);
          fetchLetters(token, true);
          fetchActivitiesAndNotifications(token);
        }}
      />

      {/* Pengolah Disposition Acceptance & Completion Modal */}
      <PengolahTaskModal
        letter={pengolahTarget}
        currentUser={currentUser}
        token={token}
        onClose={() => setPengolahTarget(null)}
        onOpenPreview={(item) => setDetailLetter(item)}
        onUpdated={(updated, msg, activity) => {
          upsertLetterInState(updated);
          upsertActivityAndNotificationInState(updated, currentUser, activity);
          showToast(msg);
          fetchLetters(token, true);
          fetchActivitiesAndNotifications(token);
        }}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Hapus Draft Surat"
        description={
          deleteTarget
            ? `Draft surat nomor ${deleteTarget.nomorSurat} (${deleteTarget.perihal}) beserta lampirannya akan dihapus permanen.`
            : ''
        }
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />

      <PasswordManagerModal
        open={passwordModalOpen}
        currentUser={currentUser}
        token={token}
        onClose={() => setPasswordModalOpen(false)}
        onSuccess={(msg) => showToast(msg)}
      />
    </div>
  );
}
