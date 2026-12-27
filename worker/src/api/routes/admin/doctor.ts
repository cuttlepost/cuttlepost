import type { Hono } from "hono";
import type { AppEnv } from "../../app";
import { DOCTOR_CHECKS, runDoctor, selectChecks, type MailLeg } from "../../../lib/doctor";
import { getEnvWithOverride, getSetting } from "../../../lib/settings";

/**
 * `mail_provider` picks who sends. DNS picks who receives, so with Cloudflare
 * sending, SES receiving counts as in use only if its bucket is configured.
 */
async function activeLegs(env: AppEnv["Bindings"]): Promise<MailLeg[]> {
  if (await getSetting(env.DB, "mail_provider") !== "cloudflare") return ["ses-inbound", "ses-outbound"];
  return await getEnvWithOverride(env.DB, env, "s3_inbound_bucket") ? ["ses-inbound"] : [];
}

export function registerAdminDoctorRoutes(r: Hono<AppEnv>) {
  // Read-only setup report. Checks and the no-secrets rules live in lib/doctor.ts.
  r.get("/doctor", async (c) => {
    const checks = await runDoctor(c.env, {
      requestUrl: c.req.url,
      fetchImpl: (c.env as any).__doctorFetch,
    }, selectChecks(DOCTOR_CHECKS, await activeLegs(c.env)));
    c.header("Cache-Control", "no-store");
    return c.json({ checked_at: Date.now(), checks });
  });
}
