# Testing

```bash
npm run check
```

```bash
npm test
```

```bash
npm run test:e2e
```

The first checks types. The second runs unit and integration tests. The third drives a real browser through a production build.

## What each part needs

| Tests               | Needs                 | Database                             |
| ------------------- | --------------------- | ------------------------------------ |
| `tests/unit`        | Nothing               | None                                 |
| `tests/integration` | PostgreSQL            | `hayag_test`, or `TEST_DATABASE_URL` |
| `tests/e2e`         | PostgreSQL and Chrome | The same test database               |

**The test database is emptied on every run.** The tests refuse to start unless its name ends in `_test`. Do not run the integration and browser tests at the same time, because they share it.

To use a separate browser instead of your own Chrome, run `npx playwright install chromium` and set `PW_CHANNEL=""`.

## What is covered

| Area                                                                                 | Where                                            |
| ------------------------------------------------------------------------------------ | ------------------------------------------------ |
| Reading files, dates, amounts and names                                              | `unit/datasets`, `unit/format`, `unit/officials` |
| Quotes must match their source word for word                                         | `unit/text`                                      |
| Every research file is complete and cites registered sources                         | `unit/research-files`                            |
| Color contrast in both themes                                                        | `unit/tokens`                                    |
| Who may do what                                                                      | `unit/roles`, `e2e/security`                     |
| Nothing sensitive is published without three checks                                  | `integration/publishing`, `e2e/staff`            |
| History and logs cannot be rewritten                                                 | `integration/integrity`                          |
| Dataset versions, comparisons and imports                                            | `integration/datasets`, `integration/officials`  |
| Corrections, retention and background jobs                                           | `integration/requests-and-jobs`                  |
| Sign-in, sessions and passwords                                                      | `integration/accounts`                           |
| Private collections stay private                                                     | `integration/workspace`, `e2e/workspace`         |
| Every public page in both themes, on several screen sizes, with accessibility checks | `e2e/pages`                                      |
| Every API address against its own documentation                                      | `e2e/api`                                        |
| Page weight and layout shift                                                         | `e2e/performance`                                |
| Unpublished records are not mentioned anywhere in public                             | `e2e/public`                                     |

Automated accessibility checks find only some problems. Also try new pages with a keyboard and a screen reader.

## Writing tests

- Test what a reader or a reviewer would notice, not how the code is arranged.
- **Use invented names.** Never write a test that says something untrue about a real person.
- If you add a rule that protects people, first check that the test fails without it.

## Measured results

Lighthouse 13.9.1 on December 27, 2026, against a local production build with the full data, on nine pages for phone and desktop: performance 96 to 100. Accessibility, best practices and SEO were 100 on every page. A real server on a real network will give different performance figures, so measure again after you deploy.
