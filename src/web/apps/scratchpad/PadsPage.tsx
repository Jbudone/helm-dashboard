import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorText } from '../../api';
import { useCreatePad, useDeletePad, usePad, usePads, useSavePad } from '../../hooks';
import { timeAgo } from '../../lib/dates';
import { ConfirmButton, Icon, Modal, ModalHeader, Panel, ShareEditor } from '../../ui';

export function Markdown({ source }: { source: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(source, { async: false, gfm: true, breaks: true })), [source]);
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Local draft of one pad with debounced autosave; adopts server changes when there are no unsaved edits. */
export function usePadDraft(id: string) {
  const pad = usePad(id);
  const save = useSavePad();
  const [title, setTitleState] = useState('');
  const [content, setContentState] = useState('');
  const [dirty, setDirty] = useState(false);
  const latest = useRef({ title, content, dirty });
  latest.current = { title, content, dirty };

  const data = pad.data;
  const editable = !!data && data.role !== 'viewer';

  // Take the server's copy whenever it changes (e.g. an agent appended) and we have no unsaved edits.
  useEffect(() => {
    if (data && !latest.current.dirty) {
      setTitleState(data.title);
      setContentState(data.content);
    }
  }, [data?.id, data?.updatedAt]);

  // Autosave shortly after typing stops.
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => {
      const sent = { title: latest.current.title.trim() || 'Untitled', content: latest.current.content };
      save.mutate(
        { id, ...sent },
        {
          onSuccess: () => {
            const now = latest.current;
            if ((now.title.trim() || 'Untitled') === sent.title && now.content === sent.content) setDirty(false);
          },
        },
      );
    }, 700);
    return () => clearTimeout(t);
  }, [title, content, dirty]);

  // Don't lose the last keystrokes when navigating away.
  useEffect(
    () => () => {
      const now = latest.current;
      if (now.dirty) {
        void api(`/pads/${id}`, { method: 'PATCH', body: { title: now.title.trim() || 'Untitled', content: now.content } }).catch(() => {});
      }
    },
    [id],
  );

  const status = save.error
    ? `Not saved — ${errorText(save.error)}`
    : dirty || save.isPending
      ? 'Saving…'
      : data
        ? `Saved · edited ${timeAgo(data.updatedAt)}`
        : '';

  return {
    pad,
    data,
    editable,
    title,
    content,
    status,
    failed: !!save.error,
    setTitle: (v: string) => (setTitleState(v), setDirty(true)),
    setContent: (v: string) => (setContentState(v), setDirty(true)),
    /** Drop unsaved edits, e.g. right before deleting the pad. */
    discard: () => {
      latest.current.dirty = false;
      setDirty(false);
    },
  };
}

