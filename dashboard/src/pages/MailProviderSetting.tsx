export function MailProviderSetting({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="setting-row">
      <div className="setting-info">
        <label htmlFor="setting-mail-provider" className="setting-label">Outbound Mail Provider</label>
        <div className="setting-desc">
          Which service sends forwards, replies and system mail. <strong>Cloudflare Email</strong> is
          experimental and needs an <code>EMAIL</code> binding on the Worker, set up first. Your MX records
          decide who receives mail, not this setting.{" "}
          <a href="https://github.com/tilianb/hidemyemail/blob/main/docs/CLOUDFLARE_EMAIL.md" target="_blank" rel="noreferrer">Setup guide</a>
        </div>
      </div>
      <div className="setting-control" style={{ minWidth: 160 }}>
        <select id="setting-mail-provider" className="input" value={value || "ses"} onChange={e => onChange(e.target.value)}>
          <option value="ses">Amazon SES (default)</option>
          <option value="cloudflare">Cloudflare Email (experimental)</option>
        </select>
      </div>
    </div>
  );
}
