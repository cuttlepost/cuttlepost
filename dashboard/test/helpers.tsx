import { render } from "@testing-library/react";
import { vi } from "vitest";
import type { ReactElement } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "../src/auth";
import { createDashboardQueryClient } from "../src/queryClient";
import { ToastProvider } from "../src/ui";

type Handler = (body: any) => { status?: number; body: unknown };
export type Routes = Record<string, Handler | unknown>;
export interface Call { method: string; path: string; body: any }

/** Answer dashboard API calls from a table keyed by "METHOD /path". */
export function mockApi(routes: Routes): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });
    const route = routes[`${method} ${path}`];
    if (route === undefined) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const result = typeof route === "function" ? (route as Handler)(body) : { body: route };
    return Response.json(result.body, { status: result.status ?? 200 });
  });
  return calls;
}

export const CONFIG = {
  main_global_domain: "alias.test", max_subdomains: 5, max_total_aliases: 10, registration_enabled: true,
  alias_quota_buffer_enabled: true, catch_all_auto_create: true, inline_actions_default_enabled: false,
};

export function domain(extra: object = {}) {
  return {
    id: 1, user_id: 1, is_global: 1, domain: "alias.test", default_destination: null, active: 1, allow_custom_aliases: 0,
    allow_subdomain_aliases: 0, created_at: 1, verified_at: 1, verification_token: null, catch_all: null, inline_actions_pref: null, ...extra,
  };
}

export function inbox(extra: object = {}) {
  return {
    id: 1, email: "me@inbox.test", is_default: 1, verified_at: 1, created_at: 1,
    suppressed_at: null, suppression_reason: null, suppression_class: null, pgp_fingerprint: null, ...extra,
  };
}

export function alias(extra: object = {}) {
  return {
    id: 1, domain_id: 1, local_part: "abc", full_address: "abc@alias.test", destination: "me@inbox.test", label: null, active: 1,
    source: "dashboard", fwd_count: 0, blocked_count: 0, reply_count: 0, created_at: 1, last_seen_at: null, muted_until: null, ...extra,
  };
}

export function renderApp(ui: ReactElement) {
  return render(
    <QueryClientProvider client={createDashboardQueryClient()}>
      <AuthProvider><ToastProvider>{ui}</ToastProvider></AuthProvider>
    </QueryClientProvider>,
  );
}
