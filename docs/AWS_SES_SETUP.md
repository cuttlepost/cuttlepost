# AWS SES Setup

SES receives each message, stores it in S3 and notifies the Worker through SNS.
The Worker reads the message from S3 and forwards it through SES.

This is the default. To run without AWS, use Docker with another
[mail provider](MAIL_PROVIDERS.md), or [Cloudflare Email](CLOUDFLARE_EMAIL.md)
(experimental). If you use SES only for sending, you can skip the bucket, the
receipt rule and the inbound topic, but you still need the domain identity, the
bounce topic and the sender DNS records.

[Getting started](GETTING_STARTED.md) covers the normal setup, using the
CloudFormation template in [`infra/aws/cuttlepost.yaml`](../infra/aws/cuttlepost.yaml).
This page is the reference: what the template does, and how to do it by hand.

## The template

### Options

| Parameter | Default | Use it to |
|---|---|---|
| `Domain` | required | Set the domain your aliases live on |
| `WorkerUrl` | empty | Connect AWS to your Worker. Leave it empty on the first deploy |
| `CreateDomainIdentity` | `true` | Set to `false` if the domain is already an identity in SES |
| `MailFromSubdomain` | `bounce` | Change the [custom MAIL FROM](#custom-mail-from) subdomain |
| `RawMailRetentionDays` | `7` | Choose how long S3 keeps raw messages, from 2 to 30 days |
| `ExistingRuleSetName` | empty | Add the rule to a rule set you already use |

A later deploy keeps the values that you don't pass again.

### Where the outputs go

`npm run setup -- --stack NAME` stores all of these for you.

| Output | Worker setting |
|---|---|
| `SesRegion` | `SES_REGION` |
| `S3InboundBucket` | `S3_INBOUND_BUCKET` |
| `SnsInboundTopicArn` | `SNS_INBOUND_TOPIC_ARN` |
| `SnsAllowedTopicArn` | `SNS_ALLOWED_TOPIC_ARN` |

The access key isn't an output, because anyone who can view the stack could read
it. If you don't use the setup script, the `CreateAccessKeyCommand` output is the
command that creates one. It prints `SES_ACCESS_KEY_ID` and
`SES_SECRET_ACCESS_KEY` once.

### When SES is already in use

SES allows one active receipt rule set per region. Activating the new one stops
any other rule set that is receiving mail. Check first:

```bash
aws ses describe-active-receipt-rule-set --region YOUR-SES-REGION
```

If it shows a rule set, pass its name as `ExistingRuleSetName` and skip the
activation command. If the domain is already an identity in SES, also pass
`CreateDomainIdentity=false`. In that case, set up
[bounce events](#6-report-bounces-and-complaints) and
[custom MAIL FROM](#custom-mail-from) for the identity yourself.

### Remove everything

Empty the bucket, then delete the access key and the stack. If the rule set is
active, deactivate it first by running `aws ses set-active-receipt-rule-set`
without a name.

## Add another domain

If your stack is older than the rename, its names start with `hidemyemail` instead of
`cuttlepost`. Keep using them, because a new stack name creates a second stack.

The receipt rule covers every verified domain in the region, so another domain
only needs an identity and DNS records:

```bash
aws sesv2 create-email-identity --region YOUR-SES-REGION \
  --email-identity YOUR-DOMAIN --configuration-set-name cuttlepost-outbound

aws sesv2 put-email-identity-feedback-attributes --region YOUR-SES-REGION \
  --email-identity YOUR-DOMAIN --no-email-forwarding-enabled
```

The first command prints three DKIM tokens. Add the [DNS records](#dns-records)
and a [custom MAIL FROM](#custom-mail-from), then add the domain in the dashboard.

## DNS records

For each alias domain:

| Name | Type | Value |
|---|---|---|
| `YOUR-DOMAIN` | MX | `10 inbound-smtp.YOUR-SES-REGION.amazonaws.com` |
| `*.YOUR-DOMAIN` | MX | The same value. Only needed for subdomain aliases |
| `YOUR-DOMAIN` | TXT | `v=spf1 include:amazonses.com ~all` |
| `_dmarc.YOUR-DOMAIN` | TXT | `v=DMARC1; p=quarantine` |
| `TOKEN._domainkey.YOUR-DOMAIN` | CNAME | `TOKEN.dkim.amazonses.com`, for each of the three DKIM tokens |

- A domain can have only one SPF record. If you have one, add
  `include:amazonses.com` to it.
- Remove MX records for other mail services, or some mail will go there instead.
- To receive DMARC reports, add `; rua=mailto:ADDRESS` with an address you read.

## Custom MAIL FROM

This makes bounces return to your own domain rather than `amazonses.com`. SPF
then matches your domain, so DMARC doesn't depend on DKIM alone. The template sets
it up for its domain. For any other domain:

```bash
aws sesv2 put-email-identity-mail-from-attributes \
  --region YOUR-SES-REGION \
  --email-identity YOUR-DOMAIN \
  --mail-from-domain bounce.YOUR-DOMAIN \
  --behavior-on-mx-failure USE_DEFAULT_VALUE
```

| Name | Type | Value |
|---|---|---|
| `bounce.YOUR-DOMAIN` | MX | `10 feedback-smtp.YOUR-SES-REGION.amazonses.com` |
| `bounce.YOUR-DOMAIN` | TXT | `v=spf1 include:amazonses.com ~all` |

## Avoid the junk folder

A new domain that suddenly forwards a lot of mail looks like a spam operation,
even with correct DNS. For the first two weeks:

1. **Start small.** Begin with your own low-volume newsletters and increase gradually.
2. **Don't forward junk.** In **Admin → System Settings**, keep the spam verdict action
   on `flag` or `drop`, and the virus one on `drop`. Forwarded mail is signed by
   your domain, so spam you forward counts against you.
3. **Keep inline actions off.** Their links resemble marketing footers.
4. **Watch bounces and complaints** in **Admin → Suppressions**. Affected
   destinations are paused for you.
5. **Track your reputation** with
   [Google Postmaster Tools](https://postmaster.google.com) and
   [Microsoft SNDS](https://sendersupport.olc.protection.outlook.com/snds/).
6. **Check a real forward.** In Gmail, open **Show original**. SPF, DKIM and DMARC
   should all pass with your domain, not `amazonses.com`.

## Set it up by hand

Use this if you can't use CloudFormation. Keep everything in one region.

### 1. Verify the domain

Create an email identity for the domain in SES with Easy DKIM, and add its
[DNS records](#dns-records).

### 2. Create the bucket

```bash
aws s3api create-bucket --bucket YOUR-BUCKET --region YOUR-SES-REGION \
  --create-bucket-configuration LocationConstraint=YOUR-SES-REGION
```

In `us-east-1`, leave out `--create-bucket-configuration`.

Block public access, and add a lifecycle rule that deletes objects after about 7
days. Then allow SES to write to it:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Service": "ses.amazonaws.com" },
      "Action": "s3:PutObject",
      "Resource": "arn:aws:s3:::YOUR-BUCKET/*",
      "Condition": { "StringEquals": { "aws:SourceAccount": "YOUR-ACCOUNT-ID" } }
    }
  ]
}
```

### 3. Create two topics

```bash
aws sns create-topic --name cuttlepost-inbound --region YOUR-SES-REGION
aws sns create-topic --name cuttlepost-outbound --region YOUR-SES-REGION
```

Set `SNS_INBOUND_TOPIC_ARN` and `SNS_ALLOWED_TOPIC_ARN` on the Worker to the two
ARNs. They must match exactly: the Worker checks the AWS signature and the topic
of every request, so there is no shared secret to set.

### 4. Create the receipt rule

```bash
aws ses create-receipt-rule-set --rule-set-name cuttlepost-inbound --region YOUR-SES-REGION

aws ses create-receipt-rule --rule-set-name cuttlepost-inbound --region YOUR-SES-REGION \
  --rule '{
    "Name": "store-and-notify",
    "Enabled": true,
    "ScanEnabled": true,
    "Actions": [
      { "S3Action": { "BucketName": "YOUR-BUCKET", "TopicArn": "YOUR-INBOUND-TOPIC-ARN" } }
    ]
  }'

aws ses set-active-receipt-rule-set --rule-set-name cuttlepost-inbound --region YOUR-SES-REGION
```

Three details matter:

- **Put the topic on the S3 action.** A separate SNS action bounces every message
  over 150 KB.
- **Leave out `Recipients`** to cover all verified domains and their subdomains.
  Listing `example.com` doesn't include its subdomains. For those, add `.example.com`.
- **Don't set an object key prefix.** The Worker looks messages up by ID alone.

### 5. Connect the topics to the Worker

Deploy the Worker with both ARNs first. It confirms the subscriptions itself.

```bash
aws sns subscribe --region YOUR-SES-REGION --protocol https \
  --topic-arn YOUR-INBOUND-TOPIC-ARN \
  --notification-endpoint https://YOUR-WORKER-HOST/api/ses/inbound \
  --attributes '{"DeliveryPolicy":"{\"healthyRetryPolicy\":{\"numRetries\":15,\"numNoDelayRetries\":0,\"numMinDelayRetries\":3,\"numMaxDelayRetries\":6,\"minDelayTarget\":20,\"maxDelayTarget\":300,\"backoffFunction\":\"exponential\"}}"}'
```

Repeat with the outbound topic and `/api/ses/notification`. The delivery policy
makes SNS keep retrying for longer, so a short outage doesn't lose mail.

### 6. Report bounces and complaints

Without this, the Worker keeps sending to addresses that reject mail, which
harms your SES reputation.

```bash
aws sesv2 create-configuration-set --region YOUR-SES-REGION \
  --configuration-set-name cuttlepost-outbound

aws sesv2 create-configuration-set-event-destination --region YOUR-SES-REGION \
  --configuration-set-name cuttlepost-outbound \
  --event-destination-name bounces-and-complaints \
  --event-destination '{"Enabled":true,"MatchingEventTypes":["BOUNCE","COMPLAINT"],"SnsDestination":{"TopicArn":"YOUR-OUTBOUND-TOPIC-ARN"}}'

aws sesv2 put-email-identity-configuration-set-attributes --region YOUR-SES-REGION \
  --email-identity YOUR-DOMAIN --configuration-set-name cuttlepost-outbound

aws sesv2 put-email-identity-feedback-attributes --region YOUR-SES-REGION \
  --email-identity YOUR-DOMAIN --no-email-forwarding-enabled
```

### 7. Create the Worker's credentials

Create an IAM user with this policy, then create an access key for it:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["ses:SendEmail", "ses:SendRawEmail"],
      "Resource": [
        "arn:aws:ses:YOUR-SES-REGION:YOUR-ACCOUNT-ID:identity/*",
        "arn:aws:ses:YOUR-SES-REGION:YOUR-ACCOUNT-ID:configuration-set/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::YOUR-BUCKET/*"
    },
    {
      "Effect": "Allow",
      "Action": ["ses:GetAccount", "ses:GetEmailIdentity", "ses:DescribeActiveReceiptRuleSet"],
      "Resource": "*"
    }
  ]
}
```

The last statement is optional and read-only. Setup doctor uses it, and reports
those checks as "not checked" without it.

Store the key as `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY`. See
[Worker secrets](CONFIGURATION.md#worker-secrets).
