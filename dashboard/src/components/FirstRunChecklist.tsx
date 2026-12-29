import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import type { Alias, Destination, Domain } from "../api";
import { CopyButton, Notice } from "../ui";
import { AliasCreator } from "./AliasCreator";
import { ResendButton } from "./ResendButton";
import wink from "../assets/wink.svg";

export type StepId = "domain" | "inbox" | "confirm" | "alias" | "try";

export interface Progress {
  isAdmin: boolean;
  /** Usable domains only. */
  domains: Domain[];
  destinations: Destination[];
  aliases: Alias[];
}

/** What is left to do, read from the account itself rather than remembered clicks. */
export function firstRunSteps({ isAdmin, domains, destinations, aliases }: Progress): { id: StepId; done: boolean }[] {
  return [
    // Only the operator can add the first domain; everyone else starts at their inbox.
    ...(isAdmin ? [{ id: "domain" as const, done: domains.length > 0 }] : []),
    { id: "inbox", done: destinations.length > 0 },
    { id: "confirm", done: destinations.some(d => d.verified_at !== null) },
    { id: "alias", done: aliases.length > 0 },
    { id: "try", done: aliases.some(a => a.fwd_count > 0 || a.last_seen_at !== null) },
  ];
}

interface Props extends Progress {
  mainGlobalDomain: string;
  undeliverable: string | null;
  onAddInbox: (email: string) => Promise<boolean>;
  onRemoveInbox: (id: number) => Promise<boolean>;
  onAliasCreated: (alias: Alias) => void;
  onOpenAdmin: () => void;
  onDismiss: () => void;
}

const TITLES: Record<StepId, string> = {
  domain: "Add a domain for your aliases",
  inbox: "Add the inbox you already use",
  confirm: "Confirm it's yours",
  alias: "Create your first alias",
  try: "Try it out",
};

