# Getting Started

Set up your own HideMyEmail with your own domain. The Worker and dashboard run
on Cloudflare. AWS SES receives and sends the mail.

To run the app in a container instead of on Cloudflare, use the
[Docker guide](../docker/README.md). Docker can use AWS too, or handle mail
[without it](MAIL_PROVIDERS.md). On Cloudflare, an experimental
[setup without AWS](CLOUDFLARE_EMAIL.md) uses Cloudflare for mail instead.

<p align="center">
  <img src="assets/architecture.svg" alt="HideMyEmail architecture: AWS SES receives mail, S3 stores the raw message, SNS invokes the Cloudflare Worker, and SES forwards it to the verified inbox. Web, iOS, Android, and extension clients use the Worker API backed by encrypted D1 state." width="1100">
</p>

The Worker and its database can run on Cloudflare's free plan. AWS
[charges per message](https://aws.amazon.com/ses/pricing/) received and sent,
plus a little storage.

## Before you start

You need:

- A **Cloudflare account**.
- An **AWS account**, with the [AWS CLI](https://aws.amazon.com/cli/) installed
  and signed in. Pick a region where SES can receive mail, such as `us-east-1`,
  `us-west-2` or `eu-west-1`.
- A **domain** whose DNS you can edit.
- **Node.js 24** or newer.

> **Use a domain that has no mailboxes on it.** Step 5 sends all of the domain's
> mail to HideMyEmail, so addresses you already have there would stop working.
> A subdomain such as `mail.example.com` works too.

## 1. Create the AWS resources

```bash
git clone https://github.com/tilianb/hidemyemail.git
cd hidemyemail

aws cloudformation deploy \
  --stack-name hidemyemail \
  --region us-east-1 \
  --template-file infra/aws/hidemyemail.yaml \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides Domain=example.com
```

This creates the mail bucket, notification topics, receipt rule, domain identity
and a restricted IAM user. If SES already handles mail in this AWS account, read
[When SES is already in use](AWS_SES_SETUP.md#when-ses-is-already-in-use) first.

## 2. Create the secrets

```bash
npx wrangler login
npm run setup -- --stack hidemyemail --region us-east-1
```

This asks for an admin passphrase, generates the encryption and signing keys, and
reads the AWS settings from the stack. It also offers to create the AWS access
key. The key goes straight to your Worker and is never shown.

Run it once, for a new installation only. Running it again replaces the
encryption key, and saved destination addresses can't be read without the old one.

## 3. Deploy

```bash
npm run build
npm run deploy
```

Wrangler prints the address of your Worker. To use your own hostname, add it in
the Cloudflare dashboard under your Worker's **Settings → Domains & Routes**.

If you skipped the dashboard address in step 2, set it now. Passkeys need it.

```bash
npx wrangler secret put APP_ORIGIN   # https://aliases.example.com
```

## 4. Connect AWS to your Worker

Run the stack command again with your Worker's address. AWS then asks the Worker
to confirm the connection, which is why the Worker has to be running first.

```bash
aws cloudformation deploy \
  --stack-name hidemyemail \
  --region us-east-1 \
  --template-file infra/aws/hidemyemail.yaml \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides Domain=example.com WorkerUrl=https://aliases.example.com
```

Then turn on receiving. CloudFormation can't do this step.

```bash
aws ses set-active-receipt-rule-set --rule-set-name hidemyemail-inbound --region us-east-1
```

## 5. Add the DNS records

List the records, then add each one where your domain's DNS is hosted:

```bash
aws cloudformation describe-stacks --stack-name hidemyemail --region us-east-1 \
  --query "Stacks[0].Outputs[?starts_with(OutputKey, 'Dns')].OutputValue" --output table
```

On Cloudflare, set the DKIM records to **DNS only**.

## 6. Ask AWS to lift the sandbox

New SES accounts can only send to addresses you have verified in SES. In the SES
console, open **Account dashboard** and select **Request production access**. AWS
reviews the request. Until it is approved, you can test with a destination that
you have also verified in SES.

## 7. Open the setup doctor

1. Open your Worker's address and sign in with the admin passphrase.
2. Go to **Admin**. **Setup doctor** at the top lists anything still missing, and
   how to fix it.
3. Under **Domains**, add your domain, publish the TXT record it shows, and verify
   it. Then make it the main domain.
4. In **Destinations**, add and verify the inbox where you want to receive mail.
5. Create an alias and email it from another account.

If the message doesn't arrive, run Setup doctor again, then see
[Mail never arrives](TROUBLESHOOTING.md#mail-never-arrives).

Registration is off at first. To let people in, send them [invites](#invite-people),
or turn registration on in **Admin** if anyone should be able to sign up. Read
[abuse controls](SECURITY.md#abuse-controls) before you open it to the public.

## Invite people

Public registration is off by default. To let specific people in, keep it off
and send invites:

1. Go to Admin → Invites.
2. Optionally add a private note, such as who the invite is for. Only you see it.
3. Choose how long the link lasts: 1, 7 (default) or 30 days.
4. Create the invite and copy the link straight away. Only a hash is stored, so
   it cannot be shown again. Lost links can be revoked and replaced.

Each link creates one ordinary account, then stops working. A sign-up that fails,
for example because the passphrase is too short, does not use it up. Revoking
only affects unused links; to remove someone who has already joined, use
Admin → Users.

Creating an invite asks for your passphrase or passkey again if you signed in
more than 10 minutes ago, and needs `APP_ORIGIN` to be set because the link
points there.

If you turn User Registration on, anyone can sign up and invites are optional. A
valid invite is still marked as used by whoever signs up with it, and an invalid
one is ignored.

Unused invites and their notes are deleted 30 days after they expire. A used
invite is deleted together with the account it created.

## Using the Deploy to Cloudflare button

The button does step 3 for you: it copies the repository to your account, creates
the database and deploys the Worker. It can't create the AWS resources or your
secrets, so you can't sign in yet. Clone your new copy and follow the other steps
there. Keep the Worker name you chose in `wrangler.jsonc`, because the setup
script stores the secrets on that Worker.

## Next steps

- [Deployment guide](DEPLOY.md): upgrades, automatic deploys and backups
- [AWS SES setup](AWS_SES_SETUP.md): template options, more domains, manual setup
- [Mail providers](MAIL_PROVIDERS.md): receiving and sending without SES on Docker
- [Configuration](CONFIGURATION.md): every setting
- [Security](SECURITY.md)
