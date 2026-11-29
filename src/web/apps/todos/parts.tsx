import { useRef, useState } from 'react';
import type { Project, Todo } from '../../../shared/types';
import { errorText } from '../../api';
import {
  useCreateTodo,
  useDeleteProject,
  useDeleteTodo,
  useProjects,
  useUpdateProject,
  useUpdateTodo,
} from '../../hooks';
import { dueLabel } from '../../lib/dates';
import { ConfirmButton, Icon, Modal, ModalHeader, ShareEditor } from '../../ui';

export const PROJECT_COLORS = ['#4fd6ee', '#a58bff', '#ffb454', '#5ee6a0', '#ff8fd0', '#ff6b7a'];
export const canEdit = (p: Project) => p.role !== 'viewer';

export const footnoteLines = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

export function TodoRow({ todo, editable, onOpen }: { todo: Todo; editable: boolean; onOpen: (t: Todo) => void }) {
  const update = useUpdateTodo();
  const due = dueLabel(todo.dueDate);
  const notes = footnoteLines(todo.footnotes);
  return (
    <div className={`todo ${todo.done ? 'done' : ''}`}>
      <button
        type="button"
        className="todo-check"
        disabled={!editable}
        aria-pressed={todo.done}
        aria-label={`${todo.done ? 'Reopen' : 'Complete'}: ${todo.title}`}
        onClick={() => update.mutate({ id: todo.id, done: !todo.done })}
      >
        <span className="box">
          <svg className="ck" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.500 4.500L19 7.500" />
          </svg>
        </span>
      </button>
      <button type="button" className="todo-body" aria-label={`Open: ${todo.title}`} onClick={() => onOpen(todo)}>
        <span className="todo-text">
          <span className="todo-title">{todo.title}</span>
          {notes.length > 0 && (
            <ol className="footnotes">
              {notes.map((n, i) => (
                <li key={i}>
                  <sup>{i + 1}</sup>
                  {n}
                </li>
              ))}
            </ol>
          )}
        </span>
        <span className="todo-meta">
          <span className={`pri p${todo.priority}`}>P{todo.priority}</span>
          {due && <span className={`due ${todo.done ? '' : due.tone}`}>{due.label}</span>}
        </span>
      </button>
    </div>
  );
}

/** Bottom row of a project card: a button that opens a small inline form, which stays open for the next task. */
export function AddTodo({ projectId }: { projectId: string }) {
  const create = useCreateTodo();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [footnotes, setFootnotes] = useState('');
  const [priority, setPriority] = useState(3);
  const [dueDate, setDueDate] = useState('');
  const titleRef = useRef<HTMLInputElement>(null);

  if (!open) {
    return (
      <button type="button" className="add-todo-btn" onClick={() => setOpen(true)}>
        <Icon name="plus" size={16} />
        Add task
      </button>
    );
  }

  return (
    <form
      className="add-todo"
      onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false))}
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        create.mutate(
          { projectId, title, footnotes, priority, dueDate: dueDate || null },
          {
            onSuccess: () => {
              setTitle('');
              setFootnotes('');
              setDueDate('');
              setPriority(3);
              titleRef.current?.focus();
            },
          },
        );
      }}
    >
      {/* Laid out like the task it will become: box, title, a quieter second line. */}
      <span className="add-todo-box" aria-hidden="true" />
      <div className="add-todo-fields">
        <div className="add-todo-head">
          <input ref={titleRef} className="add-todo-title" autoFocus placeholder="Task name" aria-label="Task name" value={title} maxLength={500} onChange={(e) => setTitle(e.target.value)} />
          <button className="add-todo-go" disabled={create.isPending || !title.trim()}>
            Add
            <span className="kbd" aria-hidden="true">↵</span>
          </button>
          <button type="button" className="add-todo-x" aria-label="Close add task" onClick={() => setOpen(false)}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <input className="add-todo-desc" placeholder="Description" aria-label="Description (optional)" value={footnotes} maxLength={1000} onChange={(e) => setFootnotes(e.target.value)} />
        <div className="add-todo-meta">
          <div className="add-todo-pri" role="group" aria-label="Priority">
            {[1, 2, 3].map((p) => (
              <button key={p} type="button" className={`pri p${p} ${priority === p ? 'on' : ''}`} aria-pressed={priority === p} onClick={() => setPriority(p)}>
                P{p}
              </button>
            ))}
          </div>
          <label className={`add-todo-due ${dueDate ? 'set' : ''}`}>
            {!dueDate && <span>Due date</span>}
            <input type="date" aria-label="Due date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
        </div>
        {create.error && <p className="error">{errorText(create.error)}</p>}
      </div>
    </form>
  );
}

