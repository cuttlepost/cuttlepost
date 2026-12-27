import { Dialog } from "./Dialog";

interface Props {
  title: string;
  body: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, body, confirmLabel = "Delete", onConfirm, onCancel }: Props) {
  return (
    <Dialog
      alert
      title={title}
      onCancel={onCancel}
      actions={
        <>
          <button className="btn btn-ghost" type="button" onClick={onCancel}>Cancel</button>
          <button className="btn btn-danger-soft" type="button" onClick={onConfirm}>{confirmLabel}</button>
        </>
      }
    >
      {body}
    </Dialog>
  );
}
