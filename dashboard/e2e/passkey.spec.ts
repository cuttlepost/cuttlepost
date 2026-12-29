import { expect, test } from "@playwright/test";

// A passkey needs a real domain name, so not 127.0.0.1.
test.use({ baseURL: "http://localhost:4173" });

for (const usedBefore of [false, true]) test(`a saved passkey is ${usedBefore ? "prompted for" : "offered on the field"} without pressing the button`, async ({ page, context }) => {
  let signedIn = false;
  await context.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/passkey/challenge") return route.fulfill({ json: { challenge: "Y2hhbGxlbmdl", rpId: "localhost", userVerification: "required" } });
    if (path === "/api/passkey/verify") { signedIn = true; return route.fulfill({ json: { ok: true, userId: 7 } }); }
    if (path === "/api/account/profile" && signedIn) return route.fulfill({ json: { id: 7, username: "demo", isAdmin: false } });
    return route.fulfill({ status: 401, json: { error: "Unauthorized" } });
  });

  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  // Any page on this origin can create the passkey.
  await page.goto("/favicon.svg");
  await page.evaluate(() => navigator.credentials.create({ publicKey: {
    challenge: new Uint8Array(16), rp: { id: "localhost", name: "Test" }, user: { id: new Uint8Array([7]), name: "demo", displayName: "Demo" },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { residentKey: "required", userVerification: "required" },
  } }).then(() => undefined));

  await page.evaluate(used => { if (used) localStorage.setItem("hme:passkey", "1"); }, usedBefore);
  await page.addInitScript(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = options => { sessionStorage.setItem("mediation", options?.mediation ?? "prompt"); return get(options); };
  });

  const verified = page.waitForRequest("**/api/passkey/verify");
  await page.goto("/");
  await verified;
  await expect(page.getByRole("button", { name: "Sign out" }).first()).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("mediation"))).toBe(usedBefore ? "prompt" : "conditional");
});
