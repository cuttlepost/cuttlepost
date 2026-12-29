import { useEffect, useRef, useState } from "react";
import { Download, Fingerprint } from "lucide-react";
import { api, isFreshAuthRequired } from "../api";
import { rememberPasskey } from "../security/passkeySignIn";
import { downloadText } from "../lib/clipboard";
import { friendlyError } from "../lib/errors";
import { setUnsavedCredentials } from "../lib/browser-state";
import { CopyButton } from "../ui";

interface Props {
  passphrase: string;
  recoveryCodes: string[];
  username: string;
  /** Set when the account exists but its recovery username could not be saved. */
  usernameError: string;
  onDone: () => void | Promise<void>;
}

export function credentialsText(passphrase: string, recoveryCodes: string[], username: string, origin: string): string {
  return [
    "Cuttlepost account details",
    `Website: ${origin}`,
    "",
    "PASSPHRASE (you need this to sign in)",
    passphrase,
    "",
    "RECOVERY USERNAME",
    username || "Not set. Add one under Settings; recovery codes only work together with it.",
    "",
    `RECOVERY CODES (if you lose the passphrase, go to ${origin}/recover; each code works once)`,
    ...recoveryCodes,
    "",
    "Keep this somewhere private. Anyone who has the passphrase can open your account.",
    "",
  ].join("\n");
}

function guessDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android phone";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows PC";
  if (/Linux/.test(ua)) return "Linux computer";
  return "";
}

/**
 * Shown once, straight after registration. Nobody can look these up again, so
 * the page resists being closed until the person says they are saved.
 */
export function AccountCreated({ passphrase, recoveryCodes, username: initialUsername, usernameError, onDone }: Props) {
  const [step, setStep] = useState<"save" | "passkey">("save");
  const [saved, setSaved] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [username, setUsername] = useState(initialUsername);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus(); }, [step]);

  useEffect(() => {
    if (confirmed) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Chromium before 119 only prompts when returnValue is set.
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [confirmed]);

  function confirmSaved() {
    setConfirmed(true);
    setUnsavedCredentials(false);
    if (window.PublicKeyCredential) setStep("passkey");
    else void onDone();
  }

  if (step === "passkey") return <PasskeyStep headingRef={heading} onDone={onDone} />;

  const text = credentialsText(passphrase, recoveryCodes, username, window.location.origin);
  return (
    <div className="stack">
      <div>
        <h2 className="auth-title" ref={heading} tabIndex={-1}>Save these before you go on</h2>
        <p className="muted-copy">
          Your account is ready. This is the only time these are shown, and nobody can look them up for you later.
        </p>
      </div>

      <section className="credential" aria-labelledby="cred-passphrase">
        <h3 className="credential-title" id="cred-passphrase">Your passphrase</h3>
        <p className="muted-copy-sm">You sign in with this, dashes included.</p>
        <code className="passphrase-words">{passphrase.split("-").map((word, i, all) => (
          <span key={i}>{word}{i < all.length - 1 && "-"}</span>
        ))}</code>
      </section>

      {recoveryCodes.length > 0 && (
        <section className="credential" aria-labelledby="cred-codes">
          <h3 className="credential-title" id="cred-codes">Recovery codes</h3>
          {username ? (
            <p className="muted-copy-sm">
              If you lose the passphrase, your username <strong className="text-primary">{username}</strong> plus any one of these gets you a new one. Each works once.
            </p>
          ) : (
            <UsernameForm initialError={usernameError} onSaved={setUsername} />
          )}
          <ol className="recovery-code-list">
            {recoveryCodes.map(code => <li key={code}><code>{code}</code></li>)}
          </ol>
        </section>
      )}

      <div className="credential-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => downloadText(`cuttlepost-${window.location.hostname}.txt`, text)}
        >
          <Download size={15} /> Download as a file
        </button>
        <CopyButton variant="button" className="btn-soft" text={text} label="Copy everything" />
      </div>

      <label className="confirm-check">
        <input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} />
        <span>I saved my passphrase and recovery codes somewhere safe</span>
      </label>

      <button type="button" className="btn btn-primary btn-full btn-large" disabled={!saved} onClick={confirmSaved}>
        Continue
      </button>
    </div>
  );
}

function UsernameForm({ initialError, onSaved }: { initialError: string; onSaved: (username: string) => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState(initialError);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const result = await api.setUsername(value.trim());
      onSaved(result.username ?? value.trim());
    } catch (err) {
      setError(friendlyError(err, "Couldn't save that username. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="stack-sm">
      <p className="muted-copy-sm">
        These get you a new passphrase if you lose yours, but only together with a username. Choose one now so they work.
      </p>
      <div className="field">
        <label className="field-label" htmlFor="recovery-username">Recovery username</label>
        <div className="inline-actions">
          <input
            id="recovery-username"
            className="input flex-input"
            value={value}
            onChange={e => setValue(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={32}
            required
            aria-describedby={error ? "recovery-username-error" : undefined}
          />
          <button type="submit" className="btn btn-soft" disabled={saving || !value.trim()}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </div>
      {error && <div className="auth-error" role="alert" id="recovery-username-error">{error}</div>}
    </form>
  );
}

function PasskeyStep({ headingRef, onDone }: { headingRef: React.RefObject<HTMLHeadingElement | null>; onDone: () => void | Promise<void> }) {
  const [name, setName] = useState(guessDeviceName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const options = await api.passkeyChallenge();
      const { startRegistration } = await import("@simplewebauthn/browser");
      const response = await startRegistration({ optionsJSON: options as unknown as Parameters<typeof startRegistration>[0]["optionsJSON"] });
      await api.passkeyRegister({ response, deviceName: name.trim() || undefined });
      rememberPasskey(response);
      await onDone();
    } catch (err) {
      const kind = (err as { name?: string } | null)?.name;
      if (isFreshAuthRequired(err)) {
        setError("It's been a while since you signed up. Skip this for now and add a passkey under Settings.");
      } else if (kind === "NotAllowedError" || kind === "AbortError") {
        setError("No passkey was created. You can try again or skip this.");
      } else {
        setError(friendlyError(err, "Couldn't create a passkey. You can skip this and add one later under Settings."));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={create}>
      <div>
        <h2 className="auth-title" ref={headingRef} tabIndex={-1}>Sign in faster next time?</h2>
        <p className="muted-copy">
          Add a passkey to sign in with your fingerprint, face or device PIN instead of typing the passphrase. Your passphrase keeps working, so hold on to it.
        </p>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="passkey-name">Name for this device</label>
        <input id="passkey-name" className="input" value={name} onChange={e => setName(e.target.value)} maxLength={64} placeholder="e.g. My laptop" disabled={busy} />
      </div>
      {error && <div className="auth-error" role="alert">{error}</div>}
      <div className="stack-sm">
        <button type="submit" className="btn btn-primary btn-full btn-large" disabled={busy}>
          <Fingerprint size={16} /> {busy ? "Waiting for your device…" : "Create a passkey"}
        </button>
        <button type="button" className="btn btn-ghost btn-full" disabled={busy} onClick={() => void onDone()}>Skip for now</button>
      </div>
    </form>
  );
}
