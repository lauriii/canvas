<?php

/**
 * @file
 * Showcase vertical: stays (vacation rentals and guesthouse rooms).
 *
 * The components know nothing about rentals. Transforms bridge the content
 * model (availability, rates, counts, dates, yes/no fields) to presentational
 * props: tones, visibility, labels and sentences.
 */

declare(strict_types=1);

$availability = F('Availability');

return [
  'bundle' => 'stay',
  'label' => 'Stay',
  'date_formats' => [
    'stay_day' => ['Stay day', 'l, F j'],
    'stay_year' => ['Stay year', 'Y'],
  ],
  'fields' => [
    'field_stay_type' => ['type' => 'list_string', 'label' => 'Property type', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['cabin' => 'Entire cabin', 'cottage' => 'Entire cottage', 'apartment' => 'Entire apartment', 'villa' => 'Entire villa', 'room' => 'Private room', 'hotel' => 'Hotel room']]],
    'field_stay_location' => ['type' => 'string', 'label' => 'Location', 'required' => TRUE],
    'field_stay_availability' => ['type' => 'list_string', 'label' => 'Availability', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['available' => 'Available', 'few_dates' => 'Few dates left', 'booked' => 'Fully booked', 'opening' => 'Opening soon']]],
    'field_stay_available_from' => ['type' => 'datetime', 'label' => 'Available from', 'storage_settings' => ['datetime_type' => 'date']],
    'field_stay_rate' => ['type' => 'integer', 'label' => 'Nightly rate', 'required' => TRUE],
    'field_stay_offer_rate' => ['type' => 'integer', 'label' => 'Offer rate'],
    'field_stay_offer_name' => ['type' => 'string', 'label' => 'Offer name'],
    'field_stay_offer_ends' => ['type' => 'datetime', 'label' => 'Offer ends', 'storage_settings' => ['datetime_type' => 'date']],
    'field_stay_guests' => ['type' => 'integer', 'label' => 'Guests', 'required' => TRUE],
    'field_stay_bedrooms' => ['type' => 'integer', 'label' => 'Bedrooms', 'required' => TRUE],
    'field_stay_bathrooms' => ['type' => 'integer', 'label' => 'Bathrooms', 'required' => TRUE],
    'field_stay_min_nights' => ['type' => 'integer', 'label' => 'Minimum stay', 'required' => TRUE],
    'field_stay_rating' => ['type' => 'float', 'label' => 'Guest rating'],
    'field_stay_reviews' => ['type' => 'integer', 'label' => 'Review count'],
    'field_stay_distinction' => ['type' => 'list_string', 'label' => 'Distinction', 'storage_settings' => ['allowed_values' => ['favorite' => 'Guest favorite', 'top_rated' => 'Top rated', 'rare' => 'Rare find']]],
    'field_stay_instant' => ['type' => 'boolean', 'label' => 'Instant booking'],
    'field_stay_pets' => ['type' => 'boolean', 'label' => 'Pets welcome'],
    'field_stay_checkin' => ['type' => 'string', 'label' => 'Check-in time'],
    'field_stay_checkout' => ['type' => 'string', 'label' => 'Check-out time'],
    'field_stay_arrival' => ['type' => 'text_long', 'label' => 'Arrival instructions'],
    'field_stay_cancellation' => ['type' => 'list_string', 'label' => 'Cancellation policy', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['flexible' => 'Flexible', 'moderate' => 'Moderate', 'strict' => 'Strict']]],
    'field_stay_host_since' => ['type' => 'datetime', 'label' => 'Host since', 'required' => TRUE, 'storage_settings' => ['datetime_type' => 'date']],
    'field_stay_booking_url' => ['type' => 'link', 'label' => 'Booking link'],
    'field_stay_summary' => ['type' => 'string', 'label' => 'Summary', 'storage_settings' => ['max_length' => 255]],
    'field_stay_description' => ['type' => 'text_long', 'label' => 'Description', 'required' => TRUE],
    'field_image' => ['type' => 'image', 'label' => 'Image'],
  ],
  // Bylines read the host's name and picture.
  'anonymous_permissions' => ['access user profiles'],
  'users' => [
    ['name' => 'Noor Jacobs', 'user_picture' => ['file' => 'images/stay-host-noor.jpg', 'alt' => 'Noor Jacobs']],
    ['name' => 'Rowan Kerr', 'user_picture' => ['file' => 'images/stay-host-rowan.jpg', 'alt' => 'Rowan Kerr']],
    ['name' => 'Tove Hallberg', 'user_picture' => ['file' => 'images/stay-host-tove.jpg', 'alt' => 'Tove Hallberg']],
    ['name' => 'Maia Thornton', 'user_picture' => ['file' => 'images/stay-host-maia.jpg', 'alt' => 'Maia Thornton']],
    ['name' => 'Elena and Marco Bianchi', 'user_picture' => ['file' => 'images/stay-host-bianchi.jpg', 'alt' => 'Elena and Marco Bianchi']],
    // A host without a profile picture: the byline shows an initial.
    ['name' => 'Chiara Venier'],
    ['name' => 'June Abbott', 'user_picture' => ['file' => 'images/stay-host-june.jpg', 'alt' => 'June Abbott']],
    ['name' => 'Eleni Markou', 'user_picture' => ['file' => 'images/stay-host-eleni.jpg', 'alt' => 'Eleni Markou']],
  ],
  'nodes' => [
    // Available, bookable at once.
    [
      'title' => 'Canal Loft at the Old Rope Quay',
      'uid' => 'Noor Jacobs',
      'created' => '-14 months',
      'field_stay_type' => 'apartment',
      'field_stay_location' => 'Bruges, Belgium',
      'field_stay_availability' => 'available',
      'field_stay_rate' => 185,
      'field_stay_guests' => 2,
      'field_stay_bedrooms' => 1,
      'field_stay_bathrooms' => 1,
      'field_stay_min_nights' => 2,
      'field_stay_rating' => 4.6,
      'field_stay_reviews' => 64,
      'field_stay_instant' => TRUE,
      'field_stay_pets' => FALSE,
      'field_stay_checkin' => '3:00 PM',
      'field_stay_checkout' => '11:00 AM',
      'field_stay_arrival' => '<p>The house is on a car-free quay. Park at the station garage, a ten-minute walk away, or take bus 4 to the Rope Quay stop. The key safe is to the left of the green door, and its code arrives by text message on the morning of your stay.</p>',
      'field_stay_cancellation' => 'flexible',
      'field_stay_host_since' => '2019-04-12',
      'field_stay_booking_url' => ['uri' => 'https://example.com/stays/canal-loft/book'],
      'field_stay_summary' => 'A bright top-floor loft above a quiet canal, five minutes on foot from the market square.',
      'field_stay_description' => '<p>The loft fills the top floor of a 17th-century merchant house. Three tall windows look straight down the canal, and the morning light reaches the breakfast table before the first boats go by.</p><p>Inside you find oak floors, a walk-in rain shower and a kitchen that is stocked for real cooking. Two bicycles wait in the hallway downstairs.</p><h3>What guests love</h3><ul><li>The window seat over the water</li><li>Fresh bread from the bakery next door on your first morning</li><li>Quiet nights: the quay is closed to cars</li></ul>',
      'field_image' => ['file' => 'images/stay-canal.jpg', 'alt' => 'Row of old houses along a canal, with small boats moored at the quay'],
    ],
    // A seasonal offer rate that undercuts the regular rate.
    [
      'title' => 'Cliffside Fisherman\'s Cottage',
      'uid' => 'Rowan Kerr',
      'created' => '-3 years',
      'field_stay_type' => 'cottage',
      'field_stay_location' => 'Isle of Skye, Scotland',
      'field_stay_availability' => 'available',
      'field_stay_rate' => 240,
      'field_stay_offer_rate' => 192,
      'field_stay_offer_name' => 'Winter escape rate',
      'field_stay_offer_ends' => sc_date('+16 days', 'Y-m-d'),
      'field_stay_guests' => 4,
      'field_stay_bedrooms' => 2,
      'field_stay_bathrooms' => 1,
      'field_stay_min_nights' => 3,
      'field_stay_rating' => 4.9,
      'field_stay_reviews' => 128,
      'field_stay_distinction' => 'favorite',
      'field_stay_instant' => FALSE,
      'field_stay_pets' => FALSE,
      'field_stay_checkin' => '4:00 PM',
      'field_stay_arrival' => '<p>Follow the single-track road to its end and park beside the stone wall. The last 200 meters are a gravel path, so bring shoes that can get wet. The door is unlocked and the stove is lit before you arrive.</p>',
      'field_stay_cancellation' => 'moderate',
      'field_stay_host_since' => '2017-06-01',
      'field_stay_booking_url' => ['uri' => 'https://example.com/stays/cliffside-cottage/book'],
      'field_stay_summary' => 'A whitewashed cottage under the cliffs, with a peat stove and the sea at the end of the garden.',
      'field_stay_description' => '<p>Built for a herring fisherman in the 1880s and restored by hand, the cottage sits where the road ends. The living room has a peat stove, deep armchairs and a shelf of well-thumbed walking guides.</p><p>Seals haul out on the rocks at low tide, and on clear nights you can follow the Milky Way from the bench by the door.</p><h3>Good for</h3><ul><li>Long coastal walks straight from the gate</li><li>Storm watching from the window seat</li><li>Switching off: there is no television, and the phone signal is patchy</li></ul><blockquote>We came for three nights and stayed for six.</blockquote>',
      'field_image' => ['file' => 'images/stay-cottage.jpg', 'alt' => 'Black-and-white photo of whitewashed cottages on a rocky shore below a cliff'],
    ],
    // Fully booked, with the date on which booking reopens. No check-in times
    // and no arrival instructions: the template falls back to the house
    // defaults.
    [
      'title' => 'Orchard Barn in Österlen',
      'uid' => 'Tove Hallberg',
      'created' => '-5 years',
      'field_stay_type' => 'cabin',
      'field_stay_location' => 'Österlen, Sweden',
      'field_stay_availability' => 'booked',
      'field_stay_available_from' => sc_date('+10 weeks +3 days', 'Y-m-d'),
      'field_stay_rate' => 160,
      'field_stay_guests' => 5,
      'field_stay_bedrooms' => 2,
      'field_stay_bathrooms' => 1,
      'field_stay_min_nights' => 2,
      'field_stay_rating' => 4.7,
      'field_stay_reviews' => 212,
      'field_stay_distinction' => 'rare',
      'field_stay_instant' => FALSE,
      'field_stay_pets' => FALSE,
      'field_stay_cancellation' => 'moderate',
      'field_stay_host_since' => '2015-03-20',
      'field_stay_booking_url' => ['uri' => 'https://example.com/stays/orchard-barn/book'],
      'field_stay_summary' => 'A timber barn among old apple trees, rebuilt as a light-filled cabin for five.',
      'field_stay_description' => '<p>The barn stood empty for forty years before it became a place to stay. The beams and the wide plank floor are original. The glass gable, the sauna and the long kitchen table are new.</p><p>In autumn you pick your own apples for breakfast. In summer the meadow is mown into paths that lead down to a swimming pond.</p><h3>On the farm</h3><ul><li>Wood-fired sauna with a view of the orchard</li><li>Sleeping loft for children, reached by a ship ladder</li><li>Farm shop with bread, eggs and cider at the end of the lane</li></ul>',
      'field_image' => ['file' => 'images/stay-barn.jpg', 'alt' => 'Wooden barn at the edge of a meadow with bare fruit trees, the sun low behind it'],
    ],
    // Opening soon: a future date, no reviews yet.
    [
      'title' => 'Stillwater Boathouse',
      'uid' => 'Maia Thornton',
      'created' => '-9 days',
      'field_stay_type' => 'cabin',
      'field_stay_location' => 'Lake Hawea, New Zealand',
      'field_stay_availability' => 'opening',
      'field_stay_available_from' => sc_date('+3 weeks +3 days', 'Y-m-d'),
      'field_stay_rate' => 210,
      'field_stay_guests' => 2,
      'field_stay_bedrooms' => 1,
      'field_stay_bathrooms' => 1,
      'field_stay_min_nights' => 2,
      'field_stay_instant' => FALSE,
      'field_stay_pets' => FALSE,
      'field_stay_checkin' => '2:00 PM',
      'field_stay_checkout' => '10:00 AM',
      'field_stay_cancellation' => 'flexible',
      'field_stay_host_since' => '2021-11-05',
      'field_stay_booking_url' => ['uri' => 'https://example.com/stays/stillwater-boathouse/notify'],
      'field_stay_summary' => 'Sleep above the water in a converted boathouse, with a canoe tied up at your door.',
      'field_stay_description' => '<p>The boathouse sits on its own jetty in a sheltered bay. Downstairs, a canoe and two paddleboards hang where the fishing boat used to be. Upstairs, one large room opens onto a deck over the water.</p><p>We are finishing the outdoor shower and the wood stove now, and the first guests arrive this season.</p><h3>What is waiting for you</h3><ul><li>A private jetty with a swimming ladder</li><li>Canoe, paddleboards and life jackets</li><li>No road noise: the nearest neighbor is across the bay</li></ul>',
      'field_image' => ['file' => 'images/stay-boathouse.jpg', 'alt' => 'Wooden boathouse deck over a calm, misty lake with forested hills behind'],
    ],
    // Everything singular: one guest, a one-night minimum. A new listing
    // without reviews, a room instead of an entire place and a host without a
    // picture. The host takes requests: no instant booking and no booking link
    // of its own, so the button falls back to the general request form.
    [
      'title' => 'Courtyard Room on Laundry Lane',
      'uid' => 'Chiara Venier',
      'created' => '-4 days',
      'field_stay_type' => 'room',
      'field_stay_location' => 'Cannaregio, Venice',
      'field_stay_availability' => 'available',
      'field_stay_rate' => 95,
      'field_stay_guests' => 1,
      'field_stay_bedrooms' => 1,
      'field_stay_bathrooms' => 1,
      'field_stay_min_nights' => 1,
      'field_stay_instant' => FALSE,
      'field_stay_pets' => FALSE,
      'field_stay_checkout' => '10:00 AM',
      'field_stay_arrival' => '<p>From the water bus stop, cross the iron bridge and take the second lane on the left. Ring the bell marked "Guesthouse". Someone is at the desk until nine in the evening. For a later arrival, tell us your time and we leave a key in the lockbox.</p>',
      'field_stay_cancellation' => 'flexible',
      'field_stay_host_since' => sc_date('-4 days', 'Y-m-d'),
      'field_stay_summary' => 'A quiet single room in a family guesthouse, on a lane where the washing still dries overhead.',
      'field_stay_description' => '<p>The room is on the first floor of a small guesthouse and looks onto a walled courtyard with a fig tree. It has its own bathroom, a writing desk and shutters that keep out the afternoon heat.</p><p>Breakfast is served downstairs between eight and ten: coffee, pastries from the corner bakery and fruit from the market.</p><h3>In the house</h3><ul><li>Private bathroom with a walk-in shower</li><li>Shared kitchen and courtyard</li><li>Seven minutes on foot from the nearest water bus stop</li></ul>',
      'field_image' => ['file' => 'images/stay-guesthouse.jpg', 'alt' => 'Laundry hanging on lines across a quiet lane between red and yellow houses'],
    ],
    // Pet friendly, with only a few dates left, the first free night as a
    // date and a strict policy.
    [
      'title' => 'Cypress Hill Farmhouse',
      'uid' => 'Elena and Marco Bianchi',
      'created' => '-8 years',
      'field_stay_type' => 'villa',
      'field_stay_location' => 'Val d\'Orcia, Italy',
      'field_stay_availability' => 'few_dates',
      'field_stay_available_from' => sc_date('+5 weeks +2 days', 'Y-m-d'),
      'field_stay_rate' => 420,
      'field_stay_guests' => 8,
      'field_stay_bedrooms' => 4,
      'field_stay_bathrooms' => 3,
      'field_stay_min_nights' => 5,
      'field_stay_rating' => 4.8,
      'field_stay_reviews' => 39,
      'field_stay_distinction' => 'top_rated',
      'field_stay_instant' => FALSE,
      'field_stay_pets' => TRUE,
      'field_stay_checkin' => '4:00 PM',
      'field_stay_checkout' => '10:00 AM',
      'field_stay_arrival' => '<p>The last two kilometers are an unpaved farm track. Drive slowly: any car can manage it. The gate opens with the code we send on the day of arrival, and Elena or Marco meets you at the house to show you around.</p>',
      'field_stay_cancellation' => 'strict',
      'field_stay_host_since' => '2012-05-18',
      'field_stay_booking_url' => ['uri' => 'https://example.com/stays/cypress-hill-farmhouse/book'],
      'field_stay_summary' => 'A stone farmhouse on its own hill, with four bedrooms, a pool and room for the dog.',
      'field_stay_description' => '<p>The farmhouse crowns a hill of wheat fields, at the end of a cypress-lined track. Thick stone walls keep the four bedrooms cool, and the kitchen opens onto a pergola with a table for twelve.</p><p>A fenced garden and a shaded kennel make this an easy place to bring a dog. The pool is open from May to October.</p><h3>On the estate</h3><ul><li>Salt-water pool with a view of the valley</li><li>Wood-fired pizza oven and outdoor kitchen</li><li>Olive oil and wine from the farm, waiting on the table</li></ul>',
      'field_image' => ['file' => 'images/stay-farmhouse.jpg', 'alt' => 'Farmhouse among cypress trees on top of a hill of plowed fields'],
    ],
    // Opening soon, but the host has not set a date yet: the notice falls
    // back to "soon" and the date fact is not shown.
    [
      'title' => 'The Lantern Tower',
      'uid' => 'June Abbott',
      'created' => '-2 days',
      'field_stay_type' => 'cottage',
      'field_stay_location' => 'Bear Lake, Idaho',
      'field_stay_availability' => 'opening',
      'field_stay_rate' => 175,
      'field_stay_guests' => 4,
      'field_stay_bedrooms' => 2,
      'field_stay_bathrooms' => 1,
      'field_stay_min_nights' => 3,
      'field_stay_instant' => FALSE,
      'field_stay_pets' => TRUE,
      'field_stay_checkin' => '4:00 PM',
      'field_stay_cancellation' => 'moderate',
      'field_stay_host_since' => '2023-08-14',
      'field_stay_booking_url' => ['uri' => 'https://example.com/stays/lantern-tower/notify'],
      'field_stay_summary' => 'Three round rooms stacked in a small stone lighthouse, with a walk-around balcony at the top.',
      'field_stay_description' => '<p>The tower was built as a landmark for boats on the lake and never needed a keeper. We bought it empty and are fitting it out floor by floor: a kitchen at the bottom, two bedrooms above it, and a lantern room with a reading bench under the glass.</p><p>The stairs and the lower floors are finished. The lantern room is waiting for its new windows, and we set an opening date as soon as they are in.</p><h3>What is waiting for you</h3><ul><li>A balcony that runs all the way around the lantern room</li><li>Open hills in every direction, and dark skies at night</li><li>A fenced yard: dogs are welcome</li></ul>',
      'field_image' => ['file' => 'images/stay-lighthouse.jpg', 'alt' => 'Black-and-white photo of a small stone lighthouse on a pile of rocks under a streaked sky'],
    ],
    // Fully booked without a reopening date: the notice falls back to words
    // and the date fact is not shown. A hotel room with exactly one review.
    [
      'title' => 'Terrace Room below the Windmill',
      'uid' => 'Eleni Markou',
      'created' => '-5 weeks',
      'field_stay_type' => 'hotel',
      'field_stay_location' => 'Oia, Santorini',
      'field_stay_availability' => 'booked',
      'field_stay_rate' => 230,
      'field_stay_guests' => 2,
      'field_stay_bedrooms' => 1,
      'field_stay_bathrooms' => 1,
      'field_stay_min_nights' => 2,
      'field_stay_rating' => 5.0,
      'field_stay_reviews' => 1,
      'field_stay_instant' => FALSE,
      'field_stay_pets' => FALSE,
      'field_stay_checkin' => '2:00 PM',
      'field_stay_checkout' => '11:00 AM',
      'field_stay_arrival' => '<p>Cars stop at the village square. From there it is 120 steps down to the hotel, and a porter meets you at the square to carry your bags. Tell us your ferry or flight and we arrange the transfer.</p>',
      'field_stay_cancellation' => 'strict',
      'field_stay_host_since' => '2020-04-02',
      'field_stay_booking_url' => ['uri' => 'https://example.com/stays/terrace-room/book'],
      'field_stay_summary' => 'A whitewashed room with its own terrace, a few steps below the old windmill.',
      'field_stay_description' => '<p>The room is one of six in a small family hotel cut into the hillside. A blue door opens onto a private terrace with two sunbeds, and the sea fills the view from the bed.</p><p>Breakfast comes to your terrace on a tray. We opened the room this season, and every night of it was taken within a week.</p><h3>In the hotel</h3><ul><li>Private terrace with a sea view</li><li>Breakfast served at your door</li><li>A shared plunge pool on the level below</li></ul>',
      'field_image' => ['file' => 'images/stay-village.jpg', 'alt' => 'Whitewashed houses, a domed church and two windmills on a hillside above the sea'],
    ],
  ],
  'template' => [
    C('page-hero', [
      'eyebrow' => A('combine', [F('Property type'), L(' · '), F('Location')]),
      'heading' => F('Title'),
      // Three number fields become one line. "2 bed · 1 bath" is the usual
      // shorthand, and it reads correctly for any count.
      'meta' => A('combine', [L('Sleeps '), F('Guests'), L(' · '), F('Bedrooms'), L(' bed · '), F('Bathrooms'), L(' bath')]),
      'lede' => F('Summary'),
      // Canvas exposes a list field by its label: the badge shows it as is,
      // and a mapping turns it into a color. Four states, four colors: gray
      // for a stay that cannot be booked, like its disabled button.
      'badge' => $availability,
      'badge_tone' => A('mapping', ['value' => $availability, 'cases' => L(['Few dates left' => 'caution', 'Fully booked' => 'neutral', 'Opening soon' => 'accent']), 'default' => L('positive')]),
      'image' => F('Image'),
      'theme' => 'paper',
    ]),
    C('split', [], [
      'main' => [
        C('cluster', [], [
          'items' => [
            // The pill renders nothing for a stay without a distinction.
            C('pill', [
              'visible' => TRUE,
              'text' => F('Distinction'),
              'tone' => A('mapping', ['value' => F('Distinction'), 'cases' => L(['Guest favorite' => 'accent', 'Top rated' => 'positive']), 'default' => L('neutral')]),
            ]),
            // "Rated 4.9 out of 5". Without a rating the literal text would be
            // left on its own, so the pill is hidden instead.
            C('pill', [
              'visible' => A('is_set', ['value' => F('Guest rating')]),
              'text' => A('combine', [L('Rated '), F('Guest rating'), L(' out of 5')]),
            ]),
            // "128 reviews" but "1 review". Rating and review count are both
            // optional, and Is set tests one field: each pill is guarded by
            // the field it prints, so no combination leaves a gap.
            C('pill', [
              'visible' => A('is_set', ['value' => F('Review count')]),
              'text' => A('combine', [F('Review count'), L(' '), A('equals', ['value' => F('Review count'), 'comparison' => L('1'), 'then' => L('review'), 'else' => L('reviews')])]),
            ]),
            // The opposite test: a stay nobody has reviewed yet. The pill
            // says how fresh it is: "New listing · added 4 days ago".
            C('pill', [
              'visible' => A('is_set', ['value' => F('Guest rating'), 'negate' => L(TRUE)]),
              'tone' => 'positive',
              'text' => A('combine', [L('New listing · added '), A('format_date', ['date' => F('Authored on'), 'format' => L('relative')])]),
            ]),
            // A yes/no field needs no transform to show or hide a pill.
            C('pill', ['visible' => F('Pets welcome'), 'tone' => 'positive', 'text' => 'Pets welcome']),
          ],
        ]),
        C('notice', [
          'visible' => A('equals', ['value' => $availability, 'comparison' => L('Opening soon'), 'then' => L(TRUE), 'else' => L(FALSE)]),
          'tone' => 'accent',
          'heading' => 'Almost ready for guests.',
          // Three steps: a countdown from the date, "soon" for a stay
          // without one, then the sentence: "First stays begin in 3 weeks."
          // or "First stays begin soon."
          // The heading is a required prop, where a date step only offers
          // required fields, so the sentence lives in the optional text.
          'text' => A('combine', [L('First stays begin '), A('fallback', ['value' => A('format_date', ['date' => F('Available from'), 'format' => L('relative')]), 'default' => L('soon')]), L('. Ask to be notified and you get first pick of the dates.')]),
        ]),
        C('notice', [
          'visible' => A('equals', ['value' => $availability, 'comparison' => L('Fully booked'), 'then' => L(TRUE), 'else' => L(FALSE)]),
          'tone' => 'neutral',
          'heading' => 'Fully booked for now.',
          // The same three steps, with the date written out. For this state
          // the date is the day on which booking reopens.
          'text' => A('combine', [L('Booking reopens '), A('fallback', ['value' => A('format_date', ['date' => F('Available from'), 'format' => L('stay_day')]), 'default' => L('as soon as the host adds new dates')]), L('. Until then, every night is taken.')]),
        ]),
        C('prose', ['heading' => 'About this stay', 'text' => F('Description')]),
        C('prose', [
          'heading' => 'Getting there',
          // Hosts who wrote no arrival instructions get the house standard.
          'text' => A('fallback', ['value' => F('Arrival instructions'), 'default' => L('<p>Your host sends directions, parking details and a door code by email three days before check-in.</p>')]),
        ]),
        C('byline', [
          'prefix' => 'Hosted by',
          // A required prop only accepts required fields; a fallback lifts that.
          'name' => A('fallback', ['value' => F('Authored by → User → Name'), 'default' => L('Your host')]),
          'image' => F('Authored by → User → Picture'),
          // Only the year of a full date: "Hosting since 2017".
          'detail' => A('combine', [L('Hosting since '), A('format_date', ['date' => F('Host since'), 'format' => L('stay_year')])]),
        ]),
      ],
      'aside' => [
        C('panel', [
          'heading' => 'Reserve',
          'tone' => A('mapping', ['value' => $availability, 'cases' => L(['Few dates left' => 'caution', 'Opening soon' => 'accent']), 'default' => L('neutral')]),
        ], [
          'content' => [
            C('price-tag', [
              'label' => F('Offer name'),
              // The offer rate wins while there is one, and the regular rate
              // is struck through next to it.
              'amount' => A('fallback', ['value' => F('Offer rate'), 'default' => F('Nightly rate')]),
              'compare_at' => F('Nightly rate'),
              'show_compare' => A('is_set', ['value' => F('Offer rate')]),
              'suffix' => 'per night',
            ]),
            C('cluster', [], [
              'items' => [
                // "Offer ends in 2 weeks": a deadline as a countdown.
                C('pill', [
                  'visible' => A('is_set', ['value' => F('Offer ends')]),
                  'tone' => 'accent',
                  'text' => A('combine', [L('Offer ends '), A('format_date', ['date' => F('Offer ends'), 'format' => L('relative')])]),
                ]),
                C('pill', ['visible' => F('Instant booking'), 'tone' => 'positive', 'text' => 'Instant booking']),
              ],
            ]),
            C('action', [
              'label' => A('mapping', ['value' => $availability, 'cases' => L(['Few dates left' => 'Reserve one of the last dates', 'Fully booked' => 'No dates available', 'Opening soon' => 'Notify me when booking opens']), 'default' => L('Check dates and reserve')]),
              // A stay without a booking link of its own goes to the general
              // request form.
              'href' => A('fallback', ['value' => F('Booking link'), 'default' => L('https://example.com/booking-request')]),
              'variant' => A('equals', ['value' => $availability, 'comparison' => L('Opening soon'), 'then' => L('secondary'), 'else' => L('primary')]),
              // A fully booked stay is a dead end until booking reopens.
              'disabled' => A('equals', ['value' => $availability, 'comparison' => L('Fully booked'), 'then' => L(TRUE), 'else' => L(FALSE)]),
              // The default holds with and without instant booking.
              'note' => A('mapping', ['value' => $availability, 'cases' => L(['Few dates left' => 'Only a handful of nights remain this season.', 'Fully booked' => 'Check back when booking reopens.', 'Opening soon' => 'One email, on the day the calendar opens.']), 'default' => L('Pick your dates on the next step. Nothing is charged today.')]),
            ]),
          ],
        ]),
        C('panel', ['heading' => 'Good to know'], [
          'content' => [
            // Only stays with a date show this fact, and its label says what
            // the date means for the availability.
            C('fact', [
              'label' => A('mapping', ['value' => $availability, 'cases' => L(['Fully booked' => 'Booking reopens', 'Opening soon' => 'First stays']), 'default' => L('Next available night')]),
              'icon' => 'calendar',
              'value' => A('format_date', ['date' => F('Available from'), 'format' => L('stay_day')]),
              'detail' => A('format_date', ['date' => F('Available from'), 'format' => L('relative')]),
            ]),
            C('fact', [
              'label' => 'Check-in',
              'icon' => 'clock',
              // The house default applies when the host set no time.
              'value' => A('combine', [L('From '), A('fallback', ['value' => F('Check-in time'), 'default' => L('3:00 PM')])]),
              'detail' => A('combine', [L('Check-out by '), A('fallback', ['value' => F('Check-out time'), 'default' => L('11:00 AM')])]),
            ]),
            C('fact', [
              'label' => 'Minimum stay',
              'icon' => 'briefcase',
              // "1 night" but "3 nights": the number 1 equals the text "1".
              'value' => A('combine', [F('Minimum stay'), L(' '), A('equals', ['value' => F('Minimum stay'), 'comparison' => L('1'), 'then' => L('night'), 'else' => L('nights')])]),
            ]),
            C('fact', [
              'label' => 'The space',
              'icon' => 'user',
              // "Entire cabin", "Entire villa" … share a prefix that rooms
              // lack. The other text holds for a private room and a hotel room.
              'value' => A('contains', ['text' => F('Property type'), 'needle' => L('Entire'), 'position' => L('starts_with'), 'then' => L('The whole place is yours'), 'else' => L('A room of your own')]),
              // "Up to 4 guests" but "Up to 1 guest".
              'detail' => A('combine', [L('Up to '), F('Guests'), L(' '), A('equals', ['value' => F('Guests'), 'comparison' => L('1'), 'then' => L('guest'), 'else' => L('guests')])]),
            ]),
            C('fact', [
              'label' => 'Pets',
              'icon' => 'tag',
              // A yes/no field becomes words.
              'value' => A('equals', ['value' => F('Pets welcome'), 'comparison' => L('true'), 'then' => L('Dogs and cats welcome'), 'else' => L('Not suitable for pets')]),
            ]),
            C('fact', [
              'label' => 'Cancellation',
              'icon' => 'wallet',
              'value' => F('Cancellation policy'),
              // One word in the content model, a full sentence for the guest.
              'detail' => A('mapping', ['value' => F('Cancellation policy'), 'cases' => L(['Flexible' => 'Full refund until 24 hours before check-in.', 'Moderate' => 'Full refund until five days before check-in.', 'Strict' => 'Half of the stay is refunded until two weeks before check-in.'])]),
            ]),
          ],
        ]),
      ],
    ]),
  ],
];
