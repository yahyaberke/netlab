import { useEffect, useState } from 'react';
import { isValidIp, isValidMask } from '../sim/ip';

/** Enter/odak kaybında kaydeden metin alanı */
export function TextField({ value, onCommit, className, placeholder, validate, mono }: { value: string; onCommit: (v: string) => void; className?: string; placeholder?: string; validate?: (v: string) => string | null; mono?: boolean }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const err = validate && v !== '' ? validate(v) : null;
  const commit = () => { if (v !== value && !err) onCommit(v); };
  return (
    <input
      className={`${className ?? ''} ${err ? 'invalid' : ''} ${mono ? 'mono' : ''}`}
      value={v}
      placeholder={placeholder}
      title={err ?? undefined}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); } if (e.key === 'Escape') setV(value); e.stopPropagation(); }}
    />
  );
}

export const ipCheck = (v: string) => (isValidIp(v) ? null : 'Geçersiz IPv4 adresi (ör. 192.168.1.10)');
export const maskCheck = (v: string) => (isValidMask(v) ? null : 'Geçersiz alt ağ maskesi (ör. 255.255.255.0)');

export function Field({ label, en, children, hint }: { label: string; en?: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}{en && <small>{en}</small>}</span>
      {children}
      {hint && <em className="hint">{hint}</em>}
    </label>
  );
}

export function IpField({ label, en, value, onCommit, mask, placeholder }: { label: string; en?: string; value?: string; onCommit: (v: string) => void; mask?: boolean; placeholder?: string }) {
  return (
    <Field label={label} en={en}>
      <TextField mono value={value ?? ''} placeholder={placeholder ?? (mask ? '255.255.255.0' : '0.0.0.0')} validate={mask ? maskCheck : ipCheck} onCommit={onCommit} />
    </Field>
  );
}

export function NumField({ label, en, value, onCommit, min, max }: { label: string; en?: string; value: number; onCommit: (v: number) => void; min?: number; max?: number }) {
  return (
    <Field label={label} en={en}>
      <TextField mono value={String(value)} validate={(v) => { const n = Number(v); if (!Number.isFinite(n)) return 'Sayı girin'; if (min !== undefined && n < min) return `En az ${min}`; if (max !== undefined && n > max) return `En çok ${max}`; return null; }} onCommit={(v) => onCommit(Number(v))} />
    </Field>
  );
}

export function Toggle({ label, en, value, onChange, hint }: { label: string; en?: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span className="sw" />
      <span className="tl">{label}{en && <small>{en}</small>}{hint && <em>{hint}</em>}</span>
    </label>
  );
}

export function Select<T extends string>({ label, en, value, options, onChange }: { label: string; en?: string; value: T; options: { v: T; t: string }[]; onChange: (v: T) => void }) {
  return (
    <Field label={label} en={en}>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => <option key={o.v} value={o.v}>{o.t}</option>)}
      </select>
    </Field>
  );
}
