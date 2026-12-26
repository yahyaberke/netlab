import type { Network } from '../engine';
import type { DeviceNode } from '../types';

export type OutClass = 'out' | 'err' | 'ok' | 'dim' | 'warn';

export interface CliContext {
  net: Network;
  deviceId: string;
  /** Yapılandırmayı değiştirir (geri al geçmişine işlenir, motor güncellenir) */
  mutate: (fn: (node: DeviceNode) => void) => void;
  write: (text: string, cls?: OutClass) => void;
}

export interface CliSession {
  prompt(): string;
  banner(): string[];
  /** Komutu çalıştırır; asenkron komutlar bitince done() çağırır */
  exec(line: string, done: () => void): void;
  abort(): void;
  commands(): string[];
}

export const pad = (s: string | number, n: number) => {
  const t = String(s);
  return t.length >= n ? t + ' ' : t + ' '.repeat(n - t.length);
};

export function fmtMs(ms: number): string {
  if (ms < 1) return '<1ms';
  return `=${Math.round(ms)}ms`;
}

export function tokenize(line: string): string[] {
  return line.trim().split(/\s+/).filter(Boolean);
}

/** Arayüz adını normalize eder: "GigabitEthernet0/1" → "gi0/1", "fa0/1" → "fa0/1", "eth0" → "eth0" */
export function normIf(s: string): string {
  const m = /^([a-zA-Z-]+)\s*([\d/.]*)$/.exec(s.trim());
  if (!m) return s.toLowerCase();
  const word = m[1].toLowerCase();
  const num = m[2];
  const map: [RegExp, string][] = [
    [/^(g|gi|gig|giga|gigabit|gigabitethernet)$/, 'gi'],
    [/^(te|ten|tengig|tengigabitethernet)$/, 'te'],
    [/^(f|fa|fast|fastethernet)$/, 'fa'],
    [/^(s|se|ser|serial)$/, 'se'],
    [/^(e|eth|ethernet)$/, 'eth'],
  ];
  for (const [re, short] of map) if (re.test(word)) return short + num;
  return word + num;
}
