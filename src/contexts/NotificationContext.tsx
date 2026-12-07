import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, CheckCircle2, X, XCircle } from 'lucide-react';

export type NotificationTone = 'success' | 'info' | 'warning' | 'error';

interface PushNotificationItem {
  id: string;
  message: string;
  tone: NotificationTone;
  longDuration?: boolean;
}

interface NotificationContextValue {
  pushNotification: (message: string, tone?: NotificationTone, longDuration?: boolean) => void;
  dismissNotification: (id: string) => void;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

const TONE_STYLES: Record<
  NotificationTone,
  {
    border: string;
    fillBg: string;
    barBg: string;
    text: string;
    icon: React.ReactNode;
  }
> = {
  success: {
    border: 'border-emerald-300',
    fillBg: 'bg-emerald-100/75',
    barBg: 'bg-emerald-600',
    text: 'text-emerald-950',
    icon: <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />,
  },
  info: {
    border: 'border-slate-300',
    fillBg: 'bg-slate-100/85',
    barBg: 'bg-slate-800',
    text: 'text-slate-900',
    icon: <Bell className="w-4 h-4 text-slate-700 shrink-0" />,
  },
  warning: {
    border: 'border-amber-300',
    fillBg: 'bg-amber-100/80',
    barBg: 'bg-amber-600',
    text: 'text-amber-950',
    icon: <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />,
  },
  error: {
    border: 'border-rose-300',
    fillBg: 'bg-rose-100/80',
    barBg: 'bg-rose-600',
    text: 'text-rose-950',
    icon: <XCircle className="w-4 h-4 text-rose-700 shrink-0" />,
  },
};

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<PushNotificationItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismissNotification = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushNotification = useCallback(
    (message: string, tone: NotificationTone = 'success', longDuration = false) => {
      const clean = message.trim();
      if (!clean) return;
      const id = `NOTIF-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      setItems((prev) => [...prev.slice(-3), { id, message: clean, tone, longDuration }]);

      // Fallback cleanup in case reduced-motion skips CSS animationend
      const fallbackMs = (longDuration ? 6000 : 4200) + 150;
      const timer = window.setTimeout(() => {
        dismissNotification(id);
      }, fallbackMs);
      timersRef.current.set(id, timer);
    },
    [dismissNotification]
  );

  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => window.clearTimeout(timer));
      timersRef.current.clear();
    };
  }, []);

  return (
    <NotificationContext.Provider value={{ pushNotification, dismissNotification }}>
      {children}
      {items.length > 0 && (
        <div
          aria-live="polite"
          aria-atomic="false"
          className="fixed top-16 right-4 left-4 sm:left-auto sm:w-[400px] z-[100] flex flex-col gap-2.5 pointer-events-none no-print"
        >
          {items.map((item) => {
            const style = TONE_STYLES[item.tone];
            const animClass = item.longDuration ? 'push-countdown-rtl-long' : 'push-countdown-rtl';
            return (
              <div
                key={item.id}
                role="status"
                className={`pointer-events-auto relative overflow-hidden bg-white border ${style.border} rounded-xl shadow-lg`}
              >
                {/* Animated right-to-left shrinking backdrop anchored to the fixed left edge */}
                <div
                  aria-hidden="true"
                  className={`absolute inset-0 origin-left ${style.fillBg} ${animClass}`}
                />

                {/* Content row */}
                <div className="relative z-10 px-4 py-3 flex items-center justify-between gap-3">
                  <div className={`flex items-center gap-2.5 text-xs sm:text-sm font-medium ${style.text} min-w-0`}>
                    {style.icon}
                    <span className="break-words">{item.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissNotification(item.id)}
                    aria-label="Fermer la notification"
                    className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white/60 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Bottom progress bar moving right-to-left with left edge fixed; disappears on arrival */}
                <div
                  aria-hidden="true"
                  onAnimationEnd={() => dismissNotification(item.id)}
                  className={`relative z-10 h-1.5 w-full origin-left ${style.barBg} ${animClass}`}
                />
              </div>
            );
          })}
        </div>
      )}
    </NotificationContext.Provider>
  );
}

export function useNotification(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error('useNotification must be used inside NotificationProvider');
  }
  return ctx;
}
