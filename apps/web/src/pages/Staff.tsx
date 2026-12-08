import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ROLES, roleLabel, toE164, type RoleKey } from '@school/core/browser';
import { api, errorText } from '../lib/api';
import { dateTime } from '../lib/format';
import { sentText, useChannels } from '../lib/messages';
import { useMe } from '../lib/session';
import type { MessageChannel, SentTo, StaffMember } from '../lib/types';
import { SendBy } from '../components/SendBy';
import { SendReset } from '../components/SendReset';
import { Icon } from '../components/Icon';
import { Avatar, CopyButton, Empty, Modal, Notice, Page, Spinner } from '../components/ui';

interface Data {
  staff: StaffMember[];
  canManage: boolean;
  canManagePrincipal: boolean;
}

const STAFF_ROLES = ROLES.filter((r) => r.staff);

export function Staff() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['staff'], queryFn: () => api<Data>('/api/staff') });
  const [editing, setEditing] = useState<StaffMember | 'new' | null>(null);
  const [link, setLink] = useState<InviteLink | null>(null);
  const [reinviting, setReinviting] = useState<StaffMember | null>(null);
  const [resetting, setResetting] = useState<StaffMember | null>(null);
  const channels = useChannels();

  return (
    <Page
      title="Staff"
      eyebrow={q.data ? `${q.data.staff.length} people` : ''}
      actions={
        q.data?.canManage && (
          <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
            <Icon name="plus" size={18} /> Invite staff
          </button>
        )
      }
    >
      {q.isPending && <Spinner />}
      {q.error && <Notice tone="bad">{q.error.message}</Notice>}
      {link && (
        <Notice tone="ok">
          {link.sent ? (
            <p>
              {sentText(link.sent, channels.data?.[link.sent.channel] === 'test')} It lets <strong>{link.name}</strong> set a password and works for 7 days. You can also copy it:
            </p>
          ) : (
            <p>
              Send this link to <strong>{link.name}</strong>. It lets them set a password and works for 7 days.
            </p>
          )}
          <p className="tiny num" style={{ wordBreak: 'break-all', margin: '8px 0' }}>{link.url}</p>
          <CopyButton text={link.url} />
        </Notice>
      )}
      {q.data && q.data.staff.length === 0 && <Empty>No staff yet.</Empty>}
      {q.data && q.data.staff.length > 0 && (
        <section className="card card-flush">
          <div className="table-wrap">
            <table className="table" style={{ minWidth: 720 }}>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Roles</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last sign-in</th>
                  {q.data.canManage && <th scope="col"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {q.data.staff.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <div className="name-cell">
                        <Avatar name={s.name} />
                        <div>
                          <p className="small strong">{s.name}{s.id === me?.user.id && <span className="muted"> (you)</span>}</p>
                          <p className="tiny muted">{s.email}</p>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="row-center" style={{ gap: 6 }}>
                        {s.roles.map((r) => <span key={r} className="badge badge-accent">{roleLabel(r)}</span>)}
                        {s.classTeacherOf.length > 0 && <span className="tiny muted">Class teacher of {s.classTeacherOf.join(', ')}</span>}
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${s.status === 'ACTIVE' ? 'badge-ok' : s.status === 'INVITED' ? 'badge-warn' : 'badge-muted'}`}>
                        {s.status === 'ACTIVE' ? 'Active' : s.status === 'INVITED' ? 'Invite pending' : 'Suspended'}
                      </span>
                    </td>
                    <td className="small muted">{s.lastLoginAt ? dateTime(s.lastLoginAt) : 'Never'}</td>
                    {q.data.canManage && (
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button type="button" className="btn btn-ghost" onClick={() => setEditing(s)}>Edit</button>
                        {s.status === 'INVITED' && (
                          <button type="button" className="btn btn-ghost" onClick={() => { setLink(null); setReinviting(s); }}>New link</button>
                        )}
                        {s.status === 'ACTIVE' && s.id !== me?.user.id && (!s.roles.includes('PRINCIPAL') || q.data.canManagePrincipal) && (
                          <button type="button" className="btn btn-ghost" onClick={() => setResetting(s)}>Reset password</button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {editing && q.data && (
        <StaffForm
          initial={editing === 'new' ? null : editing}
          isSelf={editing !== 'new' && editing.id === me?.user.id}
          canPrincipal={q.data.canManagePrincipal}
          onClose={() => setEditing(null)}
          onInvited={(l) => {
            setEditing(null);
            setLink(l);
            void qc.invalidateQueries({ queryKey: ['staff'] });
          }}
        />
      )}
      {resetting && (
        <SendReset name={resetting.name} email={resetting.email} phone={resetting.phone} path={`/api/staff/${resetting.id}/reset`} onClose={() => setResetting(null)} />
      )}
      {reinviting && (
        <Reinvite
          member={reinviting}
          onClose={() => setReinviting(null)}
          onDone={(l) => {
            setReinviting(null);
            setLink(l);
          }}
        />
      )}
    </Page>
  );
}

function StaffForm({
  initial,
  isSelf,
  canPrincipal,
  onClose,
  onInvited,
}: {
  initial: StaffMember | null;
  isSelf: boolean;
  canPrincipal: boolean;
  onClose: () => void;
  onInvited: (l: InviteLink) => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(initial?.name ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  // Staff roles only: a Parent role comes from the student's profile and stays as it is.
  const [roles, setRoles] = useState<RoleKey[]>(initial?.roles.filter((r) => STAFF_ROLES.some((x) => x.key === r)) ?? ['SUBJECT_TEACHER']);
  const [status, setStatus] = useState(initial?.status ?? 'ACTIVE');
  const [sendBy, setSendBy] = useState<MessageChannel | ''>('');
  const channels = useChannels();
  const phoneOk = toE164(phone) ? phone : '';

  const save = useMutation({
    mutationFn: async () => {
      if (!initial) {
        const body = { name, email, phone, roles, ...(sendBy ? { sendBy } : {}) };
        return api<{ inviteUrl: string; sent: SentTo | null }>('/api/staff', { method: 'POST', body });
      }
      const body: Record<string, unknown> = { name, phone };
      if (!isSelf) {
        body.roles = roles;
        if (initial.status !== 'INVITED') body.status = status;
      }
      await api(`/api/staff/${initial.id}`, { method: 'PATCH', body });
      return null;
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['staff'] });
      if (res) onInvited({ name, url: res.inviteUrl, sent: res.sent });
      else onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <Modal title={initial ? `Edit ${initial.name}` : 'Invite a member of staff'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {save.error && <Notice tone="bad">{save.error.message}</Notice>}
        <div className="form-grid">
          <label className="field">Full name<input className="input" value={name} onChange={(e) => setName(e.target.value)} required /></label>
          <label className="field">Email<input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={!!initial} required /></label>
          <label className="field">Phone<input className="input" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        </div>
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 0 }} disabled={isSelf}>
          <legend className="small strong" style={{ marginBottom: 6 }}>Roles{isSelf && <span className="muted"> (you can't change your own)</span>}</legend>
          {STAFF_ROLES.map((r) => {
            const locked = r.key === 'PRINCIPAL' && !canPrincipal;
            return (
              <label key={r.key} className="check" style={{ opacity: locked ? 0.6 : 1 }}>
                <input
                  type="checkbox"
                  checked={roles.includes(r.key)}
                  disabled={locked}
                  onChange={(e) => setRoles((rs) => (e.target.checked ? [...rs, r.key] : rs.filter((x) => x !== r.key)))}
                />
                {r.label}
              </label>
            );
          })}
        </fieldset>
        {!initial && <SendBy channels={channels.data} value={sendBy} onChange={setSendBy} to={{ EMAIL: email.trim(), SMS: phoneOk, WHATSAPP: phoneOk }} />}
        {initial && initial.status !== 'INVITED' && !isSelf && (
          <label className="field">
            Account
            <select className="select" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended (signs out at once)</option>
            </select>
          </label>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={save.isPending || roles.length === 0}>{save.isPending ? 'Saving…' : initial ? 'Save' : 'Create invite link'}</button>
        </div>
      </form>
    </Modal>
  );
}

interface InviteLink {
  name: string;
  url: string;
  sent: SentTo | null;
}

/** A fresh invite link for someone who hasn't set a password, optionally sent to them. */
function Reinvite({ member, onClose, onDone }: { member: StaffMember; onClose: () => void; onDone: (l: InviteLink) => void }) {
  const [sendBy, setSendBy] = useState<MessageChannel | ''>('');
  const channels = useChannels();
  const phone = toE164(member.phone) ? member.phone : '';
  const save = useMutation({
    mutationFn: () => api<{ inviteUrl: string; sent: SentTo | null }>(`/api/staff/${member.id}/invite`, { method: 'POST', body: sendBy ? { sendBy } : {} }),
    onSuccess: (r) => onDone({ name: member.name, url: r.inviteUrl, sent: r.sent }),
  });
  return (
    <Modal title={`New invite link for ${member.name}`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.error && <Notice tone="bad">{errorText(save.error)}</Notice>}
        <p className="small">The new link works for 7 days. Earlier links keep working until they expire or a password is set.</p>
        <SendBy channels={channels.data} value={sendBy} onChange={setSendBy} to={{ EMAIL: member.email, SMS: phone, WHATSAPP: phone }} />
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Create link'}</button>
        </div>
      </form>
    </Modal>
  );
}
