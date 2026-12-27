# Data sources

What we read, what refuses us, and what is missing. The live version of this list is on the public page `/sources`, and staff can update it at `/admin/sources`.

## Rules for reading

- The importer says who it is, reads one page at a time per site, and waits when a site asks it to.
- **It never works around a block.** When a site refuses automated readers, we record that, and a person gets the document in a browser.
- We store copies only of material we may lawfully copy: laws, court decisions and openly licensed data. For news we keep the link, the dates and a fingerprint.
- We do not collect ID numbers, home addresses, private contact details or leaked material.

## What loads on setup

| What                                                          | From                                                                                                      | Amount                                        |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Public works contracts                                        | BetterGov.ph copy of the DPWH transparency portal, on Hugging Face                                        | 248,220 contracts                             |
| Sitting officials                                             | Wikipedia lists that cite official pages, with Wikidata IDs                                               | 614 people                                    |
| Court decisions, laws, one issuance and the 1987 Constitution | The Lawphil Project                                                                                       | 42 documents, full text                       |
| Findings on citizenship, disclosures, cases and relationships | Our own research files in `data/research`, each citing its sources. They are not in the public repository | 63, all waiting for review                    |
| News reports those findings cite                              | Eight news outlets                                                                                        | 20 links, private until a finding is approved |

## Sites that refuse automated readers

Checked on December 27, 2026. Each answered with status 403, a script check or a block notice instead of the page.

| Site                                                                                                   | What we do instead                                              |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Supreme Court, Supreme Court E-Library                                                                 | Read decisions from Lawphil and cite the official docket number |
| Sandiganbayan                                                                                          | Rely on news reports until staff upload the orders              |
| Senate, House of Representatives                                                                       | Use Wikipedia rosters, marked as not yet checked                |
| COMELEC                                                                                                | Link to certificates of candidacy. Staff upload what they need  |
| Commission on Audit                                                                                    | Staff download and upload audit reports                         |
| DPWH transparency portal                                                                               | Use the BetterGov.ph copy                                       |
| Securities and Exchange Commission                                                                     | Filings are sold one at a time and are not open data            |
| Department of Justice, Official Gazette, Philippine Statistics Authority, International Criminal Court | Staff upload documents by hand                                  |

The Department of the Interior and Local Government site did not answer.

## What is missing

| Gap                                                                                         | Reason                                                                                                     |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1,603 of 1,642 mayors, and all 42,010 barangay chairpersons                                 | No complete public list that software may read                                                             |
| Vice mayors, councilors, provincial board members, the Ombudsman and Supreme Court justices | No list loaded yet. The same import below accepts them                                                     |
| One senator's seat                                                                          | The roster lists 23 of 24                                                                                  |
| Payments on contracts                                                                       | The dataset has a payment column, but every value is zero. We say so and never treat a budget as a payment |
| Budgets of 7,065 contracts                                                                  | Blank in the dataset. They are counted and shown as unknown                                                |
| Original SALN forms                                                                         | Released on request, one person at a time. Our figures come from a news compilation                        |
| Most citizenship documents                                                                  | Oaths and renunciations are filed with agencies that do not publish them                                   |

**A gap is never evidence of wrongdoing.** The site repeats this wherever something is missing.

## Adding mayors and barangay officials

You can load any list you obtain from COMELEC, the DILG or a local government.

1. At `/admin/datasets`, choose "Add a dataset". Name the publisher, what the list covers and what it lacks.
2. Upload the file. CSV, Excel, JSON and XML all work.
3. Choose "Add officials from it" and match the columns. "DELA CRUZ, JUAN JR." becomes "Juan Dela Cruz Jr."
4. Look at the preview. A row is held back, with the reason, if its name, town or province is missing, if two people are named for one seat, or if someone else is already on file.
5. A research administrator adds the list. Entries are marked "Imported, not yet checked" and cite the list and the row.

Loading the same list again does no harm. A test list of 42,010 invented names loaded in 14 seconds.

## Adding other data

- **A document:** `/admin/documents`. Give its address, or upload the file. PDFs are read, and scanned pages go through OCR in English.
- **A dataset:** `/admin/datasets`, as CSV, TSV, Excel, JSON, JSON Lines, XML or Parquet, or from an address that returns one of these. Each column is described, problems are listed, and every version is kept. Staff see it first. It becomes public only after an editor confirms it holds no private data.
- **A new automatic source:** write a small module like `src/server/ingest/contracts.ts` that turns rows into records, and list a job for it in `ingest/jobs.ts`. If it says anything sensitive about a person, it must call `submitForReview`.
