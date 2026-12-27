# Operations

## Scheduled work

The worker checks for work every five seconds. Staff can see, run and pause schedules at `/admin/jobs`.

| Job                        | How often     | What it does                                                                                    |
| -------------------------- | ------------- | ----------------------------------------------------------------------------------------------- |
| Check sources              | Daily         | Notes which publishers answer, refuse or are down                                               |
| Privacy cleanup            | Daily         | Deletes contact details one year after a request is answered, expired sessions and old counters |
| Update rosters             | Weekly        | Reads who holds office. A change shows in the public history                                    |
| Re-check quotes            | Weekly        | Compares each quote with the stored text                                                        |
| Re-read laws and decisions | Every 30 days | Stores a new version if the text changed, and asks staff to look                                |

A failed job tries again, waiting longer each time. After its last try it stays on the list with the reason.

To run everything that is due once and stop:

```bash
npm run worker -- --once
```

## Backup

```bash
npm run backup
```

This writes `backups/<time>/` with the database, the original files and their fingerprints. Run it daily, and copy the result to another place. **A backup contains private notes, contact details and unpublished findings, so encrypt it and limit who can read it.** The `.env` file is not included. Keep a copy of `APP_SECRET` somewhere safe.

With containers:

```bash
docker compose run --rm backup
```

## Restore

A restore goes into an empty database and an empty folder. It checks the fingerprints first and refuses to overwrite anything.

1. Stop the site and the worker.
2. Create a new database and an empty folder. Point `DATABASE_URL` and `STORAGE_DIR` at them.
3. Restore.

   ```bash
   npm run restore -- backups/20261227T015117Z
   ```

4. Check that the action log is intact. No rows means it is.

   ```bash
   psql "$DATABASE_URL" -c "select * from hayag_audit_verify()"
   ```

5. Start the site and the worker.

Practice this every few months. We tested a full round trip on December 27, 2026: every row count and every file matched, and the log was intact.

## Updating the platform

1. Back up.
2. Get the new code and install packages: `npm ci`.
3. Apply database changes: `npm run db:migrate`.
4. Build, then restart the site and the worker.

With containers, back up and then run `docker compose up -d --build`.

Migrations only go forward. To undo one, restore the backup.

## Updating the data

- **Contracts.** At `/admin/datasets`, choose the dataset and check for a new version. The new file loads beside the old one, and the site uses it once it has loaded. Compare the two on the dataset's public page. Every earlier file is kept.
- **Our research files.** Edit the file in `data/research`, run `npm run test:unit` to check it, then run `npm run ingest -- findings`. New findings go to the review queue. These files are not in git, so back them up yourself. Records that staff have changed are left alone.
- **Local officials.** No complete public directory exists. Load lists you obtain from the publisher, as described in [data sources](data-sources.md#adding-mayors-and-barangay-officials).

## Regular maintenance

| When              | Task                                                                             |
| ----------------- | -------------------------------------------------------------------------------- |
| Weekly            | Look at `/admin`: waiting reviews, public requests, changed sources, failed jobs |
| Monthly           | `npm outdated` and `npm audit --omit=dev`. Update, then run all tests            |
| Monthly           | Review accounts at `/admin/users` and turn off those no longer needed            |
| Quarterly         | Restore a backup to a test database                                              |
| After an election | Run `npm run ingest -- rosters`, then check the new names and matches            |

On December 27, 2026, `npm audit --omit=dev` found nothing. The full audit lists four moderate warnings in `drizzle-kit`, a tool used only to write migrations.

## When something goes wrong

| What you see                                                      | Likely cause                                            | What to do                                                                                 |
| ----------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Every form is refused with 403                                    | The address does not match `SITE_URL` at build time     | Build again with the right `SITE_URL`                                                      |
| Every page fails, and the log mentions `APP_SECRET`               | The secret is missing or short                          | Set it and restart                                                                         |
| `/healthz` answers 503                                            | The database is down or `DATABASE_URL` is wrong         | Check PostgreSQL                                                                           |
| An import says a publisher refused us                             | The site blocks automated readers                       | Download the file in your browser and upload it at `/admin/documents` or `/admin/datasets` |
| An import stopped at `rosters`                                    | Wikipedia asked us to slow down for longer than we wait | Run `npm run ingest -- rosters` later, then `findings`                                     |
| "A quoted passage was not found in the stored text of its source" | The quote or the source text changed                    | Open the stored text, correct the quote, and send it again                                 |
| Everyone shares one rate limit                                    | The proxy hides visitor addresses                       | Set `TRUST_PROXY=true`, if the proxy replaces `X-Forwarded-For`                            |
| The log check returns a row                                       | The action log was changed outside the application      | Treat it as a security incident. Compare with a backup                                     |

## If private data leaks

Under Republic Act No. 10173, a leak that puts people at real risk must be reported to the National Privacy Commission and to those affected, generally within 72 hours. Take the site offline if the leak continues, keep the logs, sign everyone out by emptying the `sessions` table, and get legal advice.
