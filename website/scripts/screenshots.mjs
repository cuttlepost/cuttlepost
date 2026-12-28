// Regenerates every product screenshot used by the README and the website, plus
// the Open Graph image, from a throwaway local instance with made-up data.
//
//   npm ci --prefix worker && npm ci --prefix dashboard && npm ci --prefix website
//   node website/scripts/screenshots.mjs
//
// It builds the dashboard, creates a temporary D1 database, seeds it, runs the
// Worker with `wrangler dev`, takes the pictures and cleans up. It never reads
// worker/.dev.vars and never talks to a real Cloudflare or AWS account.
//
// Playwright is deliberately not a dependency: it is resolved at runtime from
// the repo, then from the global npm root. Install it with
// `npm i -g playwright && npx playwright install chromium` if you need it.
//
// Options: --skip-build (reuse dashboard/dist), --og-only, --keep (leave the
// instance running and print the login). Env: SCREENSHOT_PORT (default 8804).
import { execFileSync, spawn } from "node:child_process";
import { createCipheriv, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";

const WEBSITE = dirname(dirname(fileURLToPath(import.meta.url)));
const REPO = dirname(WEBSITE);
const WORKER = join(REPO, "worker");
const DASHBOARD = join(REPO, "dashboard");
const OUT = join(REPO, "docs", "assets", "screenshots");
const PORT = Number(process.env.SCREENSHOT_PORT ?? 8804);
const ORIGIN = `http://localhost:${PORT}`;
const flags = new Set(process.argv.slice(2));

// Demo credentials for a database that is deleted when the script ends.
const PASSPHRASE = "demo-only-passphrase-for-screenshots";

const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
};

// Views are addressed by hash route, never by button text, so a dashboard
// redesign does not break this list.
const SHOTS = [
  { name: "aliases", hash: "aliases", viewport: "desktop" },
  { name: "stats", hash: "stats", viewport: "desktop" },
  { name: "settings", hash: "settings", viewport: "desktop" },
  { name: "aliases-mobile", hash: "aliases", viewport: "mobile" },
  { name: "stats-mobile", hash: "stats", viewport: "mobile" },
];

// ── Demo data ───────────────────────────────────────────────────────────────
// Reserved names only (example.com/.org/.net and the .example TLD, RFC 2606).

const DAY = 86_400_000;
const HOUR = 3_600_000;
const INBOX = "sam@example.net";
const WORK_INBOX = "sam.work@example.org";
const BASE_DOMAIN = "example.com";
const USER_DOMAIN = "sam.example.com";

// [local part, domain, label, forwarded, blocked, replied, active, source, age in days, last seen in hours]
const ALIASES = [
  ["bookshop", USER_DOMAIN, "Corner Bookshop", 48, 0, 6, 1, "manual", 160, 2],
  ["newsletter", USER_DOMAIN, "Newsletters", 212, 9, 0, 1, "manual", 210, 1],
  ["airline", USER_DOMAIN, "Flights", 31, 0, 3, 1, "manual", 120, 20],
  ["landlord", USER_DOMAIN, "Flat on Mill Road", 27, 0, 14, 1, "manual", 300, 30],
  ["gym", USER_DOMAIN, "Gym trial", 64, 41, 0, 0, "manual", 190, 90],
  ["parking", USER_DOMAIN, null, 12, 0, 0, 1, "auto", 75, 50],
  ["k7m2x9qa", BASE_DOMAIN, "Forum signup", 9, 2, 0, 1, "manual", 40, 11],
  ["marketplace", USER_DOMAIN, "Second-hand listings", 19, 3, 8, 1, "manual", 55, 5],
];

const SENDERS = {
  bookshop: "orders@bookshop.example",
  newsletter: "weekly@reading-list.example",
  airline: "bookings@airline.example",
  landlord: "office@lettings.example",
  gym: "offers@gym.example",
  parking: "receipts@parking.example",
  k7m2x9qa: "noreply@forum.example",
  marketplace: "buyer@marketplace.example",
};

const SALT = randomBytes(16).toString("hex");
const KEY = randomBytes(32);

const pbkdf2 = (text) =>
  pbkdf2Sync(text, Buffer.from(SALT, "hex"), 100_000, 32, "sha256").toString("hex");
