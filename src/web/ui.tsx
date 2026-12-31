import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AccessRole, Member, MemberRole, UserRef } from '../shared/types';
import { errorText } from './api';
import { type ShareKind, useRemoveMember, useSetMember, useUser, useUsers } from './hooks';

// ---- icons (inline stroke SVG, as in the design) -------------------------------

const PATHS: Record<string, ReactNode> = {
  home: <><path d="M4 11l8-7 8 7" /><path d="M6 10v10h12V10" /></>,
  tasks: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M8 12l3 3 5-6" /></>,
  pad: <><path d="M5 4h10l4 4v12H5z" /><path d="M9 12h6M9 16h6M9 8h3" /></>,
  lock: <><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  shield: <><path d="M12 3l8 3v6c0 4.500-3.200 7.800-8 9-4.800-1.200-8-4.500-8-9V6z" /><path d="M9 12l2 2 4-4" /></>,
  server: <><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 7.500h.01M7 16.500h.01" /></>,
  link: <><path d="M10 14a4 4 0 0 0 5.700 0l3.500-3.500a4 4 0 0 0-5.700-5.700L12 6.300" /><path d="M14 10a4 4 0 0 0-5.700 0l-3.500 3.500a4 4 0 0 0 5.700 5.700l1.500-1.500" /></>,
  flame: <path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.2 2-4.2.2 1.4 1 2.2 2 2.2 0-3-.5-5 1-8z" />,
  coin: <><circle cx="12" cy="12" r="9" /><path d="M14.5 9.5c-.5-1-1.400-1.500-2.500-1.500-1.500 0-2.500.8-2.500 2s1 1.700 2.500 2 2.500.8 2.500 2-1 2-2.500 2c-1.100 0-2-.5-2.500-1.500M12 6v2M12 16v2" /></>,
  rss: <><path d="M5 11a8 8 0 0 1 8 8" /><path d="M5 5a14 14 0 0 1 14 14" /><circle cx="6" cy="18" r="1.500" /></>,
  log: <><path d="M4 6h16M4 12h10M4 18h13" /><circle cx="19" cy="12" r="1.500" /></>,
  terminal: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 9l3 3-3 3M13 15h4" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.100 2.100M16.300 16.300l2.100 2.100M5.600 18.400l2.100-2.100M16.300 7.700l2.100-2.100" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.500-3.500" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  dots: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  eye: <><path d="M2 12s3.600-7 10-7 10 7 10 7-3.600 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><path d="M3 3l18 18" /><path d="M10.600 5.100A10.500 10.500 0 0 1 12 5c6.400 0 10 7 10 7a17 17 0 0 1-3.200 4.200M6.600 6.600C3.900 8.400 2 12 2 12s3.600 7 10 7c1.600 0 3-.4 4.300-1" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
  users: <><circle cx="9" cy="8" r="3.500" /><path d="M2.500 20c.5-3.500 3-5.500 6.500-5.500s6 2 6.500 5.500" /><path d="M16 4.800a3.500 3.500 0 0 1 0 6.400M18 14.800c2 .7 3.200 2.400 3.500 5.200" /></>,
  trash: <><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></>,
  bulb: <><path d="M9 18h6M10 21h4" /><path d="M8.500 14.500a6 6 0 1 1 7 0c-.6.5-.8 1-.8 1.500H9.300c0-.5-.2-1-.8-1.500z" /></>,
  chevron: <path d="M9 6l6 6-6 6" />,
  expand: <path d="M4 12h16M4 12l4-4M4 12l4 4M20 12l-4-4M20 12l-4 4" />,
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

export function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2l8.500 5v10L12 22l-8.500-5V7z" />
      <path d="M12 8l4 2.300v4.400L12 17l-4-2.300v-4.400z" />
    </svg>
  );
}

// ---- layout bits -----------------------------------------------------------------

