import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Project, Todo } from '../../../shared/types';
import { errorText } from '../../api';
import { useCreateProject, useProjects, useTodos } from '../../hooks';
import { Icon, Modal, ModalHeader, Panel } from '../../ui';
import { ProjectCard, ProjectDialog, TodoDialog } from './parts';

export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const create = useCreateProject();
  const [name, setName] = useState('');
  return (
    <Modal title="New project" onClose={onClose}>
      <form
        className="modal-body"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ name }, { onSuccess: onClose });
        }}
      >
        <ModalHeader title="New project" onClose={onClose} />
        <label className="field">
          <span>Name</span>
          <input className="input" autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <p className="dim small">Projects are private until you share them from the project's settings.</p>
        {create.error && <p className="error">{errorText(create.error)}</p>}
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={create.isPending}>
            Create
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function TodosPage() {
  const projects = useProjects();
  const todos = useTodos();
  const [params, setParams] = useSearchParams();
  const filter = params.get('project') ?? 'all';
  const [showDone, setShowDone] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [openTodo, setOpenTodo] = useState<Todo | null>(null);
  const [openProject, setOpenProject] = useState<Project | null>(null);
  const [creating, setCreating] = useState(false);

  const all = projects.data ?? [];
  const list = todos.data ?? [];
  const hasArchived = all.some((p) => p.archived);
  const active = all.filter((p) => showArchived || !p.archived);
  const visible = active.filter((p) => filter === 'all' || p.id === filter);
  const openTotal = active.reduce((n, p) => n + p.openCount, 0);
  const pick = (id: string) => setParams(id === 'all' ? {} : { project: id }, { replace: true });

  return (
    <>
      <Panel
        title="Projects & tasks"
        icon="tasks"
        tag="Tasks"
        actions={
          <>
            <button type="button" className={`chip ${showDone ? 'on' : ''}`} aria-pressed={showDone} onClick={() => setShowDone(!showDone)}>
              Show done
            </button>
            {hasArchived && (
              <button type="button" className={`chip ${showArchived ? 'on' : ''}`} aria-pressed={showArchived} onClick={() => setShowArchived(!showArchived)}>
                Archived
              </button>
            )}
            <button type="button" className="btn primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size={16} />
              New project
            </button>
          </>
        }
      >
        {active.length > 0 && (
          <div className="chips">
            <button type="button" className={`chip ${filter === 'all' ? 'on' : ''}`} aria-pressed={filter === 'all'} onClick={() => pick('all')}>
              <span>All</span>
              <span className="n">{openTotal}</span>
            </button>
            {active.map((p) => (
              <button key={p.id} type="button" className={`chip ${filter === p.id ? 'on' : ''}`} aria-pressed={filter === p.id} onClick={() => pick(p.id)}>
                <span className="dot" style={{ background: p.color }} />
                <span>{p.name}</span>
                <span className="n">{p.openCount}</span>
              </button>
            ))}
          </div>
        )}

        {(projects.error || todos.error) && <p className="error">{errorText(projects.error ?? todos.error)}</p>}

        {projects.isSuccess && all.length === 0 ? (
          <div className="empty">
            <p>No projects yet. Create one to start adding tasks.</p>
            <button type="button" className="btn primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size={16} />
              New project
            </button>
          </div>
        ) : (
          <div className="project-grid">
            {visible.map((p) => (
              <ProjectCard
                key={p.id}
                project={p}
                todos={list.filter((t) => t.projectId === p.id)}
                showDone={showDone}
                showAdd
                onOpenTodo={setOpenTodo}
                onOpenProject={setOpenProject}
              />
            ))}
          </div>
        )}
      </Panel>

      {openTodo && <TodoDialog todo={openTodo} onClose={() => setOpenTodo(null)} />}
      {openProject && <ProjectDialog project={openProject} onClose={() => setOpenProject(null)} />}
      {creating && <NewProjectDialog onClose={() => setCreating(false)} />}
    </>
  );
}