// Same formats as worker/src/lib/crypto.ts: AES-256-GCM with the IV prepended,
// and an HMAC-SHA256 lookup hash.
function encrypt(email) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", KEY, iv);
  const body = Buffer.concat([cipher.update(email, "utf8"), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64");
}
const hash = (email) => createHmac("sha256", KEY).update(email).digest("base64");
const sql = (v) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${v.replaceAll("'", "''")}'`);
const insert = (table, row) =>
  `INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.values(row).map(sql).join(", ")});`;

function seedSql(now) {
  const USER = 2; // id 1 is the operator; the pictures show an ordinary account
  const out = [
    insert("users", { id: USER, passphrase_hash: pbkdf2(PASSPHRASE), created_at: now - 320 * DAY, username: "sam" }),
    insert("domains", {
      id: 1, user_id: 1, is_global: 1, domain: BASE_DOMAIN, active: 1, allow_custom_aliases: 0,
      allow_subdomain_aliases: 1, verified_at: now - 330 * DAY, created_at: now - 330 * DAY,
    }),
    insert("domains", {
      id: 2, user_id: USER, is_global: 0, domain: USER_DOMAIN, active: 1, verified_at: now - 310 * DAY,
      default_destination: encrypt(INBOX), default_destination_hash: hash(INBOX), created_at: now - 310 * DAY,
    }),
    ...[INBOX, WORK_INBOX].map((email, i) =>
      insert("destinations", {
        user_id: USER, email: encrypt(email), email_hash: hash(email), token: `demo-${i}`,
        verified_at: now - 300 * DAY, created_at: now - 300 * DAY, is_default: i === 0 ? 1 : 0,
      })),
    ...Object.entries({ main_global_domain: BASE_DOMAIN, max_total_aliases: "100", registration_enabled: "true" }).map(
      ([k, v]) => `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (${sql(k)}, ${sql(v)}, ${now});`),
    insert("blocks", { user_id: USER, pattern: "*@gym.example", kind: "block", created_at: now - 60 * DAY }),
  ];
  ALIASES.forEach(([local, domain, label, fwd, blocked, replied, active, source, age, seen], i) => {
    const id = i + 1;
    out.push(insert("aliases", {
      id, domain_id: domain === BASE_DOMAIN ? 1 : 2, user_id: USER, local_part: local,
      full_address: `${local}@${domain}`, destination: encrypt(INBOX), destination_hash: hash(INBOX),
      label, active, source, fwd_count: fwd, blocked_count: blocked, reply_count: replied,
      created_at: now - age * DAY, last_seen_at: now - seen * HOUR,
    }));
    const spread = (type, count, everyHours) => {
      for (let n = 0; n < count; n++) {
        out.push(insert("events", {
          alias_id: id, type, external_sender: SENDERS[local],
          bytes: type === "forward" ? 9000 + ((n * 7919 + id * 131) % 60000) : null,
          ts: Math.round(now - (seen + n * everyHours) * HOUR),
        }));
      }
    };
    spread("forward", Math.min(fwd, 60), 9 + id * 2);
    spread("block", Math.min(blocked, 20), 13 + id);
    spread("reply", Math.min(replied, 10), 20 + id * 3);
  });
  return out.join("\n");
}

// ── Local instance ──────────────────────────────────────────────────────────

const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, { cwd, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });

async function isUp() {
  try {
    return (await fetch(`${ORIGIN}/api/config`)).ok;
  } catch {
    return false;
  }
}

const portTaken = () =>
  new Promise((resolve) => {
    const socket = connect({ port: PORT, host: "localhost" });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });

