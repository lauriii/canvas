<?php

/**
 * @file
 * Showcase vertical: events.
 *
 * The components know nothing about events. Transforms bridge the content
 * model (ticket status, prices, dates, links) to presentational props.
 */

declare(strict_types=1);

$status = F('Ticket status');

return [
  'bundle' => 'event',
  'label' => 'Event',
  'date_formats' => [
    'event_day' => ['Event day', 'l, F j'],
    'event_time' => ['Event time', 'g:i A T'],
    'event_day_time' => ['Event day and time', 'l, F j · g:i A'],
  ],
  'fields' => [
    'field_event_type' => ['type' => 'list_string', 'label' => 'Event type', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['conference' => 'Conference', 'workshop' => 'Workshop', 'meetup' => 'Meetup', 'webinar' => 'Webinar']]],
    'field_event_start' => ['type' => 'datetime', 'label' => 'Starts', 'required' => TRUE, 'storage_settings' => ['datetime_type' => 'datetime']],
    'field_event_end' => ['type' => 'datetime', 'label' => 'Ends', 'storage_settings' => ['datetime_type' => 'datetime']],
    'field_city' => ['type' => 'string', 'label' => 'City'],
    'field_venue' => ['type' => 'string', 'label' => 'Venue'],
    'field_ticket_status' => ['type' => 'list_string', 'label' => 'Ticket status', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['on_sale' => 'On sale', 'few_left' => 'Few tickets left', 'sold_out' => 'Sold out', 'canceled' => 'Canceled']]],
    'field_ticket_price' => ['type' => 'integer', 'label' => 'Ticket price'],
    'field_early_price' => ['type' => 'integer', 'label' => 'Early-bird price'],
    'field_tickets_url' => ['type' => 'link', 'label' => 'Ticket shop link'],
    'field_stream_url' => ['type' => 'link', 'label' => 'Livestream link'],
    'field_summary' => ['type' => 'string', 'label' => 'Summary', 'storage_settings' => ['max_length' => 255]],
    'field_description' => ['type' => 'text_long', 'label' => 'Description', 'required' => TRUE],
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
    [
      'title' => 'Design Systems Summit 2027',
      'uid' => 'Maya Okafor',
      'created' => '-3 days',
      'field_event_type' => 'conference',
      'field_event_start' => sc_date('+6 weeks 09:00'),
      'field_event_end' => sc_date('+6 weeks 17:30'),
      'field_city' => 'Lisbon',
      'field_venue' => 'LX Factory',
      'field_ticket_status' => 'on_sale',
      'field_ticket_price' => 480,
      'field_early_price' => 390,
      'field_tickets_url' => ['uri' => 'https://example.com/tickets/design-systems-summit'],
      'field_stream_url' => ['uri' => 'https://example.com/live/design-systems-summit'],
      'field_summary' => 'Two days of talks and workshops for the people who build and maintain interfaces at scale.',
      'field_description' => '<p>Design systems are no longer a side project. They are how product teams ship consistent, accessible interfaces across dozens of surfaces. The summit brings together 600 designers and engineers for two days of case studies, hands-on workshops and hallway conversations.</p><h3>What to expect</h3><ul><li>18 talks from teams running design systems in production</li><li>Four half-day workshops on tokens, theming and governance</li><li>An evening reception on the riverfront</li></ul><blockquote>The most useful two days of my year.</blockquote>',
      'field_image' => ['file' => 'images/event-summit.jpg', 'alt' => 'Audience in front of a lit stage'],
    ],
    [
      'title' => 'Type Design Workshop',
      'uid' => 'Jonas Lindqvist',
      'created' => '-12 days',
      'field_event_type' => 'workshop',
      'field_event_start' => sc_date('+9 days 10:00'),
      'field_event_end' => sc_date('+9 days 16:00'),
      'field_city' => 'Berlin',
      'field_venue' => 'Studio Kreuzberg',
      'field_ticket_status' => 'few_left',
      'field_ticket_price' => 120,
      'field_tickets_url' => ['uri' => 'https://example.com/tickets/type-design-workshop'],
      'field_summary' => 'Draw your first typeface in a day, from pencil sketches to a working font file.',
      'field_description' => '<p>A full-day, hands-on introduction to type design for twelve participants. You sketch letterforms on paper in the morning and digitize them in the afternoon. No prior experience is needed: bring a laptop and curiosity.</p><p>Lunch and materials are included.</p>',
      'field_image' => ['file' => 'images/event-type.jpg', 'alt' => 'Desk with design books, sketches and a phone'],
    ],
    [
      'title' => 'Frontend Meetup #42',
      'uid' => 'Aiko Tanaka',
      'created' => '-1 day',
      'field_event_type' => 'meetup',
      'field_event_start' => sc_date('+5 days 18:00'),
      'field_event_end' => sc_date('+5 days 21:00'),
      'field_city' => 'Helsinki',
      'field_venue' => 'Café Regatta Loft',
      'field_ticket_status' => 'on_sale',
      'field_tickets_url' => ['uri' => 'https://example.com/rsvp/frontend-meetup-42'],
      'field_description' => '<p>Three lightning talks, pizza, and plenty of time to talk shop. This month: view transitions, container queries in production, and a live debugging session.</p><p>The meetup is free, but seats are limited, so please register.</p>',
    ],
    [
      'title' => 'Accessibility in Practice',
      'uid' => 'Maya Okafor',
      'created' => '-5 hours',
      'field_event_type' => 'webinar',
      'field_event_start' => sc_date('+26 hours'),
      'field_event_end' => sc_date('+27 hours'),
      'field_ticket_status' => 'on_sale',
      'field_stream_url' => ['uri' => 'https://example.com/live/accessibility-in-practice'],
      'field_summary' => 'A one-hour live session on the accessibility fixes that matter most, with audits of real pages.',
      'field_description' => '<p>We audit three real product pages live and fix the ten most common issues: focus order, color contrast, form labels and more. Bring your questions: the last twenty minutes are open Q&amp;A.</p>',
      'field_image' => ['file' => 'images/event-webinar.jpg', 'alt' => 'Tidy desk with keyboard, tablet and notebooks'],
    ],
    [
      'title' => 'Motion for Interfaces Masterclass',
      'uid' => 'Jonas Lindqvist',
      'created' => '-5 weeks',
      'field_event_type' => 'workshop',
      'field_event_start' => sc_date('+3 weeks 09:30'),
      'field_event_end' => sc_date('+3 weeks 17:00'),
      'field_city' => 'Amsterdam',
      'field_venue' => 'De Hallen',
      'field_ticket_status' => 'sold_out',
      'field_ticket_price' => 250,
      'field_tickets_url' => ['uri' => 'https://example.com/waitlist/motion-masterclass'],
      'field_summary' => 'Timing, easing and choreography for product interfaces, taught on real components.',
      'field_description' => '<p>Motion is the least documented part of most design systems. In this masterclass you build a motion scale, apply it to navigation, lists and dialogs, and learn when not to animate at all.</p>',
      'field_image' => ['file' => 'images/event-motion.jpg', 'alt' => 'Disassembled devices laid out in a grid'],
    ],
    [
      'title' => 'Open Source Design Sprint',
      'uid' => 'Aiko Tanaka',
      'created' => '-2 months',
      'field_event_type' => 'meetup',
      'field_event_start' => sc_date('+2 weeks 10:00'),
      'field_event_end' => sc_date('+2 weeks 18:00'),
      'field_city' => 'London',
      'field_venue' => 'Somerset House',
      'field_ticket_status' => 'canceled',
      'field_ticket_price' => 40,
      'field_summary' => 'A day of design contributions to open source projects that need them.',
      'field_description' => '<p>Maintainers bring design problems, and designers bring fresh eyes. In small teams you pick an issue, prototype a solution and open a pull request before the day ends.</p>',
      'field_image' => ['file' => 'images/event-sprint.jpg', 'alt' => 'City skyline across a river at night'],
    ],
  ],
  'template' => [
    C('page-hero', [
      // "WORKSHOP · BERLIN"; an online event has no city.
      'eyebrow' => A('combine', [F('Event type'), L(' · '), A('fallback', ['value' => F('City'), 'default' => L('Online')])]),
      'heading' => F('Title'),
      'meta' => A('format_date', ['date' => F('Starts'), 'format' => L('event_day_time')]),
      'lede' => F('Summary'),
      // Canvas exposes a list field by its label: the badge shows it as is,
      // and a mapping turns it into a color.
      'badge' => $status,
      'badge_tone' => A('mapping', ['value' => $status, 'cases' => L(['Few tickets left' => 'caution', 'Sold out' => 'critical', 'Canceled' => 'neutral']), 'default' => L('positive')]),
      'image' => F('Image'),
      'theme' => 'ink',
    ]),
    C('split', [], [
      'main' => [
        C('notice', [
          'visible' => A('equals', ['value' => $status, 'comparison' => L('Canceled'), 'then' => L(TRUE), 'else' => L(FALSE)]),
          'tone' => 'critical',
          'heading' => 'This event has been canceled.',
          'text' => 'Ticket holders are refunded automatically within five business days.',
        ]),
        C('notice', [
          'visible' => A('is_set', ['value' => F('Livestream link')]),
          'tone' => 'accent',
          'heading' => 'Livestream available.',
          'text' => 'Join from anywhere: the stream link is emailed to everyone who registers.',
        ]),
        C('prose', ['heading' => 'About this event', 'text' => F('Description')]),
        C('byline', [
          'prefix' => 'Hosted by',
          // A required prop only accepts required fields; a fallback lifts that.
          'name' => A('fallback', ['value' => F('Authored by → User → Name'), 'default' => L('The events team')]),
          'image' => F('Authored by → User → Picture'),
          'detail' => A('combine', [L('Announced '), A('format_date', ['date' => F('Authored on'), 'format' => L('relative')])]),
        ]),
      ],
      'aside' => [
        C('panel', [
          'heading' => 'Tickets',
          'tone' => A('mapping', ['value' => $status, 'cases' => L(['Few tickets left' => 'caution', 'Sold out' => 'critical', 'Canceled' => 'critical']), 'default' => L('neutral')]),
        ], [
          'content' => [
            C('price-tag', [
              // The early-bird price wins while there is one.
              'amount' => A('fallback', ['value' => F('Early-bird price'), 'default' => F('Ticket price')]),
              'compare_at' => F('Ticket price'),
              'show_compare' => A('is_set', ['value' => F('Early-bird price')]),
              'suffix' => 'per person',
              'free_text' => 'Free',
            ]),
            // Numbers are welcome in composed text. The pill hides itself for
            // free events: its only non-literal part is then empty.
            C('pill', [
              'visible' => A('is_set', ['value' => F('Early-bird price')]),
              'tone' => 'accent',
              'text' => A('combine', [L('Early bird: save on the regular $'), F('Ticket price'), L(' ticket')]),
            ]),
            C('action', [
              'label' => A('mapping', ['value' => $status, 'cases' => L(['Few tickets left' => 'Get one of the last tickets', 'Sold out' => 'Join the waitlist', 'Canceled' => 'Event canceled']), 'default' => L('Get tickets')]),
              'href' => A('fallback', ['value' => F('Ticket shop link'), 'default' => L('https://example.com/events')]),
              'variant' => A('equals', ['value' => $status, 'comparison' => L('Sold out'), 'then' => L('secondary'), 'else' => L('primary')]),
              'disabled' => A('equals', ['value' => $status, 'comparison' => L('Canceled'), 'then' => L(TRUE), 'else' => L(FALSE)]),
              'note' => A('mapping', ['value' => $status, 'cases' => L(['Few tickets left' => 'Fewer than ten seats remain.', 'Sold out' => 'We email you as soon as a seat frees up.', 'Canceled' => 'Refunds are on their way.']), 'default' => L('Free cancellation up to seven days before the event.')]),
            ]),
          ],
        ]),
        C('panel', ['heading' => 'Details'], [
          'content' => [
            C('fact', [
              'label' => 'When',
              'icon' => 'calendar',
              'value' => A('format_date', ['date' => F('Starts'), 'format' => L('event_day')]),
              'detail' => A('format_date', ['date' => F('Starts'), 'format' => L('relative')]),
            ]),
            C('fact', [
              'label' => 'Time',
              'icon' => 'clock',
              'value' => A('format_date', ['date' => F('Starts'), 'format' => L('event_time')]),
              'detail' => A('combine', [L('Ends at '), A('format_date', ['date' => F('Ends'), 'format' => L('event_time')])]),
            ]),
            C('fact', [
              'label' => 'Where',
              'icon' => 'pin',
              'value' => A('fallback', ['value' => F('Venue'), 'default' => L('Online event')]),
              'detail' => F('City'),
            ]),
          ],
        ]),
      ],
    ]),
  ],
];
