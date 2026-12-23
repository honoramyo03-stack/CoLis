import React, { useEffect, useState } from 'react';
import { AlertTriangle, LogIn, LogOut, ScanLine, ShieldCheck, X } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { I18nProvider, LanguageToggle, useI18n } from './contexts/I18nContext';
import { NotificationProvider } from './contexts/NotificationContext';
import { AdaptiveChoiceField } from './components/AdaptiveChoiceField';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginModal } from './components/LoginModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { AdminDashboardView } from './views/AdminDashboardView';
import { AgentMobileView } from './views/AgentMobileView';
import { PublicTrackingView } from './views/PublicTrackingView';
import { fetchAgencies } from './services/logisticsService';
import {
  Agency,
  ROLE_LABELS,
  UserRole,
  buildMergedOptionList,
  hasPermission,
  isAdminRole,
  isStaffRole,
  resolveOptionLabel,
} from './types/logistics';
import { downloadCahierDesChargesPdf } from './utils/cahierDesChargesPdf';

function formatClockWithSeconds(now: Date): string {
  return now.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function LiveClock() {
  const [clockText, setClockText] = useState<string>(() => formatClockWithSeconds(new Date()));

  useEffect(() => {
    const id = window.setInterval(() => {
      setClockText(formatClockWithSeconds(new Date()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <time
      dateTime={clockText}
      aria-label="Heure actuelle"
      className="font-mono text-[11px] sm:text-xs font-medium text-slate-600 tabular-nums whitespace-nowrap shrink-0"
    >
      {clockText}
    </time>
  );
}

function MainShell() {
  const {
    firebaseUser,
    profile,
    authReady,
    effectiveRole,
    effectivePermissions,
    previewRole,
    setPreviewRole,
    previewAgencyId,
    setPreviewAgencyId,
    portalMode,
    navigatePortal,
    openLoginModal,
    signInLoading,
    signOut,
    catalogOptions,
    authError,
    clearAuthError,
  } = useAuth();

  const { t, setScope } = useI18n();
  const [agencies, setAgencies] = useState<Agency[]>([]);

  const isSuperOrAdmin = profile?.role === 'super_admin' || profile?.role === 'admin';

  useEffect(() => {
    if (!isSuperOrAdmin) return;
    void fetchAgencies().then(setAgencies).catch(() => {});
  }, [isSuperOrAdmin]);

  const roleOptions = buildMergedOptionList(ROLE_LABELS, catalogOptions, 'user_role');

  const activeViewMode: 'public' | 'agent' | 'admin' =
    isSuperOrAdmin && previewRole
      ? previewRole === 'client' || previewRole === 'recipient'
        ? 'public'
        : isAdminRole(previewRole, catalogOptions, effectivePermissions)
        ? 'admin'
        : 'agent'
      : portalMode;

  useEffect(() => {
    setScope(activeViewMode);
  }, [activeViewMode, setScope]);

  const canAccessAgentPortal =
    !firebaseUser ||
    (isStaffRole(effectiveRole, effectivePermissions) &&
      hasPermission(effectiveRole, 'agent_scan', catalogOptions, effectivePermissions));
  const canAccessAdminPortal =
    !firebaseUser ||
    (isAdminRole(effectiveRole, catalogOptions, effectivePermissions) &&
      hasPermission(effectiveRole, 'view_admin_dashboard', catalogOptions, effectivePermissions));

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 no-print">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-4">
          {/* Zone 1: Brand wordmark + live clock with seconds */}
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigatePortal('/')}
              className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display"
            >
              TanaColis
            </button>
            <span className="hidden sm:inline text-slate-300 select-none" aria-hidden="true">·</span>
            <LiveClock />
          </div>

          {/* Zone 2: Only visible on special portals */}
          {portalMode !== 'public' ? (
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
              <span className="py-1 border-b-2 border-emerald-700 text-slate-900 font-semibold whitespace-nowrap">
                {portalMode === 'agent' ? 'Portail Agent' : 'Portail Administration'}
              </span>
              <button
                type="button"
                onClick={() => navigatePortal('/')}
                className="py-1 border-b-2 border-transparent hover:text-slate-900 whitespace-nowrap transition-colors"
              >
                {t('public_tracking')}
              </button>
            </nav>
          ) : (
            <div className="hidden lg:block text-xs text-slate-500 whitespace-nowrap truncate">
              {t('brand_subtitle')}
            </div>
          )}

          {/* Zone 3: Language toggle, optional PWA install icon & primary action icon */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <LanguageToggle />
            <PWAInstallButton />
            {!authReady ? (
              <span className="text-[11px] sm:text-xs text-slate-400 whitespace-nowrap">
                <span className="hidden sm:inline">{t('loading')}</span>
                <span className="sm:hidden">…</span>
              </span>
            ) : firebaseUser ? (
              <button
                type="button"
                onClick={() => void signOut()}
                aria-label={t('logout')}
                title={t('logout')}
                className="inline-flex items-center justify-center gap-2 w-9 h-9 sm:w-auto sm:h-auto sm:px-4 sm:py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 sm:min-h-[40px]"
              >
                <LogOut className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span className="hidden sm:inline">{t('logout')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={openLoginModal}
                disabled={signInLoading}
                aria-label={t('login')}
                title={t('login')}
                className="inline-flex items-center justify-center gap-2 w-9 h-9 sm:w-auto sm:h-auto sm:px-4 sm:py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 sm:min-h-[40px]"
              >
                <LogIn className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span className="hidden sm:inline">{signInLoading ? t('loading') : t('login')}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Portal links filtered by authenticated user's assigned responsibilities */}
      {portalMode === 'public' && (canAccessAgentPortal || canAccessAdminPortal) && (
        <div className="bg-slate-100/80 border-b border-slate-200 no-print">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600 font-medium">{t('quick_access')}</span>
            <div className="flex flex-wrap items-center gap-2">
              {canAccessAgentPortal && (
                <button
                  type="button"
                  onClick={() => navigatePortal('/agent-rn5')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-emerald-800 bg-white hover:bg-emerald-50 border border-slate-200 rounded-lg transition-colors min-h-[34px]"
                >
                  <ScanLine className="w-3.5 h-3.5" />
                  {t('agent_space')}
                </button>
              )}
              {canAccessAdminPortal && (
                <button
                  type="button"
                  onClick={() => navigatePortal('/admin-rn5')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors min-h-[34px]"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {t('admin_space')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {authError && (
        <div className="bg-red-50 border-b border-red-200 px-4 sm:px-6 py-2.5 text-xs text-red-900 no-print" role="alert">
          <div className="max-w-[1440px] mx-auto flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
            <button
              type="button"
              onClick={clearAuthError}
              aria-label="Fermer le message d'erreur"
              className="p-0.5 text-red-600 hover:text-red-900 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Workspace Role / Agency Switcher inside special portals or during active role simulation */}
      {isSuperOrAdmin && (portalMode !== 'public' || previewRole !== null) && (
        <div className="bg-white border-b border-slate-200 no-print">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="truncate">
              Connecté : <span className="font-semibold text-slate-900">{profile?.displayName}</span> ·{' '}
              <span>{resolveOptionLabel(effectiveRole, ROLE_LABELS, catalogOptions, 'user_role')}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <AdaptiveChoiceField
                compact
                ariaLabel="Simuler un rôle"
                value={previewRole || ''}
                onChange={(v) => setPreviewRole((v || null) as UserRole | null)}
                options={[
                  { value: '', label: `Rôle réel (${resolveOptionLabel(profile.role, ROLE_LABELS, catalogOptions, 'user_role')})` },
                  ...roleOptions.map((r) => ({ value: r.value, label: `Aperçu : ${r.label}` })),
                ]}
                selectClassName="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              />
              <AdaptiveChoiceField
                compact
                ariaLabel="Agence active"
                value={previewAgencyId || profile.agencyId || ''}
                onChange={(v) => setPreviewAgencyId(v)}
                options={[
                  { value: '', label: `Agence : ${agencies.length === 0 ? 'Aucune agence' : 'Par défaut'}` },
                  ...agencies.map((ag) => ({ value: ag.id, label: ag.city })),
                ]}
                selectClassName="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              />
              {previewRole && (
                <button
                  type="button"
                  onClick={() => setPreviewRole(null)}
                  className="px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-100 hover:bg-amber-200 rounded-lg whitespace-nowrap"
                >
                  Quitter la simulation
                </button>
              )}
            </div>
          </div>
          {previewRole && (
            <div className="bg-amber-50 border-t border-amber-200 px-4 sm:px-6 py-1.5 text-xs text-amber-950">
              <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
                <span>
                  Mode simulation actif : <strong>{resolveOptionLabel(previewRole, ROLE_LABELS, catalogOptions, 'user_role')}</strong> · Interface affichée selon les permissions réelles de ce rôle.
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewRole(null)}
                  className="font-semibold underline hover:text-amber-800"
                >
                  Revenir à {resolveOptionLabel(profile.role, ROLE_LABELS, catalogOptions, 'user_role')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Viewport routed by simulated role (if active) or portal path */}
      <main className="flex-1">
        {activeViewMode === 'public' && <PublicTrackingView />}
        {activeViewMode === 'agent' && <AgentMobileView />}
        {activeViewMode === 'admin' && <AdminDashboardView />}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white mt-12 no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>TanaColis Madagascar · Axe Antananarivo – Toamasina – Mananara Nord</span>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={downloadCahierDesChargesPdf}
              className="font-medium text-emerald-700 hover:underline"
            >
              Cahier des charges (PDF)
            </button>
            <span>Suivi colis par points de contrôle</span>
          </div>
        </div>
      </footer>

      <OfflineIndicator />
      <LoginModal />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <I18nProvider>
        <AuthProvider>
          <NotificationProvider>
            <MainShell />
          </NotificationProvider>
        </AuthProvider>
      </I18nProvider>
    </ErrorBoundary>
  );
}
