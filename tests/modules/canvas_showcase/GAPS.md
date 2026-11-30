# Gaps found while building the showcase

Five realistic content templates were built with the transforms (events,
products, jobs, stories, stays: 33 pages, 147 transforms). This file records
what a site builder wanted to do and could not, or could only do with a
workaround. It is updated as the work continues.

How to read the "Seen in" column: one builder worked on each vertical,
independently. A gap seen in four of five verticals was hit four separate
times. "Checked" says whether I reproduced it myself or only have the
builder's concrete example.

## 1. Fixed in the pull request while building

| Gap | Example | Fix |
|---|---|---|
| "Is set", "Equals" and "Mapping" did not accept link, date or image fields | "Show the livestream notice when the livestream link is set" was not possible: only text, number and boolean fields were offered | These input slots now also offer URLs (link fields, image fields by URL) and dates |
| Numbers could not be used in composed text | `From $` + ticket price, `6 min read`, `Sleeps 4` | Plain text inputs accept numbers and offer integer and number fields |
| Composed text kept its literal text when its fields were empty | `Rated  out of 5 by  buyers`, `Updated `, `From $` for entities without the field. Every builder needed a second "Is set" transform on a `visible` prop to hide it | Literal text only decorates fields: when every field part is empty, the composed value is empty. A following Fallback step can supply a replacement |
| An empty optional image crashed the component | An event without an image, or an author without a picture: `[image.src] The property src is required` | An empty object-shaped value for an optional prop is omitted. Not specific to transforms: a plain field link had the same crash |
| "Mapping" and "Equals" disagreed on booleans | A checkbox matched the Mapping case `1` but not `true`, while Equals accepts `true` | Mapping matches `1` or `true`, and `0` or `false` |
| Relative dates on date-only fields counted to midnight UTC | An application deadline of today read "17 hours ago", tomorrow read "in 6 hours" | Date-only values are counted in days: "today", "tomorrow", "in 3 days" |

## 2. Open: transforms that do not exist yet

Ordered by how often the need came up.

| Need | Examples | Seen in | Workaround used |
|---|---|---|---|
| Compare numbers (greater, less, between) | Low stock when units < 5. "Guest favorite" when rating ≥ 4.8. "Long read" when reading time ≥ 8. Free delivery when price ≥ 50 | 4 of 5 | An extra list or checkbox field that an editor maintains by hand, which can contradict the number |
| Combine conditions (AND, OR) | Disable the button when out of stock AND no restock date. Hide the visa notice when the posting is closed. "Breaking" badge tone that depends on a checkbox and on the article type | 4 of 5 | None in general. One extra condition can be folded into a Contains `else` branch, for text props only |
| Format a number | `€68,000 – €85,000` (composed text gives `€68000`). Fixed decimals: the float 5.0 composes as `5` | 3 of 5 | A purpose-built component that formats the numbers itself |
| Singular and plural | "1 review" or "128 reviews", "1 night" or "3 nights" | 3 of 5 | One nested Equals per count. Only one count per composed text, because chains are linear |
| Compare dates, and compare with now | "Closing soon" when the deadline is within 7 days, "Closed" when it has passed. "New" for stories published in the last 24 hours. A breaking flag that expires | 2 of 5 | A status field maintained by hand. It can contradict the date: a posting stays "Open" with a deadline two weeks ago |
| Arithmetic | "Save $70", "20% off", the lower of two prices | 2 of 5 | None. Fallback(sale price, price) trusts that the sale price is lower |
| Compose a URL | `https://example.com/cart/add?sku=` + SKU, a section listing URL from the section name. Compose text is not offered for link props | 2 of 5 | A Mapping with one case per value, edited whenever a value is added |
| Truncate text | The first paragraph or N characters of the body before a subscribe prompt | 1 of 5 | None |

## 3. Open: limits of the chain model

