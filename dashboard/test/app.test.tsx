import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { lazyPage } from "../src/lib/lazyPage";
import { alias, CONFIG, domain, inbox, mockApi, renderApp, type Routes } from "./helpers";

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, "", "/"); });
afterEach(cleanup);

// Fresh modules each time: whether this browser signed in before is read once, at start.
async function openApp() {
  vi.resetModules();
  const [{ App }, { render }, { QueryClientProvider }, { AuthProvider }, { createDashboardQueryClient }, { ToastProvider }] = await Promise.all([
    import("../src/App"), import("@testing-library/react"), import("@tanstack/react-query"),
    import("../src/auth"), import("../src/queryClient"), import("../src/ui"),
  ]);
  return render(
    <QueryClientProvider client={createDashboardQueryClient()}><AuthProvider><ToastProvider><App /></ToastProvider></AuthProvider></QueryClientProvider>,
  );
}

const account: Routes = {
  "GET /api/account/profile": { id: 7, username: "sam", name: null, isAdmin: false, recovery_codes_remaining: 10 },
  "GET /api/config": CONFIG,
  "GET /api/domains": [domain(), domain({ id: 2, user_id: 7, is_global: 0, domain: "sam.alias.test" })],
  "GET /api/destinations": [inbox()],
  "GET /api/aliases": [alias({ fwd_count: 3 })],
  "GET /api/settings/preferences": { inline_actions_pref: null, inline_actions_position: null, defaults: { inline_actions_enabled: false, inline_actions_position: "footer" } },
};

test("a new visitor sees sign-in while the session is still being checked", async () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  await openApp();
  expect(screen.getByRole("heading", { name: "Welcome back" })).toBeTruthy();
});

test("a returning browser waits for the session check, so sign-in does not flash up", async () => {
  localStorage.setItem("hme:returning", "1");
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  await openApp();
  expect(screen.queryByRole("heading", { name: "Welcome back" })).toBeNull();
  expect(screen.getByText("Loading…")).toBeTruthy();
});

test("going back to a page shows its last data at once and refreshes it", async () => {
  const calls = mockApi(account);
  await openApp();
  const nav = async (name: string) => userEvent.click((await screen.findAllByRole("button", { name }))[0]!);
  await screen.findByText("abc@alias.test");
  await nav("Domains");
  await screen.findByText("sam.alias.test");
  await nav("Aliases");
  await screen.findByText("abc@alias.test");
  const before = calls.filter(c => c.path === "/api/domains").length;
  await nav("Domains");
  expect(screen.getByText("sam.alias.test")).toBeTruthy();
  expect(screen.queryByLabelText("Loading domains")).toBeNull();
  await waitFor(() => expect(calls.filter(c => c.path === "/api/domains").length).toBeGreaterThan(before));
});

test("a setting that the server refuses goes back to what it was", async () => {
  mockApi({ ...account, "PATCH /api/domains/2": () => ({ status: 500, body: { error: "Internal error" } }) });
  window.history.replaceState(null, "", "/#domains");
  await openApp();
  const catchAll = await screen.findByLabelText<HTMLSelectElement>(/catch-all/i);
  const original = catchAll.value;
  await userEvent.selectOptions(catchAll, "off");
  await screen.findByText(/Couldn't change that setting|Something went wrong/);
  await waitFor(() => expect(catchAll.value).toBe(original));
});

test("a page whose code cannot be loaded says so instead of leaving a blank screen", async () => {
  sessionStorage.setItem("hme:reloaded-at", String(Date.now()));
  const Broken = lazyPage(() => Promise.reject(new Error("gone")));
  renderApp(<Broken />);
  await screen.findByText("This page didn't load");
  expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
});
