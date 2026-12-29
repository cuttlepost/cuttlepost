<p align="center">
  <img src="dashboard/public/favicon.svg" alt="" width="72" height="72">
</p>

<h1 align="center">Cuttlepost</h1>

<p align="center">
  Email aliases that forward to your inbox and that you can reply from.<br>
  Use the hosted app, or run it on your own domain without a mail server.
</p>

<p align="center">
  <a href="https://cuttlepost.com/">Website</a>
  ·
  <a href="https://app.cuttlepost.com">Hosted app</a>
  ·
  <a href="https://cuttlepost.com/getting-started/">Documentation</a>
  ·
  <a href="https://github.com/cuttlepost/cuttlepost/releases/latest">Downloads</a>
</p>

<p align="center">
  <img src="docs/assets/screenshots/aliases.webp" alt="The dashboard's alias list, with demo data: one row per site, counts of forwarded, answered and blocked mail, and a switch to turn each alias off." width="900">
</p>

Cuttlepost was called HideMyEmail until December 2026. The phone app IDs, the
Docker Hub image and the Docker volume still use the old name.

Give `bookshop@you.example.com` to the bookshop and `gym@you.example.com` to the
gym. Both land in the inbox you already have. Reply as usual and the message is
sent from the alias. When one address starts getting spam, you know who leaked
it, and you turn that one off.

There is a web dashboard, an [iOS beta](https://testflight.apple.com/join/9576b67z),
an [Android app](android/README.md), a
[Chromium extension](docs/BROWSER_EXTENSION.md), and an
[API](docs/API.md) that works with Bitwarden. The website has the
[features](https://cuttlepost.com/#features) and a
[comparison](https://cuttlepost.com/#compare) with SimpleLogin and addy.io.

## Run your own

| | You need | Guide |
|---|---|---|
| **Cloudflare** | A domain, and Cloudflare and AWS accounts | [Getting started](docs/GETTING_STARTED.md) |
| **Docker** | A domain and a server. AWS is optional | [Docker](docker/README.md) |

On Cloudflare there is no server to look after: a Worker handles the mail, and
Amazon SES receives and sends it.

## Good to know

- Whoever runs the server could read the mail it forwards. You can add a PGP key so
  that your mail provider can't.
- An alias can only answer people who have written to it. It can't start a
  conversation.
- The hosted app doesn't support your own domain yet.
- The project has not had an independent security audit. The
  [security notes](docs/SECURITY.md) explain the design.

## Contributing

Bug reports, setup stories and pull requests are welcome; see
[CONTRIBUTING.md](CONTRIBUTING.md) and the [roadmap](docs/ROADMAP.md). Report
vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

Much of this code was written with AI coding tools, under one person's direction.
The rules those tools follow start at [AGENTS.md](AGENTS.md), and every behaviour
change needs a test.

## License

MIT. See [LICENSE](LICENSE). PGP encryption uses
[OpenPGP.js](https://github.com/openpgpjs/openpgpjs), which is LGPL-3.0.
