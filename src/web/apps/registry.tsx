// The app registry. Every dashboard section is one entry here:
//  - `routes` are mounted under the shell,
//  - `widgets` become available on each user's Overview,
//  - `planned` apps show a placeholder page until they are built.
// To add an app: build its page/widgets in src/web/apps/<id>/, add an entry below,
// and mount its API router in src/server/app.ts.
import type { ComponentType } from 'react';
import type { Me, OverviewItem, WidgetSize } from '../../shared/types';
import type { IconName } from '../ui';
import { PadsPage, ScratchpadWidget } from './scratchpad/PadsPage';
import { NotesPage, NotesWidget } from './notes/NotesPage';
import { TodosPage } from './todos/TodosPage';
import { DueSoonWidget, ProjectsWidget } from './todos/widgets';
import { KpiWidget } from '../pages/kpis';
import { BurnPage, BurnWidget } from './codeburn/BurnPage';
import { ChangelogsPage, ChangelogsWidget, FeedsPage, FeedsWidget } from './feeds/FeedReader';
import { CostsPage, CostsWidget } from './costs/CostsPage';
import { VaultPage, VaultWidget } from './vault/VaultPage';
import { HomelabPage, HomelabWidget } from './homelab/HomelabPage';
import { SecurityPage, SecurityWidget } from './security/SecurityPage';
import { TerminalPage } from './terminal/TerminalPage';

export interface WidgetDef {
  id: string;
  title: string;
  size: WidgetSize;
  Component: ComponentType;
}

export interface AppDef {
  id: string;
  name: string;
  icon: IconName;
  path: string;
  blurb: string;
  routes?: { path: string; Component: ComponentType }[];
  widgets?: WidgetDef[];
  /** Offered to admins only. The app's API must refuse everyone else itself. */
  adminOnly?: boolean;
  planned?: { source: string; points: string[] };
}

