import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Todo } from '../../../shared/types';
import { useProjects, useTodos } from '../../hooks';
import { daysUntil } from '../../lib/dates';
import { Icon, Panel } from '../../ui';
import { ProjectCard, TodoDialog, TodoRow, canEdit } from './parts';

const OpenLink = () => (
  <Link to="/todos" className="chip">
    Open tasks
  </Link>
);

/** The "Projects & tasks" panel from the design: open tasks per project. */
export function ProjectsWidget() {
  const projects = (useProjects().data ?? []).filter((p) => !p.archived);
  const todos = useTodos().data ?? [];
  const [open, setOpen] = useState<Todo | null>(null);
  return (
    <Panel title="Projects & tasks" icon="tasks" tag="Tasks" actions={<OpenLink />}>
      {projects.length === 0 ? (
        <div className="empty">
          <p>No projects yet.</p>
          <Link to="/todos" className="btn primary">
            <Icon name="plus" size={16} />
            Create a project
          </Link>
        </div>
      ) : (
        <div className="project-grid">
          {projects.map((p) => (
            <ProjectCard key={p.id} project={p} todos={todos.filter((t) => t.projectId === p.id)} showDone={false} limit={6} showAdd onOpenTodo={setOpen} />
          ))}
        </div>
      )}
      {open && <TodoDialog todo={open} onClose={() => setOpen(null)} />}
    </Panel>
  );
}

/** Overdue tasks and everything due in the next seven days, across projects. */
export function DueSoonWidget() {
  const projects = useProjects().data ?? [];
  const todos = useTodos().data ?? [];
  const [open, setOpen] = useState<Todo | null>(null);
  const byId = new Map(projects.map((p) => [p.id, p]));
  const due = todos
    .filter((t) => !t.done && t.dueDate && daysUntil(t.dueDate) <= 7 && !byId.get(t.projectId)?.archived)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || a.priority - b.priority);
  return (
    <Panel title="Due soon" icon="tasks" tag="Next 7 days" actions={<OpenLink />}>
      {due.length === 0 ? (
        <p className="dim">Nothing overdue or due this week.</p>
      ) : (
        <div className="todos">
          {due.map((t) => {
            const p = byId.get(t.projectId);
            return <TodoRow key={t.id} todo={t} editable={!!p && canEdit(p)} onOpen={setOpen} />;
          })}
        </div>
      )}
      {open && <TodoDialog todo={open} onClose={() => setOpen(null)} />}
    </Panel>
  );
}
