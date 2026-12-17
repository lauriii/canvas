<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Unit\Icon;

// cspell:ignore Njcmlwd mport xpression

use Drupal\canvas\Icon\SvgSanitizer;
use Drupal\Tests\UnitTestCase;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;

/**
 * Tests the SVG upload trust boundary.
 */
#[CoversClass(SvgSanitizer::class)]
#[Group('canvas')]
final class SvgSanitizerTest extends UnitTestCase {

  #[DataProvider('providerBenignSvg')]
  public function testBenignSvgPasses(string $svg): void {
    self::assertSame([], SvgSanitizer::validate($svg));
  }

  public static function providerBenignSvg(): array {
    $star = \file_get_contents(__DIR__ . '/../../../modules/canvas_test_icons/icons/star.svg');
    self::assertIsString($star);
    return [
      'real icon from the test icon pack' => [$star],
      'local fragment references are allowed' => [
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 24 24"><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><use xlink:href="#g"/></svg>',
      ],
      'animation of non-reference attributes is allowed' => [
        '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"><animate attributeName="opacity" values="0;1" dur="1s"/></circle></svg>',
      ],
      // Never rendered: core's `svg` extractor only serializes the root
      // element's children.
      'comment and XML declaration before the root element' => [
        '<?xml version="1.0" encoding="UTF-8"?><!-- @license ISC --><svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h24"/></svg>',
      ],
      'text in title and desc' => [
        '<svg xmlns="http://www.w3.org/2000/svg"><title>Star &lt;b&gt;</title><desc>A five-pointed star.</desc><path d="M0 0h24"/></svg>',
      ],
      // XML forbids `--` inside a comment, so a comment whose text does not
      // start with `>` or `->` ends at the same place in both parsers.
      'license comment inside the root element' => [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 576 512"><!--! Font Awesome Free 6.5.1 by @fontawesome - https://fontawesome.com License - https://fontawesome.com/license/free Copyright 2024 Fonticons, Inc. --><path d="M0 0h24"/></svg>',
      ],
      'filter primitives and gradients' => [
        '<svg xmlns="http://www.w3.org/2000/svg"><defs><filter id="f"><feGaussianBlur stdDeviation="1"/><feOffset dx="1"/></filter><radialGradient id="r"><stop offset="0"/></radialGradient></defs><g filter="url(#f)"><circle r="4" fill="url(#r)"/></g></svg>',
      ],
    ];
  }

  #[DataProvider('providerMaliciousSvg')]
  public function testMaliciousSvgIsRejected(string $svg): void {
    self::assertNotSame([], SvgSanitizer::validate($svg));
  }