export const APPS: AppDef[] = [
  {
    id: 'todos',
    name: 'Tasks',
    icon: 'tasks',
    path: '/todos',
    blurb: 'Projects with prioritized, dated todos and footnotes. Projects can be shared.',
    routes: [{ path: '/todos', Component: TodosPage }],
    widgets: [
      { id: 'todos.projects', title: 'Projects & tasks', size: 'full', Component: ProjectsWidget },
      { id: 'todos.due', title: 'Due soon', size: 'half', Component: DueSoonWidget },
    ],
  },
  {
    id: 'pads',
    name: 'Scratchpad',
    icon: 'pad',
    path: '/pads',
    blurb: 'Markdown pads with autosave and preview. Pads can be shared.',
    routes: [
      { path: '/pads', Component: PadsPage },
      { path: '/pads/:id', Component: PadsPage },
    ],
    widgets: [{ id: 'pads.open', title: 'Scratchpad', size: 'half', Component: ScratchpadWidget }],
  },
  {
    id: 'notes',
    name: 'Notes',
    icon: 'bulb',
    path: '/notes',
    blurb: 'Tips, shortcuts and resolutions by topic and priority. Editable as one markdown text.',
    routes: [{ path: '/notes', Component: NotesPage }],
    widgets: [
      // The id predates priorities; changing it would move the widget in saved layouts.
      { id: 'notes.review', title: 'Notes', size: 'half', Component: NotesWidget },
    ],
  },
  {
    id: 'vault',
    name: 'Secrets vault',
    icon: 'lock',
    path: '/vault',
    blurb: 'Which secrets exist in Infisical and how long since each changed. Never their values.',
    routes: [{ path: '/vault', Component: VaultPage }],
    widgets: [{ id: 'vault.rotation', title: 'Secrets vault', size: 'half', Component: VaultWidget }],
  },
  {
    id: 'homelab',
    name: 'Homelab',
    icon: 'server',
    path: '/homelab',
    blurb: 'What is up or down according to Uptime Kuma, and links to the services you run.',
    routes: [{ path: '/homelab', Component: HomelabPage }],
    widgets: [{ id: 'homelab.status', title: 'Homelab', size: 'half', Component: HomelabWidget }],
  },
  {
    id: 'security',
    name: 'IT & security',
    icon: 'shield',
    path: '/security',
    blurb: 'What needs attention on your PC, and whether its protections and jobs are running.',
    adminOnly: true,
    routes: [{ path: '/security', Component: SecurityPage }],
    widgets: [{ id: 'security.status', title: 'IT & security', size: 'half', Component: SecurityWidget }],
  },
  {
    id: 'codeburn',
    name: 'Code burn',
    icon: 'flame',
    path: '/codeburn',
    blurb: 'AI coding spend, tokens and burn rate from CodeBurn on your machines.',
    routes: [{ path: '/codeburn', Component: BurnPage }],
    widgets: [{ id: 'codeburn.week', title: 'Code burn', size: 'half', Component: BurnWidget }],
  },
  {
    id: 'costs',
    name: 'API costs',
    icon: 'coin',
    path: '/costs',
    blurb: 'Month-to-date spend and remaining credit across API providers.',
    routes: [{ path: '/costs', Component: CostsPage }],
    widgets: [{ id: 'costs.month', title: 'API costs', size: 'half', Component: CostsWidget }],
  },
  {
    id: 'feeds',
    name: 'Feeds',
    icon: 'rss',
    path: '/feeds',
    blurb: 'RSS and Atom reader with unread tracking.',
    routes: [{ path: '/feeds', Component: FeedsPage }],
    widgets: [{ id: 'feeds.unread', title: 'Feeds', size: 'half', Component: FeedsWidget }],
  },
  {
    id: 'changelogs',
    name: 'Changelogs',
    icon: 'log',
    path: '/changelogs',
    blurb: 'Releases from the repositories and tools you follow.',
    routes: [{ path: '/changelogs', Component: ChangelogsPage }],
    widgets: [{ id: 'changelogs.latest', title: 'Changelogs', size: 'half', Component: ChangelogsWidget }],
  },
  {
    id: 'terminal',
    name: 'Terminal',
    icon: 'terminal',
    path: '/terminal',
    blurb: 'SSH into your server from the browser, signed in with a passkey.',
    routes: [{ path: '/terminal', Component: TerminalPage }],
  },
];

/** Widgets that belong to the shell rather than to one app. */
const CORE_WIDGETS: WidgetDef[] = [{ id: 'core.kpis', title: 'Summary', size: 'full', Component: KpiWidget }];

type Viewer = Pick<Me, 'role' | 'settings'>;

/** The apps this user may turn on. */
export const availableApps = (me: Viewer) => APPS.filter((a) => !a.adminOnly || me.role === 'admin');

/** A user's enabled apps, in their menu order. */
export function enabledApps(me: Viewer): AppDef[] {
  const available = availableApps(me);
  if (!me.settings.apps) return available;
  const byId = new Map(available.map((a) => [a.id, a]));
  return me.settings.apps.map((id) => byId.get(id)).filter((a): a is AppDef => !!a);
}

export interface PlacedWidget extends OverviewItem {
  def: WidgetDef;
}

/** Saved layout merged with what is currently available: unknown ids drop out, new widgets append. */
export function overviewLayout(me: Viewer): PlacedWidget[] {
  const available = [...CORE_WIDGETS, ...enabledApps(me).flatMap((a) => a.widgets ?? [])];
  const byId = new Map(available.map((w) => [w.id, w]));
  const out: PlacedWidget[] = [];
  for (const item of me.settings.overview ?? []) {
    const def = byId.get(item.id);
    if (def) {
      out.push({ ...item, def });
      byId.delete(item.id);
    }
  }
  for (const def of byId.values()) out.push({ id: def.id, size: def.size, hidden: false, def });
  return out;
}
