# Privacy policy

Last updated: 29 December 2026

This policy covers the hosted app at https://app.hidemyemail.dev, the browser
extension, and the mobile apps when they are connected to it. "The operator" below means
whoever runs the hosted app.

If you use a server that someone else runs, that person is responsible for your data
and this policy does not apply to it.

## The short version

- There are no ads, no analytics and no tracking, and your data is not sold.
- You can sign up without giving an email address. You add one when you want mail
  forwarded to it.
- Forwarded mail passes through the server in readable form. The operator could
  technically read it. If that is a problem for you, [run your own copy](GETTING_STARTED.md).
- You can export your data or delete your account in Settings.

## What is stored

| Data | Why | How long |
|---|---|---|
| A hash of your passphrase, and any passkeys, two-factor secret and recovery codes you set up | To sign you in | Until you remove them or delete your account |
| Your name and username, if you set them | To show in the app and to recover your account | Until you remove them or delete your account |
| The inbox addresses you add, and any PGP public key. Both are encrypted in the database. | To forward mail to you | Until you remove them or delete your account |
| Your aliases, their descriptions, block rules and mail counts | To run the service | Until you delete them or your account |
| The addresses of people who write to your aliases | To let you reply from the alias | Until you delete the alias or your account |
| An activity log with the sender, subject, size and result of each message | To show you what happened to your mail | 90 days |
| The full original of each incoming message | To process it, and to retry if something fails | 7 days |
| API key hashes and names, and notification tokens for your phone | To run the extension, other API clients and notifications | Until you remove them or delete your account |

The text of your mail is not kept in the database. The original message is kept in a
storage bucket for the time shown above, and is not used for anything else.

## IP addresses and server logs

Your IP address is used to limit repeated sign-in and sign-up attempts and contact form messages. Those records
expire within about a day. Cloudflare also keeps server logs for up to 7 days. They
contain IP addresses, browser details and the addresses of pages requested, and are used
to find faults and abuse.

## The contact form

A message sent with the contact form is emailed to the operator with the address you
entered. It is not saved in the database. The operator keeps it for as long as it takes to
deal with it.

## Cookies

The app sets cookies only to sign you in and keep you signed in. Your browser also stores
a few display hints, such as whether you closed the setup checklist.

## The browser extension

- The extension looks for email fields on the pages you visit so that it can offer an
  alias. This happens in your browser. Page contents and browsing history are not sent
  anywhere.
- When you click to create an alias from a page, the name of that site (such as
  `example.com`) is sent to the server you connected and saved as the alias description.
  You can edit or remove it.
- The server address and API key are stored on your device and sent only to that server.
- The extension has no analytics and loads no code from the Internet.

The use of information received from Google APIs will adhere to the Chrome Web Store User
Data Policy, including the Limited Use requirements.

## Who else handles the data

| Company | What it does | What it handles |
|---|---|---|
| Amazon Web Services, Sydney region | Receives, stores and sends mail | Messages, sender and recipient addresses |
| Cloudflare | Runs the app and the database | Everything listed under "What is stored" except the original messages, which it processes but does not store |
| Apple | Delivers notifications, if you turn them on in the iOS app | The alias, the other person's address and part of the subject |

Forwarded mail also goes to your own email provider, and replies go to the person you
write to. Data can be processed outside your country. It is given to anyone else only if
the law requires it.

## Exporting and deleting

Settings has an export of your account data as JSON, and a button to delete your account.
Deleting stops forwarding straight away. You can undo it for 7 days. After that the
account is removed, with these exceptions:

- Your old alias addresses and subdomains stay reserved with your old account number, so
  that nobody else can claim them and receive your mail.
- If mail to your inbox permanently failed or was reported as spam, a hash of that
  address is kept so that it is not mailed again.
- Database backups can contain deleted data for up to 30 days.

Depending on where you live, you may have other rights over your data, such as asking for
a correction or complaining to a regulator.

## Contact and changes

Use the [contact form](https://www.hidemyemail.dev/contact/). If this policy
changes, the date at the top changes too.
