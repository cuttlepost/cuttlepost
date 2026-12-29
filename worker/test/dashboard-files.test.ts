import { env } from "cloudflare:test";
import { expect, test } from "vitest";
import { createApp } from "../src/api/app";

// Stands in for the static files: it only has the dashboard page.
const ASSETS = {
  fetch: async (request: Request) => new URL(request.url).pathname === "/"
    ? new Response("dashboard", { headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=0, must-revalidate" } })
    : new Response(null, { status: 404 }),
};
const get = (path: string, init?: RequestInit) =>
  createApp().request(`https://app.example${path}`, init, { ...env, ASSETS } as any);

test("a page file from an older release is missing, and browsers don't keep the answer", async () => {
  const response = await get("/assets/Domains-S9aRLuJy.js");
  expect(response.status).toBe(404);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.text()).not.toContain("dashboard");
});

test.each(["/recover?token=x", "/app-auth", "/anything/else"])("%s opens the dashboard", async (path) => {
  const response = await get(path);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("dashboard");
  expect(response.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");
});

test("unknown API addresses and other methods never get the dashboard", async () => {
  for (const [path, init] of [["/api/v1/nope", {}], ["/internal/nope", {}], ["/recover", { method: "POST" }]] as const) {
    const response = await get(path, init);
    expect(response.status, path).toBeGreaterThanOrEqual(400);
    expect(await response.text(), path).not.toBe("dashboard");
  }
});
