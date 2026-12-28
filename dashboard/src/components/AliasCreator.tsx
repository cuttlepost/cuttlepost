import { useId, useState } from "react";
import type { Alias, Destination, Domain } from "../api";
import { useAuth } from "../auth";
import { domainFallbackInbox, maskEmail, preferredDomain, randomLocalPart, verifiedDefault } from "../lib/aliases";
import { friendlyError } from "../lib/errors";
import { useCreateAlias } from "../queries/aliases";

interface Props {
  /** Usable domains only; must not be empty. */
  domains: Domain[];
  /** Confirmed inboxes only; must not be empty. */
  destinations: Destination[];
  mainGlobalDomain: string;
  onCreated: (alias: Alias) => void;
}

/** One click makes a random alias. Everything else is optional. */
export function AliasCreator({ domains, destinations, mainGlobalDomain, onCreated }: Props) {
  const ids = useId();
  const { accountId } = useAuth();
  const createAlias = useCreateAlias(accountId);
  const [label, setLabel] = useState("");
  const [name, setName] = useState("");
  const [inbox, setInbox] = useState("");
  const [domainId, setDomainId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const domain = domains.find(d => d.id === domainId) ?? preferredDomain(domains, mainGlobalDomain)!;
  const canChooseName = domain.is_global === 0 || domain.allow_custom_aliases === 1;
  const fallback = domainFallbackInbox(domain, destinations);
  // With nothing to fall back on, the alias needs an inbox of its own.
  const target = inbox || (fallback ? "" : (verifiedDefault(destinations) ?? destinations[0]).email);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const chosen = name.trim().toLowerCase();
      const alias = await createAlias.mutateAsync({
        domain_id: domain.id,
        local_part: canChooseName ? chosen || randomLocalPart() : "",
        destination: target || undefined,
        label: label.trim() || undefined,
      });
      setLabel("");
      setName("");
      onCreated(alias);
    } catch (err) {
      setError(friendlyError(err, "Couldn't create the alias. Try again in a moment."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={create} className="alias-creator">
      <div className="alias-creator-main">
        <div className="field">
          <label className="field-label" htmlFor={`${ids}-label`}>What's it for? (optional)</label>
          <input
            id={`${ids}-label`}
            className="input"
            placeholder="e.g. Amazon"
            value={label}
            onChange={e => setLabel(e.target.value)}
            maxLength={100}
            autoComplete="off"
            readOnly={busy}
          />
        </div>
        <button type="submit" className="btn btn-primary btn-large" disabled={busy}>
          {busy ? "Creating…" : "Create alias"}
        </button>
      </div>

      {error && <div className="auth-error" role="alert">{error}</div>}

      <p className="muted-copy-sm alias-creator-preview">
        {canChooseName && name.trim()
          ? <>You'll get <strong>{name.trim().toLowerCase()}@{domain.domain}</strong>.</>
          : <>You'll get a random address at <strong>{domain.domain}</strong>.</>}
        {" "}Mail to it arrives at <strong>{maskEmail(target || fallback!)}</strong>.
      </p>

      <details className="alias-options">
        <summary>Choose the name, domain or inbox</summary>
        <div className="alias-options-grid">
          <div className="field">
            <label className="field-label" htmlFor={`${ids}-name`}>Name</label>
            <input
              id={`${ids}-name`}
              className="input input-mono"
              placeholder={canChooseName ? "Leave empty for random" : "Always random on this domain"}
              value={canChooseName ? name : ""}
              onChange={e => setName(e.target.value)}
              disabled={!canChooseName}
              readOnly={busy}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              maxLength={64}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor={`${ids}-domain`}>Domain</label>
            <select id={`${ids}-domain`} className="input input-mono" value={domain.id} onChange={e => setDomainId(Number(e.target.value))} disabled={busy}>
              {domains.map(d => <option key={d.id} value={d.id}>@{d.domain}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="field-label" htmlFor={`${ids}-inbox`}>Forward to</label>
            <select id={`${ids}-inbox`} className="input" value={target} onChange={e => setInbox(e.target.value)} disabled={busy}>
              {fallback && (
                <option value="">{domain.is_global || domain.default_destination === "global" ? "Default inbox" : "This domain's inbox"} ({fallback})</option>
              )}
              {destinations.map(d => <option key={d.id} value={d.email}>{d.email}</option>)}
            </select>
          </div>
        </div>
      </details>
    </form>
  );
}
