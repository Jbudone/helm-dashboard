import type { ThemeId, UserSettings } from '../../shared/types';

export interface ThemeDef {
  id: ThemeId;
  name: string;
  note: string;
  accents: string[]; // first is the default
  preview: { bg: string; panel: string; text: string };
}

// The four directions from the Helm design canvas.
export const THEMES: ThemeDef[] = [
  { id: 'instrument', name: 'Instrument panel', note: 'Dark · bracketed panels', accents: ['#4fd6ee', '#a58bff', '#5ee6a0', '#ffb454'], preview: { bg: '#06080c', panel: '#0e131c', text: '#e8eef7' } },
  { id: 'terminal', name: 'Terminal', note: 'Monospace · square', accents: ['#8dffa8', '#ffb454', '#4fd6ee', '#ff8fd0'], preview: { bg: '#050805', panel: '#070b07', text: '#d6f5dc' } },
  { id: 'editorial', name: 'Editorial light', note: 'Light · serif headings', accents: ['#c5361b', '#1d5fa8', '#1f6b45', '#6a3fb0'], preview: { bg: '#f5f1e8', panel: '#ece7da', text: '#17150f' } },
  { id: 'bento', name: 'Bento cockpit', note: 'Dark · rounded tiles', accents: ['#c6f26b', '#b79bff', '#ff9f6b', '#6bd6ff'], preview: { bg: '#0d0b14', panel: '#1e1a2a', text: '#f1eef8' } },
];

export const themeDef = (id: ThemeId) => THEMES.find((t) => t.id === id) ?? THEMES[0]!;

const KEY = 'helm-look';

/** Applies a user's look to the document, and remembers it for the sign-in screen. */
export function applyLook(look: Pick<UserSettings, 'theme' | 'accent'>) {
  const root = document.documentElement;
  root.dataset.theme = look.theme;
  if (look.accent) root.style.setProperty('--accent', look.accent);
  else root.style.removeProperty('--accent');
  try {
    localStorage.setItem(KEY, JSON.stringify({ theme: look.theme, accent: look.accent }));
  } catch {}
}

export function applyRememberedLook() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved && THEMES.some((t) => t.id === saved.theme)) {
      applyLook({ theme: saved.theme, accent: typeof saved.accent === 'string' ? saved.accent : null });
      return;
    }
  } catch {}
  document.documentElement.dataset.theme = 'instrument';
}