  public static function providerMaliciousSvg(): array {
    return [
      'not well-formed XML' => ['<svg><'],
      'root element is not svg' => ['<html xmlns="http://www.w3.org/1999/xhtml"></html>'],
      'root svg element without the SVG namespace' => ['<svg><path d="M0 0h24"/></svg>'],
      'script element' => ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
      'script element with mixed case' => ['<svg xmlns="http://www.w3.org/2000/svg"><ScRiPt>alert(1)</ScRiPt></svg>'],
      'foreignObject element' => ['<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>x</div></foreignObject></svg>'],
      'iframe element' => ['<svg xmlns="http://www.w3.org/2000/svg"><iframe src="#x"/></svg>'],
      'embed element' => ['<svg xmlns="http://www.w3.org/2000/svg"><embed src="#x"/></svg>'],
      'object element' => ['<svg xmlns="http://www.w3.org/2000/svg"><object data="x"/></svg>'],
      'onload attribute' => ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'],
      'onclick attribute on nested element' => ['<svg xmlns="http://www.w3.org/2000/svg"><rect onclick="alert(1)"/></svg>'],
      'DOCTYPE with external entity (XXE)' => ['<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg"><text>&xxe;</text></svg>'],
      'plain DOCTYPE' => ['<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg"/>'],
      'processing instruction' => ['<svg xmlns="http://www.w3.org/2000/svg"><?php echo 1; ?></svg>'],
      'xml-stylesheet processing instruction' => ['<?xml-stylesheet href="http://evil.example/x.css"?><svg xmlns="http://www.w3.org/2000/svg"/>'],
      'javascript: href' => ['<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><text>x</text></a></svg>'],
      'javascript: href with embedded whitespace' => ['<svg xmlns="http://www.w3.org/2000/svg"><a href="java script:alert(1)"><text>x</text></a></svg>'],
      'data:text/html href' => ['<svg xmlns="http://www.w3.org/2000/svg"><a href="data:text/html;base64,PHNjcmlwdD4="><text>x</text></a></svg>'],
      'external image href' => ['<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>'],
      'external xlink:href' => ['<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="https://evil.example/sprite.svg#x"/></svg>'],
      'protocol-relative href' => ['<svg xmlns="http://www.w3.org/2000/svg"><image href="//evil.example/x.png"/></svg>'],
      'relative path href' => ['<svg xmlns="http://www.w3.org/2000/svg"><image href="../secret.svg"/></svg>'],
      'animate targeting href' => ['<svg xmlns="http://www.w3.org/2000/svg"><a href="#x"><animate attributeName="href" values="#y"/></a></svg>'],
      'set targeting xlink:href' => ['<svg xmlns="http://www.w3.org/2000/svg"><a href="#x"><set attributeName="xlink:href" to="#y"/></a></svg>'],
      'style element with external url()' => ['<svg xmlns="http://www.w3.org/2000/svg"><style>rect { fill: url(http://evil.example/f.svg#a); }</style><rect/></svg>'],
      'style element with @import' => ['<svg xmlns="http://www.w3.org/2000/svg"><style>@import "http://evil.example/x.css";</style></svg>'],
      'style attribute with external url()' => ['<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill: url(\'https://evil.example/f.svg#a\')"/></svg>'],
      'style attribute with expression()' => ['<svg xmlns="http://www.w3.org/2000/svg"><rect style="width: expression(alert(1))"/></svg>'],
      'style element with CSS-escaped @import' => ['<svg xmlns="http://www.w3.org/2000/svg"><style>@\69 mport "http://evil.example/x.css";</style></svg>'],
      'style element with CSS-escaped url()' => ['<svg xmlns="http://www.w3.org/2000/svg"><style>rect { fill: \75rl(http://evil.example/f.svg#a); }</style><rect/></svg>'],
      'style attribute with backslash-escaped expression()' => ['<svg xmlns="http://www.w3.org/2000/svg"><rect style="width: e\xpression(alert(1))"/></svg>'],
      'fill attribute with external url()' => ['<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(https://evil.example/f.svg#a)"/></svg>'],
      'filter attribute with external url()' => ['<svg xmlns="http://www.w3.org/2000/svg"><rect filter="url(//evil.example/f.svg#b)"/></svg>'],
      'clip-path attribute with external url()' => ['<svg xmlns="http://www.w3.org/2000/svg"><rect clip-path="url(../other.svg#c)"/></svg>'],
      'style attribute with comment-split url()' => ['<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url/**/(https://evil.example/f.svg#a)"/></svg>'],
      'fill attribute with comment-split url()' => ['<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url/**/(https://evil.example/f.svg#a)"/></svg>'],
      'fill attribute with CSS-escaped url()' => ['<svg xmlns="http://www.w3.org/2000/svg"><rect fill="\\75rl(https://evil.example/f.svg#a)"/></svg>'],
      // CSS accepts a `url(` that is still open at the end of the value.
      'style attribute with unclosed external url()' => ['<svg xmlns="http://www.w3.org/2000/svg" style="background-image:url(https://evil.example/u.png"><path d="M0"/></svg>'],
      'mask attribute with unclosed external url()' => ['<svg xmlns="http://www.w3.org/2000/svg"><path d="M0" mask="url(https://evil.example/m.svg#m"/></svg>'],
      'style attribute with image-set()' => ['<svg xmlns="http://www.w3.org/2000/svg" style="background-image:image-set(\'https://evil.example/i.png\' 1x)"><path d="M0"/></svg>'],
      'style attribute with -webkit-image-set()' => ['<svg xmlns="http://www.w3.org/2000/svg" style="background-image:-webkit-image-set(\'https://evil.example/i.png\' 1x)"><path d="M0"/></svg>'],
      'animation values with external url()' => ['<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(#g)"><animate attributeName="fill" values="url(#g);url(https://evil.example/f.svg#d)"/></rect></svg>'],
      // CSS in an inline SVG is not scoped to it, so a stylesheet inside an
      // icon reaches the whole page even when the CSS itself is otherwise
      // unremarkable.
      'style element hiding the host page' => ['<svg xmlns="http://www.w3.org/2000/svg"><style>body { display: none }</style><rect/></svg>'],
      'style element overlaying the host page' => ['<svg xmlns="http://www.w3.org/2000/svg"><style>.cls-1 { position: fixed; inset: 0; z-index: 9999 }</style><rect class="cls-1"/></svg>'],
      // The XML parser sees one comment, while the HTML parser ends the
      // comment at `<!-->` and creates a live `<img>`.
      'comment breakout' => ['<svg xmlns="http://www.w3.org/2000/svg"><g><!--><img src=x onerror=alert(1)>--></g></svg>'],
      'comment that HTML ends with --->' => ['<svg xmlns="http://www.w3.org/2000/svg"><g><!---><img src=x onerror=alert(1)>--></g></svg>'],
      // After the `<p/>` breakout tag, the HTML parser treats `<![CDATA[` as a
      // bogus comment that ends at the first `>`.
      'CDATA after a breakout element' => ['<svg xmlns="http://www.w3.org/2000/svg"><g><p/><![CDATA[><img src=x onerror=alert(1)>]]></g></svg>'],
      'CDATA in an XHTML element inside desc' => ['<svg xmlns="http://www.w3.org/2000/svg"><desc><div xmlns="http://www.w3.org/1999/xhtml"><![CDATA[><img src=x onerror=alert(1)>]]></div></desc></svg>'],
      'XHTML meta refresh inside desc' => ['<svg xmlns="http://www.w3.org/2000/svg"><desc><meta xmlns="http://www.w3.org/1999/xhtml" http-equiv="refresh" content="0;url=https://evil.example/"/></desc></svg>'],
      'SVG element inside desc' => ['<svg xmlns="http://www.w3.org/2000/svg"><desc><image width="1"/></desc></svg>'],
      'meta refresh breakout element' => ['<svg xmlns="http://www.w3.org/2000/svg"><meta http-equiv="refresh" content="0;url=https://evil.example/"/><path d="M0 0h24"/></svg>'],
      'img srcset breakout element' => ['<svg xmlns="http://www.w3.org/2000/svg"><img srcset="https://evil.example/t.png"/></svg>'],
      'form action breakout element' => ['<svg xmlns="http://www.w3.org/2000/svg"><p/><form action="https://evil.example/c" method="post"><input type="password" name="p"/></form></svg>'],
      'font color breakout element' => ['<svg xmlns="http://www.w3.org/2000/svg"><font color="red"><text>x</text></font></svg>'],
      'element outside the SVG namespace' => ['<svg xmlns="http://www.w3.org/2000/svg"><path xmlns="http://example.com/ns" d="M0 0h24"/></svg>'],
      'prefixed SVG element' => ['<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg"><s:path d="M0 0h24"/></svg>'],
      'font-face element' => ['<svg xmlns="http://www.w3.org/2000/svg"><font-face font-family="x"/></svg>'],
    ];
  }

