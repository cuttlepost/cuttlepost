# Cloudflare Email setup (no AWS)

> **Experimental.** This path is covered by automated tests that run in
> Cloudflare's local Workers runtime. It has not yet been tested with real mail
> on a real domain. Run the [smoke test](#smoke-test) before you rely on it.
> [AWS SES](AWS_SES_SETUP.md) stays the default and the recommended path.

HideMyEmail can receive mail with [Cloudflare Email Routing](https://developers.cloudflare.com/email-service/)
and send it with Cloudflare Email Sending. No SES, S3, SNS or AWS account is
needed. Receiving and sending are independent, so you can move one at a time:

| Setup | Receives | Sends | Choose it when |
|-------|----------|-------|----------------|
| SES (default) | SES + S3 + SNS | SES | You run an instance for other people, or need subdomains or spam verdicts. |
| Hybrid | Cloudflare | SES | You want to drop S3 and SNS but keep a mature sender. |
| Cloudflare only | Cloudflare | Cloudflare | A personal instance that forwards to your own mailboxes. |

Your MX records decide who receives. The `mail_provider` setting decides who sends.

## Before you start

- **The domain must use Cloudflare DNS**, and its root MX records must point to
  Cloudflare. Email Routing refuses a domain that has another provider's MX.
- **Workers Free can only send to destination addresses verified in your
  Cloudflare account.** That is enough to forward to yourself. It is not enough
  to reply through an alias, because a reply goes to someone else. Replies and
  additional users need **Workers Paid**.
- **Email Sending is in beta**, and Cloudflare describes it as being for
  [transactional email only](https://developers.cloudflare.com/email-service/reference/faq/).
  The documentation does not say whether relaying third-party mail, which can
  include newsletters, is allowed. Read the
  [service-specific terms](https://www.cloudflare.com/service-specific-terms-developer-platform/)
  and ask Cloudflare before you use it to send for a public service.
- **Docker is not supported.** Email Routing can only deliver to a deployed
  Worker.

## 1. Deploy the Worker

Follow [Getting started](GETTING_STARTED.md) and the [Deployment guide](DEPLOY.md).
Skip the AWS steps and leave every `SES_*`, `S3_*` and `SNS_*` value empty.
`npm run setup` lets you press Enter past the AWS keys. You still need
`SESSION_SECRET`, `ACTION_SECRET`, `DESTINATION_ENCRYPTION_KEY` and the admin
password secrets.

## 2. Turn on sending

*Skip to step 3 for the hybrid setup and keep your SES credentials.*

1. In the Cloudflare dashboard open **Compute > Email Service > Email Sending**,
   select **Onboard Domain** and choose your alias domain. Cloudflare adds its
   records under `cf-bounce.<domain>`.

   If the domain has no DMARC record, Cloudflare also adds `p=reject`. If
   anything else sends mail for this domain, including SES, check that its mail
   passes DMARC, or change the policy to `p=none` first.
2. On Workers Free, add and verify each forwarding mailbox under
   **Email Routing > Destination addresses**.
3. Add the binding at the top level of `worker/wrangler.jsonc`, then deploy:

   ```jsonc
   "send_email": [{ "name": "EMAIL" }],
   ```

   The binding is not in the repository by default, so existing SES deployments
   are unaffected. Named environments such as `preview` do not inherit bindings.
4. In HideMyEmail open **Admin > System Settings**, set **Outbound Mail
   Provider** to **Cloudflare Email** and save. The setting is refused while the
   Worker has no `EMAIL` binding.
5. Use **Send Test Email** on the same page.

Do this before you add destinations in HideMyEmail. A new destination is removed
again when its verification mail cannot be sent.

## 3. Turn on receiving

> Switching MX records stops SES receiving for the domain. Cloudflare rejects
> mail that matches no routing rule and the sender does not retry, so create the
> rule straight after onboarding.

1. Remove the domain's current MX records.
2. Open **Compute > Email Service > Email Routing**, select **Onboard Domain**
   and choose the domain.
3. Under **Routing rules**, edit the **Catch-all address**: set the action to
   **Send to a Worker**, choose your HideMyEmail Worker and enable the rule.
4. Do not create separate rules for alias addresses. A rule for one address wins
   over the catch-all, and with subaddressing on it also captures
   `alias+sender=example.com@`, which breaks replies.
5. In HideMyEmail add the domain and its verification TXT record, then press
   **Verify DNS**.

## 4. Handle bounces (recommended)

Cloudflare reports bounces and complaints through a Queue. Without this step
Cloudflare still stops sending to a mailbox that hard-bounces or complains, but
HideMyEmail does not show it or notify the owner.

1. Create a queue and subscribe it to your sending domain:

   ```bash
   npx wrangler queues create email-events
   npx wrangler queues subscription create email-events \
     --source email.sending \
     --events message.bounced,message.complained,message.rejected,message.failed \
     --zone-id YOUR_ZONE_ID \
     --domain example.com
   ```

2. Add the consumer to `worker/wrangler.jsonc` and deploy:

   ```jsonc
   "queues": { "consumers": [{ "queue": "email-events", "max_retries": 10 }] },
   ```

Hard bounces and complaints pause the destination. Soft bounces count toward
`soft_bounce_threshold`. When Cloudflare accepts a message and drops it later,
for example as spam, HideMyEmail records a `cloudflare:rejected` error event.

Clearing a suppression in HideMyEmail does not clear Cloudflare's own list. Do
that in the Cloudflare dashboard too.

## Differences from SES

| | AWS SES | Cloudflare |
|---|---|---|
| Status here | Default | Experimental |
| Recipients | Anyone, after leaving the sandbox | Anyone on Workers Paid. Verified addresses only on Workers Free. |
| Price | See AWS pricing | Receiving is free. Workers Paid includes 3,000 sent messages a month, then $0.35 per 1,000. Verified destination addresses are free. |
| Sending limit | Your SES quota | A daily quota that starts low and grows. Cloudflare does not publish the starting number. |
| Spam and virus verdicts | Yes | **None.** `spam_verdict_action` and `virus_verdict_action` do nothing. Cloudflare rejects some mail before the Worker, including mail that fails the sender's DMARC policy. |
| Personal subdomains | Yes, with a wildcard MX | **No.** Catch-all rules exist for the root domain only. |
| Who can reply through an alias | Owner mailbox passing SPF or DMARC | Owner mailbox passing **DMARC only**. A mailbox on a domain without a DMARC record cannot reply. |
| Headers on forwarded mail | Kept | Only headers on [Cloudflare's allowlist](https://developers.cloudflare.com/email-service/reference/headers/) are kept. `Message-ID` is replaced, which can affect threading. |
| Message size | `max_inbound_bytes` | 25 MiB in and out. A message close to the limit can be too large after forwarding. |
| Silent loss after acceptance | Bounce notification | Possible. Cloudflare can drop a message as spam after accepting it. Only step 4 or its activity log shows it. |
| Large messages | Workers CPU limits apply | Same, plus hashing for retry safety. Use Workers Paid for large attachments. |
| Raw mail storage | S3 until your lifecycle rule deletes it | Not stored by HideMyEmail. A failed message waits at the sending server. |
| Docker | Supported | Not supported |

## How it behaves

**Retries.** The sending server is still connected while the Worker runs, so the
result becomes its answer:

| Outcome | Answer | Examples |
|---------|--------|----------|
| Done | Accept | Forwarded, already forwarded, or dropped by your rules (disabled alias, block, rate limit). Dropped mail is accepted silently, as with SES, so senders cannot probe which aliases exist. |
| Try again | Temporary failure (4xx) | Rate or daily limit, outage, timeout, domain not ready, missing `EMAIL` binding, unknown errors. The sender keeps the message. |
| Never | Permanent rejection (5xx) | Message too large, or the mailbox is suppressed or not allowed. The sender gets a bounce without your real address in it. |

**Duplicates.** Email Routing gives no delivery id. HideMyEmail derives one from
a hash of the envelope sender and recipient, `Message-ID`, `Date`, `Subject` and
the body. `Received` and similar headers are left out because they change on every
attempt. `Message-ID` alone would not be safe: senders control it, and a reused
one would make a different message disappear. Mail with neither a `Message-ID`
nor a `Date` gets a random id, so a retry could deliver it twice but never lose it.

**Reply authentication.** Anyone can write an `Authentication-Results` header
into their own message. Cloudflare [documents](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/#authentication-results)
that it checks each message itself and puts its own header first. HideMyEmail
reads only that first header, requires Cloudflare's id (`mx.cloudflare.net`), and
accepts only a single DMARC pass for the domain in `From`. Anything missing,
malformed, duplicated or contradictory means the reply is refused. The
[first-contact rule](SECURITY.md) applies as usual.

This relies on Cloudflare always adding its header, which only a real delivery
can confirm. Smoke test steps 5 and 6 check it.

## Smoke test

Use a spare domain, a mailbox on a provider with DMARC (Gmail, Outlook, iCloud
and Proton all qualify), and a second mailbox as the outside sender. Keep
`npx wrangler tail` open.

1. **System mail.** Send each type with **Send Test Email**. All arrive.
2. **Forward.** From the outside mailbox, write to a new alias. It arrives once.
   `To` shows the alias although the mail was delivered to your real address.
3. **Copied people.** Send to the alias with a third mailbox in `Cc`. The third
   mailbox gets one copy, from the sender, and none from the alias.
4. **Attachment.** Send a 10 MB attachment. It opens intact.
5. **Verdict header.** In a forwarded message view the source and find
   `X-HideMyEmail-Authentication-Results`. It starts with `mx.cloudflare.net;`
   and contains `dmarc=`.
6. **Forged header.** Send mail to the alias's reply address
   (`alias+outside=example.com@yourdomain`) from a mailbox that is *not* yours,
   with `From` set to your real address and this extra header:
   `Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=DOMAIN`,
   where `DOMAIN` is the domain of your real address. `swaks --add-header` can do this. It must never reach the outside
   mailbox: Cloudflare rejects it, or the activity log shows `auth`.
   **If it is delivered, stop using this setup and report it privately.**
7. **Reply.** Reply to the message from step 2. The outside mailbox receives it
   from the alias, and its source does not contain your real address.
8. **Unknown contact.** Write to `alias+never-wrote=example.com@yourdomain`. The
   activity log shows `no_prior_contact`.
9. **Newsletter.** Subscribe the alias to a newsletter. It is forwarded, and the
   unsubscribe action disables the alias.
10. **Retry.** Remove the `EMAIL` binding, deploy, and send a message. It is not
    bounced. Restore the binding and deploy. It arrives once, possibly much
    later, because the sending server chooses when to retry.
11. **Bounce events.** With step 4 set up, add a destination that does not exist
    on a domain you control. Check that the queue consumer runs without errors.
12. **Loss check.** After a week, compare the Email Sending activity log with the
    forwards in HideMyEmail and look for `rejected` messages.

Please report what worked and what did not in a
[GitHub issue](https://github.com/tilianb/hidemyemail/issues), without real addresses.

## Go back to SES

1. Set **Outbound Mail Provider** back to **Amazon SES**. This takes effect at once.
2. Disable Email Routing for the domain and restore the SES MX record. See
   [AWS SES setup](AWS_SES_SETUP.md).

## Troubleshooting

- **"this Worker has no EMAIL send_email binding":** add the binding from step 2
  and deploy. Check that you deployed the same environment.
- **`E_RECIPIENT_NOT_ALLOWED` or `E_RECIPIENT_PLAN_RESTRICTED`:** you are on
  Workers Free and the recipient is not a verified destination address.
- **`E_SENDER_NOT_VERIFIED` or `E_SENDER_DOMAIN_*`:** onboard the alias domain,
  and the main global domain, for Email Sending. Waiting mail is retried.
- **`E_RECIPIENT_SUPPRESSED`:** remove the address from Cloudflare's suppression
  list once the mailbox works.
- **"Address does not exist" bounces:** the catch-all rule is missing or disabled.
- **Replies are refused with `auth`:** your mailbox's domain has no DMARC record,
  or the reply was sent from another address.
