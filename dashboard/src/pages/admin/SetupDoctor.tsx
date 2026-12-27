import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle, HelpCircle, RefreshCw, Stethoscope, XCircle } from "lucide-react";
import { api, type DoctorCheck } from "../../api";

const GROUPS: { id: DoctorCheck["group"]; label: string }[] = [
  { id: "core", label: "This server" },
  { id: "aws", label: "AWS" },
  { id: "dns", label: "DNS" },
  { id: "mail", label: "Mail" },
];

const STATUS = {
  ok: { label: "OK", Icon: CheckCircle },
  warn: { label: "Needs attention", Icon: AlertTriangle },
  fail: { label: "Broken", Icon: XCircle },
  skipped: { label: "Not checked", Icon: HelpCircle },
} as const;

const things = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function summarise(checks: DoctorCheck[]) {
  const count = (status: DoctorCheck["status"]) => checks.filter((c) => c.status === status).length;
  const parts = [
    count("fail") && things(count("fail"), "problem to fix", "problems to fix"),
    count("warn") && things(count("warn"), "thing to look at", "things to look at"),
    count("skipped") && `${count("skipped")} not checked`,
    `${count("ok")} OK`,
  ];
  return parts.filter(Boolean).join(" · ");
}

/** The server marks commands with backticks. */
function Text({ children }: { children: string }) {
  return <>{children.split("`").map((part, i) => i % 2 ? <code key={i} className="inline-code">{part}</code> : part)}</>;
}

function CheckRow({ check }: { check: DoctorCheck }) {
  const { label, Icon } = STATUS[check.status];
  return (
    <li className={`doctor-check is-${check.status}`}>
      <Icon size={16} role="img" aria-label={label} />
      <div>
        <div className="doctor-check-title">{check.title}</div>
        <p><Text>{check.detail}</Text></p>
        {check.fix && <p className="doctor-fix"><Text>{check.fix}</Text></p>}
        {check.docs && check.status !== "ok" && (
          <a href={check.docs} target="_blank" rel="noopener noreferrer" aria-label={`Read the guide: ${check.title}`}>Read the guide</a>
        )}
      </div>
    </li>
  );
}

export function SetupDoctor() {
  const [checks, setChecks] = useState<DoctorCheck[] | null>(null);
  const [running, setRunning] = useState(true);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const latestRun = useRef(0);

  async function run() {
    const id = ++latestRun.current;
    setRunning(true);
    setFailed(false);
    try {
      const report = await api.adminDoctor();
      if (id !== latestRun.current) return;
      setChecks(report.checks);
    } catch {
      if (id === latestRun.current) setFailed(true);
    } finally {
      if (id === latestRun.current) setRunning(false);
    }
  }

  useEffect(() => {
    void run();
    return () => { latestRun.current++; };
  }, []);

  // Problems are always listed, worst first. A clean report stays one line.
  const problems = checks ? [...checks.filter((c) => c.status === "fail"), ...checks.filter((c) => c.status === "warn")] : [];
  const worst = problems[0]?.status;
  const summary = failed ? "The checks couldn't run. Try again."
    : !checks ? "Checking your setup…"
    : worst ? summarise(checks)
    : `No problems found · ${summarise(checks)}`;

  return (
    <section className={`card doctor-card ${failed ? "is-warn" : checks ? `is-${worst ?? "ok"}` : ""}`} aria-labelledby="doctor-title">
      <div className="doctor-head">
        <Stethoscope size={18} aria-hidden="true" />
        <div className="doctor-heading">
          <h2 id="doctor-title">Setup doctor</h2>
          <p role="status">{summary}</p>
        </div>
        <div className="admin-section-actions">
          <button type="button" className="admin-panel-toggle doctor-run" onClick={() => void run()} disabled={running}>
            <RefreshCw size={12} className={running ? "spin" : ""} aria-hidden="true" /> {running ? "Checking" : "Check again"}
          </button>
          {checks && (
            <button type="button" className="admin-panel-toggle" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
              {showAll ? "Show less" : "Show all"}
            </button>
          )}
        </div>
      </div>
      {checks && (showAll || worst) && (
        <div className="doctor-report" aria-busy={running}>
          {showAll ? GROUPS.map(({ id, label }) => {
            const group = checks.filter((c) => c.group === id);
            return group.length > 0 && (
              <div key={id}>
                <h3>{label}</h3>
                <ul>{group.map((check) => <CheckRow key={check.id} check={check} />)}</ul>
              </div>
            );
          }) : <ul>{problems.map((check) => <CheckRow key={check.id} check={check} />)}</ul>}
          {showAll && <p className="doctor-note">These checks only read settings. They never send mail. Domain checks look at your main global domain only.</p>}
        </div>
      )}
    </section>
  );
}