export function TodoDialog({ todo, onClose }: { todo: Todo; onClose: () => void }) {
  const projects = useProjects().data ?? [];
  const project = projects.find((p) => p.id === todo.projectId);
  const editable = !!project && canEdit(project);
  const update = useUpdateTodo();
  const remove = useDeleteTodo();
  const [title, setTitle] = useState(todo.title);
  const [priority, setPriority] = useState(todo.priority);
  const [dueDate, setDueDate] = useState(todo.dueDate ?? '');
  const [footnotes, setFootnotes] = useState(todo.footnotes);
  const [projectId, setProjectId] = useState(todo.projectId);
  const targets = projects.filter((p) => (canEdit(p) && !p.archived) || p.id === todo.projectId);

  return (
    <Modal title="Edit task" onClose={onClose}>
      <form
        className="modal-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (!editable) return onClose();
          update.mutate(
            { id: todo.id, title, priority, dueDate: dueDate || null, footnotes, projectId },
            { onSuccess: onClose },
          );
        }}
      >
        <ModalHeader title={editable ? 'Edit task' : 'Task'} onClose={onClose} />
        <fieldset disabled={!editable} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }} className="col">
          <label className="field">
            <span>Task</span>
            <input className="input" value={title} maxLength={500} required onChange={(e) => setTitle(e.target.value)} />
          </label>
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            <div className="field">
              <span id="pri-label">Priority</span>
              <div className="segs" role="group" aria-labelledby="pri-label">
                {([1, 2, 3] as const).map((p) => (
                  <button key={p} type="button" className={`seg ${priority === p ? 'on' : ''}`} aria-pressed={priority === p} onClick={() => setPriority(p)}>
                    P{p}
                  </button>
                ))}
              </div>
            </div>
            <label className="field" style={{ flex: '1 1 150px' }}>
              <span>Due date</span>
              <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </label>
            <label className="field" style={{ flex: '1 1 150px' }}>
              <span>Project</span>
              <select className="select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                {targets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            <span>Footnotes — one per line</span>
            <textarea className="textarea" rows={4} value={footnotes} maxLength={10000} onChange={(e) => setFootnotes(e.target.value)} />
          </label>
        </fieldset>
        {(update.error || remove.error) && <p className="error">{errorText(update.error ?? remove.error)}</p>}
        {editable ? (
          <div className="modal-foot">
            <span className="grow">
              <ConfirmButton label="Delete" confirm="Really delete?" onConfirm={() => remove.mutate(todo.id, { onSuccess: onClose })} />
            </span>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn primary" disabled={update.isPending}>
              Save
            </button>
          </div>
        ) : (
          <p className="dim small">You have view-only access to this project.</p>
        )}
      </form>
    </Modal>
  );
}

