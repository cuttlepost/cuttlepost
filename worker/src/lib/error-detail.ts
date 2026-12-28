/** Error text for the events table. SES errors quote the address they are about, and destinations are never stored in plaintext. */
export function errorDetail(err: unknown): string {
  return String(err).slice(0, 1000).replace(/[^\s<>"'(),:;@]+@[^\s<>"'(),:;@]+/g, "[address]").slice(0, 500);
}
