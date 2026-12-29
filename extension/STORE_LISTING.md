# Chrome Web Store listing

Text for the developer dashboard. Keep it in step with `manifest.json` and
[the privacy policy](../docs/PRIVACY.md).

## Listing

- **Category:** Privacy and security
- **Language:** English
- **Homepage:** https://www.hidemyemail.dev
- **Privacy policy:** https://www.hidemyemail.dev/privacy/

The short summary comes from `description` in `manifest.json`.

**Description**

> Create an email alias in the field you are filling in, so a site never gets your real
> address. Mail sent to the alias is forwarded to your inbox, and you can turn the alias
> off at any time.
>
> - Click the button in an email field to create an alias and fill it in
> - Create, search and copy aliases from the popup
> - Choose the domain and the inbox for each alias
>
> You need an account on the hosted app, or on a server you run yourself. Create an API key
> under Settings, then paste it into the extension.
>
> The extension has no analytics. When you create an alias from a page, the name of that
> site is saved as the alias description on your own account.
>
> The code is open source under the MIT licence.

## Privacy tab

**Single purpose:** Create email aliases on the user's server and fill them into email
fields.

| Permission | Justification |
|---|---|
| `storage` | Keeps the server address and API key that the user enters, on their device. |
| `clipboardWrite` | Copies an alias when the user clicks Copy. |
| Host access on all sites | Users sign up on any site, so the button has to be available in email fields everywhere. The user's server can also be at any address, because the software can be self-hosted. Page contents are not sent anywhere. |

**Remote code:** No. All code is in the package.

**Data usage:** declare these.

| Category | Reason |
|---|---|
| Personally identifiable information | The user's inbox addresses and aliases are loaded from their server to show in the menu. |
| Authentication information | The API key is stored on the device and sent to the user's server. |
| Web history | The host name of the current site is sent to the user's server when they create an alias there. |

## Images

- Store icon: `icons/icon-128.png`
- At least one screenshot, 1280x800
- Small promo tile (optional), 440x280

## Before submitting

1. `npm ci && npm test && npm run zip`, or use the ZIP from the latest release.
2. Give the reviewer a test account and API key in the test instructions field.
