#!/usr/bin/env node
// One-shot bootstrap for a new deployment: generates the random secrets,
// hashes the admin passphrase, collects the AWS settings, and stores everything
// on the Worker in one interactive pass.
//
// From the repository root (your own instance, ./wrangler.jsonc):
//   npm run setup -- --stack hidemyemail   # read AWS settings from the stack
//   npm run setup                          # type them in, or skip them
//
// From worker/ (worker/wrangler.jsonc):
//   npm run setup [-- --env preview]
//
// For Docker, print KEY=VALUE lines instead of storing anything:
//   node worker/scripts/setup.mjs --print [--stack NAME] >> docker/.env
//
// Options:
//   --stack NAME    CloudFormation stack made from infra/aws/hidemyemail.yaml.
//                   Needs a signed-in AWS CLI. Offers to create the access key.
//   --region NAME   AWS region of the stack, if it isn't the CLI's default
//   --config PATH   Wrangler config to use; also creates its D1 database
//   --env NAME      Wrangler environment
//   --print         see above
//
// The AWS settings that aren't sensitive are stored as Worker secrets too:
// unlike plain variables they survive every kind of deploy without being
// written into a config file.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { hashPassphrase } from "./pbkdf2.mjs";

const args = process.argv.slice(2);
const printOnly = args.includes("--print");
function option(name) {
  const i = args.indexOf(name);
  if (i === -1) return "";
  const value = args[i + 1];
  if (!value || value.startsWith("--")) {
    console.error(`error: ${name} requires a value`);
    process.exit(1);
  }
  return value;
}
const wranglerEnv = option("--env");
const stack = option("--stack");
const awsRegion = option("--region");
const workerDir = fileURLToPath(new URL("..", import.meta.url));
const configOption = option("--config");
const configPath = configOption ? path.resolve(configOption) : path.join(workerDir, "wrangler.jsonc");

const hex = (b) => Buffer.from(b).toString("hex");

// One shared readline interface for the whole run — a fresh interface per
// question swallows buffered lines when input is piped.
// Prompts and status go to stderr (readline output included) so that in
// --print mode stdout carries ONLY the KEY=VALUE lines and can be
// redirected straight into an env file.
const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: process.stdin.isTTY });
let maskInput = false;
if (process.stdin.isTTY) {
  const orig = rl._writeToOutput.bind(rl);
  rl._writeToOutput = (str) => {
    if (!maskInput) return orig(str);
    if (str === "\r\n" || str === "\n") return orig(str);
    // Keep the prompt visible; render every typed character as an asterisk.
    const prompt = rl.getPrompt() ?? "";
    if (prompt && str.startsWith(prompt)) return orig(prompt + "*".repeat(str.length - prompt.length));
    orig("*".repeat(str.length));
  };
}

// Non-TTY (piped) input delivers every line up front, before the next
// question() is armed — buffer them so none are dropped. rl.question()
// consumes lines before the "line" event fires, so in TTY mode this
// listener never races it.
const pendingLines = [];
const lineWaiters = [];
rl.on("line", (line) => {
  const w = lineWaiters.shift();
  if (w) w(line); else pendingLines.push(line);
});
rl.on("close", () => {
  while (lineWaiters.length) lineWaiters.shift()("");
});

function ask(question, { hidden = false } = {}) {
  if (!process.stdin.isTTY) {
    process.stderr.write(question);
    return new Promise((resolve) => {
      const done = (line) => { process.stderr.write("\n"); resolve(line); };
      const buffered = pendingLines.shift();
      if (buffered !== undefined) done(buffered);
      else lineWaiters.push(done);
    });
  }
  return new Promise((resolve) => {
    maskInput = hidden;
    rl.question(question, (answer) => {
      maskInput = false;
      resolve(answer);
    });
  });
}

function wrangler(commandArgs, options = {}) {
  return spawnSync(process.execPath, [
    path.join(workerDir, "node_modules/wrangler/bin/wrangler.js"), ...commandArgs, "--config", configPath, `--env=${wranglerEnv}`,
  ], { cwd: path.dirname(configPath), stdio: "inherit", ...options });
}

