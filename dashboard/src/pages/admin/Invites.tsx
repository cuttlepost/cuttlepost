import { useEffect, useState } from "react";
import { Loader2, Ticket, Trash2 } from "lucide-react";
import { api, type Invite } from "../../api";
import { ConfirmDialog, CopyButton, EmptyState, TableSkeleton, useToast } from "../../ui";

type FreshGuard = <T>(operation: () => Promise<T>, retry: () => Promise<void>) => Promise<{ ok: true; value: T } | { ok: false }>;

const LIFETIMES = [
  { days: 1, label: "1 day" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
] as const;

const STATUS_BADGE: Record<Invite["status"], { className: string; label: string }> = {
  active: { className: "badge-green", label: "Active" },
  used: { className: "badge-blue", label: "Used" },
  revoked: { className: "badge-red", label: "Revoked" },
  expired: { className: "badge-muted", label: "Expired" },
};

const formatDateTime = (ts: number) => new Date(ts).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function Invites({ freshGuard, registrationOpen }: { freshGuard: FreshGuard; registrationOpen: boolean }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [note, setNote] = useState("");
  const [days, setDays] = useState<number>(7);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ id: number; url: string; note: string | null; expires_at: number } | null>(null);
  const [revoking, setRevoking] = useState<Invite | null>(null);

  const activeCount = invites?.filter(i => i.status === "active").length ?? 0;

  async function load() {
    try {
      setInvites((await api.adminInvites()).invites);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }

  useEffect(() => { load(); }, []);

  async function create() {
    const result = await freshGuard(() => api.adminCreateInvite({ note: note.trim(), expires_in_days: days }), create);
    if (!result.ok) return;
    setCreated(result.value);
    setNote("");
    await load();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      await create();
    } catch (err: any) {
      toast(err.message || "Failed to create invite", "error");
    } finally {
      setCreating(false);
    }
  }

  async function revoke(invite: Invite) {
    try {
      await api.adminRevokeInvite(invite.id);
      if (created?.id === invite.id) setCreated(null);
      toast("Invite revoked", "success");
    } catch (err: any) {
      toast(err.message || "Failed to revoke invite", "error");
    }
    await load();
  }

  return (
    <>
    <div className={`card admin-panel-card stagger-3 ${open ? "is-open" : ""}`}>
      <div className="card-header admin-section-header admin-collapsible-header" onClick={() => setOpen(!open)}>
        <div>
          <span className="card-title admin-section-title">
            <Ticket size={18} /> Invites
          </span>
          <p className="admin-section-subtitle">One-use links that let someone create an account while registration is closed.</p>
        </div>
        <button className="admin-panel-toggle" type="button" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
          {invites && `${activeCount} active · `}{open ? "Hide" : "Show"}
        </button>
      </div>
      {open && (
        <div className="card-body">
          {registrationOpen && (
            <div className="callout invite-callout">
              <strong>Registration is open.</strong> Anyone can sign up without an invite. Turn off User Registration in System Settings to make this instance invite-only.
            </div>
          )}

          <form onSubmit={submit} className="form-strip admin-domain-form">
            <div className="field grow">
              <label className="field-label" htmlFor="invite-note">Private note (optional)</label>
              <input
                id="invite-note"
                className="input"
                type="text"
                placeholder="Who is it for? Only you see this"
                maxLength={100}
                autoComplete="off"
                value={note}
                onChange={e => setNote(e.target.value)}
                disabled={creating}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="invite-days">Expires after</label>
              <select id="invite-days" className="input" value={days} onChange={e => setDays(Number(e.target.value))} disabled={creating}>
                {LIFETIMES.map(l => <option key={l.days} value={l.days}>{l.label}</option>)}
              </select>
            </div>
            <button className="btn btn-primary" type="submit" disabled={creating}>
              {creating && <Loader2 size={14} className="spin" />} {creating ? "Creating…" : "Create invite"}
            </button>
          </form>

          {created && (
            <div className="invite-created" role="status">
              <div className="invite-created-title">
                Invite ready{created.note && <> for <strong>{created.note}</strong></>}
              </div>
              <div className="invite-link-row">
                <code className="invite-link">{created.url}</code>
                <CopyButton text={created.url} label="Copy link" mono={false} className="btn btn-primary btn-sm" />
              </div>
              <p className="form-help">
                Copy it now: the link is not stored and will not be shown again. It works for one account, until {formatDateTime(created.expires_at)}.
              </p>
            </div>
          )}

          <div className="table-wrap table-wrap-stack invite-table">
            {loadError ? (
              <EmptyState icon={<Ticket size={40} />} title="Could not load invites" body="Reload the page to try again." />
            ) : invites?.length === 0 ? (
              <EmptyState icon={<Ticket size={40} />} title="No invites yet" body="Create one above and send the link to someone you want on this instance." />
            ) : (
              <table className="dossier dossier-stack">
                <thead>
                  <tr>
                    <th>For</th>
                    <th>Status</th>
                    <th>Created</th>
                    <th>Expires</th>
                    <th className="th-actions"></th>
                  </tr>
                </thead>
                {!invites ? <TableSkeleton cols={5} rows={2} /> : (
                  <tbody>
                    {invites.map(i => (
                      <tr key={i.id}>
                        <td data-label="For">{i.note ? <span className="invite-note">{i.note}</span> : <span className="muted-italic">No note</span>}</td>
                        <td data-label="Status">
                          <span className={`badge ${STATUS_BADGE[i.status].className}`}>{STATUS_BADGE[i.status].label}</span>
                          {i.used_by !== null && i.used_at !== null && (
                            <span className="row-note badge-adjacent">User #{i.used_by}, {new Date(i.used_at).toLocaleDateString()}</span>
                          )}
                        </td>
                        <td data-label="Created"><span className="text-muted">{new Date(i.created_at).toLocaleDateString()}</span></td>
                        <td data-label="Expires"><span className="text-muted">{i.status === "active" ? formatDateTime(i.expires_at) : "n/a"}</span></td>
                        <td>
                          {i.status === "active" && (
                            <div className="table-actions">
                              <button className="btn-icon danger" type="button" onClick={() => setRevoking(i)} title="Revoke invite" aria-label={`Revoke invite${i.note ? ` for ${i.note}` : ""}`}>
                                <Trash2 size={16} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                )}
              </table>
            )}
          </div>
        </div>
      )}
    </div>
      {revoking && (
        <ConfirmDialog
          title="Revoke invite"
          body={`The link${revoking.note ? ` for ${revoking.note}` : ""} will stop working immediately. This cannot be undone.`}
          confirmLabel="Revoke"
          onConfirm={() => { revoke(revoking); setRevoking(null); }}
          onCancel={() => setRevoking(null)}
        />
      )}
    </>
  );
}
