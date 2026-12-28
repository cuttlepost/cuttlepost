import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, type Destination } from "../api";
import { useAuth } from "../auth";
import { resourceKey } from "../queries/resources";
import { useToast } from "../ui";
import { friendlyError } from "./errors";
import { usePolling } from "./usePolling";

const unconfirmed = (rows: Destination[]) => new Map(rows.filter(d => d.verified_at === null).map(d => [d.id, d.email]));

/** Refreshes while an inbox is waiting, because its link may be opened in another tab or on a phone. */
export function useDestinations() {
  const { toast } = useToast();
  const client = useQueryClient();
  const { accountId } = useAuth();
  // Start from what another page already loaded, then refresh.
  const [cached] = useState(() => client.getQueryData<Destination[]>(resourceKey(accountId, "destinations")) ?? null);
  const [destinations, setDestinations] = useState(cached);
  const [failed, setFailed] = useState(false);
  /** Address the server gave up on: it removes a new inbox when the email bounces off SES. */
  const [undeliverable, setUndeliverable] = useState<string | null>(null);
  const pending = useRef(unconfirmed(cached ?? []));
  const request = useRef(0);

  const refresh = useCallback(async (): Promise<Destination[] | null> => {
    const id = ++request.current;
    let rows: Destination[];
    try {
      rows = await api.destinations();
    } catch {
      if (id === request.current) setFailed(true);
      return null;
    }
    // A slower, older answer must not overwrite a newer one.
    if (id !== request.current) return rows;
    for (const [pendingId, email] of pending.current) {
      const row = rows.find(d => d.id === pendingId);
      if (!row) setUndeliverable(email);
      else if (row.verified_at !== null) toast(`${email} is confirmed`, "success");
    }
    pending.current = unconfirmed(rows);
    client.setQueryData(resourceKey(accountId, "destinations"), rows);
    setDestinations(rows);
    setFailed(false);
    return rows;
  }, [accountId, client, toast]);

  useEffect(() => { void refresh(); }, [refresh]);
  usePolling(destinations?.some(d => d.verified_at === null) ?? false, () => { void refresh(); });

  const add = useCallback(async (email: string): Promise<boolean> => {
    setUndeliverable(null);
    try {
      await api.createDestination(email);
    } catch (err) {
      toast(friendlyError(err, "Couldn't add that inbox. Try again in a moment."), "error");
      return false;
    }
    await refresh();
    return true;
  }, [refresh, toast]);

  const remove = useCallback(async (id: number): Promise<boolean> => {
    try {
      await api.deleteDestination(id);
    } catch (err) {
      toast(friendlyError(err, "Couldn't remove that inbox. Try again in a moment."), "error");
      return false;
    }
    pending.current.delete(id);
    await refresh();
    return true;
  }, [refresh, toast]);

  return { destinations, failed, undeliverable, refresh, add, remove };
}
