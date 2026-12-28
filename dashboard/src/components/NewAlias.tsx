import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import type { Alias } from "../api";
import { CopyButton } from "../ui";

/** The alias someone just made, big and ready to paste. */
export function NewAlias({ alias, onDismiss }: { alias: Alias; onDismiss: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  // Focus moves here so keyboard and screen reader users land on the result.
  useEffect(() => { box.current?.focus(); }, [alias.id]);

  return (
    <div className="new-alias" ref={box} tabIndex={-1} role="group" aria-labelledby="new-alias-title">
      <div className="new-alias-body">
        <div className="new-alias-title" id="new-alias-title">{alias.label ? `Your alias for ${alias.label} is ready` : "Your new alias is ready"}</div>
        <code className="alias-big">{alias.full_address}</code>
      </div>
      <CopyButton variant="button" className="btn-primary btn-large" text={alias.full_address} label="Copy alias" />
      <button type="button" className="btn-icon new-alias-close" onClick={onDismiss} aria-label="Close" title="Close"><X size={16} /></button>
    </div>
  );
}