export function Panel(props: {
  title: string;
  icon?: IconName;
  tag?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel rise ${props.className ?? ''}`} aria-label={props.title}>
      <div className="panel-head">
        <div className="panel-title">
          {props.icon && <Icon name={props.icon} size={22} />}
          <h2>{props.title}</h2>
          {props.tag && <span className="tag">{props.tag}</span>}
        </div>
        {props.actions && <div className="row wrap" style={{ gap: 8 }}>{props.actions}</div>}
      </div>
      {props.children}
    </section>
  );
}

export function Modal(props: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${props.className ?? ''}`}
      aria-label={props.title}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) props.onClose(); // click on the backdrop
      }}
    >
      {props.children}
    </dialog>
  );
}

export function ModalHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="row between">
      <h2>{title}</h2>
      <button type="button" className="ibtn bare" aria-label="Close" onClick={onClose}>
        <Icon name="x" />
      </button>
    </div>
  );
}

/** A button that asks for a second click before doing something destructive. */
export function ConfirmButton(props: { label: string; confirm: string; onConfirm: () => void; disabled?: boolean }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      type="button"
      className="btn danger"
      disabled={props.disabled}
      onClick={() => (armed ? props.onConfirm() : setArmed(true))}
    >
      <Icon name="trash" size={16} />
      {armed ? props.confirm : props.label}
    </button>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      <Icon name="copy" size={16} />
      {done ? 'Copied' : label}
    </button>
  );
}

// ---- sharing ---------------------------------------------------------------------

export function ShareEditor(props: {
  kind: ShareKind;
  id: string;
  owner: UserRef;
  role: AccessRole;
  members: Member[];
  onLeft?: () => void;
}) {
  const me = useUser();
  const users = useUsers();
  const setMember = useSetMember(props.kind);
  const removeMember = useRemoveMember(props.kind);
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<MemberRole>('editor');
  const isOwner = props.role === 'owner';
  const taken = new Set([props.owner.id, ...props.members.map((m) => m.id)]);
  const candidates = (users.data ?? []).filter((u) => !taken.has(u.id));
  const error = setMember.error ?? removeMember.error;

  return (
    <div className="col" style={{ gap: 8 }}>
      <span className="label">Shared with</span>
      <div>
        <div className="table-row" style={{ borderTop: 0 }}>
          <span className="grow">{props.owner.displayName}</span>
          <span className="badge">owner</span>
        </div>
        {props.members.map((m) => (
          <div className="table-row" key={m.id}>
            <span className="grow">
              {m.displayName} <span className="dim small">@{m.username}</span>
            </span>
            {isOwner ? (
              <>
                <select
                  className="select"
                  style={{ width: 110 }}
                  aria-label={`Role for ${m.displayName}`}
                  value={m.role}
                  onChange={(e) => setMember.mutate({ id: props.id, userId: m.id, role: e.target.value as MemberRole })}
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button
                  type="button"
                  className="ibtn"
                  aria-label={`Remove ${m.displayName}`}
                  onClick={() => removeMember.mutate({ id: props.id, userId: m.id })}
                >
                  <Icon name="x" />
                </button>
              </>
            ) : (
              <span className="badge">{m.role}</span>
            )}
          </div>
        ))}
      </div>

      {isOwner &&
        (candidates.length > 0 ? (
          <form
            className="row wrap"
            style={{ gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (userId) setMember.mutate({ id: props.id, userId, role }, { onSuccess: () => setUserId('') });
            }}
          >
            <select className="select grow" style={{ flex: '1 1 160px' }} aria-label="Person to share with" value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">Add someone…</option>
              {candidates.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} (@{u.username})
                </option>
              ))}
            </select>
            <select className="select" style={{ width: 110 }} aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as MemberRole)}>
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
            </select>
            <button className="btn" disabled={!userId || setMember.isPending}>
              Share
            </button>
          </form>
        ) : (
          props.members.length === 0 && <p className="dim small">Private to you. Invite friends from Settings to share with them.</p>
        ))}

      {!isOwner && (
        <div>
          <button
            type="button"
            className="btn danger"
            onClick={() => removeMember.mutate({ id: props.id, userId: me.id }, { onSuccess: props.onLeft })}
          >
            Leave
          </button>
        </div>
      )}
      {error && <p className="error">{errorText(error)}</p>}
    </div>
  );
}
