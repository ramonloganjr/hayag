<div align="center">

<img src="public/favicon.svg" alt="" width="72" height="72">

# Hayag

**The public record on Philippine officials, with every source shown.**

[![Code: MIT](https://img.shields.io/badge/code-MIT-3d2f8f?style=flat-square)](LICENSE)
[![Content: CC BY 4.0](https://img.shields.io/badge/content-CC_BY_4.0-3d2f8f?style=flat-square&logo=creativecommons&logoColor=white)](LICENSE-CC-BY-4.0)
[![Node.js 24](https://img.shields.io/badge/Node.js-24-3d2f8f?style=flat-square&logo=nodedotjs&logoColor=white)](.nvmrc)
[![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-3d2f8f?style=flat-square&logo=postgresql&logoColor=white)](docs/architecture.md)
[![Contributions welcome](https://img.shields.io/badge/contributions-welcome-3d2f8f?style=flat-square)](CONTRIBUTING.md)

[Get started](#get-started) | [How it works](#how-it-works) | [Tech stack](#tech-stack) | [Documentation](#documentation) | [Contribute](CONTRIBUTING.md) | [Security](SECURITY.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.png">
  <img src="docs/images/home-light.png" alt="The Hayag home page: a search box beside the six stages a case can reach, from allegation to final outcome" width="880">
</picture>

</div>

## About

Hayag is an independent, nonpartisan platform that brings together public documents about Philippine officials. The name is Filipino for "open" or "plain to see".

Court decisions, statements of assets, contracts and case records already exist, but they are scattered across many sites and hard to compare. Hayag puts them side by side and links every statement to the document behind it.

Two rules shape the whole system:

1. **An allegation is never shown as an established fact.** Every case shows how far it has gone.
2. **Nothing sensitive about a person is published until people have checked it.** Software cannot approve a finding.

## What it does

| Module          | What you can do                                                                               |
| --------------- | --------------------------------------------------------------------------------------------- |
| **Officials**   | Look up who holds which office, where, and since when                                         |
| **Citizenship** | Read what courts ruled on dual citizenship and eligibility, and what each ruling does not say |
| **Finances**    | Compare statements of assets, liabilities and net worth                                       |
| **Contracts**   | Explore 248,220 public works contracts by region, year, type of work and contractor           |
| **Cases**       | Follow a case from complaint to final judgment                                                |
| **Documents**   | Search the full text of laws and decisions, with fingerprints that reveal changes             |
| **Connections** | See documented links between officials, companies and cases                                   |
| **Workspace**   | Collect sources, take notes, compare records and export citations                             |

Behind these are a staff area for research and review, a [public API](docs/api.md), and an import tool for datasets.

## How it works

### The parts

```mermaid
flowchart LR
  subgraph sources["Publishers"]
    direction TB
    laws["Laws and court decisions"]
    rosters["Rosters of officials"]
    contracts["Public works contracts"]
  end

  subgraph hayag["Hayag"]
    direction TB
    worker["Background worker<br>fetches, reads, checks"]
    db[("PostgreSQL<br>records, history,<br>search, job queue")]
    files[("File storage<br>untouched originals")]
    web["Astro server<br>pages, API, staff area"]
    worker --> db
    worker --> files
    db <--> web
    files <--> web
  end

  sources --> worker
  web --> readers["Readers"]
  web --> apps["Apps and researchers"]
  staff["Staff<br>add, review, upload"] <--> web
```

One application, one database, one folder of files and one worker. PostgreSQL also handles search and the job queue, so there is nothing else to run. [Architecture](docs/architecture.md) explains why.

### From a document to a public record

```mermaid
flowchart TD
  start["New record, with its source"] --> ask{"Is it a finding<br>about a person?"}
  ask -- "No: a law, ruling, roster or contract" --> imported["Published, marked<br>Imported, not yet checked"]
  ask -- "Yes" --> queue["Private review queue"]
  queue --> check["Source check"]
  queue --> legal["Legal review"]
  queue --> editor["Editorial approval"]
  check --> all{"All three signed?"}
  legal --> all
  editor --> all
  all -- "Yes" --> live["Published, with its history"]
  all -- "Returned or rejected" --> back["Stays private"]
  live -- "Someone disputes it" --> disputed["Marked as disputed"]
  disputed --> queue
```

Every change is kept. The database itself refuses edits to past versions and to the action log.

## Tech stack

### Application

|                                                                                                   | Technology                                     | What it does here                                                    |
| :-----------------------------------------------------------------------------------------------: | ---------------------------------------------- | -------------------------------------------------------------------- |
|            <img src="https://cdn.simpleicons.org/astro" width="24" height="24" alt="">            | [Astro 7](https://astro.build)                 | Pages, API and server. Most pages need no framework in the browser   |
|         <img src="https://cdn.simpleicons.org/typescript" width="24" height="24" alt="">          | [TypeScript 5](https://www.typescriptlang.org) | Strict types from the database to the page                           |
|     <img src="https://cdn.simpleicons.org/react/0891B2/61DAFB" width="24" height="24" alt="">     | [React 19](https://react.dev)                  | Three interactive parts: charts, the map and the connection explorer |
|         <img src="https://cdn.simpleicons.org/tailwindcss" width="24" height="24" alt="">         | [Tailwind CSS 4](https://tailwindcss.com)      | Styling, from our own [design tokens](docs/design-system.md)         |
|     <img src="https://cdn.simpleicons.org/gsap/0A9E35/0AE448" width="24" height="24" alt="">      | [GSAP 3](https://gsap.com)                     | Motion that explains, and only when the reader's device allows it    |
| <img src="https://cdn.simpleicons.org/apacheecharts/AA344D/E0708A" width="24" height="24" alt=""> | [Apache ECharts 6](https://echarts.apache.org) | Charts, each with a table of the same numbers                        |
|   <img src="https://cdn.simpleicons.org/maplibre/396CB2/6FA3E8" width="24" height="24" alt="">    | [MapLibre GL 6](https://maplibre.org)          | The map of regions                                                   |

### Data

|                                                                                                | Technology                                                                                     | What it does here                                                 |
| :--------------------------------------------------------------------------------------------: | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
|        <img src="https://cdn.simpleicons.org/nodedotjs" width="24" height="24" alt="">         | [Node.js 24](https://nodejs.org)                                                               | Runs the server, the worker and the scripts                       |
| <img src="https://cdn.simpleicons.org/postgresql/4169E1/7D9BF0" width="24" height="24" alt=""> | [PostgreSQL 16](https://www.postgresql.org)                                                    | Records, history, full-text search and the job queue              |
|  <img src="https://cdn.simpleicons.org/drizzle/5F8500/C5F74F" width="24" height="24" alt="">   | [Drizzle ORM](https://orm.drizzle.team)                                                        | Typed queries and migrations                                      |
|           <img src="https://cdn.simpleicons.org/zod" width="24" height="24" alt="">            | [Zod 4](https://zod.dev)                                                                       | Checks every form, file and API request                           |
|    <img src="https://cdn.simpleicons.org/openapiinitiative" width="24" height="24" alt="">     | [OpenAPI 3.1](https://www.openapis.org)                                                        | Describes the public API, from the same rules the server enforces |
|      <img src="https://cdn.simpleicons.org/apacheparquet" width="24" height="24" alt="">       | [Hyparquet](https://github.com/hyparam/hyparquet)                                              | Reads Apache Parquet files                                        |
|          <img src="docs/images/icons/spreadsheet.svg" width="24" height="24" alt="">           | [SheetJS](https://sheetjs.com)                                                                 | Reads Excel files                                                 |
|           <img src="docs/images/icons/scan-text.svg" width="24" height="24" alt="">            | [Tesseract.js](https://tesseract.projectnaptha.com) and [unpdf](https://github.com/unjs/unpdf) | Read PDFs and scanned pages                                       |

### Quality and hosting

|                                                                                              | Technology                                         | What it does here                                        |
| :------------------------------------------------------------------------------------------: | -------------------------------------------------- | -------------------------------------------------------- |
|  <img src="https://cdn.simpleicons.org/vitest/0B9B4A/00FF74" width="24" height="24" alt="">  | [Vitest 5](https://vitest.dev)                     | Unit and database tests                                  |
|          <img src="docs/images/icons/playwright.svg" width="24" height="24" alt="">          | [Playwright](https://playwright.dev)               | Tests in a real browser                                  |
|        <img src="docs/images/icons/accessibility.svg" width="24" height="24" alt="">         | [axe-core](https://github.com/dequelabs/axe-core)  | Accessibility checks on the public pages, in both themes |
| <img src="https://cdn.simpleicons.org/prettier/C98A00/F7B93E" width="24" height="24" alt=""> | [Prettier 3](https://prettier.io)                  | One code style                                           |
|  <img src="https://cdn.simpleicons.org/docker/1D63ED/6B9BFF" width="24" height="24" alt="">  | [Docker Compose](https://docs.docker.com/compose/) | Runs everything on one server                            |
|         <img src="https://cdn.simpleicons.org/caddy" width="24" height="24" alt="">          | [Caddy 2](https://caddyserver.com)                 | HTTPS and compression                                    |

## Get started

### What you need

- [Node.js](https://nodejs.org) 22.23.4 or newer. We test with 24.
- [PostgreSQL](https://www.postgresql.org/download/) 16, running on your computer.
- About 1 GB of free disk space.

### Set it up

1. Get the code and install the packages. Skip `nvm use` if you do not use [nvm](https://github.com/nvm-sh/nvm).

   ```bash
   git clone https://github.com/ramonloganjr/hayag.git
   cd hayag
   nvm use
   npm install
   ```

2. Create the database and your settings file.

   ```bash
   createdb hayag
   cp .env.example .env
   ```

3. Open `.env` and set `DEV_SEED_PASSWORD` to a password of 12 characters or more. The local staff accounts use it. If your PostgreSQL needs a user name and password, add them to `DATABASE_URL`.

4. Create the tables and load the public data. This took about 3.5 minutes on our machine.

   ```bash
   npm run setup
   ```

5. Start the site, then open <http://localhost:4321>.

   ```bash
   npm run dev
   ```

To see the staff area, sign in at `/signin` as `admin@hayag.test` with your `DEV_SEED_PASSWORD`.

> [!NOTE]
> Setup loads officials, laws, court decisions and contracts from their publishers. If one asks us to slow down, the script waits. If a step still fails, it tells you which one to run again.

### What is not in this repository

Findings about people that no reviewer has approved are **not** included, because publishing them here would skip the review. A fresh copy therefore starts with no cases, citizenship records or disclosures. [Add your own](data/research/README.md), or enter them in the staff area. The tests use invented people.

## Commands

| Command                                            | What it does                                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `npm run dev`                                      | Start the development server                                                                     |
| `npm run build`, then `npm start`                  | Build and run the production server                                                              |
| `npm run worker`                                   | Run background jobs: source checks, roster updates, privacy cleanup                              |
| `npm run ingest -- <step>`                         | Run one import: `reference`, `sources`, `rosters`, `documents`, `findings`, `contracts` or `all` |
| `npm run admin:create -- <email> "<name>" [role]`  | Create a staff account. It asks for the password                                                 |
| `npm run backup` and `npm run restore -- <folder>` | Save and restore the database and files                                                          |
| `npm run check`                                    | Check types                                                                                      |
| `npm test`                                         | Run unit and database tests. They use a separate database, `hayag_test`                          |
| `npm run test:e2e`                                 | Run browser tests                                                                                |
| `npm run format`                                   | Format the code                                                                                  |

To put Hayag on a server, follow the [deployment guide](docs/deployment.md). The container files have not been tried on a real server yet.

## Project layout

```text
data/curated      Sources, offices, laws and decisions to load
data/research     Findings waiting for review. Git ignores them
docs              Guides for developers, editors and operators
drizzle           Database migrations
scripts           Setup, import, worker, backup and restore
src/domain        The vocabulary: evidence, case stages, roles. Start here
src/server        Rules and writes: review, records, accounts, imports
src/pages         Public pages, the API and the staff area
src/components    Interface parts, and the three React islands
src/content       Guides and policies
tests             Unit, database and browser tests
```

## Documentation

| Read this                                  | To learn                                                  |
| ------------------------------------------ | --------------------------------------------------------- |
| [Architecture](docs/architecture.md)       | How the parts fit together, and why                       |
| [Deployment](docs/deployment.md)           | Putting it on a server, and every setting                 |
| [Operations](docs/operations.md)           | Backups, updates, scheduled jobs and problems             |
| [Editorial guide](docs/editorial-guide.md) | Reviewing, publishing, correcting and withdrawing records |
| [Data sources](docs/data-sources.md)       | What we read, what refuses us, and what is missing        |
| [API](docs/api.md)                         | The public data API                                       |
| [Design system](docs/design-system.md)     | Colors, type, components, charts and motion               |
| [Testing](docs/testing.md)                 | What is tested, and how to run it                         |

## Contributing

Corrections, code, translations and new sources are welcome. Read the [contribution guide](CONTRIBUTING.md) first, because some things must never go in a public issue. To report a security problem or exposed personal data, follow the [security policy](SECURITY.md).

## License

| Part                                                                                 | License                                                              |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Code                                                                                 | [MIT](LICENSE)                                                       |
| Written content: `docs`, `src/content`, `data/curated` and the guides in this folder | [CC BY 4.0](LICENSE-CC-BY-4.0)                                       |
| Fonts and map boundaries                                                             | Their own licenses, in [third-party notices](THIRD_PARTY_NOTICES.md) |

To reuse the written content, credit "Hayag", link to this repository and the license, and say what you changed.

Philippine laws and court decisions are government works without copyright. The contracts and rosters that setup downloads keep their publishers' terms. News reports belong to their publishers, so we only link to them.

---

Everyone is presumed innocent until a court rules otherwise. A complaint, investigation, warrant or charge is not a finding of guilt.
