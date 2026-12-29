/**
 * Small, non-secret hints kept in this browser. Storage can be blocked
 * (private windows, strict settings), so every access tolerates failure.
 */
function read(storage: () => Storage, key: string): string | null {
  try { return storage().getItem(key); } catch { return null; }
}
function write(storage: () => Storage, key: string, value: string | null): void {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, value);
  } catch { /* storage unavailable: the hint is optional */ }
}
const local = () => window.localStorage;
const session = () => window.sessionStorage;

/** Has anyone signed in from this browser? If so, wait for the session check instead of showing sign-in first. */
export const hasSignedInBefore = () => read(local, "hme:returning") === "1";
export const markSignedIn = () => write(local, "hme:returning", "1");

/** Has a passkey stored on this device worked here? Only then may sign-in open the passkey prompt by itself. */
export const hasPasskeyHere = () => read(local, "hme:passkey") === "1";
export const setPasskeyHere = (here: boolean) => write(local, "hme:passkey", here ? "1" : null);

/** Remembers that this server is invite-only, so the "Create account" tab does not flash up while loading. */
export const wasSignUpClosed = () => read(local, "hme:signup-closed") === "1";
export const rememberSignUpClosed = (closed: boolean) => write(local, "hme:signup-closed", closed ? "1" : null);

/**
 * Marks an account whose passphrase was never confirmed as saved, because mobile browsers
 * can drop the page without warning. It never contains the passphrase.
 */
export const hasUnsavedCredentials = () => read(session, "hme:unsaved-credentials") === "1";
export const setUnsavedCredentials = (unsaved: boolean) =>
  write(session, "hme:unsaved-credentials", unsaved ? "1" : null);

export const isChecklistDismissed = (userId: number) => read(local, `hme:checklist-dismissed:${userId}`) === "1";
export const dismissChecklist = (userId: number) => write(local, `hme:checklist-dismissed:${userId}`, "1");