  /**
   * Tests that a rejected stylesheet explains itself.
   */
  public function testStyleElementRejectionIsExplained(): void {
    $reasons = SvgSanitizer::validate('<svg xmlns="http://www.w3.org/2000/svg"><style>.cls-1 { fill: red }</style><rect class="cls-1"/></svg>');
    self::assertCount(1, $reasons);
    self::assertStringContainsString('not scoped to the icon', $reasons[0]);
    self::assertStringContainsString('presentation attributes', $reasons[0]);
  }

  /**
   * Tests that rejections an SVG optimizer fixes say how to fix them.
   */
  public function testNonSvgContentRejectionIsExplained(): void {
    $reasons = SvgSanitizer::validate('<!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg"><!--> x --><p/></svg>');
    self::assertCount(3, $reasons);
    self::assertStringContainsString('DOCTYPE', $reasons[0]);
    self::assertStringContainsString('comments', $reasons[1]);
    self::assertStringContainsString('<p>', $reasons[2]);
    foreach ($reasons as $reason) {
      self::assertStringContainsString('SVGO', $reason);
    }
  }

  /**
   * Tests that a `style` attribute stays allowed: it styles its own element.
   */
  public function testStyleAttributeIsAllowed(): void {
    self::assertSame([], SvgSanitizer::validate('<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill: red"/></svg>'));
  }

}
