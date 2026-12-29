<p align="center">
  <img src="dashboard/public/favicon.svg" alt="" width="72" height="72">
</p>

<h1 align="center">HideMyEmail</h1>

<p align="center">
  Email aliases that forward to your inbox and that you can reply from.<br>
  Self-host them on your own domain without running a mail server.
</p>

<p align="center">
  <a href="https://www.hidemyemail.dev/">Website</a>
  ·
  <a href="https://app.hidemyemail.dev">Hosted app</a>
  ·
  <a href="docs/GETTING_STARTED.md">Self-hosting guide</a>
  ·
  <a href="https://testflight.apple.com/join/9576b67z">iOS beta</a>
  ·
  <a href="https://github.com/tilianb/hidemyemail/releases/latest">Android and browser extension</a>
</p>

<p align="center">
  <img src="docs/assets/screenshots/aliases.webp" alt="The dashboard's alias list, with demo data: one row per site, counts of forwarded, answered and blocked mail, and a switch to turn each alias off." width="900">
</p>

Give `bookshop@you.example.com` to the bookshop and `gym@you.example.com` to the
gym. Both land in the inbox you already have. Reply as usual and the message is
sent from the alias. When one address starts getting spam, you know who leaked
it, and you turn that one off.

## Why another one

SimpleLogin and addy.io do this well, but hosting them yourself means looking
after a Linux server with Postfix and an IP address that other mail providers
trust. HideMyEmail runs as a Cloudflare Worker with a D1 database and hands SMTP
to Amazon SES, so there is no server to look after.

That trade has a cost: you need an AWS account, and Amazon handles your mail. If
you don't want that, run it with Docker instead. It can
[receive and send mail without AWS](docs/MAIL_PROVIDERS.md), but then you do have a
server on the Internet to maintain. That part is new, and so is an
[experimental setup](docs/CLOUDFLARE_EMAIL.md) that uses Cloudflare for mail.

## Quick start

