# Contributing to Hayag

Thank you for helping. You do not need to write code. Finding a wrong date or a better source is just as useful.

## Before you post anything

Issues and pull requests are public the moment you send them, and copies can last forever. **Never include:**

- An accusation about a named person that no court or official body has made in public
- Home addresses, ID numbers, phone numbers, health details, or anything about someone's children
- Leaked, stolen or sealed documents
- Passwords, keys, or a copy of your `.env` file

If you find any of these already in the project, follow the [security policy](SECURITY.md) instead of opening an issue.

## Ways to help

| You want to                              | Do this                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Correct a published record               | Use "Correct or dispute a record" on the site, or open an issue with a link to a public document |
| Suggest a source                         | Open an issue. Say who publishes it, what it holds and what its terms allow                      |
| Report a bug                             | Open an issue with the steps, what you expected and what happened                                |
| Improve the wording or translate a guide | Send a pull request that changes `src/content` or `docs`                                         |
| Add or change a feature                  | Open an issue first, so nobody does work that does not fit                                       |

## Research

Hayag's credibility rests on these rules:

1. **Every statement needs a public source that anyone can open.**
2. **Say no more than the source says.** "Charged with graft" is not "corrupt".
3. **Say what the record does not show.** Every citizenship finding and every case needs this.
4. **Never infer foreign citizenship** from ancestry, birthplace, residence, property or family.
5. **A missing record is not evidence.**

Findings about people do not go into this repository, not even in a pull request. Enter them in the staff area, or in `data/research` on your own computer, where git ignores them. They stay private until reviewers sign them. The [editorial guide](docs/editorial-guide.md) has the full rules.

## Code

### Set up

Follow [Get started](README.md#get-started). For the tests, also create their database. **Tests erase it on every run.**

```bash
createdb hayag_test
```

### Make a change

1. Fork the repository and create a branch, such as `fix/contract-totals`.
2. Read [the architecture](docs/architecture.md). The vocabulary in `src/domain` is the best place to start.
3. Keep the change small, and match the code around it.
4. Add a test that fails without your change. **Use invented names, never real people.**
5. Run every check.

   ```bash
   npm run format && npm run check && npm test && npm run test:e2e
   ```

6. Send a pull request that says what changes for the reader, and why.

### What we look for

- **It works without JavaScript**, by keyboard, on a phone and in both themes.
- **It uses plain words.** Take labels from `src/domain/vocab.ts` so one thing has one name.
- **Missing data stays missing.** Never show it as zero.
- **Every chart has a table**, its source and its limits. See the [design system](docs/design-system.md).
- **The review rules hold.** We do not accept a change that lets a finding skip review.
- **New packages are rare.** Say why the existing ones are not enough.
- **Database changes are new migrations.** Run `npm run db:generate`, and never edit an old one.

### Commit messages

Start with the kind of change, then say what it does:

```text
fix: count contracts without a budget separately
```

We use `feat`, `fix`, `docs`, `test`, `refactor`, `build` and `chore`.

## How we treat each other

Be kind and assume good intent. Argue about evidence, not about people or parties. Hayag is nonpartisan, and so are its issues. We may remove comments that are abusive, that campaign for someone, or that accuse a person without a source.

## License of your contribution

By contributing, you agree that your code is shared under the [MIT License](LICENSE) and your written content under [CC BY 4.0](LICENSE-CC-BY-4.0).