export function ProjectDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const live = useProjects().data?.find((p) => p.id === project.id) ?? project;
  const isOwner = live.role === 'owner';
  const update = useUpdateProject();
  const remove = useDeleteProject();
  const [name, setName] = useState(live.name);
  const [color, setColor] = useState(live.color);

  return (
    <Modal title="Project" onClose={onClose}>
      <div className="modal-body">
        <ModalHeader title={isOwner ? 'Project settings' : live.name} onClose={onClose} />
        {isOwner && (
          <form
            className="col"
            onSubmit={(e) => {
              e.preventDefault();
              update.mutate({ id: live.id, name, color });
            }}
          >
            <label className="field">
              <span>Name</span>
              <input className="input" value={name} maxLength={80} required onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="field">
              <span id="color-label">Color</span>
              <div className="swatches" role="group" aria-labelledby="color-label">
                {PROJECT_COLORS.map((c) => (
                  <button key={c} type="button" className={`swatch ${color.toLowerCase() === c ? 'on' : ''}`} aria-label={`Color ${c}`} aria-pressed={color.toLowerCase() === c} onClick={() => setColor(c)}>
                    <i style={{ background: c }} />
                  </button>
                ))}
              </div>
            </div>
            <div>
              <button className="btn primary" disabled={update.isPending || (name === live.name && color === live.color)}>
                Save
              </button>
            </div>
          </form>
        )}
        <ShareEditor kind="projects" id={live.id} owner={live.owner} role={live.role} members={live.members} onLeft={onClose} />
        {(update.error || remove.error) && <p className="error">{errorText(update.error ?? remove.error)}</p>}
        {isOwner && (
          <div className="modal-foot" style={{ justifyContent: 'space-between' }}>
            <ConfirmButton
              label="Delete project"
              confirm={`Delete with ${live.totalCount} task${live.totalCount === 1 ? '' : 's'}?`}
              onConfirm={() => remove.mutate(live.id, { onSuccess: onClose })}
            />
            <button type="button" className="btn" onClick={() => update.mutate({ id: live.id, archived: !live.archived }, { onSuccess: onClose })}>
              {live.archived ? 'Unarchive' : 'Archive'}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** One project card: header, progress, todos, and the add row. */
export function ProjectCard(props: {
  project: Project;
  todos: Todo[];
  showDone: boolean;
  limit?: number;
  onOpenTodo: (t: Todo) => void;
  onOpenProject?: (p: Project) => void;
  showAdd?: boolean;
}) {
  const { project: p } = props;
  const done = props.todos.filter((t) => t.done).length;
  const pct = props.todos.length ? Math.round((done / props.todos.length) * 100) : 0;
  const visible = props.todos.filter((t) => props.showDone || !t.done);
  const shown = props.limit ? visible.slice(0, props.limit) : visible;
  const shared = p.members.length > 0 || p.role !== 'owner';

  return (
    <div className="card project">
      <div className="project-head">
        <div className="row" style={{ gap: 10 }}>
          <span className="dot" style={{ background: p.color }} />
          <h3 className="grow ellipsis">{p.name}</h3>
          {shared && (
            <span className="badge" title={p.role === 'owner' ? `Shared with ${p.members.map((m) => m.displayName).join(', ')}` : `Shared by ${p.owner.displayName} · ${p.role}`}>
              <Icon name="users" size={12} />
              {p.role === 'owner' ? p.members.length : p.owner.displayName}
            </span>
          )}
          <span className="mono small dim">
            {done}/{props.todos.length}
          </span>
          {props.onOpenProject && (
            <button type="button" className="ibtn bare" style={{ margin: '-10px -8px -10px -6px' }} aria-label={`Settings for ${p.name}`} onClick={() => props.onOpenProject!(p)}>
              <Icon name="more" />
            </button>
          )}
        </div>
        <div className="meter">
          <i style={{ width: `${pct}%`, background: p.color }} />
        </div>
      </div>
      <div className="todos">
        {shown.map((t) => (
          <TodoRow key={t.id} todo={t} editable={canEdit(p)} onOpen={props.onOpenTodo} />
        ))}
        {visible.length === 0 && <p className="dim small" style={{ padding: '6px 8px' }}>{props.todos.length ? 'All done.' : 'No tasks yet.'}</p>}
        {shown.length < visible.length && <p className="dim small" style={{ padding: '6px 8px' }}>+ {visible.length - shown.length} more</p>}
      </div>
      {props.showAdd && canEdit(p) && !p.archived && <AddTodo projectId={p.id} />}
    </div>
  );
}
