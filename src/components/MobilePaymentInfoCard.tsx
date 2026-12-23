import React, { useState } from 'react';
import { Check, Copy, PhoneCall, Smartphone, Wallet } from 'lucide-react';
import { DEFAULT_USSD_HINTS, PaymentAccount, formatMGA } from '../types/logistics';
import { findBestPaymentAccount } from '../services/extensionsService';

interface MobilePaymentInfoCardProps {
  accounts: PaymentAccount[];
  method: string;
  agencyId?: string;
  amountMGA?: number;
  trackingCode?: string;
  compact?: boolean;
}

const OPERATOR_LABELS: Record<string, string> = {
  mvola: 'MVola',
  orange_money: 'Orange Money',
  airtel_money: 'Airtel Money',
  banque: 'Virement bancaire',
  especes: 'Espèces',
  a_la_livraison: 'À la livraison',
};

const OPERATOR_ACCENT: Record<string, string> = {
  mvola: 'border-amber-200 bg-amber-50/70 text-amber-950',
  orange_money: 'border-orange-200 bg-orange-50/70 text-orange-950',
  airtel_money: 'border-red-200 bg-red-50/70 text-red-950',
  banque: 'border-indigo-200 bg-indigo-50/70 text-indigo-950',
};

export function isDirectTransferMethod(method: string): boolean {
  const m = method.trim().toLowerCase();
  return !['especes', 'a_la_livraison'].includes(m);
}

export function MobilePaymentInfoCard({
  accounts,
  method,
  agencyId,
  amountMGA,
  trackingCode,
  compact = false,
}: MobilePaymentInfoCardProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!isDirectTransferMethod(method)) return null;

  const account = findBestPaymentAccount(accounts, method, agencyId);
  const normMethod = method.trim().toLowerCase();
  const opLabel = OPERATOR_LABELS[normMethod] || method;
  const accent = OPERATOR_ACCENT[normMethod] || 'border-emerald-200 bg-emerald-50/70 text-emerald-950';

  if (!account) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 flex items-center gap-2">
        <Wallet className="w-4 h-4 text-slate-400 shrink-0" />
        <span>
          Aucun numéro {opLabel} configuré pour le moment. Contactez l’agence pour les coordonnées de paiement.
        </span>
      </div>
    );
  }

  const ussd = account.ussdCode || DEFAULT_USSD_HINTS[normMethod] || '';
  const cleanNumber = account.accountNumber.replace(/\s+/g, '');

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Fallback ignored in sandboxed contexts
    }
  };

  return (
    <div className={`rounded-xl border p-3.5 space-y-2.5 ${accent}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-white/90 border border-black/5 flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wide opacity-75">
              Compte {opLabel} automatique{account.agencyName ? ` · ${account.agencyName}` : ''}
            </div>
            <div className="text-sm font-bold truncate">{account.label}</div>
          </div>
        </div>
        {typeof amountMGA === 'number' && amountMGA > 0 && (
          <div className="text-right shrink-0">
            <div className="text-[10px] uppercase tracking-wide opacity-70">Montant</div>
            <div className="text-sm font-bold font-mono tabular-nums">{formatMGA(amountMGA)}</div>
          </div>
        )}
      </div>

      <div className={`grid ${compact ? 'grid-cols-1 gap-2' : 'sm:grid-cols-2 gap-2.5'} bg-white/85 rounded-lg p-2.5 border border-black/5`}>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-slate-500">Numéro / Compte</div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="font-mono font-bold text-slate-900 text-sm tracking-wide select-all">
              {account.accountNumber}
            </span>
            <button
              type="button"
              onClick={() => void handleCopy('num', cleanNumber)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition-colors"
            >
              {copiedKey === 'num' ? (
                <>
                  <Check className="w-3 h-3 text-emerald-600" />
                  Copié
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  Copier
                </>
              )}
            </button>
          </div>
        </div>

        <div>
          <div className="text-[10px] uppercase tracking-wide text-slate-500">Nom du titulaire</div>
          <div className="font-bold text-slate-900 text-sm mt-0.5 truncate">{account.accountName}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {ussd && (
          <a
            href={`tel:${encodeURIComponent(ussd)}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors"
          >
            <PhoneCall className="w-3.5 h-3.5" />
            Composer {ussd}
          </a>
        )}
        {trackingCode && (
          <button
            type="button"
            onClick={() => void handleCopy('ref', trackingCode)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold transition-colors"
          >
            {copiedKey === 'ref' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-500" />
            )}
            Motif : <span className="font-mono">{trackingCode}</span>
          </button>
        )}
      </div>

      {account.instructions && (
        <p className="text-[11px] leading-snug opacity-85">
          {account.instructions}
        </p>
      )}
    </div>
  );
}
