import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Fingerprint } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { AccountCreated } from "../components/AccountCreated";
import { Mascot } from "../components/Mascot";
import { ServiceLinks, TermsNote, type ServiceInfo } from "../components/ServiceLinks";
import { markSignedIn, rememberSignUpClosed, setUnsavedCredentials, wasSignUpClosed } from "../lib/browser-state";
import { friendlyError } from "../lib/errors";
import { captureInvite, checkInviteOnce, clearInvite, pendingInvite } from "../lib/invite";
import { contactHref } from "../lib/links";
import { generatePassphrase } from "../lib/passphrase";
import { signInWithPasskey, usePasskeyOffer, verifyPasskey } from "../security/passkeySignIn";
import { Skeleton } from "../ui";
import logo from "../assets/logo.svg";

type Mode = "signin" | "signup";
type InviteState = "none" | "checking" | "valid" | "invalid" | "unchecked";
interface Config extends ServiceInfo { main_global_domain: string; registration_enabled: boolean }
interface NewAccount { passphrase: string; recoveryCodes: string[]; username: string; usernameError: string }

const INVITE_INVALID = "This invite is invalid or has expired";

/** Pasted passphrases often pick up a stray space or line break at the ends. */
function cleanPassphrase(raw: string): string {
  const trimmed = raw.trim();
  return /^[a-z]+(-[a-z]+){15}$/.test(trimmed) ? trimmed : raw;
}

