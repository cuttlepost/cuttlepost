import { useEffect, useEffectEvent } from "react";
import type { AuthenticationResponseJSON, PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";
import { api } from "../api";

const loadPasskeys = () => import("@simplewebauthn/browser");

// The server accepts a challenge for 5 minutes.
const CHALLENGE_REFRESH_MS = 4 * 60 * 1000;
const REFRESH_CHECK_MS = 15 * 1000;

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
  await api.passkeyLoginVerify(response);
}

/**
 * While `armed`, the browser offers saved passkeys on the field marked `webauthn`.
 * It shows nothing to people without one, so every failure before a choice is silent.
 */
export function usePasskeyAutofill(armed: boolean, onChosen: (response: AuthenticationResponseJSON) => void): void {
  const chosen = useEffectEvent(onChosen);

  useEffect(() => {
    if (!armed || !window.PublicKeyCredential) return;
    let stopped = false;
    let offeredAt = 0;
    let cancel = () => {};

    async function offer() {
      offeredAt = Date.now();
      try {
        const { browserSupportsWebAuthnAutofill, startAuthentication, WebAuthnAbortService } = await loadPasskeys();
        if (!(await browserSupportsWebAuthnAutofill()) || stopped) return;
        const optionsJSON = await requestChallenge(false);
        if (stopped) return;
        cancel = () => WebAuthnAbortService.cancelCeremony();
        // Starting a new offer cancels the one before it.
        const response = await startAuthentication({ optionsJSON, useBrowserAutofill: true });
        if (!stopped) chosen(response);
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
