// Provider-neutral outcome of a failed send.
//   transient: retry later. The remote may have accepted the message, so callers keep the claim and
//              send fence, unless `refused` says it did not.
//   permanent: the provider refused this message for good.
export class MailTransientError extends Error {
  constructor(message?: string, readonly refused = false) { super(message); }
}
export class MailPermanentError extends Error {}

/** A retry is safe immediately: nothing left the building. */
export const isRefusedForNow = (err: unknown): boolean => err instanceof MailTransientError && err.refused;
