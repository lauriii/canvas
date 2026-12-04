## Scope and structure

- ALWAYS split an ADR when its decisions are about different parts of the system, such as what is stored, what happens on save, and what the editor offers, or when part of it is expected to be superseded earlier than the rest.
- ALWAYS number the decisions as subsections of "Decision", and refer to them as "decision 2", also from other ADRs.
- ALWAYS list the rejected alternatives, each with its reason.
- ALWAYS number the consequences in order of importance, and mark each as in ADR 12: positive (`+`), negative (`-`) or status quo (`≃`), and technical (`T`), operational (`O`) or business (`B`).
- NEVER put a decision in "Consequences": each consequence follows from a decision of the same ADR, and says which.
- ALWAYS mark a decision that is expected to be revisited, and say when and why.

## Wording

- NEVER refer to the current state of implementation.
- NEVER describe the steps that the code takes, and NEVER cite class or method names, except Drupal core APIs: state what is decided and why. Names of stored data, such as a field or a config key, are allowed.
- NEVER refer to concrete issues, pull requests or commit.
- ALWAYS record decisions in full, without referring to other documents, except to other ADRs.
- ALWAYS define each term once, in the ADR that introduces it, and use only that term: one word for a state, another word for the action that changes it.
- ALWAYS use a table when a decision has three or more cases along two or more dimensions, and an example when a rule is hard to picture. Use Mermaid for a diagram.

## Process

- ALWAYS record a correction that changes no decision under "Amendments", with its date.
- ALWAYS run `npm run lint` after changing an ADR: the spell check also checks diagram identifiers and example text.
- ALWAYS have a new or changed ADR read twice before it is final: once by a reader who does not have the code, who must be able to restate each decision, and once against the code, to check that each statement is true.
- NEVER reword an ADR to match a defect: when the code and an ADR disagree, decide which of the two is right.
