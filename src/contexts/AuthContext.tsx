import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  User,
} from 'firebase/auth';
import { doc, enableNetwork, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  db,
  googleAuthProvider,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from '../lib/firebase';
import {
  ensureDefaultPortalAccess,
  fetchCatalogOptions,
  fetchPortalAccess,
  fetchStaffInviteForEmail,
  recordToVault,
  resolveLoginEmailFromIdentifier,
} from '../services/logisticsService';
import { CatalogOption, Permission, UserProfile, UserRole } from '../types/logistics';
import { ensureInitialNavIndex, navigateWithHistory, URL_SYNC_EVENT } from '../utils/historyNav';

const BOOTSTRAP_SUPER_ADMIN_EMAIL = 'honoramyo01@gmail.com';
const PROFILE_CACHE_PREFIX = 'tanacolis_profile_cache_v1_';

function readCachedProfile(uid: string): UserProfile | null {
  try {
    const raw = window.localStorage.getItem(`${PROFILE_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    return parsed && parsed.uid === uid ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedProfile(profile: UserProfile): void {
  try {
    const safe: UserProfile = {
      ...profile,
      createdAt: undefined,
      updatedAt: undefined,
      lastLoginAt: undefined,
    };
    window.localStorage.setItem(`${PROFILE_CACHE_PREFIX}${profile.uid}`, JSON.stringify(safe));
  } catch {
    // ignore storage errors
  }
}

export type PortalMode = 'public' | 'agent' | 'admin';

export function detectPortalFromLocation(): { mode: PortalMode; portalKey: 'agent-rn5' | 'admin-rn5' | null } {
  if (typeof window === 'undefined') return { mode: 'public', portalKey: null };
  const path = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const portalParam = (params.get('portal') || '').toLowerCase();

  if (path.startsWith('/admin') || portalParam === 'admin-rn5' || portalParam === 'admin') {
    return { mode: 'admin', portalKey: 'admin-rn5' };
  }
  if (path.startsWith('/agent') || portalParam === 'agent-rn5' || portalParam === 'agent') {
    return { mode: 'agent', portalKey: 'agent-rn5' };
  }
  return { mode: 'public', portalKey: null };
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  effectiveRole: UserRole;
  effectivePermissions: Permission[] | undefined;
  effectiveAgencyId: string;
  previewRole: UserRole | null;
  setPreviewRole: (role: UserRole | null) => void;
  previewAgencyId: string | null;
  setPreviewAgencyId: (agencyId: string | null) => void;
  portalMode: PortalMode;
  navigatePortal: (path: '/' | '/agent-rn5' | '/admin-rn5') => void;
  signInWithGoogle: () => Promise<void>;
  signInWithCredentials: (identifier: string, password: string) => Promise<boolean>;
  signInLoading: boolean;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  catalogOptions: CatalogOption[];
  refreshCatalogOptions: () => Promise<void>;
  authError: string | null;
  clearAuthError: () => void;
  loginModalOpen: boolean;
  openLoginModal: () => void;
  closeLoginModal: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function detectDeviceLabel(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Android/i.test(ua)) return 'Android Mobile';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Mobile';
  if (/Mobile/i.test(ua)) return 'Navigateur Mobile';
  return 'Navigateur Bureau';
}

function isInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function getReadableAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code)
      : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : 'ce domaine';

  switch (code) {
    case 'auth/unauthorized-domain':
      return `Domaine non autorisé (${host}). Ajoutez « ${host} » dans Firebase Console → Authentication → Settings → Authorized domains.`;
    case 'auth/popup-blocked':
      return 'La fenêtre de connexion a été bloquée par le navigateur. Autorisez les pop-ups pour ce site ou ouvrez dans Chrome.';
    case 'auth/popup-closed-by-user':
      return 'La fenêtre de connexion a été fermée avant la fin de l’authentification.';
    case 'auth/cancelled-popup-request':
      return 'Une fenêtre de connexion est déjà en cours d’ouverture.';
    case 'auth/operation-not-allowed':
    case 'auth/admin-restricted-operation':
      return 'La connexion par e-mail et mot de passe n’est pas encore activée dans Firebase Console → Authentication → Sign-in method. Activez-la ou connectez-vous via Gmail.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Identifiant (e-mail / nom) ou mot de passe incorrect.';
    case 'auth/invalid-email':
      return 'Adresse e-mail invalide. Vérifiez la saisie ou saisissez le nom exact de l’agent.';
    case 'auth/user-disabled':
      return 'Ce compte a été désactivé.';
    case 'auth/too-many-requests':
      return 'Trop de tentatives échouées. Patientez quelques instants avant de réessayer.';
    case 'auth/operation-not-supported-in-this-environment':
      return 'Ce navigateur ne supporte pas la fenêtre de connexion. Ouvrez le lien directement dans Chrome ou Safari.';
    case 'auth/network-request-failed':
      return 'Erreur réseau : vérifiez votre connexion Internet puis réessayez.';
    default:
      return err instanceof Error && err.message
        ? `Erreur de connexion : ${err.message}`
        : 'Impossible de finaliser la connexion.';
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signInLoading, setSignInLoading] = useState(false);
  const [previewRole, setPreviewRole] = useState<UserRole | null>(null);
  const [previewAgencyId, setPreviewAgencyId] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [catalogOptions, setCatalogOptions] = useState<CatalogOption[]>([]);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [{ mode: portalMode, portalKey }, setPortalState] = useState(() => detectPortalFromLocation());

  const refreshCatalogOptions = async () => {
    try {
      const opts = await fetchCatalogOptions();
      setCatalogOptions(opts);
    } catch {
      // ignore initial catalog load errors
    }
  };

  const syncUserProfile = async (user: User, activePortalKey: 'agent-rn5' | 'admin-rn5' | null = portalKey) => {
    const userRef = doc(db, 'users', user.uid);
    const isBootstrapSuper =
      user.email?.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL && user.emailVerified;

    const cached = readCachedProfile(user.uid);
    if (cached) {
      setProfile(cached);
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (!cached && isBootstrapSuper) {
        setProfile({
          uid: user.uid,
          email: (user.email || BOOTSTRAP_SUPER_ADMIN_EMAIL).toLowerCase(),
          displayName: user.displayName || 'Super Admin',
          phone: user.phoneNumber || '',
          role: 'super_admin',
          agencyId: '',
          agencyName: '',
          status: 'active',
          pinCode: '1234',
          lastDevice: detectDeviceLabel(),
        });
      }
      return;
    }

    if (isBootstrapSuper) {
      void ensureDefaultPortalAccess();
    }

    let resolvedPortalRole: 'agent' | 'admin' | null = null;
    if (activePortalKey && !isBootstrapSuper && user.emailVerified) {
      try {
        const portalCfg = await fetchPortalAccess(activePortalKey);
        if (portalCfg && portalCfg.enabled) {
          resolvedPortalRole = portalCfg.role;
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          console.warn('Portal access lookup warning:', err);
        }
      }
    }

    let staffInvite = null;
    if (!isBootstrapSuper && user.emailVerified && user.email) {
      try {
        staffInvite = await fetchStaffInviteForEmail(user.email);
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          console.warn('Staff invite lookup warning:', err);
        }
      }
    }

    try {
      const snap = await getDoc(userRef);
      const device = detectDeviceLabel();
      if (!snap.exists()) {
        if (staffInvite && staffInvite.status !== 'active') {
          setAuthError('Votre compte agent a été désactivé ou bloqué par l’administration.');
          await firebaseSignOut(auth);
          return;
        }

        const assignedRole: UserRole = isBootstrapSuper
          ? 'super_admin'
          : staffInvite
          ? staffInvite.role
          : resolvedPortalRole || 'client';

        const newProfile: UserProfile = {
          uid: user.uid,
          email: (user.email || staffInvite?.email || 'utilisateur@tanacolis.mg').toLowerCase(),
          displayName: staffInvite?.displayName || user.displayName || user.email?.split('@')[0] || 'Utilisateur',
          phone: staffInvite?.phone || user.phoneNumber || '',
          role: assignedRole,
          ...(Array.isArray(staffInvite?.permissions) ? { permissions: staffInvite.permissions } : {}),
          agencyId: staffInvite?.agencyId || '',
          agencyName: staffInvite?.agencyName || '',
          status: 'active',
          pinCode: isBootstrapSuper ? '1234' : staffInvite?.pinCode || '',
          ...(staffInvite?.badgeNumber ? { badgeNumber: staffInvite.badgeNumber } : {}),
          ...(staffInvite?.jobTitle ? { jobTitle: staffInvite.jobTitle } : {}),
          ...(staffInvite?.address ? { address: staffInvite.address } : {}),
          ...(staffInvite?.notes ? { notes: staffInvite.notes } : {}),
          ...(staffInvite ? { portalKey: staffInvite.id } : resolvedPortalRole && activePortalKey ? { portalKey: activePortalKey } : {}),
          lastDevice: device,
          lastLoginAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(userRef, newProfile);
        const hydrated = { ...newProfile, createdAt: new Date(), updatedAt: new Date() };
        setProfile(hydrated);
        writeCachedProfile(hydrated);
        void recordToVault('user', user.uid, 'create', newProfile as unknown as Record<string, unknown>, {
          actorUid: user.uid,
          actorName: newProfile.displayName,
          summary: `${newProfile.displayName} (${assignedRole})`,
        });
      } else {
        const existing = snap.data() as UserProfile;

        if (!isBootstrapSuper && (existing.status !== 'active' || (staffInvite && staffInvite.status !== 'active'))) {
          setAuthError('Votre compte est désactivé ou bloqué par l’administration. Contactez votre responsable.');
          await firebaseSignOut(auth);
          return;
        }

        if (isBootstrapSuper && existing.role !== 'super_admin') {
          await updateDoc(userRef, {
            role: 'super_admin',
            agencyId: existing.agencyId || '',
            agencyName: existing.agencyName || '',
            lastDevice: device,
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const nextProfile = { ...existing, role: 'super_admin' as UserRole, lastDevice: device };
          setProfile(nextProfile);
          writeCachedProfile(nextProfile);
        } else if (existing.role === 'client' && staffInvite && staffInvite.status === 'active') {
          const inviteUpdates: Record<string, unknown> = {
            role: staffInvite.role,
            portalKey: staffInvite.id,
            agencyId: staffInvite.agencyId || '',
            agencyName: staffInvite.agencyName || '',
            pinCode: staffInvite.pinCode || existing.pinCode || '',
            badgeNumber: staffInvite.badgeNumber || existing.badgeNumber || '',
            jobTitle: staffInvite.jobTitle || existing.jobTitle || '',
            lastDevice: device,
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (Array.isArray(staffInvite.permissions)) {
            inviteUpdates.permissions = staffInvite.permissions;
          }
          await updateDoc(userRef, inviteUpdates);
          setProfile({
            ...existing,
            role: staffInvite.role,
            permissions: staffInvite.permissions,
            agencyId: staffInvite.agencyId || '',
            agencyName: staffInvite.agencyName || '',
            pinCode: staffInvite.pinCode || existing.pinCode || '',
            badgeNumber: staffInvite.badgeNumber || existing.badgeNumber || '',
            jobTitle: staffInvite.jobTitle || existing.jobTitle || '',
            lastDevice: device,
          });
          void recordToVault('user', user.uid, 'update', { uid: user.uid, ...inviteUpdates }, {
            actorUid: user.uid,
            actorName: existing.displayName,
            summary: `${existing.displayName} -> ${staffInvite.role}`,
          });
        } else if (existing.role === 'client' && resolvedPortalRole && activePortalKey) {
          await updateDoc(userRef, {
            role: resolvedPortalRole,
            portalKey: activePortalKey,
            agencyId: existing.agencyId || '',
            agencyName: existing.agencyName || '',
            lastDevice: device,
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setProfile({
            ...existing,
            role: resolvedPortalRole,
            portalKey: activePortalKey,
            agencyId: existing.agencyId || '',
            agencyName: existing.agencyName || '',
            lastDevice: device,
          });
          void recordToVault('user', user.uid, 'update', { uid: user.uid, role: resolvedPortalRole, portalKey: activePortalKey }, {
            actorUid: user.uid,
            actorName: existing.displayName,
            summary: `${existing.displayName} -> ${resolvedPortalRole}`,
          });
        } else {
          await updateDoc(userRef, {
            lastDevice: device,
            lastLoginAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          const nextProfile = { ...existing, lastDevice: device };
          setProfile(nextProfile);
          writeCachedProfile(nextProfile);
        }
      }
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        console.warn('Firestore hors-ligne temporairement lors de la synchro du profil :', user.uid);
        if (!cached && isBootstrapSuper) {
          const fallbackProfile: UserProfile = {
            uid: user.uid,
            email: (user.email || BOOTSTRAP_SUPER_ADMIN_EMAIL).toLowerCase(),
            displayName: user.displayName || 'Super Admin',
            phone: user.phoneNumber || '',
            role: 'super_admin',
            agencyId: '',
            agencyName: '',
            status: 'active',
            pinCode: '1234',
            lastDevice: detectDeviceLabel(),
          };
          setProfile(fallbackProfile);
          writeCachedProfile(fallbackProfile);
        }
        return;
      }
      handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
    }
  };

  useEffect(() => {
    ensureInitialNavIndex();
    const syncPortal = () => {
      const next = detectPortalFromLocation();
      setPortalState(next);
    };
    window.addEventListener('popstate', syncPortal);
    window.addEventListener(URL_SYNC_EVENT, syncPortal);
    return () => {
      window.removeEventListener('popstate', syncPortal);
      window.removeEventListener(URL_SYNC_EVENT, syncPortal);
    };
  }, []);

  useEffect(() => {
    void refreshCatalogOptions();
    void getRedirectResult(auth).catch((err) => {
      setAuthError(getReadableAuthError(err));
    });

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        setAuthError(null);
        try {
          const current = detectPortalFromLocation();
          await syncUserProfile(user, current.portalKey);
        } catch (err) {
          console.error('Profile sync error:', err);
        }
      } else {
        setProfile(null);
        setPreviewRole(null);
        setPreviewAgencyId(null);
      }
      setAuthReady(true);
    });
    const handleOnline = () => {
      void enableNetwork(db).catch(() => {});
      const u = auth.currentUser;
      if (u) {
        const current = detectPortalFromLocation();
        void syncUserProfile(u, current.portalKey);
      }
    };
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('online', handleOnline);
      unsubscribe();
    };
  }, []);

  const navigatePortal = (path: '/' | '/agent-rn5' | '/admin-rn5') => {
    navigateWithHistory({ pathname: path });
    const next = detectPortalFromLocation();
    setPortalState(next);
    if (firebaseUser) {
      void syncUserProfile(firebaseUser, next.portalKey);
    }
  };

  const signInWithGoogle = async () => {
    if (signInLoading) return;
    setAuthError(null);
    setSignInLoading(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
      setLoginModalOpen(false);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (
        (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') &&
        !isInIframe()
      ) {
        try {
          await signInWithRedirect(auth, googleAuthProvider);
          return;
        } catch (redirectErr) {
          setAuthError(getReadableAuthError(redirectErr));
          return;
        }
      }
      setAuthError(getReadableAuthError(err));
    } finally {
      setSignInLoading(false);
    }
  };

  const signInWithCredentials = async (identifier: string, password: string): Promise<boolean> => {
    if (signInLoading) return false;
    setAuthError(null);
    setSignInLoading(true);
    try {
      const resolved = await resolveLoginEmailFromIdentifier(identifier);
      if (!resolved) {
        setAuthError('Aucun compte agent trouvé pour ce nom ou cette adresse e-mail.');
        return false;
      }
      if (resolved.blockedOrInactive) {
        setAuthError('Ce compte agent est désactivé ou bloqué par l’administration.');
        return false;
      }
      await signInWithEmailAndPassword(auth, resolved.email, password);
      setLoginModalOpen(false);
      return true;
    } catch (err) {
      setAuthError(getReadableAuthError(err));
      return false;
    } finally {
      setSignInLoading(false);
    }
  };

  const signOut = async () => {
    setPreviewRole(null);
    setPreviewAgencyId(null);
    await firebaseSignOut(auth);
  };

  const refreshProfile = async () => {
    if (!firebaseUser) return;
    await syncUserProfile(firebaseUser);
  };

  const baseRole: UserRole = profile?.role || (firebaseUser ? 'client' : 'recipient');
  const canPreview = baseRole === 'super_admin' || baseRole === 'admin';
  const effectiveRole: UserRole = canPreview && previewRole ? previewRole : baseRole;
  const effectivePermissions: Permission[] | undefined =
    canPreview && previewRole ? undefined : profile?.permissions;
  const effectiveAgencyId =
    (canPreview && previewAgencyId) || profile?.agencyId || '';

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        authReady,
        effectiveRole,
        effectivePermissions,
        effectiveAgencyId,
        previewRole,
        setPreviewRole,
        previewAgencyId,
        setPreviewAgencyId,
        portalMode,
        navigatePortal,
        signInWithGoogle,
        signInWithCredentials,
        signInLoading,
        signOut,
        refreshProfile,
        catalogOptions,
        refreshCatalogOptions,
        authError,
        clearAuthError: () => setAuthError(null),
        loginModalOpen,
        openLoginModal: () => {
          setAuthError(null);
          setLoginModalOpen(true);
        },
        closeLoginModal: () => setLoginModalOpen(false),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
