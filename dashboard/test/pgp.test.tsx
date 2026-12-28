import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { Destinations } from "../src/pages/Destinations";
import { inbox, mockApi, renderApp } from "./helpers";

afterEach(cleanup);

const PUBLIC = "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nabc\n-----END PGP PUBLIC KEY BLOCK-----";
const FINGERPRINT = "ABCD1234ABCD1234ABCD1234ABCD1234ABCD1234";

async function openDialog() {
  await userEvent.click(await screen.findByRole("button", { name: "PGP encryption for me@inbox.test" }));
  return screen.findByRole("dialog", { name: "PGP encryption" });
}
async function paste(text: string) {
  await userEvent.click(screen.getByRole("textbox", { name: /public key/i }));
  await userEvent.paste(text);
}

test("adding a key asks for the passphrase again, then saves it once", async () => {
  let fresh = false;
  let fingerprint: string | null = null;
  const calls = mockApi({
    "GET /api/destinations": () => ({ body: [inbox({ pgp_fingerprint: fingerprint })] }),
    "GET /api/account/profile": { id: 7, username: null, name: null, isAdmin: false, recovery_codes_remaining: 10 },
    "GET /api/settings/mfa": { enabled: false },
    "GET /api/settings/passkeys": [],
    "POST /api/settings/reauth": () => { fresh = true; return { body: { ok: true } }; },
    "PUT /api/destinations/1/pgp": () => {
      if (!fresh) return { status: 401, body: { error: "Fresh authentication required", code: "fresh_auth_required" } };
      fingerprint = FINGERPRINT;
      return { body: { ok: true, pgp_fingerprint: FINGERPRINT } };
    },
  });
  renderApp(<Destinations />);
  await openDialog();
  await paste(PUBLIC);
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await userEvent.type(await screen.findByLabelText("Passphrase"), "pass");
  await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await screen.findByText("PGP");
  expect(screen.queryByRole("dialog")).toBeNull();
  const saves = calls.filter(c => c.method === "PUT");
  expect(saves).toHaveLength(2);
  expect(saves[1]!.body).toEqual({ public_key: PUBLIC });
});

test("a private key never leaves the browser", async () => {
  const calls = mockApi({ "GET /api/destinations": [inbox()] });
  renderApp(<Destinations />);
  await openDialog();
  await paste(PUBLIC.replace(/PUBLIC/g, "PRIVATE"));
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect((await screen.findByRole("alert")).textContent).toContain("private key");
  expect(calls.some(c => c.method === "PUT")).toBe(false);
});

test("a refused key is explained, and an existing one can be turned off", async () => {
  const calls = mockApi({
    "GET /api/destinations": [inbox({ pgp_fingerprint: FINGERPRINT })],
    "PUT /api/destinations/1/pgp": () => ({ status: 400, body: { error: "This PGP key cannot be used for encryption" } }),
    "DELETE /api/destinations/1/pgp": { ok: true },
  });
  renderApp(<Destinations />);
  const dialog = await openDialog();
  expect(within(dialog).getByText(/ABCD 1234/)).toBeTruthy();
  await paste(PUBLIC);
  await userEvent.click(screen.getByRole("button", { name: "Replace key" }));
  expect((await screen.findByRole("alert")).textContent).toContain("expired, revoked");
  await userEvent.click(screen.getByRole("button", { name: "Turn off" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(calls.filter(c => c.method === "DELETE")).toHaveLength(1);
});
