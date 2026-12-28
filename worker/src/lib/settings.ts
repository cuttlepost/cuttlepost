import { ENCRYPTED_SETTING_KEYS, SETTING_DEFAULTS, SETTING_DEFINITIONS, type SettingDefinition, type SettingKey } from "../config";
import { decryptDestination } from "./crypto";

/**
 * Read a single setting from the D1 settings table with fallback to defaults.
 * Designed to be lightweight — no caching (D1 is fast enough for per-request reads).
 */
export async function getSetting(db: D1Database, key: string, env?: any): Promise<string> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  const val = row?.value ?? SETTING_DEFAULTS[key] ?? "";

  if (val && env?.DESTINATION_ENCRYPTION_KEY && ENCRYPTED_SETTING_KEYS.has(key as SettingKey)) {
    return await decryptDestination(val, env.DESTINATION_ENCRYPTION_KEY);
  }
  return val;
}

/** Read several settings that need no decryption, in one query. */
export async function getSettings<K extends SettingKey>(db: D1Database, keys: readonly K[]): Promise<Record<K, string>> {
  const rows = await db.prepare(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => "?").join(", ")})`)
    .bind(...keys).all<{ key: K; value: string }>();
  const saved = new Map(rows.results.map(row => [row.key, row.value]));
  return Object.fromEntries(keys.map(key => [key, saved.get(key) ?? SETTING_DEFAULTS[key] ?? ""])) as Record<K, string>;
}

/** Read a numeric setting with fallback. */
export async function getNumericSetting(db: D1Database, key: string): Promise<number> {
  return toNumber(key, await getSetting(db, key));
}

export function toNumber(key: string, value: string): number {
  const num = parseInt(value, 10);
  return isNaN(num) ? parseInt(SETTING_DEFAULTS[key] ?? "0", 10) : num;
}

/** Read a boolean setting with fallback. */
export async function getBoolSetting(db: D1Database, key: string): Promise<boolean> {
  return toBool(await getSetting(db, key));
}

export const toBool = (value: string) => value === "true" || value === "1";

/** 
 * Resolve a sensitive value, preferring DB override, then falling back to environment variable.
 * Used for AWS settings that might be dynamically updated from the UI.
 */
export async function getEnvWithOverride(db: D1Database, env: any, key: string): Promise<string> {
  const normalized = key.toLowerCase();
  const row = await db.prepare("SELECT value, updated_at FROM settings WHERE key = ?")
    .bind(normalized).first<{ value: string; updated_at: number }>();
  // Seed rows use updated_at=0 and are defaults, not explicit overrides. An
  // explicit empty value is meaningful: it disables an inherited credential.
  if (row && row.updated_at > 0) {
    if (row.value && env?.DESTINATION_ENCRYPTION_KEY && ENCRYPTED_SETTING_KEYS.has(normalized as SettingKey)) {
      return decryptDestination(row.value, env.DESTINATION_ENCRYPTION_KEY);
    }
    return row.value;
  }
  const definition = SETTING_DEFINITIONS[normalized as SettingKey] as SettingDefinition | undefined;
  const envName = definition?.env ?? key.toUpperCase();
  return (env[envName] as string) || SETTING_DEFAULTS[normalized as SettingKey] || "";
}

/** Read all settings as a key-value map. */
export async function getAllSettings(db: D1Database, _env?: any): Promise<Record<string, { value: string; updated_at: number }>> {
  const result: Record<string, { value: string; updated_at: number }> = {};

  // Start with defaults
  for (const [key, value] of Object.entries(SETTING_DEFAULTS)) {
    result[key] = { value, updated_at: 0 };
  }

  const rows = await db.prepare("SELECT key, value, updated_at FROM settings").all<{ key: string; value: string; updated_at: number }>();
  for (const row of rows.results ?? []) {
    result[row.key] = { value: row.value, updated_at: row.updated_at };
  }

  return result;
}

/** 
 * Resolve the main global domain, preferring DB override, then falling back to environment variable.
 */
export async function getMainGlobalDomain(db: D1Database, env: any): Promise<string> {
  const dbVal = await getSetting(db, "main_global_domain", env);
  if (dbVal) return dbVal;
  return (env.MAIN_GLOBAL_DOMAIN as string) || SETTING_DEFAULTS.main_global_domain || "";
}

/** Resolve the exact DNS targets shown and checked during domain setup. */
/** True when an MX answer sends mail here. Cloudflare Email Routing can receive whichever provider sends. */
export function mxRecordAccepted(data: string, expectedHost: string): boolean {
  return mxRecordMatches(data, expectedHost) || /\.mx\.cloudflare\.net\.?$/i.test(data);
}

export async function getMailDnsTargets(db: D1Database, env: any): Promise<{ inboundMxHost: string; outboundSpfMechanism: string }> {
  const [sesRegion, sesBucket, inboundProvider, outboundProvider, hostname, configuredMx, configuredSpf] = await Promise.all([
    getEnvWithOverride(db, env, "ses_region"),
    getEnvWithOverride(db, env, "s3_inbound_bucket"),
    getEnvWithOverride(db, env, "mail_inbound_provider"),
    getEnvWithOverride(db, env, "mail_outbound_provider"),
    getEnvWithOverride(db, env, "mail_hostname"),
    getEnvWithOverride(db, env, "inbound_mx_host"),
    getEnvWithOverride(db, env, "outbound_spf_include"),
  ]);
  // Nothing chosen: DNS decides who receives. Someone who sends with Cloudflare
  // and has no SES bucket can only be receiving through Cloudflare too.
  const viaCloudflare = inboundProvider === "cloudflare"
    || (!inboundProvider && outboundProvider === "cloudflare" && !sesBucket);
  return {
    inboundMxHost: inboundProvider === "builtin" && hostname
      ? hostname
      : configuredMx || (viaCloudflare
        ? "route1.mx.cloudflare.net"
        : `inbound-smtp.${sesRegion || "us-east-1"}.amazonaws.com`),
    outboundSpfMechanism: outboundProvider === "direct" && hostname
      ? `a:${hostname}`
      : outboundProvider === "cloudflare" ? "include:_spf.mx.cloudflare.net"
      : `include:${configuredSpf || "amazonses.com"}`,
  };
}

export function mxRecordMatches(data: string, expectedHost: string): boolean {
  const [priority, host, extra] = data.trim().split(/\s+/);
  if (!priority || !host || extra || !/^\d+$/.test(priority)) return false;
  return host.replace(/\.$/, "").toLowerCase() === expectedHost;
}

export function spfRecordIncludes(data: string, expectedHost: string): boolean {
  return spfRecordHasMechanism(data, `include:${expectedHost}`);
}

export function spfRecordHasMechanism(data: string, expectedMechanism: string): boolean {
  const terms = data.replace(/"/g, "").trim().toLowerCase().split(/\s+/);
  return terms[0] === "v=spf1" && terms.includes(expectedMechanism);
}
