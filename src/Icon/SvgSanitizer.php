<?php

declare(strict_types=1);

namespace Drupal\canvas\Icon;

// cspell:ignore NOENT mport

/**
 * Validates uploaded SVG files before they are stored as icon assets.
 *
 * This is a trust boundary. The file is parsed here as XML, but core's `svg`
 * icon extractor re-serializes the root element's children verbatim, and that
 * markup is inlined into HTML pages without escaping (through an icon pack
 * template, `IconResolver`, and the editor's previews). The HTML parser does
 * not read it the way the XML parser does: some element names (`img`, `p`,
 * `meta`, `font` …) break out of the `<svg>` into real HTML elements, `<desc>`
 * and `<title>` contents are parsed as HTML, and comments and CDATA sections
 * are tokenized differently. So the file must only contain what is provably
 * inert in both parsers:
 * - only allow-listed SVG elements, in the SVG namespace and without a prefix;
 * - no CDATA sections, processing instructions, or comments that HTML closes
 *   early (`<!-->`, `<!--->`) in the content;
 * - text only inside `<desc>` and `<title>`;
 * - no script (event handlers, `javascript:` and `data:text/html` URLs);
 * - references (`href`, `src`, `url()`) only to local fragments;
 * - no DOCTYPE, which enables XML entity attacks.
 *
 * Rejection (rather than stripping) keeps the stored file byte-identical to
 * what was reviewed.
 *
 * @internal
 */
final class SvgSanitizer {

  private const string SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

  /**
   * Suggestion appended to rejections that an SVG optimizer resolves.
   */
  private const string EXPORT_HINT = 'Export the icon as plain SVG, for example by running it through SVGO.';

  /**
   * SVG element names (case-sensitive local names) allowed in an icon SVG.
   *
   * None of these is an HTML element that breaks out of SVG content when the
   * markup is parsed as HTML. Notably absent: `script`, `style`,
   * `foreignObject`, `font`, and `font-face`.
   */
  private const array ALLOWED_ELEMENTS = [
    'svg', 'g', 'defs', 'symbol', 'use', 'switch', 'view', 'a', 'image',
    'title', 'desc', 'metadata',
    'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
    'text', 'tspan', 'textPath',
    'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'pattern',
    'marker',
    'filter', 'feBlend', 'feColorMatrix', 'feComponentTransfer',
    'feComposite', 'feConvolveMatrix', 'feDiffuseLighting',
    'feDisplacementMap', 'feDistantLight', 'feDropShadow', 'feFlood',
    'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR', 'feGaussianBlur', 'feImage',
    'feMerge', 'feMergeNode', 'feMorphology', 'feOffset', 'fePointLight',
    'feSpecularLighting', 'feSpotLight', 'feTile', 'feTurbulence',
    'animate', 'animateTransform', 'animateMotion', 'set', 'mpath',
  ];

  /**
   * Elements whose contents an HTML parser parses as HTML, not SVG.
   *
   * @see https://html.spec.whatwg.org/multipage/parsing.html#html-integration-point
   */
  private const array HTML_INTEGRATION_POINTS = [
    'desc',
    'title',
  ];

  /**
   * Animation elements that may retarget attributes such as `href`.
   */
  private const array ANIMATION_ELEMENTS = [
    'animate',
    'set',
  ];

  /**
   * Attribute names whose values must be local fragment references.
   */
  private const array REFERENCE_ATTRIBUTES = [
    'href',
    'src',
  ];

