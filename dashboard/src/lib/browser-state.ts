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

/** Has anyone signed in from this browser? Decides which login tab opens first. */
export const hasSignedInBefore = () => read(local, "hme:returning") === "1";
export const markSignedIn = () => write(local, "hme:returning", "1");

/**
 * Set when an account is created, cleared once the person confirms they saved
 * the passphrase. Mobile browsers can drop the page without a warning, so the
 * dashboard uses this to offer a way out. It never contains the passphrase.
 */
export const hasUnsavedCredentials = () => read(session, "hme:unsaved-credentials") === "1";
export const setUnsavedCredentials = (unsaved: boolean) =>
  write(session, "hme:unsaved-credentials", unsaved ? "1" : null);

export const isChecklistDismissed = (userId: number) => read(local, `hme:checklist-dismissed:${userId}`) === "1";
export const dismissChecklist = (userId: number) => write(local, `hme:checklist-dismissed:${userId}`, "1");
