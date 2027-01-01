const pad = (n: number) => String(n).padStart(2, '0');

export const toDateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayStr = () => toDateStr(new Date());

const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};

export function daysUntil(date: string): number {
  return Math.round((parse(date).getTime() - parse(todayStr()).getTime()) / 86_400_000);
}

export type DueTone = 'overdue' | 'today' | 'later';

export function dueLabel(date: string | null): { label: string; tone: DueTone } | null {
  if (!date) return null;
  const n = daysUntil(date);
  const d = parse(date);
  const short = d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  });
  if (n < 0) return { label: short, tone: 'overdue' };
  if (n === 0) return { label: 'Today', tone: 'today' };
  if (n === 1) return { label: 'Tomorrow', tone: 'later' };
  if (n < 7) return { label: d.toLocaleDateString(undefined, { weekday: 'short' }), tone: 'later' };
  return { label: short, tone: 'later' };
}

export function timeAgo(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)} d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** As short as it gets, for a column headed by what happened: "5 min", "4 h", "3 d", "Dec 20". */
export function age(ms: number): string {
  const ago = timeAgo(ms);
  if (ago === 'just now') return 'now';
  if (ago.endsWith(' ago')) return ago.slice(0, -4);
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, d.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', year: '2-digit' });
}

export const headerDate = () =>
  new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
