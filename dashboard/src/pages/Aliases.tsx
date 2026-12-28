import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Mail, Pencil, Trash2, X } from "lucide-react";
import { api, type Alias, type Domain } from "../api";
import { AliasCreator } from "../components/AliasCreator";
import { FirstRunChecklist, firstRunSteps } from "../components/FirstRunChecklist";
import { NewAlias } from "../components/NewAlias";
import { domainFallbackInbox, usableDomains } from "../lib/aliases";
import { dismissChecklist, isChecklistDismissed } from "../lib/browser-state";
import { friendlyError } from "../lib/errors";
import { useDestinations } from "../lib/useDestinations";
import { usePolling } from "../lib/usePolling";
import { ConfirmDialog, CopyButton, EmptyState, MaskedEmail, Notice, Switch, TableSkeleton, useToast } from "../ui";

/** The list endpoint returns at most this many, newest first. */
const LIST_LIMIT = 500;
const GRACE_MS = 3600_000;

interface Account { userId: number | null; allDomains: Domain[]; domains: Domain[]; mainGlobalDomain: string; limit: number; buffer: boolean }

interface Props {
  isAdmin: boolean;
  onNavigate: (tab: "admin" | "destinations") => void;
}

function matches(alias: Alias, query: string): boolean {
  return [alias.full_address, alias.label, alias.destination].some(v => v?.toLowerCase().includes(query));
}

