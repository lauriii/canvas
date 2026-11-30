<?php

/**
 * @file
 * Showcase vertical: products.
 *
 * The components know nothing about a shop. Transforms bridge the product
 * data (prices, availability, stock, SKU conventions, dates) to presentational
 * props: badge text and tones, the buy button, notices and delivery facts.
 */

declare(strict_types=1);

$availability = F('Availability');

// The catalog has no "digital" checkbox: downloads are the items whose SKU
// starts with "DL-". Contains turns that convention into whatever a prop needs.
// Without an "else" a physical product gets no value at all.
$digital = fn (array $then, ?array $else = NULL): array => A('contains', array_filter(['text' => F('SKU'), 'needle' => L('DL-'), 'position' => L('starts_with'), 'then' => $then, 'else' => $else]));

// Two conditions, one linear chain: step 1 yields "Digital" for a download and
// the availability for everything else; a Mapping step then picks the wording.
$state = $digital(L('Digital'), $availability);

return [
  'bundle' => 'product',
  'label' => 'Product',
  'date_formats' => [
    'product_day' => ['Product day', 'l, F j'],
  ],
  'fields' => [
    'field_product_category' => ['type' => 'list_string', 'label' => 'Category', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['audio' => 'Audio', 'photography' => 'Photography', 'home' => 'Home', 'kitchen' => 'Kitchen and pantry', 'books' => 'Books']]],
    'field_product_brand' => ['type' => 'string', 'label' => 'Brand'],
    'field_product_sku' => ['type' => 'string', 'label' => 'SKU', 'required' => TRUE],
    'field_product_price' => ['type' => 'integer', 'label' => 'Price', 'required' => TRUE],
    'field_product_sale_price' => ['type' => 'integer', 'label' => 'Sale price'],
    'field_product_promo' => ['type' => 'string', 'label' => 'Promo label'],
    'field_product_availability' => ['type' => 'list_string', 'label' => 'Availability', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['in_stock' => 'In stock', 'low_stock' => 'Low stock', 'out_of_stock' => 'Out of stock', 'preorder' => 'Pre-order']]],
    'field_product_units' => ['type' => 'integer', 'label' => 'Units in stock'],
    // A release date for a pre-order, a restock date for a sold-out item.
    'field_product_available' => ['type' => 'datetime', 'label' => 'Available from', 'storage_settings' => ['datetime_type' => 'date']],
    'field_product_free_delivery' => ['type' => 'boolean', 'label' => 'Free delivery'],
    'field_product_rating' => ['type' => 'float', 'label' => 'Average rating'],
    'field_product_reviews' => ['type' => 'integer', 'label' => 'Review count'],
    'field_product_origin' => ['type' => 'string', 'label' => 'Made in'],
    'field_product_summary' => ['type' => 'string', 'label' => 'Summary', 'storage_settings' => ['max_length' => 255]],
    'field_product_description' => ['type' => 'text_long', 'label' => 'Description', 'required' => TRUE],
    'field_image' => ['type' => 'image', 'label' => 'Image'],
  ],
  // Bylines read the author's name and picture.
  'anonymous_permissions' => ['access user profiles'],
  'users' => [
    ['name' => 'Maya Okafor', 'user_picture' => ['file' => 'images/person-maya.jpg', 'alt' => 'Maya Okafor']],
    ['name' => 'Jonas Lindqvist', 'user_picture' => ['file' => 'images/person-jonas.jpg', 'alt' => 'Jonas Lindqvist']],
    ['name' => 'Aiko Tanaka', 'user_picture' => ['file' => 'images/person-aiko.jpg', 'alt' => 'Aiko Tanaka']],
  ],
  'nodes' => [
    // On sale.
    [
      'title' => 'Halvar T2 Belt-Drive Turntable',
      'uid' => 'Jonas Lindqvist',
      'created' => '-7 months',
      'changed' => '-2 days',
      'field_product_category' => 'audio',
      'field_product_brand' => 'Halvar Audio',
      'field_product_sku' => 'HA-T2-OAK',
      'field_product_price' => 349,
      'field_product_sale_price' => 279,
      'field_product_promo' => 'Winter sale',
      'field_product_availability' => 'in_stock',
      'field_product_units' => 42,
      'field_product_free_delivery' => TRUE,
      'field_product_rating' => 4.7,
      'field_product_reviews' => 212,
      'field_product_origin' => 'Denmark',
      'field_product_summary' => 'A quiet belt-drive deck with a factory-fitted cartridge. Unbox it, balance the tonearm and play a record ten minutes later.',
      'field_product_description' => '<p>The T2 is built around a heavy platter and a decoupled motor, so the only thing you hear is the record. The cartridge is mounted and aligned at the factory, and the built-in phono stage lets you plug straight into powered speakers.</p><h3>In the box</h3><ul><li>Turntable with oak plinth and hinged dust cover</li><li>Pre-mounted moving-magnet cartridge</li><li>Felt mat, 45 rpm adapter and RCA cable</li></ul><blockquote>It made me dig out records I had not played in ten years.</blockquote>',
      'field_image' => ['file' => 'images/product-turntable.jpg', 'alt' => 'Close-up of a stylus resting on a spinning record'],
    ],
    // Regular.
    [
      'title' => 'Glass Tea Press, 1 Liter',
      'uid' => 'Aiko Tanaka',
      'created' => '-14 months',
      'changed' => '-3 weeks',
      'field_product_category' => 'kitchen',
      'field_product_brand' => 'Steepwell',
      'field_product_sku' => 'SW-TP-1000',
      'field_product_price' => 38,
      'field_product_availability' => 'in_stock',
      'field_product_units' => 126,
      'field_product_free_delivery' => FALSE,
      'field_product_rating' => 4.4,
      'field_product_reviews' => 87,
      'field_product_origin' => 'Czechia',
      'field_product_summary' => 'Brew loose-leaf tea in full view, then press the plunger to stop the steeping before it turns bitter.',
      'field_product_description' => '<p>Heat-resistant borosilicate glass, a fine steel filter and nothing else. The plunger seals the leaves away from the water once the tea is as strong as you like it, so the last cup tastes like the first.</p><p>Holds four cups. The glass and filter are dishwasher safe.</p>',
      'field_image' => ['file' => 'images/product-teapress.jpg', 'alt' => 'Glass teapot with a plunger, filled with green tea, next to a small cup'],
    ],
    // Low stock.
    [
      'title' => 'Stoneware Mugs, Set of Two',
      'uid' => 'Maya Okafor',
      'created' => '-5 months',
      'changed' => '-6 hours',
      'field_product_category' => 'home',
      'field_product_brand' => 'Fieldware Ceramics',
      'field_product_sku' => 'FW-MG-2CR',
      'field_product_price' => 32,
      'field_product_availability' => 'low_stock',
      'field_product_units' => 3,
      'field_product_free_delivery' => FALSE,
      'field_product_rating' => 4.9,
      'field_product_reviews' => 31,
      'field_product_origin' => 'Portugal',
      'field_product_summary' => 'Thick-walled mugs with a cream glaze that keep coffee warm for the whole of a slow morning.',
      'field_product_description' => '<p>Each mug is thrown and glazed by hand in a small workshop near Porto, so no two are exactly alike. The wide handle fits three fingers, and the base is left unglazed for grip.</p><p>They are made in small batches. When a batch is gone, the next one takes about two months.</p>',
      'field_image' => ['file' => 'images/product-mug.jpg', 'alt' => 'Cream-colored mug of milky coffee seen from above on a red surface'],
    ],
    // Out of stock, with a restock date and no brand.
    [
      'title' => 'Wildflower Honey, 500 g',
      'uid' => 'Aiko Tanaka',
      'created' => '-2 years',
      'changed' => '-4 days',
      'field_product_category' => 'kitchen',
      'field_product_sku' => 'PN-HNY-500',
      'field_product_price' => 14,
      'field_product_availability' => 'out_of_stock',
      'field_product_available' => sc_date('+16 days', 'Y-m-d'),
      'field_product_free_delivery' => FALSE,
      'field_product_rating' => 4.8,
      'field_product_reviews' => 540,
      'field_product_origin' => 'Finland',
      'field_product_summary' => 'Dark, unfiltered late-summer honey from a single group of hives. This year\'s harvest is small.',
      'field_product_description' => '<p>The bees forage on fireweed, clover and heather, which gives this honey its amber color and a long, slightly herbal finish. It is never heated or blended, so it crystallizes naturally over the winter. Stand the jar in warm water to make it runny again.</p>',
      'field_image' => ['file' => 'images/product-honey.jpg', 'alt' => 'Wooden honey dipper resting in a ceramic jar of dark honey'],
    ],
    // Pre-order: released in the future, not rated yet.
    [
      'title' => 'Nocturne Cutlery Set, 16 Pieces',
      'uid' => 'Maya Okafor',
      'created' => '-9 days',
      'changed' => '-1 day',
      'field_product_category' => 'home',
      'field_product_brand' => 'Aldermoor',
      'field_product_sku' => 'AM-CT-16N',
      'field_product_price' => 120,
      'field_product_availability' => 'preorder',
      'field_product_available' => sc_date('+23 days', 'Y-m-d'),
      'field_product_free_delivery' => TRUE,
      'field_product_origin' => 'Japan',
      'field_product_summary' => 'Forged stainless steel with a brushed finish, balanced to feel right in the hand. Place settings for four.',
      'field_product_description' => '<p>Four forks, four knives, four spoons and four teaspoons, each forged from a single piece of steel. The brushed finish hides fingerprints and small scratches, and gets better with use.</p><h3>Good to know</h3><ul><li>Dishwasher safe</li><li>Arrives in a linen-lined storage box</li><li>Replacement pieces are sold separately</li></ul>',
      'field_image' => ['file' => 'images/product-cutlery.jpg', 'alt' => 'Three steel forks crossed in dramatic low light'],
    ],
    // Digital: the SKU starts with "DL-". No origin, nothing to ship.
    [
      'title' => 'Sunday Baking: 60 Recipes for Slow Weekends',
      'uid' => 'Jonas Lindqvist',
      'created' => '-3 months',
      'changed' => '-10 days',
      'field_product_category' => 'books',
      'field_product_brand' => 'Plumtree Lane Press',
      'field_product_sku' => 'DL-EB-0142',
      'field_product_price' => 12,
      'field_product_availability' => 'in_stock',
      // Left unticked on purpose: the template must not charge delivery here.
      'field_product_free_delivery' => FALSE,
      'field_product_rating' => 4.5,
      'field_product_reviews' => 64,
      'field_product_summary' => 'An e-book of unhurried bakes, from overnight focaccia to a plum cake that is better on the second day.',
      'field_product_description' => '<p>Sixty recipes written for home ovens and ordinary flour, each tested by three home bakers before it made the cut. Every recipe lists weights and volumes, and says honestly how long it takes.</p><p>You get a PDF for tablets and an EPUB for e-readers. Both are yours to keep, with free updates when recipes are corrected.</p>',
      'field_image' => ['file' => 'images/product-ebook.jpg', 'alt' => 'Open book lying on a wooden table'],
    ],
  ],
  'template' => [
    C('page-hero', [
      'eyebrow' => F('Category'),
      'heading' => F('Title'),
      // "Halvar Audio · SKU HA-T2-OAK"; own-label products have no brand.
      'meta' => A('combine', [A('fallback', ['value' => F('Brand'), 'default' => L('Our own label')]), L(' · SKU '), F('SKU')]),
      'lede' => F('Summary'),
      // A download is never "in stock": it gets its own badge, everything
      // else shows the availability as the shop entered it.
      'badge' => $digital(L('Instant download'), $availability),
      // Only a sold-out product is alarming. A pre-order stays calm.
      'badge_tone' => A('mapping', ['value' => $availability, 'cases' => L(['Low stock' => 'caution', 'Out of stock' => 'critical', 'Pre-order' => 'neutral']), 'default' => L('positive')]),
      'image' => F('Image'),
      'theme' => 'paper',
    ]),
    C('split', [], [
      'main' => [
        C('notice', [
          'visible' => A('equals', ['value' => $availability, 'comparison' => L('Low stock'), 'then' => L(TRUE), 'else' => L(FALSE)]),
          'tone' => 'caution',
          // A stock count becomes a sentence, with a singular form and a
          // safe wording when the count is missing.
          'heading' => A('mapping', ['value' => F('Units in stock'), 'cases' => L(['1' => 'Last one in stock.', '2' => 'Only 2 left in stock.', '3' => 'Only 3 left in stock.', '4' => 'Only 4 left in stock.', '5' => 'Only 5 left in stock.']), 'default' => L('Almost gone.')]),
          'text' => 'Items are not reserved until checkout is complete.',
        ]),
        // One notice serves a release date and a restock date: it appears
        // whenever the product has an "Available from" date.
        C('notice', [
          'visible' => A('is_set', ['value' => F('Available from')]),
          'tone' => A('mapping', ['value' => $availability, 'cases' => L(['Out of stock' => 'critical']), 'default' => L('accent')]),
          'heading' => A('mapping', ['value' => $availability, 'cases' => L(['Pre-order' => 'Available for pre-order.', 'Out of stock' => 'Temporarily out of stock.']), 'default' => L('New stock on the way.')]),
          'text' => A('combine', [L('Expected in our warehouse '), A('format_date', ['date' => F('Available from'), 'format' => L('relative')]), L('. The date is our supplier\'s estimate and can move by a few days.')]),
        ]),
        C('notice', [
          'visible' => $digital(L(TRUE), L(FALSE)),
          'tone' => 'positive',
          'heading' => 'This is a digital product.',
          'text' => 'Nothing is shipped: you download the files right after checkout.',
        ]),
        C('prose', ['heading' => 'About this product', 'text' => F('Description')]),
        C('byline', [
          'prefix' => 'Selected by',
          // A required prop only accepts required fields; a fallback lifts that.
          'name' => A('fallback', ['value' => F('Authored by → User → Name'), 'default' => L('The shop team')]),
          'image' => F('Authored by → User → Picture'),
          'detail' => A('combine', [L('Listing updated '), A('format_date', ['date' => F('Changed'), 'format' => L('relative')])]),
        ]),
      ],
      'aside' => [
        C('panel', [
          'heading' => 'Price',
          'tone' => A('mapping', ['value' => $availability, 'cases' => L(['Low stock' => 'caution', 'Out of stock' => 'critical']), 'default' => L('neutral')]),
        ], [
          'content' => [
            C('price-tag', [
              'label' => F('Promo label'),
              // The sale price wins while there is one. The regular price is
              // struck through only then.
              'amount' => A('fallback', ['value' => F('Sale price'), 'default' => F('Price')]),
              'compare_at' => F('Price'),
              'show_compare' => A('is_set', ['value' => F('Sale price')]),
              'suffix' => 'incl. tax',
            ]),
            // Numbers are welcome in composed text. An unrated product has
            // neither number, so the pill hides itself.
            C('pill', [
              'visible' => A('is_set', ['value' => F('Average rating')]),
              'tone' => 'neutral',
              'text' => A('combine', [L('Rated '), F('Average rating'), L(' out of 5 by '), F('Review count'), L(' buyers')]),
            ]),
            C('action', [
              'label' => A('mapping', ['value' => $state, 'cases' => L(['Digital' => 'Buy and download', 'Out of stock' => 'Sold out', 'Pre-order' => 'Pre-order now']), 'default' => L('Add to cart')]),
              // Pre-orders go through their own checkout.
              'href' => A('mapping', ['value' => $availability, 'cases' => L(['Pre-order' => 'https://example.com/pre-order']), 'default' => L('https://example.com/cart')]),
              'variant' => A('equals', ['value' => $availability, 'comparison' => L('Pre-order'), 'then' => L('secondary'), 'else' => L('primary')]),
              'disabled' => A('equals', ['value' => $availability, 'comparison' => L('Out of stock'), 'then' => L(TRUE), 'else' => L(FALSE)]),
              'note' => A('mapping', ['value' => $state, 'cases' => L(['Digital' => 'The download link also arrives by email.', 'Out of stock' => 'We do not take backorders. Check back once it is restocked.', 'Pre-order' => 'Your card is charged when the order ships.']), 'default' => L('Order by 2 PM and it ships today.')]),
            ]),
          ],
        ]),
        C('panel', ['heading' => 'Details'], [
          'content' => [
            // Two Delivery facts, one per kind of product. A fact without a
            // value renders nothing, so a page shows only one of them and a
            // delivery charge can never appear on a download.
            C('fact', [
              'label' => 'Delivery',
              'icon' => 'truck',
              // No "Digital" case and no default: a download gets no value.
              'value' => A('mapping', ['value' => $state, 'cases' => L(['In stock' => 'Delivered in 2–4 business days', 'Low stock' => 'Delivered in 2–4 business days', 'Out of stock' => 'Not shipping until restocked', 'Pre-order' => 'Ships on release day'])]),
              // A checkbox becomes a sentence.
              'detail' => A('equals', ['value' => F('Free delivery'), 'comparison' => L('true'), 'then' => L('Free delivery on this item'), 'else' => L('Delivery from $6, calculated at checkout')]),
            ]),
            C('fact', [
              'label' => 'Delivery',
              'icon' => 'globe',
              'value' => $digital(L('Instant download')),
              'detail' => 'Download again anytime from your account',
            ]),
            // The same date is a release date or a restock date. The fact
            // hides itself when the product has no date.
            C('fact', [
              'label' => A('mapping', ['value' => $availability, 'cases' => L(['Pre-order' => 'Release date', 'Out of stock' => 'Back in stock']), 'default' => L('Available from')]),
              'icon' => 'calendar',
              'value' => A('format_date', ['date' => F('Available from'), 'format' => L('product_day')]),
            ]),
            C('fact', [
              'label' => 'Returns',
              'icon' => 'box',
              'value' => $digital(L('No returns on downloads'), L('Free returns for 30 days')),
            ]),
            C('fact', ['label' => 'Made in', 'icon' => 'pin', 'value' => F('Made in')]),
          ],
        ]),
      ],
    ]),
  ],
];
