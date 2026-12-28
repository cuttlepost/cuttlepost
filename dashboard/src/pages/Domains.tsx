import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Globe, Pencil, Trash2, X } from "lucide-react";
import { api, type Domain } from "../api";
import { useAuth } from "../auth";
import { formatDate, verifiedDefault } from "../lib/aliases";
import { friendlyError } from "../lib/errors";
import { resourceKey, useResource } from "../queries/resources";
import { ConfirmDialog, CopyButton, EmptyState, MaskedEmail, Notice, TableSkeleton, useToast } from "../ui";

interface Props {
  isAdmin: boolean;
  onNavigate: (tab: "admin" | "aliases" | "destinations") => void;
}

export function Domains({ isAdmin, onNavigate }: Props) {
  const { toast } = useToast();
  const client = useQueryClient();
  const { accountId } = useAuth();
  const domainsQuery = useResource("domains");
  const inboxesQuery = useResource("destinations");
  const configQuery = useResource("config");
  const preferencesQuery = useResource("preferences");
  const rows = domainsQuery.data ?? [];
  const destinations = (inboxesQuery.data ?? []).filter(d => d.verified_at !== null);
  const config = configQuery.data;
  const required = [domainsQuery, inboxesQuery, configQuery];
  const failed = required.some(q => !q.data && q.isError && !q.isFetching);
  const loading = required.some(q => !q.data) || preferencesQuery.isPending;
  const maxSubdomains = config?.max_subdomains ?? -1;
  const inheritedCatchAll = config?.catch_all_auto_create ?? false;
  // The account preference sits between the subdomain and the server default.
  const preference = preferencesQuery.data?.inline_actions_pref;
  const inheritedInlineActions = preference ? preference === "on" : config?.inline_actions_default_enabled ?? false;
  const [form, setForm] = useState({ prefix: "", default_destination: "global", base_domain_id: 0 });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDest, setEditDest] = useState("global");
  const [savingId, setSavingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Domain | null>(null);

  const reload = () => Promise.all([...required, preferencesQuery].map(q => q.refetch()));

  const mine = rows.filter(d => d.is_global === 0);
  const baseDomains = rows.filter(d => d.is_global === 1 && d.active === 1 && d.verified_at !== null && d.allow_subdomain_aliases === 1);
  const base = baseDomains.find(d => d.id === form.base_domain_id) ?? baseDomains[0];
  const defaultInbox = verifiedDefault(destinations)?.email;
  const defaultLabel = defaultInbox ? `Default inbox (${defaultInbox})` : "Default inbox (none set)";
  const atLimit = maxSubdomains >= 0 && mine.length >= maxSubdomains;

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!base) return;
    setSubmitting(true);
    setFormError("");
    try {
      const { domain } = await api.createDomain(form.prefix, form.default_destination, base.id);
      setForm(f => ({ ...f, prefix: "", default_destination: "global" }));
      await domainsQuery.refetch();
      toast(`${domain} is ready`, "success");
    } catch (err) {
      setFormError(friendlyError(err, "Couldn't add that subdomain. Try again in a moment."));
    } finally {
      setSubmitting(false);
    }
  }

  async function saveEdit(id: number) {
    setSavingId(id);
    try {
      await api.updateDomainDestination(id, editDest);
      setEditingId(null);
      await domainsQuery.refetch();
      toast("Inbox updated", "success");
    } catch (err) {
      toast(friendlyError(err, "Couldn't change the inbox. Try again in a moment."), "error");
    } finally {
      setSavingId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      await api.deleteDomain(target.id);
      await domainsQuery.refetch();
      toast(`${target.domain} deleted`, "success");
    } catch (err) {
      toast(friendlyError(err, "Couldn't delete that subdomain. Try again in a moment."), "error");
    }
  }

  async function patchDomain(id: number, data: Parameters<typeof api.patchDomain>[1], optimistic: Partial<Domain>) {
    const key = resourceKey(accountId, "domains");
    // A refresh already on its way would bring the old value back.
    await client.cancelQueries({ queryKey: key });
    client.setQueryData<Domain[]>(key, rs => rs?.map(d => (d.id === id ? { ...d, ...optimistic } : d)));
    try {
      await api.patchDomain(id, data);
      toast("Subdomain updated", "success");
    } catch (err) {
      client.setQueryData(key, rows);
      toast(friendlyError(err, "Couldn't change that setting. Try again in a moment."), "error");
    }
  }

  function renderAddSection() {
    if (baseDomains.length === 0) {
      return isAdmin ? (
        <Notice
          title="No domain allows subdomains yet"
          action={<button type="button" className="btn btn-primary" onClick={() => onNavigate("admin")}>Open Admin</button>}
        >
          In Admin under Domains, add and verify a domain, then turn on subdomain aliases for it.
        </Notice>
      ) : (
        <Notice
          title="Subdomains aren't available on this server"
          action={<button type="button" className="btn btn-primary" onClick={() => onNavigate("aliases")}>Go to Aliases</button>}
        >
          Whoever runs it hasn't turned them on. You don't need one: aliases work without a subdomain.
        </Notice>
      );
    }
    if (destinations.length === 0) {
      return (
        <Notice
          title="Confirm an inbox first"
          action={<button type="button" className="btn btn-primary" onClick={() => onNavigate("destinations")}>Go to Destinations</button>}
        >
          A subdomain needs somewhere to deliver its mail. Add your email address and click the link we send you.
        </Notice>
      );
    }
    return (
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Add a subdomain</h2>
          {maxSubdomains >= 0 && <span className="muted-copy-sm">{mine.length} of {maxSubdomains} used</span>}
        </div>
        {atLimit ? (
          <Notice title={`You've used all ${maxSubdomains} of your subdomains`}>Delete one you no longer need to make room for a new one.</Notice>
        ) : (
          <form onSubmit={create}>
            <div className="form-strip">
              <div className="field domain-builder-field">
                <label className="field-label" htmlFor="dom-prefix">Your subdomain</label>
                <div className="input-group domain-builder">
                  <input
                    id="dom-prefix"
                    className="input input-mono domain-prefix-input"
                    type="text"
                    placeholder="yourname"
                    value={form.prefix}
                    onChange={e => setForm(f => ({ ...f, prefix: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") }))}
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={63}
                    disabled={submitting}
                  />
                  <div className="domain-dot font-mono" aria-hidden="true">.</div>
                  <select
                    aria-label="Domain"
                    className="input input-mono domain-base-select"
                    value={base?.id}
                    onChange={e => setForm(f => ({ ...f, base_domain_id: Number(e.target.value) }))}
                    disabled={submitting}
                  >
                    {baseDomains.map(d => <option key={d.id} value={d.id}>{d.domain}</option>)}
                  </select>
                </div>
              </div>
              <div className="field grow">
                <label className="field-label" htmlFor="dom-dest">Forward to</label>
                <select
                  id="dom-dest"
                  className="input"
                  value={form.default_destination}
                  onChange={e => setForm(f => ({ ...f, default_destination: e.target.value }))}
                  disabled={submitting}
                >
                  <option value="global">{defaultLabel}</option>
                  {destinations.map(d => <option key={d.id} value={d.email}>{d.email}</option>)}
                </select>
              </div>
              <button className="btn btn-primary form-submit" type="submit" disabled={submitting || !form.prefix}>
                {submitting ? "Adding…" : "Add subdomain"}
              </button>
            </div>
            {formError && <div className="auth-error form-error" role="alert">{formError}</div>}
          </form>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-title-row"><h1 className="page-title">Domains</h1></div>
        <p className="page-subtitle">
          Optional. Claim your own subdomain and make up addresses on the spot, like <span className="nowrap">shop@yourname.{base?.domain ?? "example.com"}</span>.
        </p>
      </div>

      {failed ? (
        <Notice tone="danger" title="Couldn't load your domains" action={<button type="button" className="btn btn-primary" onClick={() => void reload()}>Try again</button>}>
          Check your connection, then try again.
        </Notice>
      ) : loading ? (
        <div className="table-wrap" role="status" aria-label="Loading domains"><table className="dossier"><TableSkeleton cols={4} rows={3} /></table></div>
      ) : (
        <>
          <div className="stagger-1 card-form-gap">{renderAddSection()}</div>

          {mine.length > 0 ? (
            <div className="stagger-2 table-wrap table-wrap-stack card-form-gap">
              <table className="dossier dossier-stack">
                <thead>
                  <tr>
                    <th scope="col">Subdomain</th>
                    <th scope="col">Forwards to</th>
                    <th scope="col">Catch-all</th>
                    <th scope="col">Inline actions</th>
                    <th scope="col">Added</th>
                    <th scope="col" className="th-actions"><span className="visually-hidden">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {mine.map(d => (
                    <tr key={d.id}>
                      <td data-label="Subdomain">
                        <div className="addr-cell">
                          <span className="addr-mono" title={d.domain}>{d.domain}</span>
                          <CopyButton text={d.domain} />
                        </div>
                      </td>
                      <td data-label="Forwards to">
                        {editingId === d.id ? (
                          <select className="input" aria-label={`Inbox for ${d.domain}`} value={editDest} onChange={e => setEditDest(e.target.value)} disabled={savingId === d.id} autoFocus>
                            <option value="global">{defaultLabel}</option>
                            {destinations.map(dest => <option key={dest.id} value={dest.email}>{dest.email}</option>)}
                          </select>
                        ) : d.default_destination === "global" ? (
                          <span className="text-secondary">Your default inbox</span>
                        ) : d.default_destination ? (
                          <MaskedEmail email={d.default_destination} />
                        ) : (
                          <span className="badge badge-red" title="Edit this subdomain to choose an inbox">No inbox, mail is discarded</span>
                        )}
                      </td>
                      <td data-label="Catch-all">
                        <select
                          className="input"
                          aria-label={`Catch-all for ${d.domain}`}
                          value={d.catch_all === null ? "inherit" : d.catch_all === 1 ? "on" : "off"}
                          onChange={e => {
                            const v = e.target.value;
                            const catch_all = v === "inherit" ? null : v === "on" ? 1 : 0;
                            void patchDomain(d.id, { catch_all }, { catch_all });
                          }}
                        >
                          <option value="inherit">Default ({inheritedCatchAll ? "on" : "off"})</option>
                          <option value="on">On</option>
                          <option value="off">Off</option>
                        </select>
                      </td>
                      <td data-label="Inline actions">
                        <select
                          className="input"
                          aria-label={`Inline actions for ${d.domain}`}
                          value={d.inline_actions_pref ?? "inherit"}
                          onChange={e => {
                            const v = e.target.value;
                            const inline_actions_pref = v === "inherit" ? null : (v as "on" | "off");
                            void patchDomain(d.id, { inline_actions_pref }, { inline_actions_pref });
                          }}
                        >
                          <option value="inherit">Default ({inheritedInlineActions ? "on" : "off"})</option>
                          <option value="on">On</option>
                          <option value="off">Off</option>
                        </select>
                      </td>
                      <td data-label="Added"><span className="font-mono text-muted">{formatDate(d.created_at)}</span></td>
                      <td>
                        <div className="addr-cell">
                          {editingId === d.id ? (
                            <>
                              <button type="button" className="btn-icon" onClick={() => void saveEdit(d.id)} disabled={savingId === d.id} title="Save" aria-label="Save inbox"><Check size={16} /></button>
                              <button type="button" className="btn-icon" onClick={() => setEditingId(null)} disabled={savingId === d.id} title="Cancel" aria-label="Cancel editing"><X size={16} /></button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="btn-icon"
                                onClick={() => { setEditingId(d.id); setEditDest(d.default_destination || "global"); }}
                                disabled={destinations.length === 0}
                                title="Change inbox"
                                aria-label={`Change inbox for ${d.domain}`}
                              >
                                <Pencil size={16} />
                              </button>
                              <button type="button" className="btn-icon danger" onClick={() => setDeleteTarget(d)} title="Delete" aria-label={`Delete ${d.domain}`}><Trash2 size={16} /></button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : baseDomains.length > 0 && destinations.length > 0 && (
            <EmptyState icon={<Globe size={40} />} title="No subdomains yet" body="You only need one if you want to make up addresses without opening this page." />
          )}

          {mine.length > 0 && (
            <details className="callout help-callout">
              <summary>What do these settings do?</summary>
              <div>
                <p><strong>Catch-all</strong> creates an alias the first time mail arrives for an address you made up. With it off, only aliases you created yourself receive mail.</p>
                <p><strong>Inline actions</strong> adds quick links to forwarded emails, so you can mute or switch off an alias right from the message.</p>
              </div>
            </details>
          )}
        </>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete this subdomain?"
          body={`${deleteTarget.domain} and every alias on it will be deleted. Mail to those addresses stops reaching you right away.`}
          confirmLabel="Delete subdomain"
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
