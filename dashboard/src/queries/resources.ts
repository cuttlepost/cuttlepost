import { useQuery, type QueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuth } from "../auth";
import { aliasKeys } from "./aliases";

const loaders = {
  domains: () => api.domains(),
  destinations: () => api.destinations(),
  config: () => api.config(),
  preferences: () => api.preferences(),
  blocks: () => api.blocks(),
  stats: () => api.stats(),
};
type Resource = keyof typeof loaders;
type Data<R extends Resource> = Awaited<ReturnType<(typeof loaders)[R]>>;

export const resourceKey = (accountId: number | null, name: Resource) => ["account", accountId ?? 0, name] as const;

/** Data that pages share. A page shows the last copy at once and refreshes it every time it opens. */
export function useResource<R extends Resource>(name: R) {
  const { accountId } = useAuth();
  return useQuery({
    queryKey: resourceKey(accountId, name),
    queryFn: () => loaders[name]() as Promise<Data<R>>,
    refetchOnMount: "always",
  });
}

/** Fetches what the other tabs need, so opening them does not wait. A failure is left for the page to report. */
export function prefetchTabs(client: QueryClient, accountId: number): void {
  for (const name of Object.keys(loaders) as Resource[]) {
    void client.prefetchQuery({ queryKey: resourceKey(accountId, name), queryFn: () => loaders[name]() as Promise<unknown> });
  }
  void client.prefetchQuery({ queryKey: aliasKeys.list(accountId, ""), queryFn: () => api.aliases("") });
}