  /**
   * Validates SVG file contents.
   *
   * @param string $svg_content
   *   The raw SVG file contents.
   *
   * @return list<string>
   *   Human-readable reasons why the SVG was rejected; safe when empty.
   */
  public static function validate(string $svg_content): array {
    $reasons = [];

    $document = new \DOMDocument();
    $previous_use_errors = \libxml_use_internal_errors(TRUE);
    try {
      // LIBXML_NONET forbids network access during parsing. Entities are not
      // substituted (LIBXML_NOENT is deliberately not passed), and external
      // entity loading is disabled by default since PHP 8.
      $loaded = $document->loadXML($svg_content, LIBXML_NONET);
    }
    finally {
      \libxml_clear_errors();
      \libxml_use_internal_errors($previous_use_errors);
    }
    if ($loaded === FALSE || $document->documentElement === NULL) {
      return ['The file is not well-formed XML.'];
    }

    $root = $document->documentElement;
    if ($root->localName !== 'svg' || $root->namespaceURI !== self::SVG_NAMESPACE) {
      $reasons[] = \sprintf('The root element must be <svg> with xmlns="%s".', self::SVG_NAMESPACE);
    }

    // Any DOCTYPE (including an internal DTD subset) enables entity tricks
    // such as XXE and billion laughs, and is never needed for icons.
    if ($document->doctype !== NULL) {
      $reasons[] = 'The file must not contain a DOCTYPE or internal DTD subset. ' . self::EXPORT_HINT;
    }

    $xpath = new \DOMXPath($document);

    // Processing instructions (e.g. `<?php`, `<?xml-stylesheet`) can execute
    // code or pull in external resources.
    $processing_instructions = $xpath->query('//processing-instruction()');
    if ($processing_instructions !== FALSE && $processing_instructions->length > 0) {
      $reasons[] = 'The file must not contain processing instructions.';
    }

    // Comments and CDATA sections inside the root element are serialized
    // verbatim into the page, where the HTML parser tokenizes them differently
    // than XML does: `<!-->` and `<!--->` are complete HTML comments, and
    // `<![CDATA[` in HTML content is a bogus comment ending at the first `>`.
    // Either can turn text the XML parser saw as inert into live markup. XML
    // already forbids `--` inside a comment, so a comment whose text does not
    // start with `>` or `->` ends in the same place for both parsers, such as
    // the license comments of Font Awesome icons. Comments outside the root
    // element are never rendered.
    $nodes = $xpath->query('/*//node()');
    foreach ($nodes === FALSE ? [] : $nodes as $node) {
      if ($node->nodeType === \XML_COMMENT_NODE && \preg_match('/^-?>/', (string) $node->nodeValue)) {
        $reasons[] = 'The file must not contain comments that start with ">" or "->": an HTML parser ends them early. ' . self::EXPORT_HINT;
      }
      elseif ($node->nodeType === \XML_CDATA_SECTION_NODE) {
        $reasons[] = 'The file must not contain CDATA sections. ' . self::EXPORT_HINT;
      }
    }

    $elements = $xpath->query('//*');
    foreach ($elements === FALSE ? [] : $elements as $element) {
      \assert($element instanceof \DOMElement);
      $tag = $element->localName ?? '';

      if ($element->namespaceURI !== self::SVG_NAMESPACE || $element->prefix !== '') {
        $reasons[] = \sprintf('The file must only contain elements in the SVG namespace ("%s") without a namespace prefix, but contains <%s>. %s', self::SVG_NAMESPACE, $element->tagName, self::EXPORT_HINT);
      }
      elseif ($tag === 'style') {
        // A dedicated message: unlike other disallowed elements, a stylesheet
        // looks harmless, so say why it is refused and what to do instead.
        $reasons[] = 'The file must not contain <style> elements: an inline SVG stylesheet is not scoped to the icon and would style the whole page. Move the styles into presentation attributes on the SVG elements.';
      }
      elseif (!\in_array($tag, self::ALLOWED_ELEMENTS, TRUE)) {
        $reasons[] = \sprintf('The file must not contain <%s> elements: only SVG shape, structure, paint, filter, and animation elements are allowed. %s', $tag, self::EXPORT_HINT);
      }

      // An HTML parser parses the contents of these elements as HTML, so an
      // SVG element name there could become an HTML element (`<image>` turns
      // into `<img>`, for example). Only text is allowed.
      if (\in_array($tag, self::HTML_INTEGRATION_POINTS, TRUE)) {
        foreach ($element->childNodes as $child) {
          if ($child instanceof \DOMElement) {
            $reasons[] = \sprintf('The <%s> element must only contain text: an HTML page parses elements inside it as HTML.', $tag);
            break;
          }
        }
      }

      // Animation elements are allowed, unless they retarget a reference
      // attribute, which would bypass the static `href` checks below.
      if (\in_array($tag, self::ANIMATION_ELEMENTS, TRUE)) {
        $attribute_name = $element->getAttribute('attributeName');
        if (\preg_match('/href/i', $attribute_name)) {
          $reasons[] = \sprintf('The file must not contain <%s> elements that target href attributes.', $tag);
        }
      }

      foreach (\iterator_to_array($element->attributes) as $attribute) {
        \assert($attribute instanceof \DOMAttr);
        $reasons = [...$reasons, ...self::validateAttribute($attribute)];
      }
    }

    return \array_values(\array_unique($reasons));
  }

