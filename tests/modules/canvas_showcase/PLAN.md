# Plan: what to address after the showcase

Source: the gaps in [GAPS.md](GAPS.md). For each gap theme one engineer
proposed an approach from the code, and a second one checked the code claims,
the effort and the risks. All 39 proposals came back "sound with corrections";
none was rejected. The corrections are folded in below.

Nothing in this plan is built or tested yet. Efforts are estimates:

- **S**: under a day
- **M**: 1 to 3 days
- **L**: about a week
- **XL**: several weeks, or design work first

"Seen in" is the number of showcase verticals (of 5) that hit the gap.

## 1. Decisions needed first

These change what is stored or sent. They are cheap now and need an update
path once the feature is released.

| # | Decision | Recommendation |
|---|---|---|
| D1 | **Mapping storage.** Cases are one JSON string, so their outputs cannot be translated one by one | Store explicit case/output pairs with a stable row identity before release. Needs literal-only slots (2.4) first, or every pair repeats the candidate list |
| D2 | **Compose text storage.** Text runs are separate inputs, so a sentence is translated in fragments | Decide between one translatable pattern (`From {1} per night`) and run-by-run translation. The pattern is better for translators and costs about a week |
| D3 | **Suggestions response format.** Every slot repeats the full candidate list, and a candidate carries no type | Send each candidate once and reference it per slot. Add the candidate's shape, a `required` flag and, for list fields, the allowed keys. Do this before more transforms are added: each new one repeats the lists again |
| D4 | **One "If…" transform or several.** With the additions below a text prop offers nine transforms, five of them conditions | Decide between separate menu entries (Equals, Contains, Compare numbers, Compare date, If set) and one "If…" entry with a condition picker |
| D5 | **The chain is no longer a flat list.** AND/OR and two-part texts need a transform inside a branch | Accept one level of nesting in the editor. This amends ADR 0025, decision 6. The stored model already nests without limit |
| D6 | **Arithmetic.** "Save $70", "20% off" | Decide whether derived business values belong in transforms or in the content model. If in transforms: one "Calculate" transform with a closed list of operations, effort S |
| D7 | **Time-based transforms and the page cache.** A relative date or a "closing soon" rule changes for anonymous visitors only when the cached page expires | Decide between a documented limitation plus site cache settings, and making Canvas honor the max-age |

Smaller wording decisions are listed with their item.

## 2. Phase 1: small, frequent, no format change (about two weeks)

Each item stands alone. Ordered by how often the need came up.

| # | Item | Effort | Seen in | What it unlocks |
|---|---|---|---|---|
| 2.1 | **Offer a list field's key in condition slots**, next to its label ("Availability → Key") | S | 5 | Equals and Mapping rules that survive a label edit and work on translated pages. Without this, every status rule breaks in every other language |
| 2.2 | **"Compare numbers" transform**: value, operator (greater than, at least, less than, at most), comparison, then, else | S | 4 | Low stock when units < 5, "Guest favorite" when rating ≥ 4.8, free delivery when price ≥ 50, the lower of two prices. Removes the hand-kept status fields |
| 2.3 | **"If set" transform**: like "Is set", with then and else that mirror the prop | S | 2 | Text or a tone that depends on whether a field has a value: label "Sale price" or "Price" |
| 2.4 | **Literal-only input slots.** An adapter declares which inputs are settings (date format, separator, Mapping cases, position) | M | 3 | Those slots stop listing every text and number field. Prerequisite for D1 and for new transforms with settings |
| 2.5 | **Slot relevance filter**: drop revision user fields, picture dimensions, file size, and fields an anonymous visitor may not read (user status) | S | 3 | Candidate lists shrink by about a third (text slot: 28 to 18 on the product bundle). Also shrinks the payload |
| 2.6 | **Relative date detail**: optional granularity, and day counting for date-only values ("in 13 days" instead of "in 1 week") | S | 3 | Deadlines and release dates that match the absolute date beside them. Wording decision: "in 1 week 6 days" or "in 13 days" |
| 2.7 | **"Format number" transform**: thousands separator, decimals, prefix and suffix | S | 3 | `€68,000`, `4.0`. Decision: explicit separators first, or follow the page language |
| 2.8 | **"Singular or plural" transform**: count, singular text, plural text | S | 3 | "1 review", "128 reviews" without a nested Equals. Decision: two forms are enough for a first version |
| 2.9 | **More field candidates**: URLs in Contains; a referenced entity's creation date in date slots; decimal fields as text; e-mail fields | S each | 2 | "Apply by email" when the link starts with `mailto:`, "Hosting since 2019", `$14.50` in composed text |
| 2.10 | **Separator field in the Compose text editor** | S | 1 | "Department · Location · Arrangement" that skips an empty middle part. Align with D2 |
| 2.11 | **Fix the older "Day count" adapter**: it reads the clock directly, returns an unsigned number and carries no cache lifetime | S | — | Pre-existing bug, found while checking date handling |
| 2.12 | **Docs**: page cache and time-based transforms (D7); bylines need the "View user information" permission, and the live preview does not show that failure because it runs as the editor | S | 5 | — |

