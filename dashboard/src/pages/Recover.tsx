import { useState } from "react";
import { CopyButton, useToast } from "../ui";
import { api } from "../api";
import { friendlyError } from "../lib/errors";

const BackToSignIn = <a className="recovery-back" href="/">Back to sign in</a>;

const MailIcon = (
  <div className="logo-container icon-accent">
    <svg viewBox="0 0 24 24">
      <rect x="2" y="4" width="20" height="16" rx="2"></rect>
      <path d="M22 6l-10 7L2 6"></path>
    </svg>
  </div>
);

export function Recover() {
  const { toast } = useToast();
  // An admin-issued recovery link carries ?token=…; without one we fall back to
  // self-service recovery (username + recovery code).
  const [token] = useState(() => {
    const value = new URLSearchParams(window.location.search).get("token") || "";
    if (value) window.history.replaceState(null, "", "/recover");
    return value;
  });

  // token flow: 1 send-code → 2 verify → 3 done. code flow: jumps to 3 on success.
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [code, setCode] = useState("");
  const [username, setUsername] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [newPassphrase, setNewPassphrase] = useState("");
  const [mustRegenerateCodes, setMustRegenerateCodes] = useState(false);

  async function handleSendCode(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await api.recoverSendCode(token);
      toast("Code sent to your default inbox", "success");
      setStep(2);
    } catch (err) {
      toast(friendlyError(err, "Couldn't send the code. Try again in a moment."), "error");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await api.recoverVerify(token, code);
      setNewPassphrase(res.passphrase);
      toast("Account recovered", "success");
      setStep(3);
    } catch (err) {
      toast(friendlyError(err, "That code didn't work. Check it and try again."), "error");
    } finally {
      setLoading(false);
    }
  }

  async function handleCodeRecover(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await api.recoverWithCode(username.trim(), recoveryCode.trim());
      setNewPassphrase(res.passphrase);
      setMustRegenerateCodes(res.codes_remaining === 0);
      toast(res.codes_remaining === 0
        ? "Account recovered. Create new recovery codes in Settings."
        : "Account recovered", "success");
      setStep(3);
    } catch (err) {
      toast(friendlyError(err, "Couldn't recover the account. Try again in a moment."), "error");
    } finally {
      setLoading(false);
    }
  }

  // ── Success (shared by both flows) ──
  if (step === 3) {
    return (
      <div className="card recovery-card">
        <div className="logo-container icon-success">
          <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>
        </div>
        <h1 className="recovery-title">You're back in</h1>
        <p className="recovery-copy">
          This is your new passphrase. The old one no longer works.
          <strong className="text-primary"> Save it in your password manager now. It won't be shown again.</strong>
          {" "}Two-factor codes, passkeys and API keys were removed, so set them up again in Settings.
        </p>
        {mustRegenerateCodes && (
          <p className="recovery-copy">You used your last recovery code. Create a new set in Settings.</p>
        )}
        <div className="email-badge recovery-passphrase">{newPassphrase}</div>
        <div className="recovery-actions">
          <CopyButton text={newPassphrase} />
          <button className="btn btn-primary recovery-button flex-1" onClick={() => window.location.href = "/"}>
            Continue
          </button>
        </div>
      </div>
    );
  }

  // ── Self-service flow (no admin token): username + recovery code ──
  if (!token) {
    return (
      <div className="card recovery-card">
        <div className="logo-container icon-accent">
          <svg viewBox="0 0 24 24">
            <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3"></path>
          </svg>
        </div>
        <h1 className="recovery-title">Account <span className="brand-redact">Recovery</span></h1>
        <p className="recovery-copy recovery-copy-loose">
          Lost your passphrase? Enter your username and one of the recovery codes you saved.
        </p>
        <form onSubmit={handleCodeRecover} className="recovery-form">
          <div className="field">
            <label className="field-label" htmlFor="recover-username">Username</label>
            <input
              id="recover-username"
              autoComplete="username"
              className="input recovery-username-input"
              type="text"
              value={username}
              onChange={e => setUsername(e.target.value)}
              required
              disabled={loading}
              autoFocus
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="Your username"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="recover-code">Recovery code</label>
            <input
              id="recover-code"
              autoComplete="off"
              className="input input-mono recovery-code-input"
              type="text"
              value={recoveryCode}
              onChange={e => setRecoveryCode(e.target.value)}
              required
              disabled={loading}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              placeholder="XXXX-XXXX-…"
            />
          </div>
          <button className="btn btn-primary recovery-button" type="submit" disabled={loading || !username.trim() || !recoveryCode.trim()}>
            {loading ? "Recovering…" : "Recover account"}
          </button>
        </form>
        <p className="recovery-help">
          No username or no codes? Recovery codes only work with a username. Ask whoever runs this server for a
          recovery link. It sends a code to your default inbox.
        </p>
        {BackToSignIn}
      </div>
    );
  }

  // ── Admin-token flow ──
  return (
    <div className="card recovery-card">
      {step === 1 && (
        <>
          {MailIcon}
          <h1 className="recovery-title">Account <span className="brand-redact">Recovery</span></h1>
          <p className="recovery-copy recovery-copy-loose">
            We'll email a 6-digit code to your default inbox to check it's you.
          </p>
          <form onSubmit={handleSendCode}>
            <button className="btn btn-primary recovery-button" type="submit" disabled={loading}>
              {loading ? "Sending…" : "Email me a code"}
            </button>
          </form>
        </>
      )}

      {step === 2 && (
        <>
          {MailIcon}
          <h1 className="recovery-title">Enter the <span className="brand-redact">code</span></h1>
          <p className="recovery-copy">
            We emailed a 6-digit code to your default inbox. It can take a minute, and may land in spam.
          </p>
          <form onSubmit={handleVerify} className="recovery-form">
            <div className="field">
              <label className="field-label" htmlFor="recover-email-code">6-digit code</label>
              <input
                id="recover-email-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                className="input input-mono recovery-code-input"
                type="text"
                maxLength={6}
                value={code}
                onChange={e => setCode(e.target.value)}
                required
                disabled={loading}
                autoFocus
                placeholder="123456"
              />
            </div>
            <button className="btn btn-primary recovery-button" type="submit" disabled={loading || code.length < 6}>
              {loading ? "Checking…" : "Recover account"}
            </button>
          </form>
        </>
      )}
      {BackToSignIn}
    </div>
  );
}
