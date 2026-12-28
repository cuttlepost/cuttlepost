import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Aliases } from "../src/pages/Aliases";
import { CONFIG, alias, domain, inbox, mockApi, renderApp, type Routes } from "./helpers";

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(cleanup);

function account(extra: Routes = {}): Routes {
  return {
    "GET /api/config": CONFIG,
    "GET /api/account/profile": { id: 7, username: null, name: null, isAdmin: false, recovery_codes_remaining: 10 },
    "GET /api/stats": { isAdmin: false },
    "GET /api/domains": [domain()],
    "GET /api/destinations": [],
    "GET /api/aliases": [],
    ...extra,
  };
}
const open = (isAdmin = false, onNavigate = vi.fn()) => { renderApp(<Aliases isAdmin={isAdmin} onNavigate={onNavigate} />); return onNavigate; };
const currentStep = () => document.querySelector('[aria-current="step"] h3')?.textContent;

test("a new account is asked for its inbox first, and can hide the checklist for good", async () => {
  mockApi(account());
  open();
  await screen.findByRole("heading", { name: "Get started" });
  expect(currentStep()).toBe("Add the inbox you already use");
  await userEvent.click(screen.getByRole("button", { name: "Hide" }));
  expect(screen.queryByRole("heading", { name: "Get started" })).toBeNull();
  cleanup();
  open();
  await screen.findByText("Confirm an inbox first");
  expect(screen.queryByRole("heading", { name: "Get started" })).toBeNull();
});

test("confirming the inbox elsewhere moves the checklist on when the tab is focused again", async () => {
  let verified = false;
  mockApi(account({ "GET /api/destinations": () => ({ body: [inbox({ verified_at: verified ? 1 : null })] }) }));
  open();
  await waitFor(() => expect(currentStep()).toBe("Confirm it's yours"));
  verified = true;
  window.dispatchEvent(new Event("focus"));
  await waitFor(() => expect(currentStep()).toBe("Create your first alias"));
});

test("an inbox the server could not reach is reported, not silently forgotten", async () => {
  let rows = [inbox({ verified_at: null })];
  mockApi(account({ "GET /api/destinations": () => ({ body: rows }) }));
  open();
  await waitFor(() => expect(currentStep()).toBe("Confirm it's yours"));
  rows = [];
  window.dispatchEvent(new Event("focus"));
  expect((await screen.findByRole("alert")).textContent).toContain("couldn't send an email to me@inbox.test");
});

test("one click creates an alias and the next step offers to copy it", async () => {
  const rows: object[] = [];
  const calls = mockApi(account({
    "GET /api/destinations": [inbox()],
    "GET /api/aliases": () => ({ body: rows }),
    "POST /api/aliases": () => { rows.push(alias()); return { body: alias() }; },
  }));
  open();
  await userEvent.click(await screen.findByRole("button", { name: "Create alias" }));
  await waitFor(() => expect(currentStep()).toBe("Try it out"));
  expect(screen.getByRole("button", { name: "Copy alias" })).toBeTruthy();
  expect(calls.find(c => c.method === "POST")?.body).toEqual({ domain_id: 1, local_part: "" });
});

test("where custom names are allowed, an empty name still becomes a random one", async () => {
  const calls = mockApi(account({
    "GET /api/domains": [domain({ allow_custom_aliases: 1 })],
    "GET /api/destinations": [inbox()],
    "POST /api/aliases": alias(),
  }));
  open();
  await userEvent.click(await screen.findByRole("button", { name: "Create alias" }));
  await waitFor(() => expect(calls.find(c => c.method === "POST")?.body.local_part).toMatch(/^[a-z0-9]{8}$/));
});

test("with no usable default, the alias is pointed at a confirmed inbox", async () => {
  const calls = mockApi(account({
    "GET /api/destinations": [inbox({ id: 2, email: "other@inbox.test", is_default: 0 }), inbox({ verified_at: null })],
    "POST /api/aliases": alias(),
  }));
  open();
  await userEvent.click(await screen.findByRole("button", { name: "Create alias" }));
  await waitFor(() => expect(calls.find(c => c.method === "POST")?.body.destination).toBe("other@inbox.test"));
});

test("without a domain, admins are sent to Admin and others are told who can fix it", async () => {
  mockApi(account({ "GET /api/domains": [], "GET /api/destinations": [inbox()] }));
  const onNavigate = open(true);
  await userEvent.click(await screen.findByRole("button", { name: "Open Admin" }));
  expect(onNavigate).toHaveBeenCalledWith("admin");
  cleanup();
  open(false);
  await screen.findByText(/Whoever runs it needs to add one first/);
});

test("accounts that already receive mail never see the checklist, and can search by label", async () => {
  mockApi(account({
    "GET /api/destinations": [inbox()],
    "GET /api/aliases": [alias({ fwd_count: 3, label: "Bakery" }), alias({ id: 2, full_address: "xyz@alias.test", label: "Bank" })],
  }));
  open();
  await userEvent.type(await screen.findByLabelText("Search aliases"), "bakery");
  expect(screen.queryByRole("heading", { name: "Get started" })).toBeNull();
  expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
});
