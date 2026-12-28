/**
 * Plain wording for API errors people actually hit; anything unknown is shown as is.
 * The API strings themselves stay fixed because the mobile apps and extension match them.
 */
const MESSAGES: Record<string, string> = {
  "unauthorized": "You've been signed out. Reload the page and sign in again.",
  "Too many attempts": "Too many attempts. Wait a few minutes, then try again.",
  "Total alias quota exceeded": "You've used all your aliases. Delete one you no longer need, then try again.",
  "Alias is already taken or not available": "That address is already taken. Try a different name.",
  "Alias already exists": "That address is already taken. Try a different name.",
  "This name is reserved on shared domains": "That name is reserved on this domain. Try a different one.",
  "Reserved prefix": "Names can't start with “r.” because replies use it. Try a different name.",
  "Invalid local part — use only letters, numbers, dots, hyphens": "Use only letters, numbers, dots and hyphens, and start and end with a letter or number.",
  "You must select a destination or set a default destination": "Choose which inbox this should forward to, or set a default inbox on the Destinations page.",
  "Destination email not verified": "That inbox isn't confirmed yet. Click the link we emailed to it, then try again.",
  "Domain unavailable": "That domain isn't available right now. Choose a different one.",
  "Already added": "That address is already on your list.",
  "Invalid email": "That doesn't look like an email address. Check it and try again.",
  "Invalid PGP key": "That doesn't look like a PGP public key. Paste all of it, including the BEGIN and END lines.",
  "This is a private PGP key": "That's your private key. Keep it to yourself and paste the public key instead.",
  "Add one PGP key at a time": "That text holds more than one key. Paste only the one for this inbox.",
  "This PGP key cannot be used for encryption": "That key can't encrypt mail. It may be expired, revoked, too weak or for signing only. Export a current key and try again.",
  "Email sending is not configured": "This server can't send email yet, so no link was sent. Whoever runs it needs to finish setting up email sending.",
  "Please wait before resending verification email": "We just sent one. Wait a minute before asking for another.",
  "Destination in use by aliases": "Some aliases still forward to this inbox. Point them at another inbox or delete them, then try again.",
  "Destination in use by domains": "One of your domains still uses this inbox. Change it on the Domains page, then try again.",
  "Invalid prefix": "Use only letters, numbers and hyphens, and start and end with a letter or number.",
  "Subdomain is not available": "That name is reserved. Try a different one.",
  "Subdomain is already taken or not available": "That name is already taken. Try a different one.",
  "Domain already exists": "That name is already taken. Try a different one.",
  "Total domain quota exceeded": "You've used all your subdomains. Delete one you no longer need, then try again.",
  "Registration is currently disabled": "New sign-ups are closed on this server. Ask whoever runs it for an invite link.",
  "This invite is invalid or has expired": "This invite link has expired or was already used. Ask the person who invited you for a new one.",
  "Invalid username or recovery code": "That username and recovery code don't match. Each code works once, so try another one.",
  "Invalid or expired recovery token": "This recovery link has expired or was already used. Ask whoever runs this server for a new one.",
  "Invalid token or code": "That code didn't work. Check it, or ask for a new recovery link.",
  "Recovery code cannot be sent": "Too many codes were sent. Wait a few minutes, then try again.",
  "User has no default destination email": "This account has no confirmed inbox to send a code to. Contact whoever runs this server.",
  "Account is disabled": "This account has been turned off. Contact whoever runs this server.",
};

export function friendlyError(error: unknown, fallback: string): string {
  // fetch() rejects with a TypeError when the request never got an answer.
  if (error instanceof TypeError) return "Couldn't reach the server. Check your connection and try again.";
  const message = error instanceof Error ? error.message : "";
  if (!message) return fallback;
  if (Object.prototype.hasOwnProperty.call(MESSAGES, message)) return MESSAGES[message];
  if (message === "429") return MESSAGES["Too many attempts"];
  if (message === "Internal error" || /^\d{3}$/.test(message)) return fallback;
  return message;
}