## 3. Phase 2: the chain model and conditions (three to four weeks)

Order matters here: the first item is a rule the others depend on.

| # | Item | Effort | Seen in | What it unlocks |
|---|---|---|---|---|
| 3.1 | **Chain link rule.** The stored value does not say which nested transform is "the previous step"; the editor guesses the first one | S, decide | — | Needed before 3.3 and 3.4, or a reopened transform shows something other than what was built |
| 3.2 | **The previous step can feed `then`, `else` or `default`**, not only the primary input | M | 4 | AND and OR: "if out of stock then (previous step) else false". A Mapping whose default is another rule. Editor only: the server needs no change |
| 3.3 | **A nested transform in a branch slot, one level deep** | L | 3 | Equals whose `else` is composed text. A tone that depends on a checkbox and on the article type. Risk: both branches are always evaluated, so a failing unused branch fails the prop |
| 3.4 | **Several transform pills in Compose text** | L | 4 | "Posted 3 days ago · Apply by December 21", "Sleeps 4 · 2 bedrooms · 1 bath", `€68,000 – €85,000`. This is what closes the headline examples; 2.7 and 2.8 alone give one formatted number per text |
| 3.5 | **`required` flag per candidate**, filtered by position in the chain | S to M | 5 | An optional field in an early step when a later step guarantees a value. Part of D3 |
| 3.6 | **"Compare date with now" transform**: is past, is future, within the next or last N days | M | 2 | "Closing soon", "Closed", "New". Carries the right cache lifetime. Needs a small panel special case so that "within 7 days" asks for the number. Decision: is a date-only deadline of today past? |
| 3.7 | **Yes/No choice when comparing a checkbox field.** Needs the candidate's type from D3 | M | 2 | No more typing `true` as text |
| 3.8 | **"Build URL" transform** for link props: a fixed prefix plus an encoded field value | M + security review | 2 | `https://example.com/cart/add?sku=` + SKU. The prefix rule must exclude `javascript:`; today's link validation accepts it |
| 3.9 | Type a middle step by the step that consumes it | L, optional | 2 | Fallback on a number inside text. Only if builders still hit this after 3.3 |

## 4. Phase 3: translation and payload (several weeks)

| # | Item | Effort | Depends on | Notes |
|---|---|---|---|---|
| 4.1 | **Translatable literals**: describe a transform in the config schema so that each literal (button label, note, Fallback default, then/else text) is its own translatable value | XL | 2.1 | The reviewer raised this from L to XL: a component version update currently rewrites a translation at prop level and would copy the whole transform into the override. That merge must become recursive. Comparison text and case keys stay untranslated, which is only safe after 2.1 |
| 4.2 | **Mapping pairs** | L | D1, 2.4 | Row identity must be stable: never renumber rows, or a translation attaches to the wrong case |
| 4.3 | **Compose text pattern** | L | D2 | — |
| 4.4 | **Pooled suggestions payload** | L | D3 | Should land before Phase 2 adds transforms and slots |

A multilingual site cannot use transforms for visitor-facing text until 2.1
and 4.1 are done. The five showcase templates carry about 25 literals each.

## 5. Not for transforms to solve

| Gap | Where it belongs |
|---|---|
| Decimal fields for number props (the usual type for money) | The shape matcher, upstream issue 3549936. A plain field link has the same gap. Effort L. Decision: is converting a decimal to a float acceptable for display |
| Component-level visibility ("show this component when…") | A Canvas feature of its own: a condition stored on the component instance. Transforms would supply the condition language |
| Reusable rules ("status → tone" configured once) | A content template feature (named template values). Copy and paste of a transform between props is a possible stopgap |
| Truncated or excerpted body text | The content model: a summary field with a Fallback. Access-dependent content (a paywall) is outside transforms |
| The transform panel's own labels in other languages | The editor has no string translation yet |
| The page cache ignoring a cache lifetime | Drupal core (issue 2352009), see D7 |

## 6. Suggested first steps

1. Answer D1 to D5: they decide whether anything stored or sent changes
   before release.
2. Build 2.1, 2.2 and 2.3. They are small, independent, and cover the gaps
   seen most often.
3. Build 2.4 and 2.5, then D3 (4.4): noise and payload before more transforms.
4. Start 4.1 in parallel if multilingual sites are a release requirement.
5. Then Phase 2 in order.
