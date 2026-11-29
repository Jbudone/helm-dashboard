import { money, useBurn } from '../apps/codeburn/BurnPage';
import { enabledApps } from '../apps/registry';
import { usePads, useProjects, useTodos, useUser } from '../hooks';
import { daysUntil, timeAgo } from '../lib/dates';

/** The KPI strip from the top of the design, fed by live data. */
export function KpiWidget() {
  const projects = useProjects().data ?? [];
  const todos = useTodos().data ?? [];
  const pads = usePads().data ?? [];
  const me = useUser();
  const burn = useBurn().data;
  const showBurn = !!burn?.devices.length && enabledApps(me.settings).some((a) => a.id === 'codeburn');

  const active = new Map(projects.filter((p) => !p.archived).map((p) => [p.id, p]));
  const mine = todos.filter((t) => active.has(t.projectId));
  const open = mine.filter((t) => !t.done);
  const dueToday = open.filter((t) => t.dueDate && daysUntil(t.dueDate) === 0);
  const overdue = open.filter((t) => t.dueDate && daysUntil(t.dueDate) < 0);
  const names = (list: typeof open) => [...new Set(list.map((t) => active.get(t.projectId)!.name))].join(' · ');

  return (
    <section className="kpis rise" aria-label="Summary">
      <div className="panel kpi">
        <span className="tag">Open tasks</span>
        <span className="kpi-num">{open.length}</span>
        <span className="small dim">
          of {mine.length} tasks · {mine.length - open.length} done
        </span>
      </div>
      <div className="panel kpi">
        <span className="tag">Due today</span>
        <span className="kpi-num accent">{dueToday.length}</span>
        <span className="small dim">{names(dueToday) || 'Nothing due today'}</span>
      </div>
      <div className="panel kpi">
        <span className="tag">Overdue</span>
        <span className={`kpi-num ${overdue.length ? 'bad' : ''}`}>{overdue.length}</span>
        <span className="small dim">{names(overdue) || 'All caught up'}</span>
      </div>
      <div className="panel kpi">
        <span className="tag">Pads</span>
        <span className="kpi-num">{pads.length}</span>
        <span className="small dim">{pads[0] ? `${pads[0].title} · ${timeAgo(pads[0].updatedAt)}` : 'No pads yet'}</span>
      </div>
      {showBurn && (
        <div className="panel kpi">
          <span className="tag">Burn today</span>
          <span className="kpi-num accent">{money(burn.periods.today.cost, burn.currency)}</span>
          <span className="small dim">so far · 7d avg {money(burn.periods.week.cost / 7, burn.currency)}</span>
        </div>
      )}
    </section>
  );
}
