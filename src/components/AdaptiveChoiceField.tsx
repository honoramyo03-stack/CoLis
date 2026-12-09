import React, { useId } from 'react';

export interface AdaptiveOption {
  value: string;
  label: string;
}

interface AdaptiveSingleChoiceProps {
  multiple?: false;
  label?: string;
  ariaLabel?: string;
  value: string;
  onChange: (value: string) => void;
  options: AdaptiveOption[];
  compact?: boolean;
  dark?: boolean;
  className?: string;
  selectClassName?: string;
  disabled?: boolean;
}

interface AdaptiveMultiChoiceProps {
  multiple: true;
  label?: string;
  ariaLabel?: string;
  values: string[];
  onChange: (values: string[]) => void;
  options: AdaptiveOption[];
  compact?: boolean;
  dark?: boolean;
  className?: string;
  disabled?: boolean;
}

type AdaptiveChoiceFieldProps = AdaptiveSingleChoiceProps | AdaptiveMultiChoiceProps;

export function AdaptiveChoiceField(props: AdaptiveChoiceFieldProps) {
  const groupId = useId();
  const { options, compact = false, dark = false, disabled = false } = props;

  if (props.multiple) {
    const toggleVal = (val: string) => {
      if (disabled) return;
      const exists = props.values.includes(val);
      props.onChange(exists ? props.values.filter((v) => v !== val) : [...props.values, val]);
    };

    return (
      <div
        role="group"
        aria-label={props.ariaLabel || props.label}
        className={`flex flex-wrap gap-1.5 ${props.className || ''}`}
      >
        {options.map((opt) => {
          const checked = props.values.includes(opt.value);
          return (
            <label
              key={opt.value}
              className={`inline-flex items-center gap-1.5 cursor-pointer select-none border rounded-lg transition-colors ${
                compact ? 'px-2.5 py-1 text-xs min-h-[32px]' : 'px-3 py-2 text-xs font-medium min-h-[38px]'
              } ${
                checked
                  ? dark
                    ? 'bg-emerald-600/20 border-emerald-400 text-white font-semibold'
                    : 'bg-emerald-50 border-emerald-600 text-emerald-900 font-semibold'
                  : dark
                  ? 'bg-slate-900 border-slate-700 text-slate-200 hover:border-slate-500'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={() => toggleVal(opt.value)}
                className="w-3.5 h-3.5 accent-emerald-700 shrink-0"
              />
              <span>{opt.label}</span>
            </label>
          );
        })}
      </div>
    );
  }

  // Single choice: if <= 4 elements, render accessible radio buttons; if > 4, render select dropdown
  if (options.length <= 4) {
    return (
      <div
        role="radiogroup"
        aria-label={props.ariaLabel || props.label}
        className={`flex flex-wrap gap-1.5 ${props.className || ''}`}
      >
        {options.map((opt) => {
          const checked = props.value === opt.value;
          return (
            <label
              key={opt.value}
              className={`inline-flex items-center gap-1.5 cursor-pointer select-none border rounded-lg transition-colors ${
                compact ? 'px-2.5 py-1 text-xs min-h-[32px]' : 'px-3 py-1.5 text-xs font-medium min-h-[38px]'
              } ${
                checked
                  ? dark
                    ? 'bg-emerald-600/25 border-emerald-400 text-white font-semibold'
                    : 'bg-emerald-50 border-emerald-600 text-emerald-900 font-semibold'
                  : dark
                  ? 'bg-slate-900 border-slate-700 text-slate-200 hover:border-slate-500'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <input
                type="radio"
                name={`radio-${groupId}`}
                value={opt.value}
                checked={checked}
                disabled={disabled}
                onChange={() => props.onChange(opt.value)}
                className="w-3.5 h-3.5 accent-emerald-700 shrink-0"
              />
              <span className="leading-tight">{opt.label}</span>
            </label>
          );
        })}
      </div>
    );
  }

  return (
    <select
      aria-label={props.ariaLabel || props.label}
      value={props.value}
      disabled={disabled}
      onChange={(e) => props.onChange(e.target.value)}
      className={
        props.selectClassName ||
        `w-full px-3 py-2 border rounded-xl ${
          dark
            ? 'bg-slate-900 border-slate-700 text-white text-xs min-h-[38px]'
            : compact
            ? 'bg-white border-slate-300 text-slate-800 text-xs min-h-[34px]'
            : 'bg-white border-slate-300 text-slate-900 text-sm min-h-[40px]'
        }`
      }
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}