async function startInstance(dir) {
  if (await portTaken()) throw new Error(`Port ${PORT} is in use. Set SCREENSHOT_PORT to a free port.`);
  const state = join(dir, "state");
  const seedFile = join(dir, "seed.sql");
  // An explicit env file keeps a developer's own worker/.dev.vars out of this.
  const envFile = join(dir, "demo.env");
  await writeFile(seedFile, seedSql(Date.now()));
  await writeFile(envFile, "");

  const d1 = ["wrangler", "d1"];
  const local = ["--local", "--env=", "--persist-to", state];
  run("npx", [...d1, "migrations", "apply", "DB", ...local], WORKER);
  run("npx", [...d1, "execute", "DB", ...local, "--file", seedFile], WORKER);

  const vars = {
    ENVIRONMENT: "local",
    APP_ORIGIN: ORIGIN,
    SESSION_SECRET: randomBytes(32).toString("hex"),
    ACTION_SECRET: randomBytes(32).toString("hex"),
    AUTH_PASSWORD_SALT: SALT,
    AUTH_PASSWORD_HASH: pbkdf2(randomBytes(24).toString("hex")),
    DESTINATION_ENCRYPTION_KEY: KEY.toString("base64"),
  };
  const child = spawn(
    "npx",
    [
      "wrangler", "dev", "--env=", "--port", String(PORT), "--inspector-port", "0", "--persist-to", state,
      "--env-file", envFile, "--show-interactive-dev-session=false", "--log-level", "error",
      ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`]),
    ],
    { cwd: WORKER, detached: true, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
  );
  const stop = () => {
    try {
      process.kill(-child.pid, "SIGTERM"); // the whole group: npx, wrangler, workerd
    } catch {}
  };
  for (let i = 0; i < 120; i++) {
    if (await isUp()) return stop;
    if (child.exitCode !== null) throw new Error("wrangler dev exited before it was ready");
    await new Promise((r) => setTimeout(r, 500));
  }
  stop();
  throw new Error(`The local Worker did not answer on ${ORIGIN}`);
}

// ── Browser ─────────────────────────────────────────────────────────────────

async function loadPlaywright() {
  const roots = [REPO];
  try {
    roots.push(join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "_"));
  } catch {}
  for (const root of roots) {
    try {
      const mod = await import(pathToFileURL(createRequire(join(root, "x.js")).resolve("playwright")).href);
      return mod.chromium ? mod : mod.default;
    } catch {}
  }
  throw new Error("Playwright not found. Run: npm i -g playwright && npx playwright install chromium");
}

async function settle(page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

async function takeShots(browser) {
  for (const [viewport, size] of Object.entries(VIEWPORTS)) {
    const context = await browser.newContext({
      viewport: size, deviceScaleFactor: 2, colorScheme: "dark", reducedMotion: "reduce",
      locale: "en-GB", timezoneId: "UTC", isMobile: viewport === "mobile", hasTouch: viewport === "mobile",
    });
    const page = await context.newPage();
    await page.goto(ORIGIN);
    // A browser that has never signed in opens on "Create account".
    await page.click("#auth-tab-signin");
    await page.fill("#login-pw", PASSPHRASE);
    await page.press("#login-pw", "Enter");
    await page.waitForSelector("#login-pw", { state: "detached" });
    for (const shot of SHOTS.filter((s) => s.viewport === viewport)) {
      await page.goto(`${ORIGIN}/#${shot.hash}`);
      await page.reload(); // a fresh load: no hover, focus or toast left over
      await settle(page);
      if (await page.locator("#login-pw").count()) throw new Error(`Signed out before ${shot.name}`);
      const png = await page.screenshot({ animations: "disabled", caret: "hide" });
      const file = join(OUT, `${shot.name}.webp`);
      await sharp(png).webp({ quality: 88 }).toFile(file);
      console.log(`wrote ${file}`);
    }
    await context.close();
  }
}

async function takeOgImage(browser) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(pathToFileURL(join(WEBSITE, "scripts", "og.html")).href);
  await settle(page);
  const file = join(REPO, "docs", "assets", "og.png");
  await sharp(await page.screenshot()).png({ compressionLevel: 9, palette: true }).toFile(file);
  console.log(`wrote ${file}`);
  await page.close();
}

// ── Main ────────────────────────────────────────────────────────────────────

const { chromium } = await loadPlaywright();
await mkdir(OUT, { recursive: true });
const dir = await mkdtemp(join(tmpdir(), "hme-shots-"));
let stop = () => {};
let browser;
process.once("SIGINT", () => {
  stop();
  process.exit(130);
});
try {
  browser = await chromium.launch();
  await takeOgImage(browser);
  if (!flags.has("--og-only")) {
    if (!flags.has("--skip-build")) run("npm", ["run", "build"], DASHBOARD);
    await readFile(join(DASHBOARD, "dist", "index.html"));
    stop = await startInstance(dir);
    await takeShots(browser);
    if (flags.has("--keep")) {
      console.log(`Demo instance on ${ORIGIN}, passphrase: ${PASSPHRASE} (Ctrl+C to stop)`);
      await new Promise(() => {});
    }
  }
} finally {
  await browser?.close();
  stop();
  await new Promise((r) => setTimeout(r, 500));
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
}
