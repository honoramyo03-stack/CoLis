import React, { useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Plus,
  Smartphone,
  Star,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  Agency,
  DEFAULT_USSD_HINTS,
  PaymentAccount,
} from '../types/logistics';
import {
  deletePaymentAccount,
  savePaymentAccount,
} from '../services/extensionsService';

interface AdminPaymentAccountsTabProps {
  accounts: PaymentAccount[];
  agencies: Agency[];
  notify: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const METHOD_PRESETS: Array<{ code: string; label: string }> = [
  { code: 'mvola', label: 'MVola (Telma / Yas)' },
  { code: 'orange_money', label: 'Orange Money' },
  { code: 'airtel_money', label: 'Airtel Money' },
  { code: 'banque', label: 'Virement bancaire / RIB' },
];

const METHOD_BADGE_LABELS: Record<string, string> = {
  mvola: 'MVola',
  orange_money: 'Orange Money',
  airtel_money: 'Airtel Money',
  banque: 'Banque',
};

export function AdminPaymentAccountsTab({
  accounts,
  agencies,
  notify,
}: AdminPaymentAccountsTabProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [method, setMethod] = useState('mvola');
  const [customMethod, setCustomMethod] = useState('');
  const [label, setLabel] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');
  const [agencyId, setAgencyId] = useState('');
  const [ussdCode, setUssdCode] = useState(DEFAULT_USSD_HINTS.mvola);
  const [instructions, setInstructions] = useState('Indiquez votre code de suivi en motif du transfert.');
  const [isDefault, setIsDefault] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setMethod('mvola');
    setCustomMethod('');
    setLabel('');
    setAccountNumber('');
    setAccountName('');
    setAgencyId('');
    setUssdCode(DEFAULT_USSD_HINTS.mvola);
    setInstructions('Indiquez votre code de suivi en motif du transfert.');
    setIsDefault(true);
    setIsActive(true);
  };

  const handleMethodChange = (next: string) => {
    setMethod(next);
    if (next !== '__custom__' && DEFAULT_USSD_HINTS[next]) {
      setUssdCode(DEFAULT_USSD_HINTS[next]);
    } else if (next === 'banque') {
      setUssdCode('');
    }
  };

