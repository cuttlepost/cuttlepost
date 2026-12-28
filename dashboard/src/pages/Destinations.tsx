import { useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, LockKeyhole, PlayCircle, Send, Trash2 } from "lucide-react";
import { api, type Destination } from "../api";
import { PgpKeyDialog } from "../components/PgpKeyDialog";
import { ResendButton } from "../components/ResendButton";
import { formatDate, verifiedDefault } from "../lib/aliases";
import { friendlyError } from "../lib/errors";
import { useDestinations } from "../lib/useDestinations";
import { ConfirmDialog, EmptyState, Notice, TableSkeleton, useToast } from "../ui";

function pausedReason(d: Destination): string {
  if (d.suppression_reason === "complaint") return "A forwarded email was marked as spam here, so forwarding stopped. Ask whoever runs this server to turn it back on.";
  if (d.suppression_class === "soft") return "This inbox kept rejecting mail, maybe because it was full. Resume once that's fixed.";
  return "This inbox doesn't accept mail. Check that the address exists, then ask whoever runs this server to turn it back on.";
}

export function Destinations() {
  const { toast } = useToast();
  const { destinations, failed, undeliverable, refresh, add, remove } = useDestinations();
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [pgpTarget, setPgpTarget] = useState<Destination | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<Destination | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    if (await add(email.trim())) {
      setEmail("");
      toast("Check that inbox for a confirmation link", "success");
    }
    setSubmitting(false);
  }

  async function confirmRemoval() {
    if (!pendingRemoval) return;
    const target = pendingRemoval;
    setPendingRemoval(null);
    if (await remove(target.id)) toast(`${target.email} removed`, "success");
  }

  async function setDefault(id: number) {
    try {
      await api.setDefaultDestination(id);
      await refresh();
      toast("Default inbox changed", "success");
    } catch (err) {
      toast(friendlyError(err, "Couldn't change the default inbox. Try again in a moment."), "error");
    }
  }

  async function unsuppress(id: number) {
    try {
      await api.unsuppressDestination(id);
      await refresh();
      toast("Forwarding resumed", "success");
    } catch (err) {
      toast(friendlyError(err, "Couldn't resume forwarding. Try again in a moment."), "error");
    }
  }

  const rows = destinations ?? [];
  const waiting = rows.some(d => d.verified_at === null && !d.suppressed_at);
  const needsDefault = rows.some(d => d.verified_at !== null) && !verifiedDefault(rows);

  return (
    <div>
      <div className="page-header">
        <div className="page-title-row"><h1 className="page-title">Destinations</h1></div>
        <p className="page-subtitle">
          Your real inboxes, where aliases deliver mail. People who email an alias never see these. Your <strong>default</strong> inbox is used unless you pick another one, and for account recovery.
        </p>
      </div>

      <div className="card stagger-1 card-form-gap">
        <div className="card-header"><h2 className="card-title">Add an inbox</h2></div>
        <form onSubmit={create}>
          <div className="form-strip">
            <div className="field grow">
              <label className="field-label" htmlFor="dest-email">Email address</label>
              <input
                id="dest-email"
                className="input"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={e => setEmail(e.target.value)}
                autoComplete="email"
                required
                readOnly={submitting}
              />
            </div>
            <button className="btn btn-primary form-submit" type="submit" disabled={submitting}>
              {submitting ? "Sending…" : "Send confirmation link"}
            </button>
          </div>
          {undeliverable && (
            <div className="auth-error form-error" role="alert">
              We couldn't send an email to {undeliverable}. Check the address and try again. If it's correct, this server may have trouble sending mail.
            </div>
          )}
        </form>
      </div>

      {needsDefault && (
        <div className="card-form-gap">
          <Notice title="Choose a default inbox">None of your confirmed inboxes is the default. Press “Make default” next to the one you want.</Notice>
        </div>
      )}

      {destinations === null && failed ? (
        <Notice tone="danger" title="Couldn't load your inboxes" action={<button type="button" className="btn btn-primary" onClick={() => void refresh()}>Try again</button>}>
          Check your connection, then try again.
        </Notice>
      ) : destinations === null ? (
        <div className="table-wrap" role="status" aria-label="Loading inboxes"><table className="dossier"><TableSkeleton cols={4} rows={3} /></table></div>
      ) : rows.length === 0 ? (
        <EmptyState icon={<Send size={40} />} title="No inboxes yet" body="Add the email address you already use. We'll send it a link to confirm it's yours." />
      ) : (
        <div className="stagger-2 table-wrap table-wrap-stack">
          <table className="dossier dossier-stack">
            <thead>
              <tr>
                <th scope="col">Inbox</th>
                <th scope="col">Status</th>
                <th scope="col">Added</th>
                <th scope="col" className="th-actions"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(d => (
                <tr key={d.id}>
                  <td data-label="Inbox"><span className="addr-mono" title={d.email}>{d.email}</span></td>
                  <td data-label="Status">
                    <div className="destination-status">
                      <span className="inline-actions">
                        {d.suppressed_at ? (
                          <span className="badge badge-red"><AlertTriangle size={12} aria-hidden="true" /> Paused</span>
                        ) : d.verified_at ? (
                          <span className="badge badge-green"><CheckCircle2 size={12} aria-hidden="true" /> Confirmed</span>
                        ) : (
                          <span className="badge badge-amber"><Clock size={12} aria-hidden="true" /> Waiting for you to confirm</span>
                        )}
                        {d.is_default === 1 && <span className="badge badge-muted">Default</span>}
                        {d.pgp_fingerprint && <span className="badge badge-muted"><LockKeyhole size={12} aria-hidden="true" /> PGP</span>}
                      </span>
                      {d.suppressed_at && <span className="muted-copy-sm status-explainer">{pausedReason(d)}</span>}
                    </div>
                  </td>
                  <td data-label="Added"><span className="font-mono text-muted">{formatDate(d.created_at)}</span></td>
                  <td>
                    <div className="table-actions">
                      {d.verified_at === null && <ResendButton destination={d} className="btn-compact" />}
                      {d.suppressed_at && d.suppression_class === "soft" && (
                        <button type="button" className="btn btn-soft btn-compact" onClick={() => void unsuppress(d.id)}>
                          <PlayCircle size={14} aria-hidden="true" /> Resume
                        </button>
                      )}
                      {!d.suppressed_at && d.is_default !== 1 && d.verified_at !== null && (
                        <button type="button" className="btn btn-soft btn-compact" onClick={() => void setDefault(d.id)} aria-label={`Make ${d.email} the default`}>
                          Make default
                        </button>
                      )}
                      <button type="button" className="btn-icon" onClick={() => setPgpTarget(d)} title="PGP encryption" aria-label={`PGP encryption for ${d.email}`}>
                        <LockKeyhole size={16} />
                      </button>
                      <button type="button" className="btn-icon danger" onClick={() => setPendingRemoval(d)} title="Remove" aria-label={`Remove ${d.email}`}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {waiting && (
            <p className="muted-copy-sm table-note">No confirmation email? Look in the spam folder, then send the link again. If it never arrives, contact whoever runs this server.</p>
          )}
        </div>
      )}

      {pgpTarget && (
        <PgpKeyDialog
          destination={pgpTarget}
          onDone={message => { setPgpTarget(null); toast(message, "success"); void refresh(); }}
          onCancel={() => setPgpTarget(null)}
        />
      )}

      {pendingRemoval && (
        <ConfirmDialog
          title="Remove this inbox?"
          body={`${pendingRemoval.email} will no longer receive mail from your aliases.${pendingRemoval.is_default === 1 && pendingRemoval.verified_at !== null ? " It's your default, so choose another default afterwards." : ""}`}
          confirmLabel="Remove inbox"
          onConfirm={() => void confirmRemoval()}
          onCancel={() => setPendingRemoval(null)}
        />
      )}
    </div>
  );
}
