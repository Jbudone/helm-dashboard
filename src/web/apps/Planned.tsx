import { Panel } from '../ui';
import type { AppDef } from './registry';

/** Placeholder page for apps that are registered but not built yet. */
export function PlannedPage({ app }: { app: AppDef }) {
  return (
    <Panel title={app.name} icon={app.icon} tag="Planned">
      <p>{app.blurb}</p>
      <div className="card col" style={{ gap: 10 }}>
        <span className="badge warn" style={{ alignSelf: 'flex-start' }}>
          Not connected yet
        </span>
        <p className="dim">This app will connect to {app.planned!.source}. Planned for it:</p>
        <ul style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {app.planned!.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
      <p className="dim small">You can hide this app from your menu under Settings → Apps.</p>
    </Panel>
  );
}
