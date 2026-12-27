import type { Hono } from "hono";
import type { AppEnv } from "../../app";
import { runDoctor } from "../../../lib/doctor";

export function registerAdminDoctorRoutes(r: Hono<AppEnv>) {
  // Read-only setup report. Checks and the no-secrets rules live in lib/doctor.ts.
  r.get("/doctor", async (c) => {
    const checks = await runDoctor(c.env, {
      requestUrl: c.req.url,
      fetchImpl: (c.env as any).__doctorFetch,
    });
    c.header("Cache-Control", "no-store");
    return c.json({ checked_at: Date.now(), checks });
  });
}
