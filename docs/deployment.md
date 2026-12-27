# Deployment

The platform needs a server that can run Node.js and PostgreSQL 16, with a disk that lasts. It is not suited to hosts that erase the disk between requests, because original documents are kept as files.

A server with 2 GB of memory and 10 GB of disk is a sensible start. We have not load-tested it. After the first import the database takes about 325 MB and the files about 30 MB.

## Settings

Set these as environment variables, or in a `.env` file next to `package.json`. Variables already set win over the file.

| Name                | Needed                                  | Meaning                                                                                                                                                            |
| ------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`      | Yes                                     | PostgreSQL address                                                                                                                                                 |
| `SITE_URL`          | Yes, **when building and when running** | Public address, such as `https://hayag.example`. Forms are accepted only on this host                                                                              |
| `APP_SECRET`        | Yes, when running                       | 32 characters or more. Make one with `openssl rand -hex 32`. The server answers every request with an error without it                                             |
| `NODE_ENV`          | Yes                                     | Set to `production`                                                                                                                                                |
| `STORAGE_DIR`       | Yes                                     | Folder for original files. Use a disk that is backed up                                                                                                            |
| `TRUST_PROXY`       | Behind a proxy                          | `true` only if your proxy replaces `X-Forwarded-For`. Otherwise visitors could fake their address and avoid limits                                                 |
| `RESEARCH_DIR`      | No                                      | Folder with findings that wait for review. The default is `./data/research`. With containers, that folder is shared with the worker and is never part of the image |
| `FEATURED_CASE`     | No                                      | Short name of the case to show on the home page once reviewers have published it                                                                                   |
| `INGEST_USER_AGENT` | Recommended                             | How we name ourselves to the sites we read. Add a contact address                                                                                                  |
| `OPEN_SIGNUP`       | No                                      | `true` lets anyone open a contributor account, which can use the workspace only                                                                                    |
| `HOST`, `PORT`      | No                                      | Where the server listens. The default is `127.0.0.1:4321`                                                                                                          |
| `POSTGRES_PASSWORD` | Compose only                            | Letters and digits only, for example from `openssl rand -hex 24`                                                                                                   |
| `TEST_DATABASE_URL` | Tests only                              | A separate database. **Tests erase it**                                                                                                                            |
| `DEV_SEED_PASSWORD` | Development only                        | Password for the `@hayag.test` accounts. Leave it out in production                                                                                                |

If you change `SITE_URL`, build again.

## With containers

`compose.yaml` runs the database, the site, the worker and a [Caddy](https://caddyserver.com) proxy that gets an HTTPS certificate. Point your domain at the server and open ports 80 and 443 first.

> The container files have been checked for valid settings, and their build and start steps were run by hand outside a container. The images themselves have **not** been built yet, because Docker was not running on the development machine. Try them on a test server first.

1. Create `.env` with four settings: `SITE_URL`, `APP_SECRET`, `POSTGRES_PASSWORD` and `INGEST_USER_AGENT`.

2. Build and start. Migrations run by themselves.

   ```bash
   docker compose up -d --build
   ```

3. Load the public data.

   ```bash
   docker compose run --rm worker npm run ingest -- all
   ```

4. Create your account. Use your own email and name.

   ```bash
   docker compose run --rm worker npm run admin:create -- you@example.org "Your Name" super_admin
   ```

5. Open `https://your-host/admin` and start reviewing.

## Without containers

1. Install packages, build, and remove the build tools.

   ```bash
   npm ci && SITE_URL=https://hayag.example npm run build && npm prune --omit=dev
   ```

2. Prepare the database and load the data.

   ```bash
   npm run setup
   ```

3. Create your account with `npm run admin:create`, as above.

4. Keep two programs running with your service manager, such as systemd: `node dist/server/entry.mjs` for the site and `npm run worker` for background jobs.

5. Put a proxy in front that handles HTTPS and compression. It must pass the original `Host`, send `X-Forwarded-Proto: https`, and replace `X-Forwarded-For`. Allow request bodies up to 200 MB on `/admin/`, or dataset uploads will fail.

## Checks after deploying

- `https://your-host/healthz` answers `ok`. It answers 503 if the database is down.
- You can sign in. If the form is refused with status 403, `SITE_URL` was wrong when the site was built.
- `/admin/jobs` shows the scheduled work.
- `/robots.txt` and `/sitemap.xml` show your own address.

## Running more than one server

Several site servers and workers can share one database. They must also share `STORAGE_DIR`, for example on a network disk.
