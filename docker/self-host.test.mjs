// The files a self-hoster runs first: root wrangler.jsonc, the CloudFormation
// template and worker/scripts/setup.mjs have to agree with each other.
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFile(path.join(root, file), "utf8");
const parseJsonc = (text) => JSON.parse(text.replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1"));

test("the self-host config matches the hosted one but can't reach it", async () => {
  const own = parseJsonc(await read("wrangler.jsonc"));
  const hosted = parseJsonc(await read("worker/wrangler.jsonc"));
  for (const key of ["compatibility_date", "compatibility_flags", "keep_vars", "triggers"]) {
    assert.deepEqual(own[key], hosted[key], key);
  }
  assert.deepEqual(own.assets.run_worker_first, hosted.assets.run_worker_first);
  assert.equal(own.assets.not_found_handling, hosted.assets.not_found_handling);
  assert.equal(own.assets.binding, hosted.assets.binding);

  assert.notEqual(own.name, hosted.name);
  assert.notEqual(own.d1_databases[0].database_name, hosted.d1_databases[0].database_name);
  assert.equal(own.d1_databases[0].database_id, undefined);
  assert.deepEqual(own.vars, { ENVIRONMENT: "production" });
});

const OUTPUTS = {
  SesRegion: "eu-west-1", S3InboundBucket: "stack-bucket",
  SnsInboundTopicArn: "arn:aws:sns:eu-west-1:123456789012:in", SnsAllowedTopicArn: "arn:aws:sns:eu-west-1:123456789012:out",
  WorkerUserName: "stack-user",
};

test("the template has every output that setup reads", async () => {
  const template = await read("infra/aws/cuttlepost.yaml");
  const outputs = template.slice(template.indexOf("\nOutputs:"));
  for (const name of Object.keys(OUTPUTS)) assert.match(outputs, new RegExp(`^  ${name}:`, "m"));
  assert.doesNotMatch(template, /AWS::IAM::AccessKey|SecretAccessKey/);
});

async function runSetup(t, args, input) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cuttlepost-setup-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const log = path.join(directory, "aws.log");
  await writeFile(log, "");
  const outputs = JSON.stringify(Object.entries(OUTPUTS).map(([OutputKey, OutputValue]) => ({ OutputKey, OutputValue })));
  await writeFile(path.join(directory, "aws"), `#!/bin/sh
echo "$*" >> "$AWS_LOG"
case "$*" in
  *describe-stacks*) echo '${outputs}' ;;
  *create-access-key*) echo '{"AccessKey":{"AccessKeyId":"AKIATEST","SecretAccessKey":"made-by-aws"}}' ;;
esac
`);
  await chmod(path.join(directory, "aws"), 0o755);
  const result = spawnSync(process.execPath, [path.join(root, "worker/scripts/setup.mjs"), ...args], {
    input: input.join("\n") + "\n", encoding: "utf8",
    env: { ...process.env, PATH: `${directory}${path.delimiter}${process.env.PATH}`, AWS_LOG: log },
  });
  return { ...result, aws: await readFile(log, "utf8") };
}
const envLines = (stdout) => Object.fromEntries(
  stdout.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const posix = { skip: process.platform === "win32" };

test("setup --stack --print fills in every setting, on stdout only", posix, async (t) => {
  const result = await runSetup(t, ["--print", "--stack", "s"], ["y", "long passphrase", "long passphrase", "y", "https://a.example.com/"]);
  assert.equal(result.status, 0, result.stderr);
  const values = envLines(result.stdout);
  assert.equal(values.SES_REGION, OUTPUTS.SesRegion);
  assert.equal(values.S3_INBOUND_BUCKET, OUTPUTS.S3InboundBucket);
  assert.equal(values.SNS_INBOUND_TOPIC_ARN, OUTPUTS.SnsInboundTopicArn);
  assert.equal(values.SNS_ALLOWED_TOPIC_ARN, OUTPUTS.SnsAllowedTopicArn);
  assert.equal(values.SES_SECRET_ACCESS_KEY, "made-by-aws");
  assert.equal(values.APP_ORIGIN, "https://a.example.com");
  assert.equal(Buffer.from(values.DESTINATION_ENCRYPTION_KEY, "base64").length, 32);
  assert.match(values.AUTH_PASSWORD_HASH, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(result.stderr, /made-by-aws|long passphrase/);
});

test("setup without a stack still lets every AWS value be skipped", posix, async (t) => {
  const result = await runSetup(t, ["--print"], ["y", "long passphrase", "long passphrase", "", "", "", "", "", "", ""]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(Object.keys(envLines(result.stdout)), [
    "AUTH_PASSWORD_SALT", "AUTH_PASSWORD_HASH", "SESSION_SECRET", "ACTION_SECRET", "DESTINATION_ENCRYPTION_KEY",
  ]);
  assert.equal(result.aws, "");
});

test("backing out of setup never leaves an access key behind", posix, async (t) => {
  const result = await runSetup(t, ["--stack", "s"], ["y", "long passphrase", "long passphrase", "y", "", "n"]);
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.aws, /create-access-key/);
});