export function Login() {
  const { refreshAuth } = useAuth();
  const [config, setConfig] = useState<Config | null>(null);
  const [expectClosed] = useState(wasSignUpClosed);
  const [chosenMode, setChosenMode] = useState<Mode | null>(null);
  // Runs while rendering, before App's effects rewrite the hash for its tabs.
  const [invite, setInvite] = useState(() => { captureInvite(); return pendingInvite(); });
  const [inviteState, setInviteState] = useState<InviteState>(invite ? "checking" : "none");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [newAccount, setNewAccount] = useState<NewAccount | null>(null);

  useEffect(() => {
    api.config().then(result => {
      setConfig(result);
      rememberSignUpClosed(!result.registration_enabled);
    }).catch(() => {});
  }, []);

  // An invite link opened in a tab that already shows this page only changes the hash.
  useEffect(() => {
    const onHashChange = () => {
      if (!captureInvite()) return;
      setInvite(pendingInvite());
      setChosenMode("signup");
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    if (!invite) return;
    let current = true;
    setInviteState("checking");
    checkInviteOnce(invite)
      .then(result => { if (current) setInviteState(result.valid ? "valid" : "invalid"); })
      // Couldn't ask. Let them try anyway: registration checks the code itself.
      .catch(() => { if (current) setInviteState("unchecked"); });
    return () => { current = false; };
  }, [invite]);

  // Sign-in never waits for the config. Until it arrives, go by the last visit, or assume open: the server has the last word.
  const registrationOpen = config ? config.registration_enabled : !expectClosed;
  const inviteUsable = inviteState === "valid" || inviteState === "unchecked";
  const canSignUp = registrationOpen || inviteUsable;

  const mode: Mode = chosenMode ?? (invite ? "signup" : "signin");
  const showTabs = canSignUp || mode === "signup";

  async function finishSignIn() {
    clearInvite();
    markSignedIn();
    setUnsavedCredentials(false);
    await refreshAuth();
  }

  async function finishSignUp() {
    // Whatever page the last account was on, a new one starts at the beginning.
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    await refreshAuth();
  }

  function accountCreated(account: NewAccount) {
    clearInvite();
    markSignedIn();
    setUnsavedCredentials(true);
    setNewAccount(account);
  }

  let content;
  if (newAccount) {
    content = <AccountCreated {...newAccount} onDone={finishSignUp} />;
  } else if (mfaRequired) {
    content = <MfaForm onBack={() => setMfaRequired(false)} onDone={finishSignIn} />;
  } else if (inviteState === "checking") {
    content = (
      <div className="stack" role="status" aria-label="Loading">
        <Skeleton height={36} /><Skeleton height={20} /><Skeleton height={44} />
      </div>
    );
  } else {
    content = (
      <div className="stack">
        {showTabs && <ModeTabs mode={mode} onChange={setChosenMode} />}
        <div id="auth-panel" {...(showTabs ? { role: "tabpanel", "aria-labelledby": `auth-tab-${mode}` } : {})}>
          {mode === "signin" ? (
            <SignInForm
              signUpClosed={config !== null && !canSignUp}
              contact={contactHref(config ?? {})}
              onMfa={() => setMfaRequired(true)}
              onDone={finishSignIn}
            />
          ) : (
            <SignUpForm
              invite={inviteUsable ? invite : ""}
              inviteExpired={inviteState === "invalid"}
              allowed={canSignUp}
              info={config ?? {}}
              onInviteExpired={() => setInviteState("invalid")}
              onCreated={accountCreated}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="login-shell">
      <Intro domain={config?.main_global_domain ?? ""} compact={newAccount !== null} />
      <main className="login-form-pane">
        <div className={`login-card${newAccount ? " login-card-wide" : ""}`}>{content}</div>
        <ServiceLinks info={config ?? {}} />
      </main>
    </div>
  );
}

/** Says what this is. Self-hosters see it too, so it describes the software, not a company. */
function Intro({ domain, compact }: { domain: string; compact: boolean }) {
  return (
    <div className={`login-panel-left${compact ? " is-compact" : ""}`}>
      <div className="login-layer login-brand-title">
        <img src={logo} alt="" width="52" height="52" />
        cuttle<span className="brand-redact login-brand-mark">post</span>
      </div>

      <div className="login-layer intro-body">
        <h1 className="intro-headline">Give out an alias, not your real email address.</h1>
        <p className="intro-copy">
          Make a different address for every shop, app and newsletter. Mail sent to it lands in the inbox you already use.
        </p>

        <dl className="intro-example">
          <div>
            <dt>They see</dt>
            <dd className="intro-example-alias">k3v9x2ab@{domain || "example.com"}</dd>
          </div>
          <div>
            <dt>Your real address</dt>
            <dd><span className="intro-redacted" role="img" aria-label="stays hidden" /></dd>
          </div>
        </dl>

        <ul className="intro-points">
          <li>Reply from your normal inbox. The other side sees the alias.</li>
          <li>Getting spam? Switch off that one alias and keep the rest.</li>
          <li>One address per site shows you who passed yours on.</li>
        </ul>
      </div>
    </div>
  );
}

function ModeTabs({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  const tabs: { id: Mode; label: string }[] = [
    { id: "signin", label: "Sign in" },
    { id: "signup", label: "Create account" },
  ];
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = mode === "signin" ? "signup" : "signin";
    onChange(next);
    document.getElementById(`auth-tab-${next}`)?.focus();
  }
  return (
    <div className="auth-tabs" role="tablist" aria-label="Sign in or create an account" onKeyDown={onKeyDown}>
      {tabs.map(tab => (
        <button
          key={tab.id}
          id={`auth-tab-${tab.id}`}
          type="button"
          role="tab"
          aria-selected={mode === tab.id}
          aria-controls="auth-panel"
          tabIndex={mode === tab.id ? 0 : -1}
          className="auth-tab"
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function passkeyError(err: unknown): string {
  const name = (err as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "AbortError") return "Passkey sign-in was cancelled.";
  if (err instanceof Error && err.message === "unauthorized") return "That passkey didn't work here. Use your passphrase instead.";
  return friendlyError(err, "Passkey sign-in didn't work. Use your passphrase instead.");
}

interface SignInProps {
  signUpClosed: boolean;
  contact: string | null;
  onMfa: () => void;
  onDone: () => Promise<void>;
}

function SignInForm({ signUpClosed, contact, onMfa, onDone }: SignInProps) {
  const { loading } = useAuth();
  const [passphrase, setPassphrase] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"passphrase" | "passkey" | "verifying" | null>(null);
  const [showRestore, setShowRestore] = useState(false);
  const [typing, setTyping] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // This page can appear before the session check ends; someone already signed in needs no offer.
  usePasskeyOffer(!loading && busy === null, response => {
    setBusy("verifying");
    void finishPasskey(() => verifyPasskey(response));
  });

  async function signIn() {
    const result = await api.login(cleanPassphrase(passphrase));
    if ("mfa_required" in result && result.mfa_required) onMfa();
    else await onDone();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setShowRestore(false);
    setBusy("passphrase");
    try {
      await signIn();
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (message === "Account has been deleted") {
        // Tombstoned during the 7-day grace window — offer to cancel deletion
        setShowRestore(true);
        setError("This account is scheduled for deletion. You can still restore it.");
      } else if (message === "unauthorized") {
        // Keep what they typed: with 16 words, the fix is usually one of them.
        setError("That passphrase isn't right. Check it for a missing or misspelled word, then try again.");
        input.current?.focus();
      } else {
        setError(friendlyError(err, "Couldn't sign you in. Try again in a moment."));
      }
    } finally {
      setBusy(null);
    }
  }

  async function restore() {
    setError("");
    setBusy("passphrase");
    try {
      await api.restoreAccount(cleanPassphrase(passphrase));
      setShowRestore(false);
      await signIn();
    } catch (err) {
      setError(friendlyError(err, "Couldn't restore the account. Try again in a moment."));
    } finally {
      setBusy(null);
    }
  }

  function usePasskey() {
    setBusy("passkey");
    void finishPasskey(() => signInWithPasskey(false, () => setBusy("verifying")));
  }

  async function finishPasskey(verify: () => Promise<unknown>) {
    setError("");
    setShowRestore(false);
    try {
      await verify();
      await onDone();
    } catch (err) {
      setError(passkeyError(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <Mascot pose="sitting" mood={busy ? "loading" : typing && passphrase ? "shy" : "idle"} />
      <h2 className="auth-title">Welcome back</h2>
      <div className="field">
        <label className="field-label" htmlFor="login-pw">Passphrase</label>
        <div className="input-group">
          <input
            ref={input}
            id="login-pw"
            className="input"
            type={visible ? "text" : "password"}
            value={passphrase}
            onChange={e => setPassphrase(e.target.value)}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
            autoFocus
            autoComplete="current-password webauthn"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            readOnly={busy !== null}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "login-error" : undefined}
          />
          <button type="button" className="input-toggle" onClick={() => setVisible(v => !v)} aria-label={visible ? "Hide passphrase" : "Show passphrase"}>
            {visible ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      </div>

      {error && <div className="auth-error" role="alert" id="login-error">{error}</div>}

      {showRestore ? (
        <button type="button" className="btn btn-primary btn-full btn-large" onClick={restore} disabled={busy !== null || !passphrase}>
          {busy ? "Restoring…" : "Restore my account"}
        </button>
      ) : (
        <button type="submit" className="btn btn-primary btn-full btn-large" disabled={busy !== null || !passphrase}>
          {busy === "passphrase" ? "Signing in…" : "Sign in"}
        </button>
      )}

      {window.PublicKeyCredential && (
        <>
          <div className="login-divider" aria-hidden="true">
            <div className="login-divider-line" />
            <span className="login-divider-text">or</span>
            <div className="login-divider-line" />
          </div>
          <button type="button" className="btn btn-soft btn-full btn-large" onClick={usePasskey} disabled={busy !== null}>
            <Fingerprint size={16} /> {busy === "passkey" ? "Waiting for your device…" : busy === "verifying" ? "Signing in…" : "Use a passkey"}
          </button>
        </>
      )}

      <p className="auth-foot"><a href="/recover">Lost your passphrase?</a></p>

      {signUpClosed && (
        <p className="muted-copy-sm auth-foot">
          New here? This server only accepts invited people. Open your invite link, or ask {contact ? <a href={contact}>whoever runs it</a> : "whoever runs it"} for one.
        </p>
      )}
    </form>
  );
}

interface SignUpProps {
  invite: string;
  inviteExpired: boolean;
  allowed: boolean;
  info: ServiceInfo;
  onInviteExpired: () => void;
  onCreated: (account: NewAccount) => void;
}

function SignUpForm({ invite, inviteExpired, allowed, info, onInviteExpired, onCreated }: SignUpProps) {
  const [username, setUsername] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const contact = contactHref(info);

  const inviteProblem = inviteExpired && (
    <div className="auth-error" role="alert">
      This invite link has expired or was already used.{" "}
      {allowed ? "You can still create an account without it." : "Ask the person who invited you for a new one."}
    </div>
  );

  if (!allowed) {
    return (
      <div className="stack">
        <h2 className="auth-title">You need an invite</h2>
        {inviteProblem || <p className="muted-copy">This server only accepts invited people. Open the invite link you were sent, or ask whoever runs it for one.</p>}
        {contact && <p className="muted-copy-sm">Can't reach them? <a href={contact}>Contact support</a>.</p>}
      </div>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    const passphrase = generatePassphrase();
    try {
      const created = await api.register(passphrase, invite || undefined);
      // From here on the account exists, so a username problem must never
      // hide the passphrase. The next screen lets them fix it.
      let savedUsername = "";
      let usernameError = "";
      const wanted = username.trim();
      if (wanted) {
        try {
          savedUsername = (await api.setUsername(wanted)).username ?? "";
        } catch (err) {
          usernameError = `“${wanted}” wasn't saved. ${friendlyError(err, "Something went wrong. Try again.")}`;
        }
      }
      onCreated({ passphrase, recoveryCodes: created.recovery_codes ?? [], username: savedUsername, usernameError });
    } catch (err) {
      if (err instanceof Error && err.message === INVITE_INVALID) onInviteExpired();
      else setError(friendlyError(err, "Couldn't create your account. Try again in a moment."));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <Mascot pose="sitting" mood={busy ? "loading" : "idle"} />
      <div>
        <h2 className="auth-title">{invite ? "You've been invited" : "Create your account"}</h2>
        <p className="muted-copy">
          There's no password to think up. We generate a strong passphrase, and you save it on the next screen.
        </p>
      </div>

      {inviteProblem}

      <div className="field">
        <label className="field-label" htmlFor="signup-username">Username (optional)</label>
        <input
          id="signup-username"
          className="input"
          value={username}
          onChange={e => setUsername(e.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          minLength={3}
          maxLength={32}
          readOnly={busy}
          aria-describedby="signup-username-help"
        />
        <p className="muted-copy-sm" id="signup-username-help">
          Only used to get back in if you lose your passphrase. Whoever runs this server can see it.
        </p>
      </div>

      {error && <div className="auth-error" role="alert">{error}</div>}

      <button type="submit" className="btn btn-primary btn-full btn-large" disabled={busy}>
        {busy ? "Creating your account…" : "Create account"}
      </button>
      <TermsNote info={info} />
    </form>
  );
}

function MfaForm({ onBack, onDone }: { onBack: () => void; onDone: () => Promise<void> }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>, describe: (err: unknown) => string) {
    setError("");
    setBusy(true);
    try {
      await action();
      await onDone();
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    void run(() => api.completeMfa(code), err => {
      if (err instanceof Error && err.message === "unauthorized") {
        setCode("");
        return "That code didn't work. Wait for a new one in your authenticator app, or use a backup code. If it keeps failing, go back and sign in again.";
      }
      return friendlyError(err, "Couldn't check that code. Try again in a moment.");
    });
  }

  return (
    <form onSubmit={submit} className="stack">
      <Mascot pose="sitting" mood={busy ? "loading" : "idle"} />
      <div>
        <h2 className="auth-title">One more step</h2>
        <p className="muted-copy">Enter the 6-digit code from your authenticator app, or one of your backup codes.</p>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="mfa-code">Code</label>
        <input
          id="mfa-code"
          className="input"
          type="text"
          value={code}
          onChange={e => setCode(e.target.value.replace(/\s/g, ""))}
          autoFocus
          autoComplete="one-time-code"
          readOnly={busy}
          maxLength={39}
        />
      </div>
      {error && <div className="auth-error" role="alert">{error}</div>}
      <button type="submit" className="btn btn-primary btn-full btn-large" disabled={busy || !code}>
        {busy ? "Checking…" : "Continue"}
      </button>
      {window.PublicKeyCredential && (
        <button type="button" className="btn btn-soft btn-full btn-large" disabled={busy} onClick={() => void run(() => signInWithPasskey(true), passkeyError)}>
          <Fingerprint size={16} /> Use a passkey instead
        </button>
      )}
      <button type="button" className="btn btn-ghost btn-full" onClick={onBack} disabled={busy}>Back</button>
    </form>
  );
}