To use it without hosting anything, open the
[hosted app](https://app.hidemyemail.dev). Sign-up is open, and there is a
[privacy policy](docs/PRIVACY.md) and [terms](docs/TERMS.md).

To run your own on Cloudflare, you need a domain, a Cloudflare account and an AWS
account with SES. Follow [Getting started](docs/GETTING_STARTED.md).

With Docker, you need a domain and a server. AWS is optional:

```bash
git clone https://github.com/tilianb/hidemyemail.git
cd hidemyemail/docker
cp .env.example .env
./gen-secrets.sh >> .env    # asks for an admin password; needs Node.js
$EDITOR .env                # set APP_ORIGIN and your mail provider
docker compose up -d
```

The dashboard is then on <http://localhost:8787>, on this machine only. For real
use, put a TLS reverse proxy in front and set up one way to receive and one way to
send mail:

- **Receive** through SES, or straight on port 25 with spam and virus scanning.
- **Send** through SES, any SMTP provider on port 587 or 465, or directly to the
  recipient's mail server on port 25.

Many hosts block outgoing port 25 but allow incoming, so receiving locally and
sending through a provider is a good default without AWS. Full instructions:

- [Docker](docker/README.md)
- [Mail providers](docs/MAIL_PROVIDERS.md), including DNS and provider recipes

## What you get

**Aliases**
- Random addresses, names you choose, or a personal subdomain where any address
  works the first time someone writes to it
- Block and allow rules with wildcards, for one alias, a subdomain or your account
- Optional pause, block and disable links inside forwarded mail
- One-click unsubscribe on forwarded bulk mail, which turns the alias off

**Replies**
- Reply from your normal mail client; the message is sent from the alias
- An alias can only answer people who have written to it, after SPF or DMARC
  checks, with hourly and daily limits
- What you write, sign or quote in the message body is sent as is, so check your
  signature and quoted text for your real address

**Clients**
- Web dashboard, [iOS app](ios/README.md) (TestFlight beta) and
  [Android app](android/README.md) (APK)
- [Chromium extension](https://github.com/tilianb/hidemyemail/releases/latest) that offers an alias in email
  fields; load the ZIP from the latest release by hand, as it isn't in the Chrome
  Web Store yet
- [addy.io-compatible API](docs/API.md), which works with Bitwarden's username
  generator

**Running it**
- Several users per instance, with an admin panel and alias limits
- Passkeys, TOTP, recovery codes, data export and account deletion
- Optional PGP encryption for each inbox, so your mail provider can't read forwards
- Bounces and complaints pause a destination automatically
- Spam is tagged and viruses are dropped, based on SES's verdicts
  or, on Docker, Rspamd and ClamAV

## What it can't do

- **Hide your mail from whoever runs the server.** Forwarding means the server
  handles your mail, so its operator could technically read it. With SES, each raw
  message stays in an S3 bucket until your lifecycle rule deletes it (we suggest 2
  to 7 days). The activity log keeps sender, subject and size, for 90 days by
  default. Destination addresses are encrypted in the database, but the server
  has the key.
- **Encrypt mail end to end.** With a PGP key, forwards are encrypted on their way to
  your inbox. The server still sees them first, and subjects stay readable.
- **Start a conversation from an alias.** You can only reply.
- **Guarantee the inbox.** A new domain needs time to earn a reputation.
- **Bring your own domain to the hosted app.** For now that needs self-hosting.

The [security notes](docs/SECURITY.md) go into detail. The project has not had an
independent security audit.

## How it compares

Checked in December 2026. Please
[open an issue](https://github.com/tilianb/hidemyemail/issues/new/choose) if
something is wrong or out of date.

| | HideMyEmail | [SimpleLogin](https://github.com/simple-login/app) | [addy.io](https://github.com/anonaddy/anonaddy) |
|---|---|---|---|
| Self-hosting needs | Cloudflare Worker plus AWS SES, or a server with Docker | Linux server with Postfix and Docker | Linux server with Postfix |
| Works without a cloud mail provider | Yes, with Docker | Yes, when self-hosted | Yes, when self-hosted |
| Reply from your inbox as the alias | Yes | Yes | Yes |
| Catch-all aliases | Yes | Yes (paid plans when hosted) | Yes |
| Encrypt forwards with your PGP key | Yes | Yes (paid plans when hosted) | Yes |
| Your own domain on the hosted service | Not yet | Yes (paid plans) | Yes |
| Several users on one instance | Yes | Yes | Yes |
| Mobile apps | iOS (TestFlight beta), Android (APK) | iOS, Android | iOS, Android |
| Browser extension | Chromium, installed by hand | Chrome, Firefox | Chrome, Firefox |
| Licence | MIT | AGPL-3.0 | AGPL-3.0 |

If you only need mail for your domain forwarded, look at **Cloudflare Email
Routing** (free for domains on Cloudflare, includes a catch-all, no built-in
reply from an alias) or **ImprovMX** (free plan with a catch-all; sending from
your domain over SMTP is on paid plans).

## How it works

This is the default setup, with AWS SES:

<p align="center">
  <img src="docs/assets/architecture.svg" alt="HideMyEmail architecture: AWS SES receives mail, S3 stores the raw message, SNS invokes the Cloudflare Worker, and SES forwards it to the verified inbox. Web, iOS, Android, and extension clients use the Worker API backed by encrypted D1 state." width="1100">
</p>

The Worker and its database can run on Cloudflare's free plan. AWS
[charges per message](https://aws.amazon.com/ses/pricing/) received and sent,
plus a little storage.

## Documentation

- Setup: [getting started](docs/GETTING_STARTED.md), [deployment](docs/DEPLOY.md),
  [Docker](docker/README.md), [mail providers](docs/MAIL_PROVIDERS.md),
  [AWS SES](docs/AWS_SES_SETUP.md),
  [Cloudflare Email](docs/CLOUDFLARE_EMAIL.md) (experimental)
- Reference: [configuration](docs/CONFIGURATION.md), [API](docs/API.md),
  [troubleshooting](docs/TROUBLESHOOTING.md), [security notes](docs/SECURITY.md)
- Project: [roadmap](docs/ROADMAP.md), [changelog](CHANGELOG.md)

## Contributing

Bug reports, setup stories and pull requests are welcome; see
[CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately, as described
in [SECURITY.md](SECURITY.md).

Much of this code was written with AI coding tools, under one person's direction.
The rules those tools follow start at [AGENTS.md](AGENTS.md), and every behaviour
change needs a test.

## License

MIT. See [LICENSE](LICENSE). PGP encryption uses
[OpenPGP.js](https://github.com/openpgpjs/openpgpjs), which is LGPL-3.0.
