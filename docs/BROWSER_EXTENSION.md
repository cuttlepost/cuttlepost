# Browser extension

The extension adds a button to email fields. Click it to create an alias and fill it in.
It works in Chrome, Edge, Brave and other Chromium browsers, with the hosted app or your
own server.

It is not in the Chrome Web Store, so you install it by hand.

## Install

1. Open the [latest release](https://github.com/cuttlepost/cuttlepost/releases/latest) and
   download the file that ends in `-chromium.zip`.
2. Unzip it into a folder you will keep, such as `cuttlepost-extension`. The browser loads
   the extension from that folder, so it stops working if you delete or move it.
3. Open `chrome://extensions`. In Edge use `edge://extensions`, and in Brave
   `brave://extensions`.
4. Turn on **Developer mode**.
5. Click **Load unpacked** and choose the folder that contains `manifest.json`.

The browser asks for access to all sites. The button needs it to appear in email fields
everywhere. [What the extension saves and sends](PRIVACY.md#the-browser-extension) is in
the privacy policy.

## Connect

1. In Cuttlepost, add and verify an inbox if you have not done so yet.
2. Go to **Settings → API Keys** and create a key for the extension. It is shown once.
3. Click the Cuttlepost icon in the browser toolbar. It may be behind the puzzle-piece
   button.
4. Keep `https://app.cuttlepost.com` for the hosted app, or enter the address of your own
   server.
5. Paste the key and click **Connect**.

Reload any pages that were already open before you use the button on them.

## Update

A hand-installed extension does not update itself.

1. Download the ZIP from the new release.
2. Replace everything in the same folder with the new files. Using the same folder keeps
   your connection.
3. Open the extensions page again and click the reload button on the Cuttlepost card.

## Remove

Click **Remove** on the Cuttlepost card, delete the folder, and revoke the key under
**Settings → API Keys**.
