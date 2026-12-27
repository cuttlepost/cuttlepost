import { env } from "cloudflare:test";
import { beforeEach, expect, test } from "vitest";
import { pruneExpiredRateLimits } from "../src/lib/purge";
import { resetDb } from "./helpers";

const DB = () => env.DB as D1Database;
beforeEach(() => resetDb(DB()));

test("prunes lapsed rate limits in both units and keeps live ones", async () => {
  await DB().prepare("DELETE FROM rate_limits").run();
  const now = Date.now();
  const seconds = Math.floor(now / 1000);
  const rows: [string, number][] = [
    ["198.51.100.1", seconds - 1], ["198.51.100.2", seconds + 60],
    ["destination-resend:1:1", now - 1], ["destination-resend:1:2", now + 60_000],
  ];
  for (const [key, resetAt] of rows) {
    await DB().prepare("INSERT INTO rate_limits (ip, attempts, reset_at) VALUES (?, 1, ?)").bind(key, resetAt).run();
  }
  expect(await pruneExpiredRateLimits(DB(), now)).toBe(2);
  const left = await DB().prepare("SELECT ip FROM rate_limits ORDER BY ip").all<{ ip: string }>();
  expect(left.results.map((row) => row.ip)).toEqual(["198.51.100.2", "destination-resend:1:2"]);
});
