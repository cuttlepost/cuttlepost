import { Dialog } from "./Dialog";

interface Props {
  title: string;
  body: string;
  primaryLabel: string;
  secondaryLabel: string;
  onPrimary: () => void;
  onSecondary: () => void;
  onCancel: () => void;
}

export function ChoiceDialog({ title, body, primaryLabel, secondaryLabel, onPrimary, onSecondary, onCancel }: Props) {
  return (
    <Dialog
      title={title}
      onCancel={onCancel}
      actions={
        <>
          <button className="btn btn-ghost" type="button" onClick={onCancel}>Cancel</button>
          <button className="btn btn-secondary" type="button" onClick={onSecondary}>{secondaryLabel}</button>
          <button className="btn btn-primary" type="button" onClick={onPrimary}>{primaryLabel}</button>
        </>
      }
    >
      {body}
    </Dialog>
  );
}
