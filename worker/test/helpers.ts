export async function resetDb(db: D1Database): Promise<void> {
  for (const t of ["mail_quota_reservations", "mail_deliveries", "events", "reverse_map", "contacts", "blocks", "aliases", "domains", "identifier_reservations", "rate_limits", "push_devices", "api_keys"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  for (const t of ["usage_counters", "user_mail_activity", "suppressed_recipients"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
}

export async function useMailProvider(db: D1Database, provider: string): Promise<void> {
  await db.prepare("INSERT INTO settings (key,value,updated_at) VALUES ('mail_outbound_provider',?,1) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(provider).run();
}

/** Stand-in for the Cloudflare send_email binding that records what it is given. */
export function fakeEmailBinding(fail?: () => unknown) {
  const sent: { from: string; to: string; bytes: Uint8Array }[] = [];
  return {
    sent,
    async send(message: any) {
      const error = fail?.();
      if (error) throw error;
      const bytes = new Uint8Array(await new Response(message["EmailMessage::raw"]).arrayBuffer());
      sent.push({ from: message.from, to: message.to, bytes });
      return { messageId: `cf-${sent.length}` };
    },
  } as unknown as SendEmail & { sent: typeof sent };
}
