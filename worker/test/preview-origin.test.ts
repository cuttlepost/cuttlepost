import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { expect, test } from "vitest";
import worker from "../src/index";

async function passkeyRpId(ENVIRONMENT: string): Promise<string> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request("https://branch-preview.example/api/passkey/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }), { ...env, SESSION_SECRET: "sek", ENVIRONMENT, APP_ORIGIN: "https://app.cuttlepost.com" } as any, ctx);
  await waitOnExecutionContext(ctx);
  expect(response.status).toBe(200);
  return (await response.json() as { rpId: string }).rpId;
}

test("a preview offers passkeys for the address it is open on", async () => {
  expect(await passkeyRpId("preview")).toBe("branch-preview.example");
});

test.each(["production", "self-hosted", "local"])("%s offers passkeys only for APP_ORIGIN", async (environment) => {
  expect(await passkeyRpId(environment)).toBe("app.cuttlepost.com");
});
