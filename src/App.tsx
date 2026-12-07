import React, { useEffect, useState } from 'react';
import { Copy, ExternalLink, Link2, LogIn, LogOut, X } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { NotificationProvider, useNotification } from './contexts/NotificationContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AdminDashboardView } from './views/AdminDashboardView';
import { AgentMobileView } from './views/AgentMobileView';
import { PublicTrackingView } from './views/PublicTrackingView';
import { ROLE_LABELS, UserRole } from './types/logistics';

function formatClockWithSeconds(now: Date): string {
  return now.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function MainShell() {
  const {
    firebaseUser,
    profile,
    authReady,
    effectiveRole,
    previewRole,
    setPreviewRole,
    previewAgencyId,
    setPreviewAgencyId,
    portalMode,
    navigatePortal,
    signInWithGoogle,
    signOut,
  } = useAuth();

  const [initialTrackCode, setInitialTrackCode] = useState<string>('');
  const [clockText, setClockText] = useState<string>(() => formatClockWithSeconds(new Date()));
  const [showPortalLinksBar, setShowPortalLinksBar] = useState(true);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const { pushNotification } = useNotification();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const track = params.get('track');
    if (track) {
      setInitialTrackCode(track.trim().toUpperCase());
    }
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      setClockText(formatClockWithSeconds(new Date()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const isSuperOrAdmin = profile?.role === 'super_admin' || profile?.role === 'admin';
  const activeViewMode: 'public' | 'agent' | 'admin' =
    isSuperOrAdmin && previewRole
      ? previewRole === 'client' || previewRole === 'recipient'
        ? 'public'
        : previewRole === 'agent' || previewRole === 'driver' || previewRole === 'courier'
        ? 'agent'
        : 'admin'
      : portalMode;

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const agentUrl = `${origin}/agent-rn5`;
  const adminUrl = `${origin}/admin-rn5`;

  const copyUrl = (key: string, url: string) => {
    void navigator.clipboard.writeText(url);
    setCopiedLink(key);
    pushNotification(`Lien portail ${key === 'agent' ? 'Agent' : 'Admin'} copié.`, 'info');
    setTimeout(() => setCopiedLink(null), 2000);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-6">
          {/* Zone 1: Brand wordmark + live clock with seconds */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigatePortal('/')}
              className="text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display"
            >
              TanaColis
            </button>
            <span className="text-slate-300 select-none" aria-hidden="true">·</span>
            <time
              dateTime={clockText}
              aria-label="Heure actuelle"
              className="font-mono text-xs font-medium text-slate-600 tabular-nums whitespace-nowrap"
            >
              {clockText}
            </time>
          </div>

          {/* Zone 2: Only visible on special portals (/agent-rn5 or /admin-rn5) */}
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
                Suivi public
              </button>
            </nav>
          ) : (
            <div className="hidden sm:block text-xs text-slate-500 whitespace-nowrap">
              Suivi colis Antananarivo — Toamasina — Mananara Nord
            </div>
          )}

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            {!authReady ? (
              <span className="text-xs text-slate-400 whitespace-nowrap">Chargement...</span>
            ) : firebaseUser ? (
              <button
                type="button"
                onClick={() => void signOut()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Déconnexion</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Connexion</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Temporary Quick Access Bar for Agent & Admin Special Portal Links */}
      {portalMode === 'public' && showPortalLinksBar && (
        <div className="bg-slate-900 text-white border-b border-slate-800 no-print">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-medium text-slate-200">
              <Link2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Liens d&apos;accès spéciaux (provisoire) :</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1">
                <span className="text-slate-300 font-medium">Agent :</span>
                <code className="font-mono text-emerald-300 text-[11px]">{agentUrl}</code>
                <button
                  type="button"
                  onClick={() => copyUrl('agent', agentUrl)}
                  className="ml-1 px-2 py-0.5 bg-slate-700 hover:bg-slate-600 rounded text-[11px] font-medium"
                >
                  {copiedLink === 'agent' ? 'Copié' : <Copy className="w-3 h-3 inline" />}
                </button>
                <button
                  type="button"
                  onClick={() => navigatePortal('/agent-rn5')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-700 hover:bg-emerald-600 rounded text-[11px] font-semibold"
                >
                  Ouvrir <ExternalLink className="w-3 h-3" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1">
                <span className="text-slate-300 font-medium">Admin :</span>
                <code className="font-mono text-amber-300 text-[11px]">{adminUrl}</code>
                <button
                  type="button"
                  onClick={() => copyUrl('admin', adminUrl)}
                  className="ml-1 px-2 py-0.5 bg-slate-700 hover:bg-slate-600 rounded text-[11px] font-medium"
                >
                  {copiedLink === 'admin' ? 'Copié' : <Copy className="w-3 h-3 inline" />}
                </button>
                <button
                  type="button"
                  onClick={() => navigatePortal('/admin-rn5')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-600 hover:bg-amber-500 rounded text-[11px] font-semibold"
                >
                  Ouvrir <ExternalLink className="w-3 h-3" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowPortalLinksBar(false)}
                aria-label="Masquer les liens spéciaux"
                className="p-1 text-slate-400 hover:text-white rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Workspace Role / Agency Switcher inside special portals or during active role simulation */}
      {isSuperOrAdmin && (portalMode !== 'public' || previewRole !== null) && (
        <div className="bg-white border-b border-slate-200 no-print">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="truncate">
              Connecté : <span className="font-semibold text-slate-900">{profile?.displayName}</span> ·{' '}
              <span>{ROLE_LABELS[effectiveRole]}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Simuler un rôle"
                value={previewRole || ''}
                onChange={(e) => setPreviewRole((e.target.value || null) as UserRole | null)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="">Rôle réel ({ROLE_LABELS[profile.role]})</option>
                {(Object.keys(ROLE_LABELS) as UserRole[]).map((roleKey) => (
                  <option key={roleKey} value={roleKey}>
                    Aperçu : {ROLE_LABELS[roleKey]}
                  </option>
                ))}
              </select>
              <select
                aria-label="Agence active"
                value={previewAgencyId || profile.agencyId || 'antananarivo'}
                onChange={(e) => setPreviewAgencyId(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="antananarivo">Agence : Antananarivo</option>
                <option value="toamasina">Agence : Toamasina</option>
                <option value="soanierana_ivongo">Agence : Soanierana-Ivongo</option>
                <option value="mananara_nord">Agence : Mananara Nord</option>
              </select>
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
                  Mode simulation actif : <strong>{ROLE_LABELS[previewRole]}</strong> · Interface affichée selon les permissions réelles de ce rôle.
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewRole(null)}
                  className="font-semibold underline hover:text-amber-800"
                >
                  Revenir à {ROLE_LABELS[profile.role]}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Viewport routed by simulated role (if active) or portal path */}
      <main className="flex-1">
        {activeViewMode === 'public' && <PublicTrackingView initialTrackingCode={initialTrackCode} />}
        {activeViewMode === 'agent' && <AgentMobileView />}
        {activeViewMode === 'admin' && <AdminDashboardView />}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white mt-12 no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>TanaColis Madagascar · Axe Antananarivo – Toamasina – Mananara Nord</span>
          <span>Suivi colis par points de contrôle</span>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <NotificationProvider>
          <MainShell />
        </NotificationProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
