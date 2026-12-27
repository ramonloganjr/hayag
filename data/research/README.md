# Research files

Findings about people go here while they wait for review. **Git ignores every file in this folder except this one.** Do not force them into a commit: this repository is public, and that would publish them without a review.

The folder is not backed up by git, so keep your own copy. Once loaded, the findings are also in the database and in its backups.

## Add findings

1. Create any of the files below. Each holds a JSON list. You need only the ones you use.
2. Check them with `npm run test:unit`.
3. Load them with `npm run ingest -- <step>`, in this order: `reference`, `documents`, `findings`.
4. Review them at `/admin/review`. Nothing is public until all sign-offs are given.

| File                 | Holds                                                                |
| -------------------- | -------------------------------------------------------------------- |
| `sources.json`       | Publishers that are not in `data/curated/sources.json`               |
| `documents.json`     | The news reports and documents your findings cite                    |
| `people.json`        | People who are not in the rosters, and other names for those who are |
| `organizations.json` | Companies and agencies                                               |
| `citizenship.json`   | Citizenship findings                                                 |
| `cases.json`         | Legal cases, their parties and events                                |
| `disclosures.json`   | Statements of assets, liabilities and net worth                      |
| `relationships.json` | Documented links between people, companies and cases                 |

Records point to each other by short name, such as `"person": "ana-example"`. Every finding must cite at least one document.

For complete examples with invented people, see [`tests/fixtures/research`](../../tests/fixtures/research). The exact rules for each field are in [`src/server/ingest/curated.ts`](../../src/server/ingest/curated.ts).

To keep the files somewhere else, set `RESEARCH_DIR` in `.env`.
