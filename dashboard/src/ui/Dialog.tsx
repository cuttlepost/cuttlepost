import { useEffect, useId, useRef, useState, type ReactNode } from "react";

interface Props {
  title: string;
  onCancel: () => void;
  actions: ReactNode;
  children: ReactNode;
}

const FOCUSABLE = "button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]";

/**
 * Shared modal shell: names the dialog, closes on Escape or a click outside,
 * keeps Tab inside, and returns focus to whatever opened it. Focus starts on
 * the first control, which is Cancel in every confirmation.
 */
export function Dialog({ title, onCancel, actions, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Read while rendering: by the time effects run, an autoFocus child has focus.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    }
    return () => { if (opener?.isConnected) opener.focus(); };
  }, [opener]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key !== "Tab" || !ref.current) return;
    const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="overlay" onClick={onCancel}>
      <div
        ref={ref}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={e => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="dialog-title" id={titleId}>{title}</div>
        <div className="dialog-body">{children}</div>
        <div className="dialog-actions">{actions}</div>
      </div>
    </div>
  );
}
