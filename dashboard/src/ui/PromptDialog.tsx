import { useState } from "react";
import { Dialog } from "./Dialog";

interface Props {
  title: string;
  body: string;
  defaultValue?: string;
  confirmLabel?: string;
  onConfirm: (val: string) => void;
  onCancel: () => void;
}

export function PromptDialog({ title, body, defaultValue = "", confirmLabel = "Save", onConfirm, onCancel }: Props) {
  const [val, setVal] = useState(defaultValue);

  return (
    <Dialog
      title={title}
      onCancel={onCancel}
      actions={
        <>
          <button className="btn btn-ghost" type="button" onClick={onCancel}>Cancel</button>
          <button className="btn btn-primary" type="button" onClick={() => onConfirm(val)}>{confirmLabel}</button>
        </>
      }
    >
      <p style={{ marginBottom: 16 }}>{body}</p>
      <input
        type="text"
        className="input input-mono"
        aria-label={title}
        value={val}
        onChange={e => setVal(e.target.value)}
        autoFocus
        onKeyDown={e => { if (e.key === "Enter") onConfirm(val); }}
      />
    </Dialog>
  );
}
