/** Operator-supplied links are shown to signed-out visitors: allow web URLs only. */
export function safeHttpUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function mailtoUrl(value: string | undefined): string | null {
  const email = value?.trim();
  return email && /^[^\s@?&]+@[^\s@?&]+$/.test(email) ? `mailto:${email}` : null;
}

/** The operator's contact form if there is one, otherwise their published address. */
export function contactHref(info: { contact_url?: string; support_email?: string }): string | null {
  return safeHttpUrl(info.contact_url) ?? mailtoUrl(info.support_email);
}
