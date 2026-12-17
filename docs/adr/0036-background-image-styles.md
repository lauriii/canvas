# 36. Background images are styles, rendered as responsive images

Date: 2026-12-03

## Status

Proposed.

## Context

Editors need a section, card, or box to show a photo or texture behind its content, as an alternative to, or on top of, a background color. Sites with a brand want that image to work with the brand's surfaces, so text over it stays readable.

Two places could hold the choice:

- **An image prop** on each component. Media references, dependencies, and responsive images already work for props, but every component implements it, the image sits in the Content tab while the color sits in the Style tab, and props have no per-breakpoint values or style limits.
- **A style.** Any component that accepts the style gets the image, with per-breakpoint values (ADR 0034), limits, parts (ADR 0033), and the Style tab, next to the background color.

A style that renders as a CSS background loses responsive images: `image-set()` selects by pixel density and file type, never by the element's rendered width, so there is no equivalent of `srcset` and `sizes`. Browsers also discover CSS backgrounds late, which delays a hero image.

## Decision

1. **The choice is a style; the rendering is an image element.** A background image style holds which image, per breakpoint. A component renders it as a responsive `<img>`, or a `<picture>` when breakpoints differ. A CSS background renders it only for components that do not.
2. **A style value can reference media**: `canvas-media:<uuid>`, a media entity of an allowed type. Like `canvas-color:<uuid>` (ADR 0032), it cannot collide with an option ID, it is allowed per breakpoint, and it is rendered only from what it resolves to, never from the stored string. Neither values nor custom values ever accept a URL.
3. **A style declares media in its Canvas extension**, where `tokens` and `custom` are declared:

   ```yaml
   background_image:
     label: Background image
     category: Background
     media:
       types: [image]
       collection: brand_backgrounds
       value: '[&:not(:has(>[data-canvas-style-bg]))]:bg-(image:--style-bg) bg-cover bg-(position:--style-bg-focus,50%_50%)'
       property: --style-bg
   ```

   `types` lists the allowed media types. `collection`, optional, limits the choice to a curated set of media, so a branded library can offer only brand images. `value` is added when an image is set. Canvas sets `property` (a CSS fallback, see 6) and `{property}-focus` (the focal point).
4. **Canvas resolves a reference to the image data image props get**: a source with a `{width}` URI template for `srcset` from the parametrized width image style, the intrinsic width and height, and the focal point when the media has one. The server resolves it for rendering. The editor and headless clients receive it with the component, so the PHP resolver and the `drupal-canvas` resolver produce the same output, checked by the shared fixtures.
5. **Components render the image as a layer.**
   - Code components render `<StyleBackground />` from `drupal-canvas`, optionally with `sizes` (default `100vw`) and `priority`. It reads the resolved image through the `useStyleMedia()` hook, which, like `useStyleOptions()`, cannot leak into the DOM through a props spread.
   - SDCs render the same markup with the `canvas_style_background()` Twig function.
   - The layer is marked `data-canvas-style-bg` and renders: a `<picture>` with one `<source>` per breakpoint that has its own image, using the breakpoints' media queries; a `srcset` of widths with the component's `sizes`; empty `alt`, because a background is decorative; `object-fit: cover` and the focal point as `object-position`; lazy loading, except for the first top-level component of a page, which loads eagerly with `fetchpriority="high"` unless `priority` says otherwise; and a scrim, when the styles set `--canvas-scrim` (its color) and `--canvas-scrim-strength`.
   - An image that carries meaning is content: an image component or an image prop with alt text, not a background style.
6. **Components without a layer get a CSS background.** Canvas sets the style's `property` to an `image-set()` of the image at a width for each breakpoint (768, 1280, and 1920 pixels, at 1x and 2x, as AVIF with a JPEG fallback), through the per-breakpoint custom properties of ADR 0034. The style's class applies it only when the element has no `data-canvas-style-bg` child. Browsers fetch background images only for rules that match, so a component that renders the layer never downloads the image twice.
7. **Overlays and readable text are styles too.** An overlay style sets `--canvas-scrim-strength`. A style library sets `--canvas-scrim` with its surfaces, so the scrim takes the surface's color. A style library can require a surface whenever an image is set, so the text color always matches the scrim. When an editor picks an image, the editor samples its brightness under the content and suggests the weakest overlay that keeps the surface's text at WCAG AA contrast.
8. **Media references are dependencies.** A component tree's styles report the media they reference as content dependencies, and the brand kit colors they reference as config dependencies, as inputs do. A deleted or inaccessible media item makes the value unavailable: it does not render, data health reports it, and the Style tab offers a fix. Styles are shared by every translation (ADR 0027), so a background image is the same in every language.
9. **The editor picks media in the Style tab** with the media library widget image props use, filtered by the style's `types` and `collection`. Hovering a choice previews it, rendering the component again with the candidate, as other styles preview.
10. **Page files store references.** A CLI page file stores `canvas-media:<uuid>`. An author can write an image URL instead; `canvas reconcile-media` imports it as media and replaces it with the reference, as it does for image props.

## Consequences

- One image choice works on every component that accepts the style; a component opts into full responsive images by rendering the layer.
- Components that render the layer keep `srcset`, `sizes`, art direction per breakpoint, modern formats, priority hints, and focal points. Others get a density-aware CSS background sized per breakpoint.
- `drupal-canvas` gains a runtime API (`useStyleMedia()`, `<StyleBackground />`) that has to work in every front end mode Canvas supports, and a Twig function for SDCs.
- Islands and headless elements carry resolved media data, so the selection travels with the information needed to render it.
- A style's stored value can now reference content, so styles join dependency tracking and data health for content, not only config.
- Video backgrounds are not covered: they need a different element, controls, and accessibility rules.

## Open questions

- Should a background image combine with brand kit colors as gradients, in the same style or a separate one?
- Should the editor estimate `sizes` from the preview's measured width, for components that do not pass it?
- Should the preload hint move to the document head, for backgrounds rendered by the CSS fallback?

## References

- ADR 0027: core Style API in Canvas
- ADR 0032: design tokens
- ADR 0033: named parts
- ADR 0034: values per breakpoint
- ADR 0035: style roles and custom style controls