export function Aliases({ isAdmin, onNavigate }: Props) {
  const { toast } = useToast();
  const { destinations, failed: inboxesFailed, undeliverable, refresh: refreshInboxes, add, remove } = useDestinations();
  const [account, setAccount] = useState<Account | null>(null);
  const [rows, setRows] = useState<Alias[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [serverMatches, setServerMatches] = useState<Alias[]>([]);
  const [created, setCreated] = useState<Alias | null>(null);
  const [dismissed, setDismissed] = useState(false);

  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Alias | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editInbox, setEditInbox] = useState("");
  const [savingId, setSavingId] = useState<number | null>(null);

  const loadRows = useCallback(async () => {
    setRows(await api.aliases());
  }, []);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [domains, config, profile] = await Promise.all([
        api.domains(),
        api.config(),
        // Only used to remember that the checklist was hidden.
        api.profile().catch(() => null),
        loadRows(),
      ]);
      const userId = profile?.id ?? null;
      setDismissed(userId !== null && isChecklistDismissed(userId));
      setAccount({
        userId,
        allDomains: domains,
        domains: usableDomains(domains),
        mainGlobalDomain: config.main_global_domain,
        limit: config.max_total_aliases,
        buffer: config.alias_quota_buffer_enabled,
      });
    } catch {
      setFailed(true);
    }
  }, [loadRows]);

  useEffect(() => { void load(); }, [load]);

  // Filtering happens here so labels and inboxes are searchable too. Only a
  // list too long to be complete also needs to ask the server.
  const search = query.trim().toLowerCase();
  const listIsPartial = (rows?.length ?? 0) >= LIST_LIMIT;
  useEffect(() => {
    if (!search || !listIsPartial) { setServerMatches([]); return; }
    let current = true;
    const timer = window.setTimeout(() => {
      api.aliases(search).then(found => { if (current) setServerMatches(found); }).catch(() => {});
    }, 250);
    return () => { current = false; window.clearTimeout(timer); };
  }, [search, listIsPartial]);

  const visible = useMemo(() => {
    const all = rows ?? [];
    if (!search) return all;
    const local = all.filter(a => matches(a, search));
    const seen = new Set(local.map(a => a.id));
    return [...local, ...serverMatches.filter(a => !seen.has(a.id))];
  }, [rows, search, serverMatches]);

  const loaded = rows !== null && account !== null && destinations !== null;
  const progress = loaded ? { isAdmin, domains: account.domains, destinations, aliases: rows } : null;
  const setupDone = progress ? firstRunSteps(progress).every(s => s.done) : null;
  // Someone who was already set up when the page opened never sees the checklist.
  const wasIncomplete = useRef(false);
  if (setupDone === false) wasIncomplete.current = true;
  const showChecklist = progress !== null && wasIncomplete.current && !dismissed;

  // Once there is an alias, watch for its first message so step four ticks itself.
  usePolling(showChecklist && !setupDone && rows !== null && rows.length > 0, () => { loadRows().catch(() => {}); }, 8000);

  function hideChecklist() {
    if (account?.userId != null) dismissChecklist(account.userId);
    setDismissed(true);
  }

  function aliasCreated(alias: Alias) {
    const first = rows?.length === 0;
    setRows(prev => [alias, ...(prev ?? [])]);
    setQuery("");
    // The checklist's next step already puts a first alias front and centre.
    if (!(first && showChecklist)) setCreated(alias);
  }

  async function toggleActive(alias: Alias, value: boolean) {
    const active = value ? 1 : 0;
    setTogglingId(alias.id);
    try {
      await api.patchAlias(alias.id, { active });
      setRows(prev => prev && prev.map(a => a.id === alias.id ? { ...a, active } : a));
      toast(value ? `${alias.full_address} is on again` : `${alias.full_address} is off. Mail to it won't reach you.`, "success");
    } catch (err) {
      toast(friendlyError(err, "Couldn't change that alias. Try again in a moment."), "error");
    } finally {
      setTogglingId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      await api.deleteAlias(target.id);
      setRows(prev => prev && prev.filter(a => a.id !== target.id));
      setCreated(prev => prev?.id === target.id ? null : prev);
      toast(`${target.full_address} deleted`, "success");
    } catch (err) {
      toast(friendlyError(err, "Couldn't delete that alias. Try again in a moment."), "error");
    }
  }

  function startEdit(alias: Alias) {
    setEditingId(alias.id);
    setEditLabel(alias.label ?? "");
    setEditInbox(alias.destination ?? "");
  }

  async function saveEdit(alias: Alias) {
    const label = editLabel.trim() || null;
    const destination = editInbox || null;
    const patch: Record<string, unknown> = {};
    if (label !== alias.label) patch.label = label;
    if (destination !== alias.destination) patch.destination = destination;
    if (Object.keys(patch).length === 0) { setEditingId(null); return; }

    setSavingId(alias.id);
    try {
      await api.patchAlias(alias.id, patch);
      setEditingId(null);
      toast("Alias updated", "success");
      // Clearing the inbox lets the server pick the default one, so ask it.
      await loadRows();
    } catch (err) {
      toast(friendlyError(err, "Couldn't save that change. Try again in a moment."), "error");
    } finally {
      setSavingId(null);
    }
  }

  const header = (
    <div className="page-header">
      <div className="page-title-row"><h1 className="page-title">Aliases</h1></div>
      <p className="page-subtitle">Addresses you can give out instead of your real one. Mail to them is forwarded to your inbox.</p>
    </div>
  );

  if (!loaded) {
    return (
      <div>
        {header}
        {failed || inboxesFailed ? (
          <Notice
            tone="danger"
            title="Couldn't load your aliases"
            action={<button type="button" className="btn btn-primary" onClick={() => { void load(); void refreshInboxes(); }}>Try again</button>}
          >
            Check your connection, then try again.
          </Notice>
        ) : (
          <div className="table-wrap" role="status" aria-label="Loading aliases">
            <table className="dossier"><TableSkeleton cols={4} rows={5} /></table>
          </div>
        )}
      </div>
    );
  }

  const { allDomains, domains, limit, buffer, mainGlobalDomain } = account;
  const confirmed = destinations.filter(d => d.verified_at !== null);
  const domainOf = (alias: Alias) => allDomains.find(d => d.id === alias.domain_id);
  const atLimit = limit >= 0 && rows.length >= limit;
  const overLimit = limit >= 0 && rows.length > limit;
  const catchAllBlocked = limit >= 0 && rows.length >= limit + (buffer ? 1 : 0);
  // The checklist holds its own creator until the first alias exists.
  const creatorInChecklist = showChecklist && rows.length === 0;

  return (
    <div>
      {header}

      {showChecklist && progress && (
        <div className="stagger-1 card-form-gap">
          <FirstRunChecklist
            {...progress}
            mainGlobalDomain={mainGlobalDomain}
            undeliverable={undeliverable}
            onAddInbox={add}
            onRemoveInbox={remove}
            onAliasCreated={aliasCreated}
            onOpenAdmin={() => onNavigate("admin")}
            onDismiss={hideChecklist}
          />
        </div>
      )}

      {overLimit && (
        <div className="card-form-gap">
          <Notice tone="danger" title={`You have ${rows.length} aliases, and your limit is ${limit}`}>
            {catchAllBlocked
              ? "Mail to addresses you haven't used before is being dropped. Delete aliases you no longer need to fix this."
              : "Aliases created automatically by incoming mail stop working after one hour. Delete ones you no longer need to fix this."}
          </Notice>
        </div>
      )}

      {created && (
        <div className="card-form-gap"><NewAlias alias={created} onDismiss={() => setCreated(null)} /></div>
      )}

      {!creatorInChecklist && (
        <div className="card stagger-2 card-form-gap">
          <div className="card-header">
            <h2 className="card-title">New alias</h2>
            {limit >= 0 && <span className="muted-copy-sm">{listIsPartial ? `${LIST_LIMIT}+` : rows.length} of {limit} used</span>}
          </div>
          {domains.length === 0 ? (
            isAdmin ? (
              <Notice
                title="Add a domain first"
                action={<button type="button" className="btn btn-primary" onClick={() => onNavigate("admin")}>Open Admin</button>}
              >
                Aliases need a domain you own. Add one in Admin under Domains, then follow the DNS steps shown there.
              </Notice>
            ) : (
              <Notice title="No domain available yet">
                This server doesn't have a domain for aliases, so you can't create one right now. Whoever runs it needs to add one first.
              </Notice>
            )
          ) : confirmed.length === 0 ? (
            <Notice
              title="Confirm an inbox first"
              action={<button type="button" className="btn btn-primary" onClick={() => onNavigate("destinations")}>Go to Destinations</button>}
            >
              Aliases need somewhere to deliver mail. Add your email address and click the link we send you.
            </Notice>
          ) : atLimit ? (
            <Notice title={`You've used all ${limit} of your aliases`}>
              Delete one you no longer need to make room for a new one.
            </Notice>
          ) : (
            <AliasCreator domains={domains} destinations={confirmed} mainGlobalDomain={mainGlobalDomain} onCreated={aliasCreated} />
          )}
        </div>
      )}

      {rows.length > 0 && (
        <>
          <div className="stagger-3 table-toolbar">
            <input
              aria-label="Search aliases"
              className="input table-search"
              type="search"
              placeholder="Search by name, label or inbox"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </div>

          <div className="stagger-4 table-wrap table-wrap-stack card-form-gap">
            <table className="dossier dossier-stack alias-table">
              <thead>
                <tr>
                  <th scope="col">Alias</th>
                  <th scope="col">Forwards to</th>
                  <th scope="col">Forwarded</th>
                  <th scope="col">Replies</th>
                  <th scope="col">Blocked</th>
                  <th scope="col">Status</th>
                  <th scope="col">On</th>
                  <th scope="col"><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {visible.map(a => {
                  const editing = editingId === a.id;
                  const saving = savingId === a.id;
                  const fallback = domainFallbackInbox(domainOf(a), destinations);
                  const inbox = a.destination ?? fallback;
                  return (
                    <tr key={a.id} className={a.active ? undefined : "row-off"}>
                      <td data-label="Alias">
                        <div className="addr-cell addr-stack">
                          {editing ? (
                            <input
                              type="text"
                              className="input"
                              aria-label={`Label for ${a.full_address}`}
                              value={editLabel}
                              onChange={e => setEditLabel(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === "Enter") void saveEdit(a);
                                else if (e.key === "Escape") setEditingId(null);
                              }}
                              placeholder="Label"
                              disabled={saving}
                              maxLength={100}
                              autoFocus
                            />
                          ) : a.label && (
                            <span className="alias-label">{a.label}</span>
                          )}
                          <div className="addr-cell">
                            <span className="addr-mono" title={a.full_address}>{a.full_address}</span>
                            <CopyButton text={a.full_address} />
                          </div>
                        </div>
                      </td>
                      <td data-label="Forwards to">
                        {editing ? (
                          <select className="input" aria-label={`Inbox for ${a.full_address}`} value={editInbox} onChange={e => setEditInbox(e.target.value)} disabled={saving}>
                            {(fallback || !a.destination) && <option value="">{fallback ? `Default (${fallback})` : "No inbox (mail is discarded)"}</option>}
                            {confirmed.map(d => <option key={d.id} value={d.email}>{d.email}</option>)}
                          </select>
                        ) : inbox ? (
                          <MaskedEmail email={inbox} />
                        ) : (
                          <span className="badge badge-red" title="Edit this alias to choose an inbox">No inbox, mail is discarded</span>
                        )}
                      </td>
                      <td data-label="Forwarded"><span className="badge-count">{a.fwd_count}</span></td>
                      <td data-label="Replies"><span className="badge-count">{a.reply_count}</span></td>
                      <td data-label="Blocked"><span className={`badge-count${a.blocked_count > 0 ? " metric-block" : ""}`}>{a.blocked_count}</span></td>
                      <td data-label="Status"><AliasStatus alias={a} /></td>
                      <td data-label="On">
                        <Switch
                          checked={!!a.active}
                          onChange={v => void toggleActive(a, v)}
                          disabled={togglingId === a.id}
                          label={`Forward mail for ${a.full_address}`}
                        />
                      </td>
                      <td>
                        <div className="addr-cell">
                          {editing ? (
                            <>
                              <button type="button" className="btn-icon" onClick={() => void saveEdit(a)} disabled={saving} title="Save" aria-label="Save changes"><Check size={16} /></button>
                              <button type="button" className="btn-icon" onClick={() => setEditingId(null)} disabled={saving} title="Cancel" aria-label="Cancel editing"><X size={16} /></button>
                            </>
                          ) : (
                            <>
                              <button type="button" className="btn-icon" onClick={() => startEdit(a)} title="Edit" aria-label={`Edit ${a.full_address}`}><Pencil size={16} /></button>
                              <button type="button" className="btn-icon danger" onClick={() => setDeleteTarget(a)} title="Delete" aria-label={`Delete ${a.full_address}`}><Trash2 size={16} /></button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {visible.length === 0 && (
              <EmptyState
                icon={<Mail size={40} />}
                title="Nothing matches that search"
                action={<button type="button" className="btn btn-soft" onClick={() => setQuery("")}>Clear search</button>}
              />
            )}
          </div>

          <details className="callout help-callout">
            <summary>How do replies work?</summary>
            <div>
              Press Reply in your normal inbox, as usual. Your answer is sent from the alias, and your real address is taken out of its headers. Check your signature and any quoted text, because the message itself isn't changed. Use Reply, not Reply All.
              Forwarded mail carries a special reply address that makes this work, so leave the “To” field as it is.
            </div>
          </details>
        </>
      )}

      {rows.length === 0 && !creatorInChecklist && domains.length > 0 && confirmed.length > 0 && (
        <EmptyState
          icon={<Mail size={40} />}
          title="No aliases yet"
          body="Create one above and use it the next time a site asks for your email."
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete this alias?"
          body={`Mail to ${deleteTarget.full_address} will stop reaching you, and its history is removed. To pause it instead, switch it off.`}
          confirmLabel="Delete alias"
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

function AliasStatus({ alias }: { alias: Alias }) {
  if (alias.source === "auto_over_quota") {
    return Date.now() - alias.created_at > GRACE_MS
      ? <span className="badge badge-red" title="Created while you were over your alias limit">Over limit, not forwarding</span>
      : <span className="badge badge-red" title="Created while you were over your alias limit">Over limit, stops within 1 hour</span>;
  }
  if (!alias.active) return <span className="badge badge-muted">Off</span>;
  if (alias.muted_until && alias.muted_until > Date.now()) {
    return <span className="badge badge-amber">Muted until {new Date(alias.muted_until).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</span>;
  }
  return alias.source === "auto"
    ? <span className="badge badge-muted" title="Created automatically when mail arrived for it">Created by mail</span>
    : <span className="badge badge-green">Active</span>;
}
