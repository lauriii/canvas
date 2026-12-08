# @drupal-canvas/eslint-config

## 0.10.3

### Patch Changes

- 5bdb935: Update `eslint-plugin-yml` to `^3.0.0`.

## 0.10.2

### Patch Changes

- 6573ef1: Report a missing component default export at the first line of code
  with typescript-eslint 8.72 and later, as with earlier versions and the
  default parser.

## 0.10.1

### Patch Changes

- 614dfb4: Update runtime dependencies to compatible versions.

## 0.10.0

### Minor Changes

- 78e3ff2: Focus the required config on portable Code Component authoring rules
  and project conventions.
  - Validate that required props are defined and provide default examples.
  - Remove the content entity reference and image URL rules now covered by
    Canvas metadata and target-site validation.

## 0.9.0

### Minor Changes

- a51630b: Skip the `component-exports` and `component-imports` rules when the
  Canvas Headless SDK is detected in the project's `package.json`. Both rules
  encode constraints that only apply when Drupal renders the component, but a
  headless app renders its own components and owns its module graph.

## 0.8.0

### Minor Changes

- 761cfbb: Set minimum Node.js requirement: >=22.19.0 <23 || >=24.5.0.
