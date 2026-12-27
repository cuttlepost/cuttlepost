import { useState } from "react";
import { maskEmail } from "../lib/aliases";
import { CopyButton } from "./CopyButton";

/** Keeps real inboxes out of screenshots and shoulder-surfing range until asked for. */
export function MaskedEmail({ email }: { email: string }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="addr-cell">
      <button
        type="button"
        className={`masked-email${shown ? " is-shown" : ""}`}
        onClick={() => setShown(s => !s)}
        aria-pressed={shown}
        title={shown ? "Hide address" : "Show full address"}
      >
        {shown ? email : maskEmail(email)}
      </button>
      <CopyButton text={email} subject="inbox address" />
    </span>
  );
}