/** Run the AWS CLI and parse its JSON. Its own error text goes to the terminal. */
function aws(commandArgs) {
  const res = spawnSync("aws", [...commandArgs, "--output", "json", ...(awsRegion ? ["--region", awsRegion] : [])], {
    encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  });
  if (res.error?.code === "ENOENT") {
    console.error("\nerror: the AWS CLI isn't installed. Install it, or run setup without --stack and type the values in.");
    process.exit(1);
  }
  return res.status === 0 ? JSON.parse(res.stdout) : null;
}

/** With --config, make sure the D1 database that the config names exists. */
function ensureDatabase() {
  const config = readFileSync(configPath, "utf8").replace(/^\s*\/\/.*$/gm, "");
  if (/"database_id"\s*:/.test(config)) return;
  const name = /"database_name"\s*:\s*"([^"]+)"/.exec(config)?.[1];
  if (!name) return;
  console.error(`\n→ D1 database ${name}`);
  if (wrangler(["d1", "info", name, "--json"], { stdio: "ignore" }).status === 0) {
    console.error("  Already exists.");
    return;
  }
  // stdin is closed so wrangler can't stop to ask about editing the config.
  if (wrangler(["d1", "create", name], { stdio: ["ignore", "ignore", "inherit"] }).status !== 0) {
    console.error(`\nerror: couldn't create the database. Fix the wrangler error above and re-run.`);
    process.exit(1);
  }
  console.error("  Created.");
}

console.error("hidemyemail setup — NEW DEPLOYMENTS ONLY.\n");
console.error("Never use this command to repair or upgrade an existing deployment.");
console.error("It generates a new DESTINATION_ENCRYPTION_KEY; replacing the existing key makes stored encrypted data unreadable.\n");
const newDeployment = (await ask("Confirm this is a new deployment with no stored data. Continue? [y/N] ")).trim().toLowerCase();
if (newDeployment !== "y" && newDeployment !== "yes") {
  console.error("Aborted — no secrets were generated or pushed.");
  process.exit(1);
}
if (printOnly) {
  console.error("(--print mode: stdout gets only KEY=VALUE lines, so `--print >> .env` is safe)\n");
} else {
  console.error(`Everything is stored on the Worker named in ${path.relative(process.cwd(), configPath) || configPath}${wranglerEnv ? ` (env ${wranglerEnv})` : ""}.`);
  console.error("Sign in first with `npx wrangler login` if you haven't.\n");
}

// Read the stack first: a typo here should fail before anything is typed twice.
let stackOutputs = null;
if (stack) {
  const outputs = aws(["cloudformation", "describe-stacks", "--stack-name", stack, "--query", "Stacks[0].Outputs"]);
  if (!Array.isArray(outputs)) {
    console.error(`\nerror: couldn't read the outputs of stack "${stack}". Check the name, the region and that the AWS CLI is signed in.`);
    process.exit(1);
  }
  stackOutputs = Object.fromEntries(outputs.map((o) => [o.OutputKey, o.OutputValue]));
}

// 1. Admin passphrase → AUTH_PASSWORD_SALT / AUTH_PASSWORD_HASH
let passphrase;
for (;;) {
  passphrase = await ask("Choose an admin passphrase: ", { hidden: true });
  if (passphrase.length < 8) {
    console.error("Use at least 8 characters.\n");
    continue;
  }
  const confirmed = await ask("Confirm the passphrase:    ", { hidden: true });
  if (passphrase !== confirmed) {
    console.error("Passphrases do not match — try again.\n");
    continue;
  }
  break;
}
const { salt, hash } = await hashPassphrase(passphrase);

// 2. Random secrets
const secrets = {
  AUTH_PASSWORD_SALT: salt,
  AUTH_PASSWORD_HASH: hash,
  SESSION_SECRET: hex(crypto.getRandomValues(new Uint8Array(32))),
  ACTION_SECRET: hex(crypto.getRandomValues(new Uint8Array(32))),
  // AES-256-GCM key — must decode to exactly 32 bytes, hence base64 not hex.
  DESTINATION_ENCRYPTION_KEY: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64"),
};

