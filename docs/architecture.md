# Architecture

One Astro application, one PostgreSQL database, one folder of original files, and one background worker. There is no search server, queue server or cache server, because PostgreSQL does those jobs well enough at this size.

```
 publishers ──> worker ──> PostgreSQL <──> Astro server ──> readers
                  │                             │
                  └──> storage/ (originals) <───┘
```

## Folders

| Folder                   | Holds                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| `src/domain`             | The vocabulary: evidence levels, case stages, findings, roles and permissions. Start here |
| `src/db`                 | Table definitions and the database connection                                             |
| `src/server`             | Rules and writes: review, records, accounts, workspace, corrections                       |
| `src/server/queries`     | Reads for the public pages. Each takes a `Viewer` that decides what may be seen           |
| `src/server/ingest`      | Fetching, parsing, profiling and loading documents and datasets                           |
| `src/pages`              | Pages, the API (`api/v1`) and staff screens (`admin`)                                     |
| `src/components/ui`      | Building blocks rendered on the server                                                    |
| `src/components/islands` | The three React parts: charts, the connection explorer, the map                           |
| `src/scripts`            | Small browser scripts: theme, menus, filters, motion                                      |
| `src/content`            | Guides and policies, in Markdown                                                          |
| `data/curated`           | Sources, offices, laws and decisions to load                                              |
| `data/research`          | Findings that wait for review. Git ignores them, because the code is public               |
| `drizzle`                | Database migrations                                                                       |
| `scripts`                | Commands run by hand or by the server                                                     |

## How pages are served

- **Built once:** about, methodology, developer page, guides and policies.
- **Built per request:** everything that reads the database. Public pages allow a shared cache to keep them for two minutes. Pages for signed-in people are never cached.
- **In the browser:** React loads only for charts, the map and the connection explorer. Charts and maps wait until they come near the screen. Every page works without JavaScript, including filters and forms.

## From a source to a published record

| Step                             | Where                                                                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1. Find and register the source  | `sources` table, `data/curated/sources.json`                                                                                    |
| 2. Record the document's details | `registerDocument`                                                                                                              |
| 3. Fetch it, politely            | `ingest/fetch.ts`: names itself, waits when asked, never works around a block                                                   |
| 4. Store the original, unchanged | `lib/storage.ts`, named by its SHA-256 fingerprint                                                                              |
| 5. Extract the text              | `ingest/extract.ts`: HTML, PDF, and OCR for scans                                                                               |
| 6. Read tables of data           | `ingest/parse.ts` and `profile.ts`: types, missing values, duplicates, problems                                                 |
| 7. Match people and companies    | Certain matches link. Uncertain ones wait at `/admin/matches`. Lists of officials go through `ingest/officials.ts`              |
| 8. Classify the evidence         | Six levels in `domain/vocab.ts`: court ruling, official record, official statement, news report, open dataset, sources conflict |
| 9. Check quotes                  | A quoted passage must appear word for word in the stored text                                                                   |
| 10. Send to review               | `submitForReview`                                                                                                               |
| 11. Human sign-off               | `server/review.ts`, three checks for anything sensitive                                                                         |
| 12. Publish and keep history     | `record_versions`                                                                                                               |
| 13. Watch for changes            | Scheduled jobs. A changed source opens an entry at `/admin/changes`                                                             |

## What the code guarantees

- **No sensitive finding publishes itself.** Imports can only create `pending_review` records for citizenship, disclosures, cases and relationships. Only `review.ts` can publish them, and it needs each sign-off from a person with the right role. Nobody can give the final approval to a record they submitted. The one exception is a super administrator, and the public history says so.
- **News follows the finding.** A news report becomes public only with an approved record that cites it. If the last such record is withdrawn, the report is hidden again.
- **Originals are never overwritten.** A new file becomes a new version beside the old one. The database refuses changes to a loaded dataset version.
- **History cannot be edited.** Database triggers reject changes to `record_versions` and `audit_log`. Each log entry carries a hash of the one before it, so a gap or an edit is detectable.
- **Missing is not zero.** Empty values stay empty, are counted, and are shown as "Not stated".

## Security

| Risk                                         | Defense                                                                                                                    |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Stolen passwords                             | scrypt hashes, 12-character minimum, limits on attempts by address and by account                                          |
| Stolen sessions                              | Random tokens stored as hashes, `HttpOnly`, `Secure`, `SameSite=Lax`, 12-hour life, sign-out everywhere on password change |
| Forged forms                                 | Origin check on every form. Only `SITE_URL`'s host is accepted                                                             |
| Script injection                             | A content security policy with hashes. No inline scripts beyond the theme script                                           |
| A source link that points inside our network | The fetcher resolves the name and refuses private addresses, on every redirect                                             |
| Oversized or hostile files                   | Size limits, type detection from content, no macro or formula evaluation                                                   |
| Formulas in exported CSV                     | Cells that could run as formulas are prefixed                                                                              |
| Staff pages in search engines                | `noindex` header, `robots.txt`, no caching                                                                                 |
| Private notes                                | A private collection is readable by its owner only, whatever the other person's role                                       |

IP addresses are never stored. They become a keyed hash used only to count attempts.

## Choices worth knowing

- **Jobs live in PostgreSQL.** Workers claim them with `FOR UPDATE SKIP LOCKED`, so you can run several.
- **Contract totals are calculated when a dataset loads**, into `contract_stats`. Pages read those instead of adding up 248,000 rows.
- **An edit to a published record is a proposal.** Readers keep seeing the approved version until the change is approved.
- **Colors, fonts and map shapes are in the repository.** The site calls no outside service from the reader's browser.
