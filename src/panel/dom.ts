import type { Column } from '../shared.ts';

export type Tone = 'success' | 'warning' | 'error' | 'info' | 'muted';
export const TONES: Record<Column, Tone> = { ready: 'success', waiting: 'muted', in_progress: 'info', blocked: 'error', deferred: 'muted', other: 'muted', done: 'muted' };

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export const age = (iso: string | null, now = Date.now()): string => {
  const at = Date.parse(iso ?? '');
  if (!Number.isFinite(at)) return '';
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / (24 * 60))}d`;
};

export const STALE_DAYS = 3;

// In progress with no write to the bead for a few days: the session may have stopped without saying so.
export const staleDays = (column: string, updatedAt: string | null, now = Date.now()): number | null => {
  if (column !== 'in_progress') return null;
  const at = Date.parse(updatedAt ?? '');
  if (!Number.isFinite(at)) return null;
  const days = Math.floor((now - at) / (24 * 60 * 60_000));
  return days >= STALE_DAYS ? days : null;
};
