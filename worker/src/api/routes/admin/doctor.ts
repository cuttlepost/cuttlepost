import type { Hono } from "hono";
import type { AppEnv } from "../../app";
import { DOCTOR_CHECKS, runDoctor, selectChecks, type MailLeg } from "../../../lib/doctor";
import { getEnvWithOverride } from "../../../lib/settings";

/** The AWS legs this deployment uses. The doctor has nothing to ask AWS about the others. */
async function activeLegs(env: AppEnv["Bindings"]): Promise<MailLeg[]> {
  const setting = (key: string) => getEnvWithOverride(env.DB, env, key);
  const sendsBySes = (await setting("mail_outbound_provider") || "ses") === "ses";
  const receiving = await setting("mail_inbound_provider") || (await setting("smtp_inbound_enabled") === "true" ? "gateway" : "");
  // Without an explicit choice, DNS decides who receives. When something else
  // sends, count SES receiving as in use only if its bucket is configured.
  const receivesBySes = receiving === "ses" || (!receiving && (sendsBySes || !!(await setting("s3_inbound_bucket"))));
  return [...(receivesBySes ? ["ses-inbound" as const] : []), ...(sendsBySes ? ["ses-outbound" as const] : [])];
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
