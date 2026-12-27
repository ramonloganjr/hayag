# API

Free, public and read-only. No key is needed. The full reference is at `/developers` on the site, and the OpenAPI 3.1 file is at `/api/v1/openapi.json`. Both are made from the same definitions the server checks requests against, so they cannot drift apart.

```bash
curl "http://localhost:4321/api/v1/officials?office=senator&per=5"
```

| Address                                                         | Gives                                                           |
| --------------------------------------------------------------- | --------------------------------------------------------------- |
| `/api/v1/search`                                                | Officials, cases, documents, contractors and contracts together |
| `/api/v1/summary`                                               | Live counts                                                     |
| `/api/v1/officials`, `/officials/{slug}`                        | People and their terms, with any published records              |
| `/api/v1/citizenship`                                           | Citizenship records and their sources                           |
| `/api/v1/disclosures`                                           | Statements of assets, liabilities and net worth                 |
| `/api/v1/cases`, `/cases/{slug}`                                | Cases, events, parties and stages                               |
| `/api/v1/documents`, `/documents/{slug}`                        | Documents, versions and fingerprints                            |
| `/api/v1/contracts`, `/contracts/{no}`, `/contracts/stats`      | Public works contracts and totals                               |
| `/api/v1/contractors`, `/contractors/{key}`                     | Companies, their totals and partners                            |
| `/api/v1/relationships`, `/connections`                         | Documented links, and the links around one person or company    |
| `/api/v1/datasets`, `/datasets/{slug}`, `/datasets/{slug}/rows` | Datasets, versions, columns and rows                            |
| `/api/v1/sources`                                               | Where records come from, and which sites refuse us              |

## Good to know

- **Pages:** use `page` and `per`. Lists report the total.
- **CSV:** add `format=csv` to list addresses.
- **Limit:** 120 requests a minute for each address. After that you get status 429 and a `Retry-After` header.
- **Errors:** always JSON with a plain message. An unknown filter or value gets status 400, and the answer says which one.
- **Only published records.** Signing in does not change what the API returns. The number waiting for review is in `/summary`, and nothing else about them.
- **Read `verification` and `evidence` on every record.** `unverified_import` means nobody has compared it with an official record yet.
- **SALN data:** Section 8(D) of Republic Act No. 6713 limits how it may be used.

To add an endpoint, define its parameters in `src/server/api-catalog.ts` and create the file under `src/pages/api/v1`. The reference updates itself.