  const startEdit = (acc: PaymentAccount) => {
    const isPreset = METHOD_PRESETS.some((p) => p.code === acc.method);
    setEditingId(acc.id);
    setMethod(isPreset ? acc.method : '__custom__');
    setCustomMethod(isPreset ? '' : acc.method);
    setLabel(acc.label);
    setAccountNumber(acc.accountNumber);
    setAccountName(acc.accountName);
    setAgencyId(acc.agencyId || '');
    setUssdCode(acc.ussdCode || '');
    setInstructions(acc.instructions || '');
    setIsDefault(Boolean(acc.isDefault));
    setIsActive(Boolean(acc.isActive));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedMethod = (method === '__custom__' ? customMethod : method)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_');

    if (!resolvedMethod || resolvedMethod.length < 2) {
      notify('Précisez le mode de paiement / opérateur.', 'warning');
      return;
    }
    if (accountNumber.trim().length < 3 || accountName.trim().length < 2) {
      notify('Saisissez un numéro de compte et le nom du titulaire.', 'warning');
      return;
    }

    const agency = agencies.find((a) => a.id === agencyId);
    const displayLabel =
      label.trim() ||
      `${METHOD_BADGE_LABELS[resolvedMethod] || resolvedMethod} ${agency ? agency.city : 'Principal'}`;

    setSaving(true);
    try {
      await savePaymentAccount(
        {
          id: editingId || '',
          method: resolvedMethod,
          label: displayLabel,
          accountNumber: accountNumber.trim(),
          accountName: accountName.trim(),
          agencyId: agency?.id || '',
          agencyName: agency?.name || '',
          ussdCode: ussdCode.trim(),
          instructions: instructions.trim(),
          isActive,
          isDefault,
          sortOrder: editingId
            ? accounts.find((a) => a.id === editingId)?.sortOrder ?? 10
            : accounts.length * 10,
        },
        !editingId
      );
      notify(
        editingId
          ? 'Coordonnées de paiement mises à jour.'
          : 'Compte de paiement ajouté et disponible automatiquement.',
        'success'
      );
      resetForm();
    } catch {
      notify("Impossible d'enregistrer ce compte de paiement.", 'warning');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (acc: PaymentAccount) => {
    try {
      await savePaymentAccount({ ...acc, isActive: !acc.isActive }, false);
      notify(acc.isActive ? 'Compte désactivé.' : 'Compte activé.', 'info');
    } catch {
      notify('Erreur de mise à jour du compte.', 'warning');
    }
  };

  const handleSetDefault = async (acc: PaymentAccount) => {
    try {
      const sameGroup = accounts.filter(
        (a) =>
          a.id !== acc.id &&
          a.method === acc.method &&
          (a.agencyId || '') === (acc.agencyId || '') &&
          a.isDefault
      );
      await Promise.all([
        savePaymentAccount({ ...acc, isDefault: true, isActive: true }, false),
        ...sameGroup.map((other) => savePaymentAccount({ ...other, isDefault: false }, false)),
      ]);
      notify(`${acc.label} défini comme numéro par défaut.`, 'success');
    } catch {
      notify('Erreur lors du changement de compte par défaut.', 'warning');
    }
  };

  const handleDelete = async (acc: PaymentAccount) => {
    try {
      await deletePaymentAccount(acc.id);
      if (editingId === acc.id) resetForm();
      notify('Compte de paiement supprimé.', 'info');
    } catch {
      notify('Impossible de supprimer ce compte.', 'warning');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      <div className="xl:col-span-5">
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-emerald-700" />
              {editingId ? 'Modifier le compte de paiement' : 'Ajouter un compte de paiement'}
            </h3>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
              >
                Annuler
              </button>
            )}
          </div>
          <p className="text-slate-600 leading-relaxed">
            Les numéros actifs s’affichent automatiquement aux clients lorsqu’ils choisissent MVola, Orange Money ou Airtel Money (et aux agents lors de l’encaissement).
          </p>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Opérateur / Mode</label>
            <select
              value={method}
              onChange={(e) => handleMethodChange(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
            >
              {METHOD_PRESETS.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.label}
                </option>
              ))}
              <option value="__custom__">Autre mode personnalisé…</option>
            </select>
          </div>

          {method === '__custom__' && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Code opérateur</label>
              <input
                type="text"
                value={customMethod}
                onChange={(e) => setCustomMethod(e.target.value)}
                placeholder="ex. bmoi_virement"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
              />
            </div>
          )}

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Numéro / Compte (RIB)</label>
            <input
              type="text"
              required
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
              placeholder="ex. 034 12 345 67"
              className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono min-h-[40px]"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Nom du titulaire</label>
            <input
              type="text"
              required
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              placeholder="ex. TanaColis SARL"
              className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Libellé</label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="ex. MVola Principal"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Code USSD (optionnel)</label>
              <input
                type="text"
                value={ussdCode}
                onChange={(e) => setUssdCode(e.target.value)}
                placeholder="ex. #111*1#"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono min-h-[40px]"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Agence rattachée (optionnel)</label>
            <select
              value={agencyId}
              onChange={(e) => setAgencyId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl min-h-[40px]"
            >
              <option value="">Toutes les agences (numéro global)</option>
              {agencies.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.city})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Consignes client</label>
            <textarea
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Consignes affichées sous le numéro…"
              className="w-full px-3 py-2 border border-slate-300 rounded-xl"
            />
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 font-medium">
              <input
                type="checkbox"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
                className="w-4 h-4 rounded accent-emerald-700"
              />
              Numéro par défaut
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 font-medium">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="w-4 h-4 rounded accent-emerald-700"
              />
              Actif (visible)
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl min-h-[42px]"
          >
            <Plus className="w-4 h-4" />
            {saving
              ? 'Enregistrement…'
              : editingId
              ? 'Enregistrer les modifications'
              : 'Enregistrer ce compte'}
          </button>
        </form>
      </div>

      <div className="xl:col-span-7 space-y-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Wallet className="w-4 h-4 text-emerald-700" />
            Comptes configurés ({accounts.length})
          </h3>
          {accounts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
              Aucun compte enregistré pour le moment. Ajoutez vos numéros MVola, Orange Money ou Airtel Money à gauche pour qu’ils apparaissent automatiquement aux clients.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-900 text-sm">{acc.label}</span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[10px]">
                        {METHOD_BADGE_LABELS[acc.method] || acc.method}
                      </span>
                      {acc.isDefault && (
                        <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-semibold text-[10px]">
                          <Star className="w-3 h-3" />
                          Par défaut
                        </span>
                      )}
                      {!acc.isActive && (
                        <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-600 font-semibold text-[10px]">
                          Inactif
                        </span>
                      )}
                    </div>
                    <div className="font-mono font-bold text-emerald-800 text-sm">
                      {acc.accountNumber}
                      {acc.ussdCode ? (
                        <span className="ml-2 text-xs font-normal text-slate-500">
                          USSD {acc.ussdCode}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-slate-600">
                      Titulaire : <span className="font-semibold text-slate-800">{acc.accountName}</span>
                      {acc.agencyName ? ` · ${acc.agencyName}` : ' · Toutes les agences'}
                    </div>
                    {acc.instructions && (
                      <div className="text-slate-500 italic">{acc.instructions}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {!acc.isDefault && (
                      <button
                        type="button"
                        onClick={() => void handleSetDefault(acc)}
                        className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold"
                        title="Définir par défaut"
                      >
                        Par défaut
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(acc)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border font-semibold ${
                        acc.isActive
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {acc.isActive ? 'Actif' : 'Activer'}
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(acc)}
                      className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                      title="Modifier"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(acc)}
                      className="p-1.5 rounded-lg border border-red-200 hover:bg-red-50 text-red-700"
                      title="Supprimer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
