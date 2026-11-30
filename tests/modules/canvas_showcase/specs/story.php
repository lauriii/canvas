<?php

/**
 * @file
 * Showcase vertical: news and magazine stories.
 *
 * The components know nothing about journalism. Transforms bridge the
 * editorial content model (article type, kicker, deck, sponsor, correction,
 * editorial flags, dates) to presentational props.
 *
 * Rebuild this vertical right before a demo:
 *   vendor/bin/drush php:script web/modules/custom/canvas_showcase/build.php -- story
 * The breaking and live stories are dated minutes and hours before the build.
 * Their relative times ("Updated 25 minutes ago") keep counting, so a day
 * later a story that is still flagged as breaking reads "First reported 1 day
 * ago". Nothing in the template can retire the flag by itself.
 */

declare(strict_types=1);

$type = F('Article type');
$subscriber = F('Subscribers only');
$published = F('Authored on');
$author = F('Authored by → User → Name');

return [
  'bundle' => 'story',
  'label' => 'Story',
  'date_formats' => [
    'story_date' => ['Story date', 'F j, Y'],
    'story_clock' => ['Story time of day', 'g:i A'],
  ],
  'fields' => [
    'field_story_type' => ['type' => 'list_string', 'label' => 'Article type', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['news' => 'News', 'analysis' => 'Analysis', 'opinion' => 'Opinion', 'live' => 'Live', 'feature' => 'Feature', 'sponsored' => 'Sponsored']]],
    'field_story_section' => ['type' => 'list_string', 'label' => 'Section', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['city' => 'City', 'business' => 'Business', 'culture' => 'Culture', 'weather' => 'Weather']]],
    'field_story_kicker' => ['type' => 'string', 'label' => 'Kicker'],
    'field_story_deck' => ['type' => 'string', 'label' => 'Deck', 'storage_settings' => ['max_length' => 255]],
    'field_story_summary' => ['type' => 'string', 'label' => 'Summary', 'required' => TRUE, 'storage_settings' => ['max_length' => 255]],
    'field_story_body' => ['type' => 'text_long', 'label' => 'Body', 'required' => TRUE],
    'field_story_minutes' => ['type' => 'integer', 'label' => 'Reading time'],
    'field_story_updated' => ['type' => 'datetime', 'label' => 'Updated', 'storage_settings' => ['datetime_type' => 'datetime']],
    'field_story_breaking' => ['type' => 'boolean', 'label' => 'Breaking news'],
    'field_story_subscriber' => ['type' => 'boolean', 'label' => 'Subscribers only'],
    'field_story_sponsor' => ['type' => 'string', 'label' => 'Sponsor'],
    'field_story_correction' => ['type' => 'string', 'label' => 'Correction', 'storage_settings' => ['max_length' => 255]],
    'field_image' => ['type' => 'image', 'label' => 'Image'],
  ],
  // Bylines read the author's name and picture.
  'anonymous_permissions' => ['access user profiles'],
  'users' => [
    // The city reporter, with two stories.
    ['name' => 'Mai Tran', 'user_picture' => ['file' => 'images/story-byline-mai.jpg', 'alt' => 'Mai Tran, looking down as she reads']],
    ['name' => 'Clara Whitlock', 'user_picture' => ['file' => 'images/story-author-clara.jpg', 'alt' => 'Clara Whitlock, looking to the side']],
    ['name' => 'Ingrid Solberg', 'user_picture' => ['file' => 'images/story-byline-ingrid.jpg', 'alt' => 'Ingrid Solberg in sunglasses, holding wildflowers']],
    // Shared newsroom accounts: no picture, and the name ends with "Desk".
    ['name' => 'Metro Desk'],
    ['name' => 'Partnerships Desk'],
  ],
  'nodes' => [
    // News, with a kicker, a deck and a correction. The correction is why the
    // story was updated a day after it ran.
    [
      'title' => 'Council approves all-night bus network after two-year campaign',
      'uid' => 'Mai Tran',
      'created' => '-2 days 09:14',
      'field_story_type' => 'news',
      'field_story_section' => 'city',
      'field_story_kicker' => 'Transit',
      'field_story_deck' => 'Twelve routes will run every 20 minutes between midnight and 5 AM, starting in March.',
      'field_story_summary' => 'The city council voted 9 to 4 to fund an all-night bus network, ending a two-year campaign led by shift workers.',
      'field_story_minutes' => 5,
      'field_story_updated' => sc_date('-1 day 15:20'),
      'field_story_correction' => 'An earlier version of this article said the network would have 14 routes. The approved plan has 12.',
      'field_story_body' => '<p>Port Alder will run buses through the night for the first time in its history. The city council voted 9 to 4 on Tuesday to fund a network of twelve all-night routes, ending a two-year campaign led by hospital staff, cleaners and hospitality workers who finish their shifts long after the last bus has gone.</p><p>From March, buses will leave every 20 minutes between midnight and 5 AM on corridors that link the two hospitals, the port and the university with the largest residential districts. The transit authority expects 4,000 riders a night in the first year. Fares will match daytime fares, and existing monthly passes will be valid.</p><h3>Who the network is for</h3><p>About one in nine workers in the city starts or ends a shift between 11 PM and 5 AM, according to the authority\'s own survey. Most of them drive, pay for a taxi or walk. Nurses at the general hospital told the council that colleagues had turned down night shifts because the journey home cost more than the shift supplement paid.</p><blockquote>I have walked fifty minutes home at three in the morning for six years. In March I am going to sit down and be driven.</blockquote><p>The network costs 6.2 million dollars a year, paid for by a rise in parking charges in the central district. Opponents argued that the money would be better spent on daytime frequency, where buses are already overcrowded. The council has asked for a ridership review after twelve months, with the option to cut routes that carry fewer than 150 passengers a night.</p>',
      'field_image' => ['file' => 'images/story-nightbus.jpg', 'alt' => 'Blurred traffic lights seen through a rain-covered window at dusk'],
    ],
    // Breaking news: no kicker, no deck, no reading time, updated minutes ago.
    [
      'title' => 'Harbor Bridge closed after cargo ship strikes support pier',
      'uid' => 'Mai Tran',
      'created' => '-3 hours',
      'field_story_type' => 'news',
      'field_story_section' => 'city',
      'field_story_summary' => 'The Harbor Bridge is closed in both directions after a container ship struck one of its piers. No injuries have been reported.',
      'field_story_updated' => sc_date('-25 minutes'),
      'field_story_breaking' => TRUE,
      'field_story_body' => '<p>The Harbor Bridge is closed in both directions after a container ship struck one of its support piers earlier today. Police say no injuries have been reported on the bridge or aboard the vessel.</p><p>The ship was leaving the port in heavy fog when it lost steering, according to the harbor master\'s office. Tugs have moved it clear of the bridge, and it is now anchored in the outer channel. Engineers are inspecting the pier from the water and from the deck. The transit authority says the bridge will stay closed until that inspection is complete, and has not given a time.</p><h3>Getting across the harbor</h3><p>Drivers are being diverted to the Northgate tunnel, where queues already stretch back more than a mile. The cross-harbor ferry is running every ten minutes instead of every thirty, and is free for the rest of the day. Rail services are not affected.</p><blockquote>Please do not travel to the bridge to look. Every car on the approach roads slows down the crews who need to reach it.</blockquote><p>About 48,000 vehicles cross the bridge on a normal weekday. It was last closed for more than a few hours seven years ago, when high winds damaged the overhead signs.</p>',
      'field_image' => ['file' => 'images/story-bridge.jpg', 'alt' => 'Suspension bridge under dark storm clouds at dusk'],
    ],
    // Opinion by a columnist, free to read and never updated.
    [
      'title' => 'The quietest room in town is also its most radical',
      'uid' => 'Ingrid Solberg',
      'created' => '-5 days 07:00',
      'field_story_type' => 'opinion',
      'field_story_section' => 'culture',
      'field_story_kicker' => 'Public spaces',
      'field_story_deck' => 'A library asks nothing of you. That is exactly why we should keep paying for it.',
      'field_story_summary' => 'As the city weighs cutting branch library hours, a case for the last indoor public space where nobody has to buy anything.',
      'field_story_minutes' => 6,
      'field_story_body' => '<p>There is one building in my neighborhood where you can sit for six hours without buying anything, explaining yourself or being moved along. It is warm in winter and cool in summer. It has clean restrooms, fast internet and staff who will help you with a tax form or a job application without asking why you need the help. It is the branch library, and next month the council will decide whether to close it three days a week.</p><p>The proposal saves 1.4 million dollars a year. It is presented as a modest trim: the books will still be there, the argument goes, and most people read on their phones anyway. This misunderstands what a library is for. Lending books is the least of it.</p><h3>A room that asks nothing</h3><p>Count the people in a branch on a weekday afternoon. Teenagers doing homework because there is no desk at home. A man in his seventies who comes for the newspapers and stays for the company. Parents with toddlers at story time. Someone asleep in the corner who has nowhere else to be. None of them are customers. Nearly every other indoor space in a city is organized around a transaction, and the library is the exception we built on purpose.</p><blockquote>A library is the only place left where you are welcome simply because you live here.</blockquote><p>If the council wants to save money, it should say plainly what it is choosing to stop providing: not books, but a room. I think that once the choice is put that way, most of us would rather keep the room. Write to your council member before the vote.</p>',
      'field_image' => ['file' => 'images/story-library.jpg', 'alt' => 'Open book lying on a wooden table'],
    ],
    // Analysis for subscribers, revised after publication.
    [
      'title' => 'Why your electricity bill rose while wholesale prices fell',
      'uid' => 'Clara Whitlock',
      'created' => '-8 days 06:30',
      'field_story_type' => 'analysis',
      'field_story_section' => 'business',
      'field_story_kicker' => 'Energy',
      'field_story_deck' => 'Three charges that have nothing to do with the price of power now make up half of a typical bill.',
      'field_story_summary' => 'Wholesale electricity is 18 percent cheaper than a year ago, yet household bills are up. The explanation is in the fixed charges.',
      'field_story_minutes' => 9,
      'field_story_updated' => sc_date('-2 days 16:40'),
      'field_story_subscriber' => TRUE,
      'field_story_body' => '<p>Wholesale electricity in the region is 18 percent cheaper than it was a year ago. The average household bill is 7 percent higher. Both numbers are correct, and the gap between them explains more about how the energy system is paid for than any headline price.</p><p>A bill has two parts. The first is the energy itself, bought on the wholesale market and passed on with a margin. The second is everything required to deliver it: the grid, the meters, the levies that fund new generation and the cost of keeping backup plants available. Ten years ago the first part was two-thirds of a typical bill. Today it is less than half.</p><h3>The three charges that grew</h3><ul><li><strong>Network charges</strong> rose 22 percent as grid operators began a decade of delayed upgrades.</li><li><strong>Capacity payments</strong>, paid to plants for being available on windless evenings, doubled.</li><li><strong>The standing charge</strong>, the fixed daily fee, went up for every household regardless of use.</li></ul><p>The result is a bill that responds less and less to how much power a household uses, or to what that power costs. A family that cut its consumption by a tenth last year saved about 4 percent. This matters for fairness, because fixed charges weigh most on small households, and it matters for policy, because it weakens the reward for saving energy.</p><blockquote>We have built a system where the cheapest power in a decade arrives on the most expensive bill.</blockquote><p>Regulators are due to review the split between fixed and usage-based charges in the spring. The options on the table range from a cap on the standing charge to moving levies into general taxation. None of them makes the grid upgrades cheaper. They only decide who pays, and when.</p>',
      'field_image' => ['file' => 'images/story-energy.jpg', 'alt' => 'Wind turbines beside a curving highway'],
    ],
    // Live coverage from a shared desk account: no reading time, no avatar.
    [
      'title' => 'Winter storm closes schools and halts trains across the region',
      'uid' => 'Metro Desk',
      'created' => '-7 hours',
      'changed' => '-6 minutes',
      'field_story_type' => 'live',
      'field_story_section' => 'weather',
      'field_story_kicker' => 'Winter storm',
      'field_story_deck' => 'Closures, power cuts and travel disruption as the storm moves east.',
      'field_story_summary' => 'Heavy snow has closed more than 200 schools and suspended most rail services. Our reporters are following the storm.',
      'field_story_updated' => sc_date('-6 minutes'),
      'field_story_body' => '<p>Heavy snow has closed more than 200 schools and suspended most rail services across the region. Forecasters expect the storm to ease overnight.</p><h3>Trains: limited service resumes on the coastal line</h3><p>The rail operator says one train an hour is now running on the coastal line between Port Alder and Northgate. All inland lines remain suspended while crews clear drifts from the tracks. Tickets for today are valid tomorrow.</p><h3>Power restored to most of the east side</h3><p>About 9,000 homes on the east side have power again after a substation fault overnight. The utility says 2,300 homes are still without electricity and should be reconnected within hours. Warming centers are open in four community halls.</p><blockquote>If your street has not been plowed, we have not forgotten you. Main roads and hospital routes come first, then bus routes, then everything else.</blockquote><h3>Schools closed tomorrow in three districts</h3><p>The Northgate, Harborside and Millbrook school districts will stay closed tomorrow. All other districts expect to open two hours late. Families will get a text message by 6 AM if that changes.</p>',
      'field_image' => ['file' => 'images/story-storm.jpg', 'alt' => 'Snow-covered rooftops across a city'],
    ],
    // Sponsored content from the partnerships team, never updated.
    [
      'title' => 'How a corner bakery grew from one oven to three shops',
      'uid' => 'Partnerships Desk',
      'created' => '-3 weeks 10:00',
      'field_story_type' => 'sponsored',
      'field_story_section' => 'business',
      'field_story_kicker' => 'Small business',
      'field_story_deck' => 'Rosa Lindgren started baking at 3 AM in a rented kitchen. Eight years on, she employs 31 people.',
      'field_story_summary' => 'A local baker on the decisions, mistakes and loans behind eight years of growth.',
      'field_story_minutes' => 4,
      'field_story_sponsor' => 'Alder Street Credit Union',
      'field_story_body' => '<p>Rosa Lindgren still arrives at 3 AM. The difference is that eight years ago she was alone in a rented kitchen with a single second-hand oven, and today the lights are already on when she gets there. Her bakery now runs three shops, supplies eleven cafés and employs 31 people.</p><p>The first shop opened with her savings and a loan from her sister. For two years she sold out by ten every morning and turned customers away, because one oven can only bake so many loaves. "I thought being sold out meant I was doing well," she says. "It meant I was losing half my sales."</p><h3>Borrowing to bake more</h3><p>The second oven cost more than her first year\'s profit. Lindgren took a five-year equipment loan, a decision she describes as the most frightening of her working life. Production doubled within a month. The wholesale orders that followed paid for the second shop, and the second shop paid for the third.</p><blockquote>Nobody tells you that growing is mostly a question of when to buy the next oven.</blockquote><p>Her advice to other owners is unglamorous: know your numbers every week, not every quarter, and talk to a lender before you need the money rather than after. She is now looking at a fourth site, across the river. This time, she says, she will sleep before signing.</p>',
      'field_image' => ['file' => 'images/story-bakery.jpg', 'alt' => 'Coffee cup on a long wooden table in a café'],
    ],
  ],
  'template' => [
    C('page-hero', [
      // "CITY · TRANSIT"; a story without a kicker reads "CITY · LATEST".
      'eyebrow' => A('combine', [F('Section'), L(' · '), A('fallback', ['value' => F('Kicker'), 'default' => L('Latest')])]),
      'heading' => F('Title'),
      // "November 28, 2026". The byline below the article names the author.
      'meta' => A('format_date', ['date' => $published, 'format' => L('story_date')]),
      // Editors write a deck for the stories that deserve one. The summary,
      // required for teasers, stands in for the rest.
      'lede' => A('fallback', ['value' => F('Deck'), 'default' => F('Summary')]),
      // A literal in one branch, a field in the other: a breaking story says
      // "Breaking", every other story shows its article type.
      'badge' => A('equals', ['value' => F('Breaking news'), 'comparison' => L('true'), 'then' => L('Breaking'), 'else' => $type]),
      // Paid content gets the warning color, so it cannot pass for reporting.
      // The tone follows the article type only: a tone prop takes literals,
      // not fields, in its branches, so "critical when breaking, else the
      // tone of the type" cannot be built. The "Breaking" badge stays neutral
      // and the critical notice below the hero carries the urgency.
      'badge_tone' => A('mapping', ['value' => $type, 'cases' => L(['Live' => 'critical', 'Opinion' => 'accent', 'Analysis' => 'positive', 'Sponsored' => 'caution']), 'default' => L('neutral')]),
      'image' => F('Image'),
      // Opinion must never look like reporting, and live coverage gets the
      // dark, urgent hero.
      'theme' => A('mapping', ['value' => $type, 'cases' => L(['Opinion' => 'tint', 'Live' => 'ink']), 'default' => L('paper')]),
    ]),
    C('split', [], [
      'main' => [
        // Pills sit in one row. The row takes no space when all are hidden.
        C('cluster', [], [
          'items' => [
            // The literal "Updated " would stay for a story that never
            // changed, so the pill is hidden unless an editor set the date.
            C('pill', [
              'visible' => A('is_set', ['value' => F('Updated')]),
              'tone' => 'caution',
              'text' => A('combine', [L('Updated '), A('format_date', ['date' => F('Updated'), 'format' => L('relative')])]),
            ]),
            // A number composed into text: "6 min read". Live coverage has
            // no reading time.
            C('pill', [
              'visible' => A('is_set', ['value' => F('Reading time')]),
              'text' => A('combine', [F('Reading time'), L(' min read')]),
            ]),
            C('pill', ['visible' => $subscriber, 'tone' => 'accent', 'text' => 'Subscriber story']),
          ],
        ]),
        C('notice', [
          'visible' => F('Breaking news'),
          'tone' => 'critical',
          'heading' => 'Breaking news.',
          // "First reported 3 hours ago." A relative time stays true as the
          // story ages; a time of day would not.
          'text' => A('combine', [L('First reported '), A('format_date', ['date' => $published, 'format' => L('relative')]), L('. This story is developing, and details may change.')]),
        ]),
        C('notice', [
          'visible' => A('equals', ['value' => $type, 'comparison' => L('Live'), 'then' => L(TRUE), 'else' => L(FALSE)]),
          'tone' => 'accent',
          'heading' => 'Live coverage.',
          'text' => 'Our reporters add to this page as events unfold. Check back for the latest.',
        ]),
        // The disclosure names the sponsor, and exists only when there is one.
        C('notice', [
          'visible' => A('is_set', ['value' => F('Sponsor')]),
          'tone' => 'caution',
          'heading' => 'Sponsored content.',
          'text' => A('combine', [L('This article was paid for by '), F('Sponsor'), L(' and produced by our partnerships team. The newsroom was not involved.')]),
        ]),
        C('prose', ['text' => F('Body')]),
        C('notice', [
          'visible' => A('is_set', ['value' => F('Correction')]),
          'tone' => 'caution',
          'heading' => 'Correction.',
          'text' => F('Correction'),
        ]),
        C('byline', [
          // Shared newsroom accounts are named "… Desk": "From the / Metro Desk".
          'prefix' => A('contains', ['text' => $author, 'needle' => L('Desk'), 'position' => L('ends_with'), 'then' => L('From the'), 'else' => L('Written by')]),
          // A required prop only accepts required fields; a fallback lifts that.
          'name' => A('fallback', ['value' => $author, 'default' => L('Newsroom staff')]),
          'image' => F('Authored by → User → Picture'),
          // "Published 2 days ago in City".
          'detail' => A('combine', [L('Published '), A('format_date', ['date' => $published, 'format' => L('relative')]), L(' in '), F('Section')]),
        ]),
      ],
      'aside' => [
        C('panel', [
          'heading' => A('equals', ['value' => $subscriber, 'comparison' => L('true'), 'then' => L('Subscriber story'), 'else' => L('Stay informed')]),
          'tone' => A('equals', ['value' => $subscriber, 'comparison' => L('true'), 'then' => L('accent'), 'else' => L('neutral')]),
        ], [
          'content' => [
            // One flag on the story changes the whole call to action. The
            // page has no paywall, so the subscriber branch does not claim one.
            C('action', [
              'label' => A('equals', ['value' => $subscriber, 'comparison' => L('true'), 'then' => L('Subscribe for full access'), 'else' => L('Get the morning briefing')]),
              'href' => A('equals', ['value' => $subscriber, 'comparison' => L('true'), 'then' => L('https://example.com/subscribe'), 'else' => L('https://example.com/newsletters')]),
              'variant' => A('equals', ['value' => $subscriber, 'comparison' => L('true'), 'then' => L('primary'), 'else' => L('secondary')]),
              'note' => A('equals', ['value' => $subscriber, 'comparison' => L('true'), 'then' => L('Free to read this week. Every subscriber story from $4 a month.'), 'else' => L('The day\'s top stories in your inbox at 7 AM. Free.')]),
            ]),
          ],
        ]),
        C('panel', ['heading' => 'About this article'], [
          'content' => [
            C('fact', [
              'label' => 'Format',
              'icon' => 'tag',
              'value' => $type,
              // Tells readers what each article type means.
              'detail' => A('mapping', ['value' => $type, 'cases' => L([
                'Analysis' => 'Context and interpretation from a specialist reporter.',
                'Opinion' => 'The author\'s own view, not the newsroom\'s.',
                'Live' => 'Short updates, added as events unfold.',
                'Feature' => 'An in-depth look at a person, a place or an idea.',
                'Sponsored' => 'Paid for by an advertiser. Not written by our newsroom.',
              ]), 'default' => L('Reported and verified by our newsroom.')]),
            ]),
            C('fact', [
              'label' => 'Published',
              'icon' => 'calendar',
              'value' => A('format_date', ['date' => $published, 'format' => L('story_date')]),
              'detail' => A('format_date', ['date' => $published, 'format' => L('story_clock')]),
            ]),
            // Same shape as Published. A fact hides itself without a value:
            // no Is set needed here.
            C('fact', [
              'label' => 'Last updated',
              'icon' => 'clock',
              'value' => A('format_date', ['date' => F('Updated'), 'format' => L('story_date')]),
              'detail' => A('format_date', ['date' => F('Updated'), 'format' => L('story_clock')]),
            ]),
            C('fact', ['label' => 'Sponsor', 'icon' => 'briefcase', 'value' => F('Sponsor')]),
            // A section is a list value, not a link: a mapping gives every
            // section its landing page.
            C('action', [
              'label' => A('combine', [L('More from '), F('Section')]),
              'href' => A('mapping', ['value' => F('Section'), 'cases' => L([
                'City' => 'https://example.com/city',
                'Business' => 'https://example.com/business',
                'Culture' => 'https://example.com/culture',
                'Weather' => 'https://example.com/weather',
              ]), 'default' => L('https://example.com/latest')]),
              'variant' => 'quiet',
            ]),
          ],
        ]),
      ],
    ]),
  ],
];
