import type { ReactNode } from "react";

interface Props {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  tone?: "info" | "danger";
}

/** Explains why something is unavailable and, where possible, how to fix it. */
export function Notice({ title, children, action, tone = "info" }: Props) {
  return (
    <div className={`callout notice notice-${tone}`}>
      <strong>{title}</strong>
      {children && <div>{children}</div>}
      {action && <div className="notice-action">{action}</div>}
    </div>
  );
}
