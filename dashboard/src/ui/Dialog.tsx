import { useState, type ReactNode } from "react";
import * as Radix from "@radix-ui/react-dialog";

interface Props {
  title: string;
  onCancel: () => void;
  actions: ReactNode;
  children: ReactNode;
  /** For confirmations: announced as an alert. */
  alert?: boolean;
}

/**
 * Shared modal. Focus starts on the first control, which is Cancel in every confirmation,
 * and returns to whatever opened the dialog.
 */
export function Dialog({ title, onCancel, actions, children, alert }: Props) {
  // Read while rendering: by the time effects run, an autoFocus child has focus.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  return (
    <Radix.Root open onOpenChange={open => { if (!open) onCancel(); }}>
      <Radix.Portal>
        <Radix.Overlay className="overlay">
          <Radix.Content
            className="dialog"
            role={alert ? "alertdialog" : "dialog"}
            onCloseAutoFocus={event => { event.preventDefault(); if (opener?.isConnected) opener.focus(); }}
          >
            <Radix.Title className="dialog-title">{title}</Radix.Title>
            <Radix.Description asChild><div className="dialog-body">{children}</div></Radix.Description>
            <div className="dialog-actions">{actions}</div>
          </Radix.Content>
        </Radix.Overlay>
      </Radix.Portal>
    </Radix.Root>
  );
}
