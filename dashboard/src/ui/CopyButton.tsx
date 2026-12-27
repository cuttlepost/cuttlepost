import { useEffect, useRef, useState } from "react";
import { Copy, Check } from "lucide-react";
import { copyText } from "../lib/clipboard";
import { useToast } from "./Toast";

interface Props {
  text: string;
  label?: string;
  mono?: boolean;
  className?: string;
  /** "inline" is the small icon beside a value; "button" is a full-size action. */
  variant?: "inline" | "button";
  /** What is being copied, for screen readers: "Copy <subject>". */
  subject?: string;
  onCopied?: () => void;
}

export function CopyButton({ text, label, mono = true, className = "", variant = "inline", subject, onCopied }: Props) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function handleCopy(e: React.MouseEvent) {
    e.stopPropagation();
    if (!(await copyText(text))) {
      toast("Couldn't copy. Select the text and copy it by hand.", "error");
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
    onCopied?.();
  }

  const icon = copied ? <Check size={variant === "button" ? 15 : 12} /> : <Copy size={variant === "button" ? 15 : 12} />;
  const announcement = <span className="visually-hidden" aria-live="polite">{copied ? "Copied" : ""}</span>;

  if (variant === "button") {
    return (
      <button type="button" className={`btn ${className}`} onClick={handleCopy} aria-label={subject ? `Copy ${subject}` : undefined}>
        {icon}
        <span>{copied ? "Copied" : label ?? "Copy"}</span>
        {announcement}
      </button>
    );
  }

  return (
    <button
      type="button"
      className={`copy-btn${copied ? " copied" : ""}${className ? " " + className : ""}`}
      onClick={handleCopy}
      title={copied ? "Copied" : `Copy ${subject ?? text}`}
      aria-label={label ? undefined : `Copy ${subject ?? text}`}
      style={mono ? { fontFamily: "var(--font-mono)", fontSize: "0.8rem" } : undefined}
    >
      {label && <span>{label}</span>}
      {icon}
      {announcement}
    </button>
  );
}
