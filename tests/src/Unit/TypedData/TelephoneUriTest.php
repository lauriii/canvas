<?php

declare(strict_types=1);

namespace Drupal\Tests\canvas\Unit\TypedData;

use Drupal\canvas\TypedData\TelephoneUri;
use Drupal\Core\Field\FieldItemInterface;
use Drupal\Core\TypedData\DataDefinitionInterface;
use Drupal\Core\TypedData\TypedDataInterface;
use Drupal\Tests\UnitTestCase;
use JsonSchema\Tool\Validator\UriValidator;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;

/**
 * @see \Drupal\Tests\canvas\Kernel\ShapeMatcher\EntityFieldPropSourceMatcherTest::testTelephone()
 */
#[CoversClass(TelephoneUri::class)]
#[Group('canvas')]
final class TelephoneUriTest extends UnitTestCase {

  #[DataProvider('providerValues')]
  public function testGetValue(string $telephone_number, ?string $expected): void {
    $value = $this->createMock(TypedDataInterface::class);
    $value->method('getValue')->willReturn($telephone_number);
    $item = $this->createMock(FieldItemInterface::class);
    $item->method('get')->with('value')->willReturn($value);

    $tel_uri = new TelephoneUri($this->createMock(DataDefinitionInterface::class), NULL, $item);
    self::assertSame($expected, $tel_uri->getValue());
    if ($expected !== NULL) {
      // The same validation as for a `type: string, format: uri` prop.
      self::assertTrue(UriValidator::isValid($expected));
      self::assertSame('tel', parse_url($expected, PHP_URL_SCHEME));
    }
  }

  public static function providerValues(): array {
    return [
      'international' => ['+1 (555) 010-0123', 'tel:+1(555)010-0123'],
      'spaces' => [' 0800 123 456 ', 'tel:0800123456'],
      'dots' => ['555.0123', 'tel:555.0123'],
      'label before the number' => ['Tel: +32 2 555 01 23', 'tel:+3225550123'],
      'non-breaking spaces' => ["+1\u{00A0}(555)\u{00A0}010-0123", 'tel:+1(555)010-0123'],
      'tabs' => ["555\t0123", 'tel:5550123'],
      'space after the plus sign' => ['+ 1 (555) 010-0123', 'tel:+1(555)010-0123'],
      // RFC 3966's `;ext=` is not allowed by the JSON Schema `format: uri`
      // validator, and appending the digits would dial a different number.
      'extension' => ['555-0123 ext. 4', 'tel:555-0123'],
      'two numbers' => ['555-0123 or 555-0124', 'tel:555-0123'],
      // parse_url() would consider up to 5 digits a port number.
      'short number' => ['112', 'tel:1-12'],
      'no digits' => ['Ask at the reception', NULL],
      'empty' => ['', NULL],
    ];
  }

}
