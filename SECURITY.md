# Security policy

Hayag holds unreviewed research, staff accounts and messages from readers. If you find a weakness, please tell us privately first.

## Report a problem

**Do not describe the problem in a public issue.**

1. Open the [Security tab](https://github.com/ramonloganjr/hayag/security) and choose **Report a vulnerability**. Only the maintainers can read it.
2. If you do not see that button, open an issue that says only "I would like to report a security problem". We will arrange a private way to talk.

Tell us, if you can:

- What someone could do with it
- The steps to repeat it, on your own copy
- The version or commit you used
- How you would like to be credited, if at all

## What happens next

We will confirm that we received it, look into it, and keep you informed. When it is fixed, we publish what happened and credit you if you wish. Please give us a fair chance to fix it before you share the details.

## What to report

**Please report:**

- A way to see an unpublished finding, a private collection or a reader's contact details
- A way to publish or change a record without the required sign-offs
- A way to change the history or the action log without leaving a trace
- Weaknesses in signing in, sessions, roles or file uploads
- Private personal data in a page, a document, a dataset or this repository
- Secrets that were committed by mistake

**These are not security problems:**

- A wrong or outdated record. See [how to correct it](CONTRIBUTING.md#ways-to-help)
- Missing settings on a server that someone else runs
- Results from a scanner with no working example
- The local test accounts that end in `@hayag.test`. They exist only when you set `DEV_SEED_PASSWORD`, which production must leave out

## Testing safely

Test on your own copy. The [README](README.md#get-started) shows how to run one. On a live site, do not read or change other people's data, do not slow it down, and stop as soon as you see something private.

## Supported versions

We fix problems in the newest version on the `main` branch. There are no older versions to maintain yet.

## How Hayag protects data

- **Findings stay private until reviewed.** The server checks this on every page and API answer.
- **Passwords** are stored only in scrambled form, and session codes are never stored as they are.
- **Roles** are checked on the server. No role except super administrator can give every sign-off.
- **Forms** are accepted only from the site itself. Repeated attempts are limited.
- **Uploads** are checked by their content, not their name.
- **History and logs** can only be added to. A check reveals any change made outside the application.
- **Personal details** in correction requests are deleted one year after we answer.

If you run your own copy, read [deployment](docs/deployment.md) and [operations](docs/operations.md), which also explain what to do if private data leaks.
