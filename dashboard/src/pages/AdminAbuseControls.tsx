import type { AdminUserActivity } from "../api";

/** Values applied by "Reset to Defaults"; keep in step with SETTING_DEFAULTS in worker/src/config.ts. */
export const ABUSE_SETTING_DEFAULTS: Record<string, string> = {
  rate_limit_per_user: "500",
  registrations_per_ip_daily: "10",
  registrations_global_daily: "100",
  max_destinations_per_user: "25",
  verification_sends_per_user_daily: "20",
  verification_sends_per_recipient_daily: "5",
};

const CAPS: { key: string; label: string; desc: string }[] = [
  { key: "rate_limit_per_user", label: "Per-User Rate Limit (emails/hr)", desc: "Max forwards and replies per hour across all of one user's aliases. Never applies to the admin account. -1 to disable" },
  { key: "registrations_per_ip_daily", label: "New Accounts per IP (per 24h)", desc: "Successful sign-ups allowed from one IPv4 address or IPv6 /64, invited or not. -1 to disable" },
  { key: "registrations_global_daily", label: "New Accounts in Total (per 24h)", desc: "Successful sign-ups allowed across the whole deployment. -1 to disable" },
  { key: "max_destinations_per_user", label: "Max Destinations per User", desc: "Existing destinations above the limit keep working. Never applies to the admin account. -1 for unlimited" },
  { key: "verification_sends_per_user_daily", label: "Verification Emails per User (per 24h)", desc: "Counts new destinations and resends. Never applies to the admin account. -1 to disable" },
  { key: "verification_sends_per_recipient_daily", label: "Verification Emails per Recipient (per 24h)", desc: "Max sent to one mailbox by all users combined, so nobody can use this service to flood a stranger. -1 to disable" },
];

const CONTACTS: { key: string; label: string; desc: string; type: "url" | "email"; placeholder: string }[] = [
  { key: "terms_url", label: "Terms of Service URL", desc: "Published to visitors. Leave empty if you have none", type: "url", placeholder: "https://" },
  { key: "privacy_url", label: "Privacy Policy URL", desc: "Published to visitors. Leave empty if you have none", type: "url", placeholder: "https://" },
  { key: "support_email", label: "Support Email", desc: "Published to visitors. Leave empty to show no contact", type: "email", placeholder: "support@" },
];

/** Setting rows for public-registration limits and operator contact details. */
export function AbuseSettingRows({ settings, onChange }: {
  settings: Record<string, string>;
  onChange: (key: string, value: string) => void;
}) {
  return (
    <>
      {CAPS.map(({ key, label, desc }) => (
        <div className="setting-row" key={key}>
          <div className="setting-info">
            <label htmlFor={`setting-${key}`} className="setting-label">{label}</label>
            <div className="setting-desc">{desc}</div>
          </div>
          <div className="setting-control">
            <input
              id={`setting-${key}`}
              className="input"
              type="text"
              inputMode="numeric"
              value={settings[key] ?? ""}
              onChange={e => onChange(key, e.target.value.replace(/[^0-9-]/g, "").replace(/(?!^)-/g, ""))}
            />
          </div>
        </div>
      ))}
      {CONTACTS.map(({ key, label, desc, type, placeholder }) => (
        <div className="setting-row" key={key}>
          <div className="setting-info">
            <label htmlFor={`setting-${key}`} className="setting-label">{label}</label>
            <div className="setting-desc">{desc}</div>
          </div>
          <div className="setting-control" style={{ flexGrow: 1, maxWidth: 400 }}>
            <input
              id={`setting-${key}`}
              className="input input-mono"
              type={type}
              placeholder={placeholder}
              value={settings[key] ?? ""}
              onChange={e => onChange(key, e.target.value)}
              style={{ width: "100%" }}
            />
          </div>
        </div>
      ))}
    </>
  );
}

/** Recent volume and SES feedback for one user, so an abuser stands out in the list. */
export function UserActivity({ activity }: { activity: AdminUserActivity }) {
  const { forwards_24h, replies_24h, bounces_7d, complaints_7d } = activity;
  return (
    <div className="admin-user-activity">
      <span className="font-mono" title="Forwards and replies sent in the last 24 hours">
        {forwards_24h.toLocaleString()} fwd · {replies_24h.toLocaleString()} reply
      </span>
      {bounces_7d > 0 && <span className="badge badge-amber" title="Bounces in the last 7 days">{bounces_7d} bounced (7d)</span>}
      {complaints_7d > 0 && <span className="badge badge-red" title="Spam complaints in the last 7 days">{complaints_7d} complained (7d)</span>}
    </div>
  );
}
