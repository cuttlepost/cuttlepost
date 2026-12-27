// Provider-neutral outcome of a failed send. The mail pipeline only asks one
// question: may a retry succeed?
//   transient — retry later. The remote may even have accepted the message, so
//               callers keep the delivery claim and the send fence in place.
//   permanent — the provider definitively refused this message.
export class MailTransientError extends Error {}
export class MailPermanentError extends Error {}