  /**
   * Validates a single attribute.
   *
   * @return list<string>
   *   Rejection reasons for this attribute.
   */
  private static function validateAttribute(\DOMAttr $attribute): array {
    $reasons = [];
    $name = \strtolower($attribute->localName ?? '');
    $value = (string) $attribute->value;

    // Event handler attributes (onload, onclick, …) execute script.
    if (\str_starts_with($name, 'on')) {
      $reasons[] = \sprintf('The file must not contain event handler attributes such as "%s".', $name);
    }

    // Normalize the value before scanning for dangerous URLs: the XML parser
    // already decoded character references, so only whitespace and control
    // characters can still mask them.
    $normalized_value = \strtolower((string) \preg_replace('/[\x00-\x20]/', '', $value));
    if (\str_contains($normalized_value, 'javascript:')) {
      $reasons[] = 'The file must not contain "javascript:" URLs.';
    }
    if (\str_contains($normalized_value, 'data:text/html')) {
      $reasons[] = 'The file must not contain "data:text/html" URLs.';
    }

    // References (href, xlink:href, src) may only point at local fragments;
    // external references are forbidden. localName is `href` for both `href`
    // and `xlink:href`.
    if (\in_array($name, self::REFERENCE_ATTRIBUTES, TRUE)) {
      $trimmed_value = \trim($value);
      if ($trimmed_value !== '' && !\str_starts_with($trimmed_value, '#')) {
        $reasons[] = \sprintf('The "%s" attribute must reference a local fragment (starting with "#").', $name);
      }
    }

    // Besides the style attribute, any other attribute can carry a `url()`
    // function reference too — fill, stroke, filter, clip-path, mask,
    // animation `values` lists, and so on — which must stay a local fragment
    // just like in CSS. Presentation attributes are parsed with CSS syntax, so
    // CSS escapes and comments apply to them as well: every attribute value
    // goes through the same CSS checks.
    $location = $name === 'style' ? 'style attribute' : \sprintf('"%s" attribute', $name);
    $reasons = [...$reasons, ...self::validateCss($value, $location)];

    return $reasons;
  }

  /**
   * Validates CSS syntax from an attribute value.
   *
   * `<style>` elements are rejected outright, so only attributes — whose
   * declarations apply to their own element — reach this.
   *
   * @return list<string>
   *   Rejection reasons for this CSS.
   */
  private static function validateCss(string $css, string $location): array {
    $reasons = [];

    // Browsers decode CSS escape sequences (`\69 mport` → `import`) before
    // interpreting the stylesheet, so decode them here too — otherwise
    // escapes would smuggle `@import` or external `url()` past the checks
    // below. Hex escapes consume one optional trailing whitespace character;
    // any remaining escaped character stands for itself.
    $css = (string) \preg_replace_callback(
      '/\\\\([0-9a-fA-F]{1,6})\s?/',
      static function (array $matches): string {
        $decoded = \mb_chr((int) \hexdec($matches[1]));
        return $decoded === FALSE ? '' : $decoded;
      },
      $css,
    );
    $css = (string) \preg_replace('/\\\\(.)/s', '$1', $css);

    // CSS drops comments before tokenizing, so `url/**/(…)` is still a
    // `url()` function. Icons have no use for comments in attribute values,
    // so reject them rather than strip them before the checks below.
    if (\str_contains($css, '/*')) {
      $reasons[] = \sprintf('The %s must not contain CSS comments.', $location);
    }
    if (\preg_match('/@import/i', $css)) {
      $reasons[] = \sprintf('The %s must not contain "@import".', $location);
    }
    if (\preg_match('/expression\s*\(/i', $css)) {
      $reasons[] = \sprintf('The %s must not contain "expression(".', $location);
    }

    return [...$reasons, ...self::validateUrlFunctions($css, $location)];
  }

  /**
   * Validates that every `url(…)` in a value references a local fragment.
   *
   * `url()` appears in CSS and in SVG presentation attributes (fill, stroke,
   * filter, clip-path, mask) and animation value lists; anything but a local
   * fragment such as a gradient or filter reference would load an external
   * resource. CSS also accepts a `url(` left open at the end of a value, and
   * `image-set()` and `src()` load plain string URLs, so those are rejected.
   *
   * @return list<string>
   *   Rejection reasons for this value.
   */
  private static function validateUrlFunctions(string $value, string $location): array {
    $reasons = [];
    if (\preg_match('/(?:image-set|\bsrc)\s*\(/i', $value)) {
      $reasons[] = \sprintf('The %s must not use image-set() or src().', $location);
    }
    if (\preg_match_all('/url\s*\(([^)]*)(?:\)|$)/i', $value, $matches)) {
      foreach ($matches[1] as $url) {
        $url = \trim(\trim($url), '"\'');
        $url = \trim($url);
        if ($url === '' || !\str_starts_with($url, '#')) {
          $reasons[] = \sprintf('The %s must only use url() with local fragment references (starting with "#").', $location);
        }
      }
    }
    return $reasons;
  }

}
