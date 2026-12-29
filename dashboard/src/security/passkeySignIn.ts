import { useEffect, useEffectEvent } from "react";
import type { AuthenticationResponseJSON, PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { api } from "../api";
import { hasPasskeyHere, setPasskeyHere } from "../lib/browser-state";

const loadPasskeys = () => import("@simplewebauthn/browser");

// The server accepts a challenge for 5 minutes.
const CHALLENGE_REFRESH_MS = 4 * 60 * 1000;
const REFRESH_CHECK_MS = 15 * 1000;

// The prompt opens by itself at most once per page load, and never right after signing out.
let mayPrompt = true;

/** Call once signed out. The server's answer clears this browser's storage, so put the passkey hint back. */
export function keepPasskeyHint(here: boolean): void {
  mayPrompt = false;
  setPasskeyHere(here);
}

/** A passkey on a phone or security key ("cross-platform") is not on this device, so it earns no prompt. */
export function rememberPasskey(response: { authenticatorAttachment?: string }): void {
  if (response.authenticatorAttachment !== "cross-platform") setPasskeyHere(true);
}

export async function verifyPasskey(response: AuthenticationResponseJSON): Promise<void> {
  try {
    await api.passkeyLoginVerify(response);
  } catch (err) {
    // Removed from the account: stop prompting for it.
    if (err instanceof Error && err.message === "unauthorized") setPasskeyHere(false);
    throw err;
  }
  rememberPasskey(response);
}

let lastChallenge: Promise<unknown> = Promise.resolve();

/**
 * Each challenge replaces the previous one's cookie, so ask for them one at a time:
 * a slow autofill challenge must not overwrite the one a button press is about to use.
 */
function requestChallenge(mfa: boolean): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const next = lastChallenge.catch(() => {}).then(() => api.passkeyLoginChallenge(mfa));
  lastChallenge = next;
  return next as unknown as Promise<PublicKeyCredentialRequestOptionsJSON>;
}

export async function signInWithPasskey(mfa: boolean, onConfirmed?: () => void): Promise<void> {
  const [optionsJSON, { startAuthentication }] = await Promise.all([requestChallenge(mfa), loadPasskeys()]);
  const response = await startAuthentication({ optionsJSON });
  onConfirmed?.();
  await verifyPasskey(response);
}

/**
 * While `armed`, the browser offers saved passkeys on the field marked `webauthn`.
 * It shows nothing to people without one, so every failure before a choice is silent.
 * iPhones show that offer only after a tap on the field, so where a passkey has worked
 * before, the full prompt opens first. Dismissing it leaves the offer on the field.
 */
export function usePasskeyOffer(armed: boolean, onChosen: (response: AuthenticationResponseJSON) => void): void {
  const chosen = useEffectEvent(onChosen);

  useEffect(() => {
    if (!armed || !window.PublicKeyCredential) return;
    let stopped = false;
    let offeredAt = 0;
    let latest = 0;
    let cancel = () => {};

    async function offer() {
      offeredAt = Date.now();
      const turn = ++latest;
      const outdated = () => stopped || turn !== latest;
      try {
        const { browserSupportsWebAuthnAutofill, startAuthentication, WebAuthnAbortService } = await loadPasskeys();
        const autofill = await browserSupportsWebAuthnAutofill();
        const canPrompt = () => mayPrompt && hasPasskeyHere() && document.visibilityState === "visible";
        if (outdated() || !(autofill || canPrompt())) return;
        const optionsJSON = await requestChallenge(false);
        if (outdated()) return;
        cancel = () => WebAuthnAbortService.cancelCeremony();
        // Starting a new request cancels the one before it.
        let response: AuthenticationResponseJSON | null = null;
        if (canPrompt()) {
          mayPrompt = false;
          response = await startAuthentication({ optionsJSON }).catch(() => null);
          if (outdated()) return;
        }
        if (!response && autofill) response = await startAuthentication({ optionsJSON, useBrowserAutofill: true });
        if (response && !outdated()) chosen(response);
      } catch { /* the passkey button and the passphrase still work */ }
    }

    // Replace the challenge before it expires, but only on a page someone can see.
    function refresh() {
      if (document.visibilityState === "visible" && Date.now() - offeredAt >= CHALLENGE_REFRESH_MS) void offer();
    }

    void offer();
    const timer = window.setInterval(refresh, REFRESH_CHECK_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      cancel();
    };
  }, [armed]);
}
