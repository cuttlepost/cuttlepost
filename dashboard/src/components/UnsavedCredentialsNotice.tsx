import { useState } from "react";
import { hasUnsavedCredentials, setUnsavedCredentials } from "../lib/browser-state";
import { Notice } from "../ui";

/**
 * Shown when a page reload cut the "save your passphrase" step short. The
 * passphrase itself is gone, but a new sign-in is still fresh enough to add
 * another way back in.
 */
export function UnsavedCredentialsNotice({ onSettings, onOpenSettings }: { onSettings: boolean; onOpenSettings: () => void }) {
  const [open, setOpen] = useState(hasUnsavedCredentials);
  if (!open) return null;

  function resolve() {
    setUnsavedCredentials(false);
    setOpen(false);
  }

  return (
    <div className="card-form-gap">
      <Notice
        tone="danger"
        title="Did you save your passphrase?"
        action={
          <span className="inline-actions-lg">
            <button type="button" className="btn btn-soft" onClick={resolve}>{onSettings ? "I have another way in now" : "Yes, I saved it"}</button>
            {!onSettings && <button type="button" className="btn btn-primary" onClick={onOpenSettings}>No, open Settings</button>}
          </span>
        }
      >
        The page closed before you confirmed it, and it can't be shown again. If you don't have it, add a passkey or set a username and make new recovery codes in Settings. Do it within 10 minutes of signing up, or you'll be asked for the passphrase.
      </Notice>
    </div>
  );
}
