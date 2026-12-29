import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CONFIG, mockApi, renderApp } from "./helpers";

// Fresh modules each time: an invite code lives in module memory.
async function openLogin(hash = "") {
  vi.resetModules();
  window.history.replaceState(null, "", `/${hash}`);
  const { Login } = await import("../src/pages/Login");
  return renderApp(<Login />);
}

const registered = { ok: true, userId: 7, recovery_codes: ["AAAA-BBBB", "CCCC-DDDD"] };

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(cleanup);

const signUpTab = async () => userEvent.click(await screen.findByRole("tab", { name: "Create account" }));

test("sign-in opens first and does not wait for the server's settings", async () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  await openLogin();
  expect(screen.getByRole("heading", { name: "Welcome back" })).toBeTruthy();
  await signUpTab();
  expect(screen.getByRole("heading", { name: "Create your account" })).toBeTruthy();
});

test("the mascot shuts its eyes only while a passphrase is typed", async () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const { container } = await openLogin();
  const shy = () => container.querySelector(".mascot-sitting")!.classList.contains("is-shy");
  expect(shy()).toBe(false);
  await userEvent.type(screen.getByLabelText("Passphrase"), "words");
  expect(shy()).toBe(true);
  await userEvent.tab();
  expect(shy()).toBe(false);
});

test("a server known to be invite-only does not flash up account creation", async () => {
  mockApi({ "GET /api/config": { ...CONFIG, registration_enabled: false } });
  await openLogin();
  await screen.findByText(/only accepts invited people/);
  cleanup();
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  await openLogin();
  expect(screen.getByRole("heading", { name: "Welcome back" })).toBeTruthy();
  expect(screen.queryByRole("tab")).toBeNull();
});

test("closed registration explains how to join instead of offering a dead button", async () => {
  mockApi({ "GET /api/config": { ...CONFIG, registration_enabled: false } });
  await openLogin();
  await screen.findByText(/only accepts invited people/);
  expect(screen.queryByRole("tab")).toBeNull();
});

test("an invite link opens sign-up on a closed server, leaves the URL, and is sent with registration", async () => {
  const calls = mockApi({
    "GET /api/config": { ...CONFIG, registration_enabled: false },
    "POST /api/invite/check": { valid: true },
    "POST /api/register": registered,
  });
  await openLogin("#invite=CODE-1");
  await screen.findByRole("heading", { name: "You've been invited" });
  expect(window.location.hash).toBe("");
  await userEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByRole("heading", { name: /Save these/ });
  expect(calls.find(c => c.path === "/api/register")?.body.invite).toBe("CODE-1");
  expect(calls.filter(c => c.path === "/api/invite/check")).toHaveLength(1);
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain("CODE-1");
});

test("a used invite says to ask for a new one, whether found on load or at registration", async () => {
  mockApi({ "GET /api/config": { ...CONFIG, registration_enabled: false }, "POST /api/invite/check": { valid: false } });
  await openLogin("#invite=OLD");
  expect((await screen.findByRole("alert")).textContent).toContain("Ask the person who invited you for a new one");
  cleanup();

  mockApi({
    "GET /api/config": { ...CONFIG, registration_enabled: false },
    "POST /api/invite/check": { valid: true },
    "POST /api/register": () => ({ status: 403, body: { error: "This invite is invalid or has expired", code: "invite_invalid" } }),
  });
  await openLogin("#invite=RACED");
  await userEvent.click(await screen.findByRole("button", { name: "Create account" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Ask the person who invited you for a new one");
});

test("a username the server rejects never hides the passphrase", async () => {
  mockApi({
    "GET /api/config": CONFIG,
    "POST /api/register": registered,
    "PATCH /api/account/username": () => ({ status: 409, body: { error: "That username is already taken" } }),
  });
  const { container } = await openLogin();
  await signUpTab();
  await userEvent.type(await screen.findByLabelText(/Username/), "taken");
  await userEvent.click(screen.getByRole("button", { name: "Create account" }));
  await screen.findByRole("heading", { name: /Save these/ });
  expect(screen.getByRole("alert").textContent).toContain("already taken");
  expect(container.querySelector(".passphrase-words")?.textContent?.split("-")).toHaveLength(16);
});

test("credentials must be confirmed as saved, and leaving before that warns", async () => {
  mockApi({ "GET /api/config": CONFIG, "POST /api/register": registered });
  await openLogin();
  await signUpTab();
  await userEvent.click(await screen.findByRole("button", { name: "Create account" }));
  const next = await screen.findByRole<HTMLButtonElement>("button", { name: "Continue" });
  expect(next.disabled).toBe(true);
  const leave = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(true);
  expect(sessionStorage.getItem("hme:unsaved-credentials")).toBe("1");

  await userEvent.click(screen.getByRole("checkbox"));
  await userEvent.click(next);
  await waitFor(() => expect(sessionStorage.getItem("hme:unsaved-credentials")).toBeNull());
  const later = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(later);
  expect(later.defaultPrevented).toBe(false);
});

test("a wrong passphrase keeps what was typed so it can be corrected", async () => {
  mockApi({ "GET /api/config": CONFIG });
  await openLogin();
  const field = await screen.findByLabelText<HTMLInputElement>("Passphrase");
  await userEvent.type(field, "nearly right");
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect((await screen.findByRole("alert")).textContent).toContain("isn't right");
  expect(field.value).toBe("nearly right");
});

test("operator links appear only when they are safe", async () => {
  mockApi({ "GET /api/config": { ...CONFIG, terms_url: "https://alias.test/terms", privacy_url: "javascript:alert(1)", support_email: "help@alias.test" } });
  await openLogin();
  const nav = await screen.findByRole("navigation", { name: "About this service" });
  expect([...nav.querySelectorAll("a")].map(a => a.getAttribute("href"))).toEqual(["https://alias.test/terms", "mailto:help@alias.test"]);
});

test("a contact form is linked instead of an email address", async () => {
  mockApi({ "GET /api/config": { ...CONFIG, contact_url: "https://alias.test/contact/", support_email: "help@alias.test" } });
  await openLogin();
  const nav = await screen.findByRole("navigation", { name: "About this service" });
  expect([...nav.querySelectorAll("a")].map(a => a.getAttribute("href"))).toEqual(["https://alias.test/contact/"]);
});