| Limit | Example | Seen in |
|---|---|---|
| Chains are linear: only one input of a step can be another transform | "Posted 3 days ago · Apply by December 21" needs two date conversions in one composed text. "Sleeps 4 · 2 bedrooms · 1 bath" needs two plural steps | 4 of 5 |
| The previous step only feeds a step's primary input | A Mapping whose default is the result of another transform. Equals `then` or `else` that holds composed text | 3 of 5 |
| Every step of a chain is typed by the final prop | For an enum prop (a tone, an icon), the `then`, `else` and `default` slots accept only enum literals, and Fallback and Compose text are not offered. A two-condition chain works for text props but not for tones | 2 of 5 |
| "Is set" cannot start a chain that ends in text | Price label "Sale price" or "Price" depending on whether a sale price exists. "Is set" is only offered for boolean props | 2 of 5 |
| A rule cannot be reused | "Posting status → tone" is configured three times (badge, panel, pill), the subscriber flag six times. A new status means editing every prop | 2 of 5 |
| No component-level visibility | A transform can only hide a component whose author added a `visible` prop. Any other component cannot be shown conditionally | 2 of 5 |

## 4. Open: which fields are offered

| Gap | Example | Seen in | Checked |
|---|---|---|---|
| Decimal fields are not offered anywhere | Price as a decimal (the usual type for money) is offered neither for a number prop nor in any transform slot. Integer and float fields are. `$14.50` needed a float field | 2 of 5 | Builder example only. Not specific to transforms: a plain field link has the same gap |
| A list field is offered by its option label, not its key | Equals and Mapping compare with "Sold out", not `sold_out`. Editing or translating the label breaks the rule | 5 of 5 | Reproduced. Documented as a known limitation |
| Contains does not offer URLs or dates | Button label "Apply by email" when the apply link starts with `mailto:`. "Download the report (PDF)" when a link ends with `.pdf` | 2 of 5 | Builder example only |
| Fallback on a text prop does not offer number fields | "Only " + Fallback(units in stock, "a few") + " left" | 2 of 5 | Builder example only |
| Fields of a referenced entity stop early | The author's account creation date ("Hosting since 2019") and e-mail address are not offered. Name, picture and URL are | 2 of 5 | Builder example only |
| A required prop only accepts required fields | The author name for a required `name` prop needs a Fallback, although every node has an author | 5 of 5 | Reproduced. By design, and the Fallback is the documented answer |
| Author bylines need a permission | Anonymous visitors need "View user information", or the page answers 403. Not specific to transforms | 5 of 5 | Reproduced |

## 5. Open: editor experience

| Gap | Example | Seen in |
|---|---|---|
| Candidate lists are noisy | Every text slot lists "Revision user → User → Picture → Title". A number prop lists "Image → File size" next to "Salary from". The date format slot lists every text and number field | 3 of 5 |
| Nothing tells the author what a checkbox compares to | Equals on a boolean field needs the text `true` typed as the comparison | 2 of 5 |
| Relative dates cannot be tuned | 13 days reads "in 1 week": the phrase truncates to one unit. No granularity option | 3 of 5 |
| The Compose text separator cannot be set in the editor | "Department · Location · Arrangement" with an optional middle part needs the separator input to skip the empty part. Documented known limitation | 1 of 5 |
| Literal text in transforms is not translatable | A template carries about 25 such literals: button labels, notes, notice text, Mapping outputs. Documented known limitation, and the one that blocks multilingual sites | 3 of 5 |

## 6. What worked well

- Every transform of the five templates can be built in the editor. A script
  opened each of the 147 in the transform panel, waited for the live preview,
  applied it, and compared the stored value: no difference.
- Status-driven presentation is the strongest use: one list field drives the
  badge text and tone, the button label, variant and disabled state, the note
  under the button and the panel tone.
- Fallback makes optional content usable in required props and gives sensible
  defaults ("Online event", "Our own label").
- Date conversion with a custom format plus the relative format covers most
  date needs once date-only values count in days.
