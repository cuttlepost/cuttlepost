import { useEffect, useState } from "react";
import { Send } from "lucide-react";
import { api, type Destination } from "../api";
import { friendlyError } from "../lib/errors";
import { useToast } from "../ui";

const COOLDOWN_SECONDS = 60; // matches the server's limit per inbox

export function ResendButton({ destination, className = "" }: { destination: Destination; className?: string }) {
  const { toast } = useToast();
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  async function resend() {
    setSending(true);
    try {
      await api.resendDestinationVerification(destination.id);
      setWait(COOLDOWN_SECONDS);
      toast(`Sent another link to ${destination.email}`, "success");
    } catch (err) {
      toast(friendlyError(err, "Couldn't send the link. Try again in a moment."), "error");
    } finally {
      setSending(false);
    }
  }

  return (
    <button type="button" className={`btn btn-soft ${className}`} onClick={resend} disabled={sending || wait > 0}>
      <Send size={14} aria-hidden="true" />
      {sending ? "Sending…" : wait > 0 ? `Sent. Again in ${wait}s` : "Send the link again"}
    </button>
  );
}
