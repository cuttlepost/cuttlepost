# map: what to know before changing this repo

One job: hold the rules that cross folders. The code is the source of truth. When a
file here and the code disagree, fix the file here.

| File | Open it when |
|---|---|
| [security.md](security.md) | you touch the Worker, Docker, sign-in or mail handling |
| [effects.md](effects.md) | you want to know what else a change hits |
| [shipping.md](shipping.md) | you branch, commit, write docs or cut a release |
| `learnings/` | the contract of the folder you are changing names one |
| `_tools/links.py` | you moved or renamed a file |

## Names that collide

| Name | Meaning |
|---|---|
| reverse alias, reverse address | the address a user replies to so the reply leaves from their alias |
| restore | undoing an account deletion within its 7-day grace period |
| recovery | getting back in after losing a passphrase, passkey or second factor |
| fresh auth | a recent proof of identity on top of a session, needed for sensitive actions |
| destination, `email_hash` | the real inbox: encrypted at rest, looked up by its HMAC |
| gateway | the optional standalone SMTP server in `docker/`, not Cloudflare or AWS |

## Learnings

One file per area. Follow "What Has Worked" and "Patterns and Preferences", and
avoid what is under "What Has Failed". After a task, add an entry at the top of the
right section:

```markdown
**YYYY-MM-DD: Task type**
- Observation: what you noticed
- Action: what to do or avoid from now on
- Confidence: high / medium / low
```

Be specific. "Avoid relative imports in /utils, the build step resolves them
incorrectly" is useful. "Be careful with imports" is not. Leave out:

- anything already recorded
- general best practice
- machine-specific paths, device names, host quirks, or instructions tied to one
  agent's environment. Describe the tool versions needed and how to find them.
- who runs the project, their accounts, what they pay, or their personal preferences.
  Write a preference as a rule that anyone can follow, with its reason.

When an entry becomes a rule everyone has to follow, move it to the contract or to
`security.md` and delete the entry.

## How this is organised

The layout follows [ICM](https://github.com/RinDig/icm-architect): a short entry
file, one contract per folder, and one home per fact. Two of its defaults are broken
on purpose. Folders are not numbered, because this is a codebase and not a pipeline.
There are no cards for individual types, because the code and its tests already
describe them.

## Check

`python3 -I map/_tools/links.py . --skip content` prints `0 broken`. The skipped folder is
`website/src/content/`, which is generated.