// 3. AWS settings: from the stack, or typed in (Enter skips)
let createKeyForUser = "";
const prompts = [
  ["SES_REGION", "SES region, e.g. us-east-1: ", "SesRegion"],
  ["S3_INBOUND_BUCKET", "S3 inbound bucket: ", "S3InboundBucket"],
  ["SNS_INBOUND_TOPIC_ARN", "SNS inbound topic ARN: ", "SnsInboundTopicArn"],
  ["SNS_ALLOWED_TOPIC_ARN", "SNS outbound topic ARN: ", "SnsAllowedTopicArn"],
  ["SES_ACCESS_KEY_ID", "AWS access key ID: "],
  ["SES_SECRET_ACCESS_KEY", "AWS secret access key: "],
];
if (stackOutputs) {
  console.error(`\nFrom stack ${stack}:`);
  for (const [name, , output] of prompts) {
    if (!output) continue;
    if (!stackOutputs[output]) {
      console.error(`error: the stack has no ${output} output. Was it made from infra/aws/hidemyemail.yaml?`);
      process.exit(1);
    }
    secrets[name] = stackOutputs[output];
    console.error(`  ${name}=${stackOutputs[output]}`);
  }
  const user = stackOutputs.WorkerUserName;
  const create = user && (await ask(`\nCreate an access key for ${user} and store it on the Worker? [Y/n] `)).trim().toLowerCase();
  if (user && create !== "n" && create !== "no") createKeyForUser = user;
} else {
  console.error("\nAWS settings (press Enter to skip any and add them later):");
}
for (const [name, prompt] of prompts) {
  if (secrets[name] || (createKeyForUser && name.startsWith("SES_"))) continue;
  const value = (await ask(prompt, { hidden: name === "SES_SECRET_ACCESS_KEY" })).trim();
  if (value) secrets[name] = value;
}

// 4. Where people open the dashboard
for (;;) {
  const value = (await ask("\nDashboard address, e.g. https://aliases.example.com (Enter if you don't know it yet): ")).trim().replace(/\/$/, "");
  if (!value) break;
  if (/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(value)) { secrets.APP_ORIGIN = value; break; }
  console.error("Use https:// and the host only, with no path.");
}

const names = [...Object.keys(secrets), ...(createKeyForUser ? ["SES_ACCESS_KEY_ID", "SES_SECRET_ACCESS_KEY"] : [])];
if (!printOnly) {
  console.error(`\nAbout to store ${names.length} values: ${names.join(", ")}`);
  const go = (await ask("Continue? [y/N] ")).trim().toLowerCase();
  if (go !== "y" && go !== "yes") {
    console.error("Aborted — nothing was stored.");
    process.exit(1);
  }
  if (configOption) ensureDatabase();
}

// Created last, so backing out earlier never leaves an unused key behind.
if (createKeyForUser) {
  const key = aws(["iam", "create-access-key", "--user-name", createKeyForUser])?.AccessKey;
  if (!key) {
    console.error("\nerror: couldn't create the access key. An IAM user can have two at most; delete an old one and re-run. Nothing was stored.");
    process.exit(1);
  }
  secrets.SES_ACCESS_KEY_ID = key.AccessKeyId;
  secrets.SES_SECRET_ACCESS_KEY = key.SecretAccessKey;
}

if (printOnly) {
  console.log("\n# Generated secrets — keep these safe:");
  for (const name of names) console.log(`${name}=${secrets[name]}`);
  process.exit(0);
}

// One request for all of them, so a failure can't leave half a configuration.
const stored = wrangler(["secret", "bulk"], { input: JSON.stringify(secrets), stdio: ["pipe", "inherit", "inherit"] });
if (stored.status !== 0) {
  console.error("\nerror: nothing was stored. Fix the wrangler error above and re-run.");
  if (createKeyForUser) {
    console.error(`An unused access key was created. Delete it with:\n  aws iam delete-access-key --user-name ${createKeyForUser} --access-key-id ${secrets.SES_ACCESS_KEY_ID}`);
  }
  process.exit(1);
}

console.error(`
Done. ${names.length} values are stored${wranglerEnv ? ` for env "${wranglerEnv}"` : ""}.

Next: ${configOption ? "npm run build && npm run deploy" : `npm run ${wranglerEnv === "preview" ? "deploy:preview" : "deploy"}`}
Then sign in with your admin passphrase and open Admin. Setup doctor, at the
top of that page, lists what is left to do.

Add anything you skipped with:
  npx wrangler secret put NAME
`);
rl.close();
