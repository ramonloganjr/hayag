# Design system

Hayag should read like a well-edited reference work: calm, precise, and honest about what is not known. Color, weight and motion are spent on one thing, which is how strong the evidence is.

Everything lives in `src/styles/global.css` and `src/components`. There is no separate package to install.

## Color

Use the names below, never a raw color. Each has a light and a dark value, and the dark values were chosen by hand rather than inverted.

| Token                                                 | Use                                                               |
| ----------------------------------------------------- | ----------------------------------------------------------------- |
| `paper`, `wash`, `wash-2`                             | Page, quiet panels, hovered controls                              |
| `ink`, `ink-2`, `ink-3`                               | Main text, supporting text, notes                                 |
| `line`, `line-strong`                                 | Dividers, control borders                                         |
| `accent`, `accent-strong`, `accent-wash`, `on-accent` | Links, main buttons, selected items                               |
| `good`, `warn`, `bad` and their washes                | State only, always with an icon and words                         |
| `mark-quote`                                          | The highlight behind a quoted passage                             |
| `chart-1` to `chart-7`                                | Chart series, in this order. 7 is gray, for "Other" and "Unknown" |
| `map-0` to `map-5`                                    | Amounts on the map, from least to most                            |

**Red never marks a person.** It is for errors and for buttons that delete. An official with a pending case looks the same as any other official.

`tests/unit/tokens.test.ts` reads the real stylesheet and fails if any pair of text and background falls below WCAG AA contrast in either theme.

## Type

- **Archivo** for everything on the page. Headings are slightly narrower and heavier.
- **Literata** only for words quoted from a source, so a quotation is recognizable at a glance.
- Sizes run from `text-xs` to `text-4xl`. The larger ones scale with the screen.
- Running text stays under about 66 characters a line (`measure`).

## Layout

- `shell` sets the page width and side margins. Pages reflow at 36, 48, 64, 80 and 96 rem.
- Corners are 3 to 5 pixels. Shadows appear only on things that float, such as menus and dialogs.
- Separate things with space first, then a line. Do not put every item in a card.
- Touch targets are at least 44 pixels high for main controls, and never under 24.
- Wide tables turn into labeled lists on phones (`table-stack`, with `data-label` on each cell).

## Components

| Component                             | Use it for                                                       |
| ------------------------------------- | ---------------------------------------------------------------- |
| `Evidence`, `Mark`                    | How strong the evidence is. Always shown beside a finding        |
| `Verification`                        | Whether a person has checked the record                          |
| `Ladder`, `Stage`                     | How far a case has gone, from complaint to final judgment        |
| `CitizenshipCard`                     | A citizenship finding, its legal basis and what it does not show |
| `Timeline`                            | Events in order, each with its source                            |
| `Sources`, `RecordFoot`               | Citations, history, and the link to correct a record             |
| `Figure`                              | The frame around every chart and map                             |
| `Totals`                              | A row of figures, when the figures answer the page's question    |
| `SalnNotice`                          | The legal limits on using financial disclosures                  |
| `Notice`, `Empty`                     | Messages, and pages with nothing to show                         |
| `Field`, `Select`, `Filters`, `Pages` | Forms, filters and page numbers. All work without JavaScript     |

Buttons: `btn-primary` once per view, `btn` for the rest, `btn-quiet` inside lists, `btn-danger` for removing.

## Charts

1. Every chart sits in `Figure`, which requires what it measures, who is covered, the period, the source, the method, what is missing and its limits.
2. Every chart has a table with the same numbers, and a CSV download where the data allows it.
3. One axis per chart. Never two scales.
4. Color belongs to a category, not to its rank. Filtering must not recolor what remains.
5. Missing values are shown as missing. Never draw them as zero.
6. No chart may suggest that a large number is misconduct. State the comparison and its limits.

Charts load only when they come near the screen. Import the parts of ECharts you use, not the whole library.

## Motion

Motion explains something or it is left out. It is added with attributes, and the code is in `src/scripts/motion.ts`.

| Attribute                 | Effect                                              |
| ------------------------- | --------------------------------------------------- |
| `data-line`               | Opening lines settle one after another              |
| `data-ladder`             | Ink climbs to the stage a case has reached          |
| `data-timeline`           | The line fills as the reader scrolls through events |
| `data-count`, `data-bars` | Figures and bars settle once, when first seen       |
| `data-drift`              | A slight difference in scroll speed on wide screens |

- Every page is complete without motion. Nothing waits for an animation.
- When the reader's device asks for less motion, GSAP is not loaded at all.
- Prefer position, scale and opacity. Nothing may shift the layout.
- Do not animate a person's name, a charge or a verdict.
- Use `gsap.matchMedia()` so everything is cleaned up when the page is left.

## Words

Plain English, short sentences, sentence case. Use the wording in `src/domain/vocab.ts` for stages, evidence and findings, so the same thing always has the same name. See the [editorial guide](editorial-guide.md) for how to write about people.
