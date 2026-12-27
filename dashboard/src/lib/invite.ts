import { api } from "../api";

/**
 * Invite links look like `https://host/#invite=CODE`: a fragment never reaches server logs.
 * The code leaves the address bar once read, so it does not stay in history or bookmarks.
 */
let pending = "";

/** Move an invite code from the URL fragment into memory. True if one was found. */
export function captureInvite(): boolean {
  const match = /^#invite=(.*)$/.exec(window.location.hash);
  if (!match) return false;
  let code = match[1];
  try { code = decodeURIComponent(code); } catch { /* keep the raw value */ }
  pending = code.trim();
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  return pending !== "";
}

export function pendingInvite(): string {
  return pending;
}

export function clearInvite(): void {
  pending = "";
}

const checks = new Map<string, Promise<{ valid: boolean }>>();

/**
 * Dead codes count towards the same per-address limit as failed sign-ins, so
 * each code is checked at most once per page load, however often we render.
 */
export function checkInviteOnce(code: string): Promise<{ valid: boolean }> {
  let check = checks.get(code);
  if (!check) {
    check = api.checkInvite(code);
    checks.set(code, check);
  }
  return check;
}