export function FirstRunChecklist(props: Props) {
  const { domains, destinations, aliases, onDismiss } = props;
  const steps = firstRunSteps(props);
  const current = steps.find(s => !s.done)?.id ?? null;
  const doneCount = steps.filter(s => s.done).length;

  // When a step completes, its form disappears. Take the reader to the next one,
  // unless they are busy elsewhere on the page.
  const currentRef = useRef<HTMLLIElement>(null);
  const previous = useRef(current);
  useEffect(() => {
    if (previous.current === current) return;
    previous.current = current;
    const active = document.activeElement;
    if (!active || active === document.body) currentRef.current?.focus();
  }, [current]);

  if (current === null) {
    return (
      <section className="card checklist checklist-finished" aria-label="Get started">
        <img className="checklist-mascot" src={wink} alt="" width="64" height="64" />
        <div role="status">
          <h2 className="checklist-title">It works. You're all set.</h2>
          <p className="muted-copy">Your alias just received mail and passed it on. Make a new one each time a site asks for your email.</p>
        </div>
        <button type="button" className="btn btn-soft" onClick={onDismiss}>Done</button>
      </section>
    );
  }

  const pending = destinations.find(d => d.verified_at === null);
  const confirmed = destinations.find(d => d.verified_at !== null);
  const summaries: Partial<Record<StepId, string>> = {
    domain: domains[0]?.domain,
    inbox: (confirmed ?? pending)?.email,
    alias: aliases[0]?.full_address,
  };

  const bodies: Record<StepId, () => ReactNode> = {
    domain: () => (
      <>
        <p>Aliases need a domain you own, such as <code className="inline-code">mail.example.com</code>. Add it in Admin, then copy the DNS records shown there to your domain provider.</p>
        <button type="button" className="btn btn-primary btn-large" onClick={props.onOpenAdmin}>Open Admin</button>
      </>
    ),
    inbox: () => <InboxForm undeliverable={props.undeliverable} onAdd={props.onAddInbox} />,
    confirm: () => pending && <ConfirmInbox destination={pending} isAdmin={props.isAdmin} onRemove={props.onRemoveInbox} />,
    alias: () => domains.length === 0 ? (
      <Notice title="Almost there">
        This server doesn't have a domain for aliases yet, so you can't create one. Whoever runs it needs to add one first. Check back later: your inbox is saved.
      </Notice>
    ) : (
      <>
        <p>Press the button and you have a new address. Use it anywhere you'd normally type your own.</p>
        <AliasCreator
          domains={domains}
          destinations={destinations.filter(d => d.verified_at !== null)}
          mainGlobalDomain={props.mainGlobalDomain}
          onCreated={props.onAliasCreated}
        />
      </>
    ),
    try: () => (
      <>
        <p>Copy your alias and send an email to it, or use it the next time a site asks for your address. The message shows up in your normal inbox.</p>
        <div className="checklist-alias">
          <code className="alias-big">{aliases[0].full_address}</code>
          <CopyButton variant="button" className="btn-primary btn-large" text={aliases[0].full_address} label="Copy alias" />
        </div>
        <p className="checklist-waiting"><span className="pulse-dot" aria-hidden="true" /> Waiting for the first email. This updates by itself.</p>
      </>
    ),
  };

  return (
    <section className="card checklist" aria-labelledby="checklist-title">
      <div className="checklist-header">
        <div>
          <h2 className="checklist-title" id="checklist-title">Get started</h2>
          <p className="muted-copy-sm">{doneCount} of {steps.length} done</p>
        </div>
        <button type="button" className="btn btn-ghost" onClick={onDismiss}><X size={14} aria-hidden="true" /> Hide</button>
      </div>
      <progress className="checklist-progress" value={doneCount} max={steps.length} aria-label="Setup progress" />
      <ol className="checklist-steps">
        {steps.map((step, i) => {
          const isCurrent = step.id === current;
          return (
            <li
              key={step.id}
              ref={isCurrent ? currentRef : undefined}
              tabIndex={isCurrent ? -1 : undefined}
              className={`checklist-step${step.done ? " is-done" : ""}${isCurrent ? " is-current" : ""}`}
              aria-current={isCurrent ? "step" : undefined}
            >
              <span className={`checklist-mark${step.done ? " is-done" : ""}`} aria-hidden="true">
                {step.done ? <Check size={14} /> : i + 1}
              </span>
              <div className="checklist-content">
                <h3 className="checklist-step-title">
                  {TITLES[step.id]}
                  {step.done && <span className="visually-hidden"> (done)</span>}
                </h3>
                {step.done && summaries[step.id] && <p className="checklist-summary">{summaries[step.id]}</p>}
                {isCurrent && <div className="checklist-body">{bodies[step.id]()}</div>}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function InboxForm({ undeliverable, onAdd }: { undeliverable: string | null; onAdd: (email: string) => Promise<boolean> }) {
  const [email, setEmail] = useState(undeliverable ?? "");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    if (!(await onAdd(email.trim()))) setBusy(false);
  }

  return (
    <form onSubmit={submit}>
      <p>Mail sent to your aliases gets forwarded here. The people who email you never see it.</p>
      {undeliverable && (
        <div className="auth-error" role="alert">We couldn't send an email to {undeliverable}. Check the address and try again. If it's correct, this server may have trouble sending mail.</div>
      )}
      <div className="alias-creator-main">
        <div className="field">
          <label className="field-label" htmlFor="first-inbox">Your email address</label>
          <input
            id="first-inbox"
            className="input"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={e => setEmail(e.target.value)}
            autoComplete="email"
            required
            readOnly={busy}
          />
        </div>
        <button type="submit" className="btn btn-primary btn-large" disabled={busy}>{busy ? "Sending…" : "Send confirmation link"}</button>
      </div>
    </form>
  );
}

function ConfirmInbox({ destination, isAdmin, onRemove }: { destination: Destination; isAdmin: boolean; onRemove: (id: number) => Promise<boolean> }) {
  const [removing, setRemoving] = useState(false);
  return (
    <>
      <p>We emailed a link to <strong className="text-primary">{destination.email}</strong>. Open it and press the button to confirm. If you can't find the email, look in your spam folder. If it never arrives, contact whoever runs this server.</p>
      <p className="checklist-waiting"><span className="pulse-dot" aria-hidden="true" /> Waiting for you to confirm. This updates by itself.</p>
      <div className="checklist-actions">
        <ResendButton destination={destination} />
        <button
          type="button"
          className="btn btn-ghost"
          disabled={removing}
          onClick={async () => { setRemoving(true); if (!(await onRemove(destination.id))) setRemoving(false); }}
        >
          Use a different address
        </button>
      </div>
      {isAdmin && <p className="muted-copy-sm">Nothing arriving? Check in Admin that email sending is set up and send yourself a test email.</p>}
    </>
  );
}