function PadEditor({ id }: { id: string }) {
  const { pad, data, editable, title, content, status, failed, setTitle, setContent, discard } = usePadDraft(id);
  const remove = useDeletePad();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [sharing, setSharing] = useState(false);

  if (pad.error) {
    return (
      <Panel title="Pad" icon="pad">
        <p className="error">{errorText(pad.error)}</p>
      </Panel>
    );
  }
  if (!data) return <Panel title="Pad" icon="pad">{null}</Panel>;

  return (
    <section className="panel rise" aria-label={`Pad: ${data.title}`}>
      <div className="panel-head">
        <label className="grow" style={{ flex: '1 1 240px' }}>
          <span className="sr-only">Pad title</span>
          <input
            className="pad-title"
            value={title}
            maxLength={120}
            readOnly={!editable}
            placeholder="Untitled"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <div className="row wrap" style={{ gap: 8 }}>
          <div className="segs" role="group" aria-label="Editor mode">
            <button type="button" className={`seg ${mode === 'write' ? 'on' : ''}`} aria-pressed={mode === 'write'} onClick={() => setMode('write')}>
              Write
            </button>
            <button type="button" className={`seg ${mode === 'preview' ? 'on' : ''}`} aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>
              Preview
            </button>
          </div>
          <button type="button" className="ibtn" aria-label="Sharing and pad options" onClick={() => setSharing(true)}>
            <Icon name="users" />
          </button>
        </div>
      </div>

      {mode === 'write' ? (
        <label>
          <span className="sr-only">Pad content (markdown)</span>
          <textarea
            className="textarea pad-text"
            value={content}
            readOnly={!editable}
            spellCheck
            placeholder="Write in markdown…"
            onChange={(e) => setContent(e.target.value)}
          />
        </label>
      ) : (
        <Markdown source={content || '_Nothing here yet._'} />
      )}

      <div className="row between wrap small dim" role="status">
        <span className={failed ? 'error' : ''}>{editable ? status : `View only · shared by ${data.owner.displayName}`}</span>
        <span className="mono">{content.length.toLocaleString()} chars</span>
      </div>

      {sharing && (
        <Modal title="Pad options" onClose={() => setSharing(false)}>
          <div className="modal-body">
            <ModalHeader title="Pad options" onClose={() => setSharing(false)} />
            <ShareEditor kind="pads" id={data.id} owner={data.owner} role={data.role} members={data.members} onLeft={() => navigate('/pads')} />
            {remove.error && <p className="error">{errorText(remove.error)}</p>}
            {data.role === 'owner' && (
              <div className="modal-foot" style={{ justifyContent: 'flex-start' }}>
                <ConfirmButton
                  label="Delete pad"
                  confirm="Really delete?"
                  onConfirm={() => {
                    discard();
                    remove.mutate(data.id, { onSuccess: () => navigate('/pads') });
                  }}
                />
              </div>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}

export function PadsPage() {
  const { id } = useParams();
  const pads = usePads();
  const create = useCreatePad();
  const navigate = useNavigate();
  const list = pads.data ?? [];

  // Land on the most recent pad when none is selected (desktop keeps the list beside it).
  useEffect(() => {
    if (!id && list.length > 0) navigate(`/pads/${list[0]!.id}`, { replace: true });
  }, [id, list.length]);

  const newPad = () => create.mutate({ title: 'Untitled' }, { onSuccess: (p) => navigate(`/pads/${p.id}`) });

  return (
    <div className="pads">
      <Panel
        title="Scratchpad"
        icon="pad"
        tag="Pads"
        actions={
          <button type="button" className="ibtn" aria-label="New pad" disabled={create.isPending} onClick={newPad}>
            <Icon name="plus" />
          </button>
        }
      >
        {(pads.error || create.error) && <p className="error">{errorText(pads.error ?? create.error)}</p>}
        {pads.isSuccess && list.length === 0 ? (
          <div className="empty">
            <p>No pads yet.</p>
            <button type="button" className="btn primary" onClick={newPad}>
              <Icon name="plus" size={16} />
              New pad
            </button>
          </div>
        ) : (
          <nav className="list" aria-label="Pads">
            {list.map((p) => (
              <Link key={p.id} to={`/pads/${p.id}`} className={`list-item ${p.id === id ? 'on' : ''}`} aria-current={p.id === id ? 'page' : undefined}>
                <span className="grow col" style={{ gap: 2 }}>
                  <span className="ellipsis" style={{ fontWeight: 500 }}>{p.title}</span>
                  <span className="small ellipsis" style={{ opacity: 0.7 }}>
                    {timeAgo(p.updatedAt)}
                    {p.role !== 'owner' && ` · ${p.owner.displayName}`}
                    {p.role === 'owner' && p.members.length > 0 && ' · shared'}
                  </span>
                </span>
              </Link>
            ))}
          </nav>
        )}
      </Panel>
      {id ? <PadEditor key={id} id={id} /> : null}
    </div>
  );
}

const OPEN_PAD_KEY = 'helm-open-pad';
const remembered = () => {
  try {
    return localStorage.getItem(OPEN_PAD_KEY);
  } catch {
    return null;
  }
};

/** The open pad inside the Overview widget: rendered markdown at rest, raw markdown while focused. */
function InlinePad({ id, startEditing }: { id: string; startEditing: boolean }) {
  const { pad, data, editable, content, status, failed, setContent } = usePadDraft(id);
  const [editing, setEditing] = useState(startEditing);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing || !area.current) return;
    const el = area.current;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);

  if (pad.error) return <p className="error">{errorText(pad.error)}</p>;
  if (!data) return <div className="pad-inline" />;

  return (
    <>
      {editing ? (
        <label>
          <span className="sr-only">{data.title} (markdown)</span>
          <textarea
            ref={area}
            className="textarea pad-inline pad-inline-text"
            value={content}
            spellCheck
            placeholder="Write in markdown…"
            onChange={(e) => setContent(e.target.value)}
            onBlur={() => setEditing(false)}
            onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
          />
        </label>
      ) : (
        <div
          className={`pad-inline pad-inline-view ${editable ? 'editable' : ''}`}
          tabIndex={editable ? 0 : undefined}
          role={editable ? 'textbox' : undefined}
          aria-label={editable ? `${data.title}. Focus to edit.` : undefined}
          aria-multiline={editable ? true : undefined}
          onFocus={(e) => editable && e.target === e.currentTarget && setEditing(true)}
          onClick={(e) => editable && !(e.target as HTMLElement).closest('a') && setEditing(true)}
        >
          {content.trim() ? <Markdown source={content} /> : <p className="dim">{editable ? 'Empty. Click to start writing…' : 'Empty.'}</p>}
        </div>
      )}
      <div className="row between wrap small dim" role="status">
        <span className={failed ? 'error' : ''}>{editable ? status : `View only · shared by ${data.owner.displayName}`}</span>
        <span>{editing ? 'Markdown · Esc to finish' : editable ? 'Click to edit' : ''}</span>
      </div>
    </>
  );
}

/** Overview widget: every pad in a collapsed list on top, with one pad always open below it. */
export function ScratchpadWidget() {
  const pads = usePads();
  const create = useCreatePad();
  const list = pads.data ?? [];
  const [openId, setOpenId] = useState<string | null>(remembered);
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const current = list.find((p) => p.id === openId) ?? list[0];

  const open = (id: string) => {
    setOpenId(id);
    setExpanded(false);
    try {
      localStorage.setItem(OPEN_PAD_KEY, id);
    } catch {}
  };
  const newPad = () =>
    create.mutate(
      { title: list.length ? 'Untitled' : 'Scratch' },
      {
        onSuccess: (p) => {
          setJustCreated(p.id);
          open(p.id);
        },
      },
    );

  return (
    <Panel
      title="Scratchpad"
      icon="pad"
      tag={current ? current.title : 'Pads'}
      actions={
        <>
          {current && (
            <Link to={`/pads/${current.id}`} className="chip">
              Open
            </Link>
          )}
          <button type="button" className="ibtn" aria-label="New pad" disabled={create.isPending} onClick={newPad}>
            <Icon name="plus" />
          </button>
        </>
      }
    >
      {(pads.error || create.error) && <p className="error">{errorText(pads.error ?? create.error)}</p>}

      {list.length > 1 && (
        <div className="pad-picker">
          <button type="button" className="pad-picker-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <span className="tag">All pads · {list.length}</span>
            <Icon name={expanded ? 'up' : 'down'} size={14} />
          </button>
          {expanded && (
            <div className="list">
              {list.map((p) => (
                <button key={p.id} type="button" className={`list-item ${p.id === current?.id ? 'on' : ''}`} aria-pressed={p.id === current?.id} onClick={() => open(p.id)}>
                  <span className="grow ellipsis" style={{ fontWeight: 500 }}>{p.title}</span>
                  <span className="mono small" style={{ opacity: 0.7, whiteSpace: 'nowrap' }}>
                    {p.role !== 'owner' ? `${p.owner.displayName} · ` : ''}
                    {timeAgo(p.updatedAt)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {current ? (
        <InlinePad key={current.id} id={current.id} startEditing={current.id === justCreated} />
      ) : (
        pads.isSuccess && (
          <button type="button" className="pad-inline pad-inline-view editable pad-inline-empty" disabled={create.isPending} onClick={newPad}>
            Click to start writing…
          </button>
        )
      )}
    </Panel>
  );
}
