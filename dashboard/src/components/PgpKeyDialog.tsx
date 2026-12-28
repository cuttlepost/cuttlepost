import { useState } from "react";
import { api, type Destination } from "../api";
import { friendlyError } from "../lib/errors";
import { FreshAuthDialog, useFreshAuth } from "../security/FreshAuth";
import { Dialog } from "../ui";

interface Props {
  destination: Destination;
  onDone: (message: string) => void;
  onCancel: () => void;
}

const groups = (fingerprint: string) => fingerprint.match(/.{1,4}/g)?.join(" ") ?? fingerprint;

export function PgpKeyDialog({ destination, onDone, onCancel }: Props) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const freshAuth = useFreshAuth({ onError: setError });
  const current = destination.pgp_fingerprint;

  async function run(operation: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError("");
    try {
      const result = await freshAuth.guard(operation, () => run(operation, done));
      if (result.ok) onDone(done);
    } catch (err) {
      setError(friendlyError(err, "Couldn't save that. Try again in a moment."));
    } finally {
      setBusy(false);
    }
  }

  function save(event: React.FormEvent) {
    event.preventDefault();
    // Caught here as well, so a private key pasted by mistake never leaves the browser.
    if (/PGP PRIVATE KEY/.test(key)) {
      setError(friendlyError(new Error("This is a private PGP key"), ""));
      return;
    }
    void run(() => api.setPgpKey(destination.id, key.trim()), `Mail to ${destination.email} will be encrypted`);
  }

  return (
    <>
      <Dialog
        title="PGP encryption"
        onCancel={() => { if (!busy) onCancel(); }}
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>Cancel</button>
            {current && (
              <button type="button" className="btn btn-soft" disabled={busy} onClick={() => void run(() => api.removePgpKey(destination.id), `Mail to ${destination.email} is no longer encrypted`)}>
                Turn off
              </button>
            )}
            <button type="submit" form="pgp-form" className="btn btn-primary" disabled={busy || !key.trim()}>
              {busy ? "Saving…" : current ? "Replace key" : "Turn on"}
            </button>
          </>
        }
      >
        <form id="pgp-form" onSubmit={save}>
          <p>
            Mail forwarded to {destination.email} is encrypted with your public key, so only your private key can open it.
            The sender, subject and date stay readable, and so do replies you send.
          </p>
          <p>You need a mail app that supports PGP. Outlook and Apple Mail on phones don't, so they can't open these messages.</p>
          {current && <p className="pgp-fingerprint">Current key <code>{groups(current)}</code></p>}
          <label className="field-label" htmlFor="pgp-key">{current ? "New public key" : "Your public key"}</label>
          <textarea
            id="pgp-key"
            className="input input-mono pgp-key"
            rows={7}
            spellCheck={false}
            autoComplete="off"
            placeholder="-----BEGIN PGP PUBLIC KEY BLOCK-----"
            value={key}
            onChange={event => setKey(event.target.value)}
            aria-describedby={error ? "pgp-error" : undefined}
            disabled={busy}
          />
          {error && <p id="pgp-error" className="form-error" role="alert">{error}</p>}
        </form>
      </Dialog>
      <FreshAuthDialog controller={freshAuth} body="Changing how your mail is encrypted needs a recent sign-in." />
    </>
  );
}
