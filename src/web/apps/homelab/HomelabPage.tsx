import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { LabLink } from '../../../shared/types';
import { api, errorText } from '../../api';
import { useApiMutation } from '../../hooks';
import { ConfirmButton, Icon, Panel } from '../../ui';
import { ConnectionsPanel } from './connections';
import { LINKS, useLab } from './data';
import { HealthPanel, ServerGlance, UsagePanel, Verdict } from './HealthPanel';
import { ServiceList, ServicesPanel } from './ServicesPanel';

const useLinks = () => useQuery({ queryKey: LINKS[0]!, queryFn: () => api<LabLink[]>('/homelab/links') });

// ---- links -------------------------------------------------------------------

function LinkForm({ link, groups, onDone }: { link?: LabLink; groups: string[]; onDone: () => void }) {
  const save = useApiMutation(
    (body: object) => (link ? api<LabLink>(`/homelab/links/${link.id}`, { method: 'PATCH', body }) : api<LabLink>('/homelab/links', { body })),
    LINKS,
  );
  const remove = useApiMutation(() => api(`/homelab/links/${link!.id}`, { method: 'DELETE' }), LINKS);
  const [f, setF] = useState({ name: link?.name ?? '', url: link?.url ?? '', group: link?.group ?? '', pinned: link?.pinned ?? false });
  const error = save.error ?? remove.error;
  return (
    <form
      className="card col"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(f, { onSuccess: onDone });
      }}
    >
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '1 1 150px' }}>
          <span>Name</span>
          <input className="input" required maxLength={60} autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </label>
        <label className="field" style={{ flex: '2 1 240px' }}>
          <span>Address</span>
          <input className="input" required type="url" placeholder="https://" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
        </label>
        <label className="field" style={{ flex: '1 1 130px' }}>
          <span>Group (optional)</span>
          <input className="input" maxLength={40} list="lab-groups" value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })} />
          <datalist id="lab-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
        </label>
      </div>
      <div className="row between wrap">
        <label className="row small" style={{ gap: 8, minHeight: 44 }}>
          <input type="checkbox" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} />
          Show on Overview
        </label>
        <div className="row wrap" style={{ gap: 8 }}>
          {link && <ConfirmButton label="Delete" confirm="Delete link?" onConfirm={() => remove.mutate(undefined, { onSuccess: onDone })} />}
          <button type="button" className="btn ghost" onClick={onDone}>
            Cancel
          </button>
          <button className="btn primary" disabled={save.isPending}>
            Save
          </button>
        </div>
      </div>
      {error && <p className="error">{errorText(error)}</p>}
    </form>
  );
}

const LinkChip = ({ link }: { link: LabLink }) => (
  <a className="chip" href={link.url} target="_blank" rel="noreferrer" title={link.url} style={{ maxWidth: '100%' }}>
    <span className="ellipsis">{link.name}</span>
  </a>
);

function LinksPanel() {
  const query = useLinks();
  const links = query.data ?? [];
  const groups = [...new Set(links.map((l) => l.group))];
  const [managing, setManaging] = useState(false);
  const [form, setForm] = useState<LabLink | 'new' | null>(null);
  const names = groups.filter(Boolean);
  return (
    <Panel
      title="Other links"
      icon="link"
      actions={
        <>
          {links.length > 0 && (
            <button type="button" className={`chip ${managing ? 'on' : ''}`} aria-pressed={managing} onClick={() => { setManaging(!managing); setForm(null); }}>
              {managing ? 'Done' : 'Edit'}
            </button>
          )}
          <button type="button" className="btn primary" onClick={() => setForm('new')}>
            <Icon name="plus" size={16} />
            Add link
          </button>
        </>
      }
    >
      {query.error && <p className="error">{errorText(query.error)}</p>}
      {form === 'new' && <LinkForm groups={names} onDone={() => setForm(null)} />}
      {query.isSuccess && links.length === 0 && form !== 'new' && <div className="empty"><p>Add anything the list above misses, such as your router.</p></div>}
      {groups.map((g) => (
        <section key={g} className="col" style={{ gap: 8 }} aria-label={g || 'Links'}>
          {g && <h3>{g}</h3>}
          {managing ? (
            <div>
              {links.filter((l) => l.group === g).map((l) =>
                form !== 'new' && form?.id === l.id ? (
                  <LinkForm key={l.id} link={l} groups={names} onDone={() => setForm(null)} />
                ) : (
                  <div className="table-row" key={l.id}>
                    <span className="grow" style={{ flexBasis: 180, overflowWrap: 'anywhere' }}>
                      {l.name}
                      <span className="small dim" style={{ display: 'block' }}>{l.url}</span>
                    </span>
                    {l.pinned && <span className="badge">On Overview</span>}
                    <button type="button" className="btn" aria-label={`Edit ${l.name}`} onClick={() => setForm(l)}>
                      Edit
                    </button>
                  </div>
                ),
              )}
            </div>
          ) : (
            <div className="chips">{links.filter((l) => l.group === g).map((l) => <LinkChip key={l.id} link={l} />)}</div>
          )}
        </section>
      ))}
    </Panel>
  );
}

export function HomelabPage() {
  const lab = useLab();
  return (
    <>
      <HealthPanel lab={lab} />
      <ServicesPanel lab={lab} />
      <UsagePanel lab={lab} />
      <LinksPanel />
      <ConnectionsPanel lab={lab} />
    </>
  );
}

/** Overview widget: what needs a look, the server's figures, the pinned links, then every service. */
export function HomelabWidget() {
  const lab = useLab();
  const pinned = (useLinks().data ?? []).filter((l) => l.pinned);
  return (
    <Panel title="Homelab" icon="server" tag={lab.counts} actions={<Link to="/homelab" className="chip">Details</Link>}>
      <Verdict lab={lab} />
      <ServerGlance lab={lab} />
      {pinned.length > 0 && <div className="chips">{pinned.map((l) => <LinkChip key={l.id} link={l} />)}</div>}
      <ServiceList lab={lab} />
    </Panel>
  );
}
