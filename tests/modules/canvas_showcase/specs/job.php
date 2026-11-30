<?php

/**
 * @file
 * Showcase vertical: job postings on a careers site.
 *
 * The components know nothing about hiring. Transforms bridge the content
 * model (posting status, work arrangement, salary band, deadline, booleans)
 * to presentational props: tones, labels, visibility and disabled states.
 */

declare(strict_types=1);

$status = F('Posting status');
$arrangement = F('Work arrangement');
$type = F('Employment type');
$department = F('Department');
$deadline = F('Application deadline');

return [
  'bundle' => 'job',
  'label' => 'Job posting',
  'date_formats' => [
    'job_day' => ['Job posting day', 'F j, Y'],
  ],
  'fields' => [
    'field_job_department' => ['type' => 'list_string', 'label' => 'Department', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['engineering' => 'Engineering', 'design' => 'Design', 'data' => 'Data', 'customer_success' => 'Customer Success', 'marketing' => 'Marketing']]],
    // Left empty for fully remote roles.
    'field_job_location' => ['type' => 'string', 'label' => 'Office location'],
    'field_job_arrangement' => ['type' => 'list_string', 'label' => 'Work arrangement', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['onsite' => 'On-site', 'hybrid' => 'Hybrid', 'remote_europe' => 'Remote (Europe)', 'remote_worldwide' => 'Remote (worldwide)']]],
    'field_job_type' => ['type' => 'list_string', 'label' => 'Employment type', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['full_time' => 'Full-time', 'part_time' => 'Part-time', 'contract' => 'Contract', 'internship' => 'Internship']]],
    'field_job_level' => ['type' => 'list_string', 'label' => 'Seniority', 'storage_settings' => ['allowed_values' => ['entry' => 'Entry level', 'mid' => 'Mid-level', 'senior' => 'Senior level', 'staff' => 'Staff level', 'manager' => 'People manager']]],
    'field_job_hours' => ['type' => 'integer', 'label' => 'Weekly hours', 'required' => TRUE],
    'field_job_status' => ['type' => 'list_string', 'label' => 'Posting status', 'required' => TRUE, 'storage_settings' => ['allowed_values' => ['open' => 'Open', 'closing' => 'Closing soon', 'closed' => 'Closed']]],
    // Left empty for roles that stay open until they are filled.
    'field_job_deadline' => ['type' => 'datetime', 'label' => 'Application deadline', 'storage_settings' => ['datetime_type' => 'date']],
    // Left empty when the salary is not disclosed.
    'field_job_salary_min' => ['type' => 'integer', 'label' => 'Salary from'],
    'field_job_salary_max' => ['type' => 'integer', 'label' => 'Salary to'],
    'field_job_currency' => ['type' => 'list_string', 'label' => 'Salary currency', 'storage_settings' => ['allowed_values' => ['eur' => 'EUR', 'usd' => 'USD', 'gbp' => 'GBP']]],
    'field_job_apply' => ['type' => 'link', 'label' => 'Application link'],
    'field_job_visa' => ['type' => 'boolean', 'label' => 'Visa sponsorship'],
    'field_job_relocation' => ['type' => 'boolean', 'label' => 'Relocation support'],
    'field_job_summary' => ['type' => 'string', 'label' => 'Summary', 'storage_settings' => ['max_length' => 255]],
    'field_job_description' => ['type' => 'text_long', 'label' => 'Description', 'required' => TRUE],
    'field_image' => ['type' => 'image', 'label' => 'Image'],
  ],
  // The hiring manager byline reads the author's name and picture.
  'anonymous_permissions' => ['access user profiles'],
  'users' => [
    ['name' => 'Sofia Marchetti', 'user_picture' => ['file' => 'images/job-person-sofia.jpg', 'alt' => 'Sofia Marchetti']],
    ['name' => 'Daniel Brandt', 'user_picture' => ['file' => 'images/job-person-daniel.jpg', 'alt' => 'Daniel Brandt']],
    ['name' => 'Hana Kobayashi', 'user_picture' => ['file' => 'images/job-person-hana.jpg', 'alt' => 'Hana Kobayashi']],
    // No picture: the byline falls back to an initial.
    ['name' => 'Amara Osei'],
  ],
  'nodes' => [
    // Deadlines are date-only, so "in 3 weeks" counts whole weeks up to the
    // start of that day. Each offset lands inside a unit, not on its edge, so
    // the countdown and the date beside it agree.
    // Open, everything filled in.
    [
      'title' => 'Senior Product Designer',
      'uid' => 'Sofia Marchetti',
      'created' => '-3 days',
      'field_job_department' => 'design',
      'field_job_location' => 'Lisbon, Portugal',
      'field_job_arrangement' => 'hybrid',
      'field_job_type' => 'full_time',
      'field_job_level' => 'senior',
      'field_job_hours' => 40,
      'field_job_status' => 'open',
      'field_job_deadline' => sc_date('+3 weeks 2 days', 'Y-m-d'),
      'field_job_salary_min' => 68000,
      'field_job_salary_max' => 85000,
      'field_job_currency' => 'eur',
      'field_job_apply' => ['uri' => 'https://example.com/careers/senior-product-designer/apply'],
      'field_job_visa' => TRUE,
      'field_job_relocation' => TRUE,
      'field_job_summary' => 'Own the design of the dispatch console, the screen where route planners spend most of their working day.',
      'field_job_description' => '<p>Three thousand delivery fleets plan their mornings in our dispatch console. You own its design: you work in a squad with a product manager and five engineers, and you have a direct line to the planners who use what you ship.</p><h3>What you will do</h3><ul><li>Lead design for one product area, from research to release</li><li>Prototype interactions and test them with planners every two weeks</li><li>Contribute components and patterns to our shared design system</li></ul><h3>What you bring</h3><ul><li>Five or more years designing complex, data-heavy web applications</li><li>A portfolio that shows your process, not only the final screens</li><li>Comfort reading front-end code and pairing with engineers</li></ul><blockquote>Design here means sitting next to dispatchers at 6 AM and fixing what slows them down.</blockquote>',
      'field_image' => ['file' => 'images/job-sketchbook.jpg', 'alt' => 'Laptop next to an open notebook with interface sketches and a film camera'],
    ],
    // Closing soon: the deadline is about a week away.
    [
      'title' => 'Staff Backend Engineer',
      'uid' => 'Daniel Brandt',
      'created' => '-4 weeks',
      'field_job_department' => 'engineering',
      'field_job_location' => 'Berlin, Germany',
      'field_job_arrangement' => 'hybrid',
      'field_job_type' => 'full_time',
      'field_job_level' => 'staff',
      'field_job_hours' => 40,
      'field_job_status' => 'closing',
      'field_job_deadline' => sc_date('+9 days', 'Y-m-d'),
      'field_job_salary_min' => 110000,
      'field_job_salary_max' => 135000,
      'field_job_currency' => 'eur',
      'field_job_apply' => ['uri' => 'https://example.com/careers/staff-backend-engineer/apply'],
      'field_job_visa' => TRUE,
      'field_job_relocation' => FALSE,
      'field_job_summary' => 'Set the technical direction for the routing engine that plans two million deliveries a day.',
      'field_job_description' => '<p>Our routing engine turns a morning of orders into routes in under a minute. As a staff engineer you set its technical direction, mentor a team of eight and stay hands-on in the code that matters most.</p><h3>What you will do</h3><ul><li>Design the next generation of our optimization pipeline</li><li>Lead architecture reviews across three backend teams</li><li>Own reliability: we target 99.95% availability during the morning peak</li></ul><h3>What you bring</h3><ul><li>Eight or more years building distributed systems in production</li><li>Deep experience with a typed, compiled language and relational databases</li><li>A record of raising the bar for the engineers around you</li></ul>',
      'field_image' => ['file' => 'images/job-backend.jpg', 'alt' => 'Person typing on a laptop at a wooden table'],
    ],
    // Closed: the deadline has passed and the application link is gone.
    [
      'title' => 'Data Analyst',
      'uid' => 'Amara Osei',
      'created' => '-7 weeks',
      'field_job_department' => 'data',
      'field_job_location' => 'Amsterdam, Netherlands',
      'field_job_arrangement' => 'onsite',
      'field_job_type' => 'full_time',
      'field_job_level' => 'mid',
      'field_job_hours' => 36,
      'field_job_status' => 'closed',
      'field_job_deadline' => sc_date('-16 days', 'Y-m-d'),
      'field_job_salary_min' => 58000,
      'field_job_salary_max' => 70000,
      'field_job_currency' => 'eur',
      'field_job_visa' => FALSE,
      'field_job_relocation' => FALSE,
      'field_job_summary' => 'Turn delivery data into decisions for our operations and product teams.',
      'field_job_description' => '<p>You join a five-person analytics team that answers the questions our operations and product teams ask every week: where routes run late, which features planners rely on, and what to build next.</p><h3>What you will do</h3><ul><li>Build and maintain the dashboards for delivery performance</li><li>Design experiments with product managers and read their results</li><li>Present findings to people who do not write SQL</li></ul><h3>What you bring</h3><ul><li>Three or more years in an analytics role</li><li>Strong SQL and one scripting language for analysis</li><li>Clear writing: your reports are read by the whole company</li></ul>',
      'field_image' => ['file' => 'images/job-long-table.jpg', 'alt' => 'Long wooden table with two coffee cups in a bright room'],
    ],
    // Salary not disclosed, no deadline, no application link of its own.
    [
      'title' => 'Engineering Manager, Platform',
      'uid' => 'Daniel Brandt',
      'created' => '-9 days',
      'field_job_department' => 'engineering',
      'field_job_location' => 'Helsinki, Finland',
      'field_job_arrangement' => 'hybrid',
      'field_job_type' => 'full_time',
      'field_job_level' => 'manager',
      'field_job_hours' => 40,
      'field_job_status' => 'open',
      'field_job_visa' => FALSE,
      'field_job_relocation' => TRUE,
      'field_job_summary' => 'Lead the team that keeps deployments, observability and developer tooling fast and uneventful.',
      'field_job_description' => '<p>The platform team gives sixty engineers a paved road: one-command deployments, dashboards people trust and an on-call rotation that lets them sleep. You lead its seven engineers, set priorities with the other engineering managers and keep the roadmap honest.</p><h3>What you will do</h3><ul><li>Coach seven engineers through weekly one-on-ones and clear growth plans</li><li>Plan each quarter with product and security, and say no when it is needed</li><li>Hire two more engineers during your first year</li></ul><h3>What you bring</h3><ul><li>Two or more years managing an infrastructure or platform team</li><li>Enough hands-on background to review a design document critically</li><li>Calm judgment during incidents</li></ul>',
      'field_image' => ['file' => 'images/job-manager.jpg', 'alt' => 'People seated at tables in front of tall windows'],
    ],
    // Fully remote: no office location, paid in another currency.
    [
      'title' => 'Customer Support Specialist',
      'uid' => 'Hana Kobayashi',
      'created' => '-1 day',
      'field_job_department' => 'customer_success',
      'field_job_arrangement' => 'remote_europe',
      'field_job_type' => 'part_time',
      'field_job_level' => 'mid',
      'field_job_hours' => 30,
      'field_job_status' => 'open',
      'field_job_deadline' => sc_date('+5 weeks', 'Y-m-d'),
      'field_job_salary_min' => 39000,
      'field_job_salary_max' => 46000,
      'field_job_currency' => 'gbp',
      'field_job_apply' => ['uri' => 'https://example.com/careers/customer-support-specialist/apply'],
      'field_job_visa' => FALSE,
      'field_job_relocation' => FALSE,
      'field_job_summary' => 'Help dispatchers across Europe get the most out of the product, from wherever you work best.',
      'field_job_description' => '<p>When a planner is stuck at 5 AM, you are the person who gets the trucks moving again. Our support team is fully remote and spread over six countries, so the morning peak is always covered by someone who is wide awake.</p><h3>What you will do</h3><ul><li>Answer chat and email questions, with a first reply inside ten minutes</li><li>Reproduce bugs and hand them to engineering with everything they need</li><li>Write the help articles that make the next question unnecessary</li></ul><h3>What you bring</h3><ul><li>Two or more years supporting a software product</li><li>Fluent written English and one more European language</li><li>A quiet place to work and a reliable connection</li></ul>',
      'field_image' => ['file' => 'images/job-home-desk.jpg', 'alt' => 'Closed laptop, a pair of glasses and a mouse on a wooden desk'],
    ],
    // Contract, remote worldwide: a day rate in a third currency, and the
    // second "Remote (…)" option.
    [
      'title' => 'Technical Writer',
      'uid' => 'Hana Kobayashi',
      'created' => '-5 days',
      'field_job_department' => 'marketing',
      'field_job_arrangement' => 'remote_worldwide',
      'field_job_type' => 'contract',
      'field_job_level' => 'senior',
      'field_job_hours' => 24,
      'field_job_status' => 'open',
      'field_job_deadline' => sc_date('+30 days', 'Y-m-d'),
      'field_job_salary_min' => 450,
      'field_job_salary_max' => 550,
      'field_job_currency' => 'usd',
      'field_job_apply' => ['uri' => 'https://example.com/careers/technical-writer/apply'],
      'field_job_visa' => FALSE,
      'field_job_relocation' => FALSE,
      'field_job_summary' => 'A six-month contract to rebuild our developer documentation before the public API opens to every customer.',
      'field_job_description' => '<p>Next spring our routing API opens to every customer, and the documentation has to be ready first. You work three days a week with the developer relations lead and two API engineers, from wherever you are, and you decide how the new documentation is organized.</p><h3>What you will do</h3><ul><li>Rewrite the getting-started guide so a developer plans a first route in ten minutes</li><li>Document forty endpoints with examples that are tested on every release</li><li>Set the style guide our engineers follow after you leave</li></ul><h3>What you bring</h3><ul><li>Published developer documentation you can show us</li><li>Enough code literacy to run and correct a sample request</li><li>Experience working with a team that is spread over many time zones</li></ul>',
      'field_image' => ['file' => 'images/job-writer.jpg', 'alt' => 'Hand holding a pen over an open notebook next to a laptop'],
    ],
    // Internship: no seniority, a monthly stipend instead of a range, no image.
    [
      'title' => 'Product Design Intern',
      'uid' => 'Sofia Marchetti',
      'created' => '-2 weeks',
      'field_job_department' => 'design',
      'field_job_location' => 'Lisbon, Portugal',
      'field_job_arrangement' => 'onsite',
      'field_job_type' => 'internship',
      'field_job_hours' => 35,
      'field_job_status' => 'open',
      'field_job_deadline' => sc_date('+16 days', 'Y-m-d'),
      'field_job_salary_min' => 1600,
      'field_job_currency' => 'eur',
      'field_job_apply' => ['uri' => 'https://example.com/careers/product-design-intern/apply'],
      'field_job_visa' => FALSE,
      'field_job_relocation' => FALSE,
      'field_job_summary' => 'Six months inside our design team, with a project of your own and a mentor from day one.',
      'field_job_description' => '<p>This is a paid, six-month internship for students and recent graduates. You get a real project, a senior designer as your mentor and a seat in every critique. Past interns shipped the driver onboarding flow and our icon set.</p><h3>What you will do</h3><ul><li>Design and ship one feature from brief to release</li><li>Join user interviews and turn what you hear into design decisions</li><li>Present your work to the whole team at the end of the internship</li></ul><h3>What you bring</h3><ul><li>Studies in design, human-computer interaction or a related field</li><li>Two or three projects you can walk us through, including class work</li><li>Curiosity about how things are built</li></ul>',
    ],
  ],
  'template' => [
    C('page-hero', [
      // "DESIGN · LISBON, PORTUGAL". A remote role has no office: the fallback
      // reads another field instead, "CUSTOMER SUCCESS · REMOTE (EUROPE)".
      'eyebrow' => A('combine', [$department, L(' · '), A('fallback', ['value' => F('Office location'), 'default' => $arrangement])]),
      'heading' => F('Title'),
      // "Full-time · Posted 3 days ago": the age keeps itself up to date.
      'meta' => A('combine', [$type, L(' · Posted '), A('format_date', ['date' => F('Authored on'), 'format' => L('relative')])]),
      'lede' => F('Summary'),
      // Recruiters pick a terse workflow state; candidates read a friendlier
      // badge in a matching color.
      'badge' => A('mapping', ['value' => $status, 'cases' => L(['Closing soon' => 'Closing soon', 'Closed' => 'Position closed']), 'default' => L('Now hiring')]),
      'badge_tone' => A('mapping', ['value' => $status, 'cases' => L(['Closing soon' => 'caution', 'Closed' => 'critical']), 'default' => L('positive')]),
      'image' => F('Image'),
      'theme' => 'tint',
    ]),
    C('split', [], [
      'main' => [
        C('notice', [
          'visible' => A('equals', ['value' => $status, 'comparison' => L('Closed'), 'then' => L(TRUE), 'else' => L(FALSE)]),
          'tone' => 'critical',
          'heading' => 'This position is closed.',
          'text' => 'We are no longer reviewing applications for this role. Thank you to everyone who applied.',
        ]),
        C('notice', [
          'visible' => A('equals', ['value' => $status, 'comparison' => L('Closing soon'), 'then' => L(TRUE), 'else' => L(FALSE)]),
          'tone' => 'caution',
          'heading' => 'Applications close soon.',
          'text' => 'Interviews start right after the deadline, so we cannot consider late applications.',
        ]),
        C('prose', ['heading' => 'About the role', 'text' => F('Description')]),
        // One rule for every "Remote (…)" arrangement, including the ones
        // recruiters add later.
        C('notice', [
          'visible' => A('contains', ['text' => $arrangement, 'needle' => L('Remote'), 'position' => L('starts_with'), 'then' => L(TRUE), 'else' => L(FALSE)]),
          'tone' => 'accent',
          'heading' => 'Remote by design.',
          'text' => 'You get a home-office budget, a co-working membership and two team gatherings a year.',
        ]),
        // Checkboxes link straight to the visibility: no transform needed.
        C('notice', [
          'visible' => F('Visa sponsorship'),
          'tone' => 'positive',
          'heading' => 'Visa sponsorship available.',
          'text' => 'We sponsor your work permit and cover the legal fees for you and your family.',
        ]),
        C('notice', [
          'visible' => F('Relocation support'),
          'tone' => 'positive',
          'heading' => 'Relocation support included.',
          'text' => 'We pay for your move and for your first month of temporary housing.',
        ]),
        C('byline', [
          'prefix' => 'Hiring manager',
          // A required prop only accepts required fields; a fallback lifts that.
          'name' => A('fallback', ['value' => F('Authored by → User → Name'), 'default' => L('The talent team')]),
          'image' => F('Authored by → User → Picture'),
          'detail' => A('combine', [L('Hiring for the '), $department, L(' team')]),
        ]),
      ],
      'aside' => [
        C('panel', [
          // The heading follows the status too.
          'heading' => A('mapping', ['value' => $status, 'cases' => L(['Closed' => 'Applications closed']), 'default' => L('Apply')]),
          'tone' => A('mapping', ['value' => $status, 'cases' => L(['Closing soon' => 'caution', 'Closed' => 'critical']), 'default' => L('neutral')]),
        ], [
          'content' => [
            // The component formats the two numbers and hides itself when the
            // salary is not disclosed. Recruiters store an ISO code; the
            // mapping turns it into the symbol.
            C('amount-range', [
              'label' => 'Compensation',
              'min' => F('Salary from'),
              'max' => F('Salary to'),
              'unit' => A('mapping', ['value' => F('Salary currency'), 'cases' => L(['EUR' => '€', 'USD' => '$', 'GBP' => '£']), 'default' => L('€')]),
              // Interns get a monthly stipend, contractors a day rate.
              'suffix' => A('mapping', ['value' => $type, 'cases' => L(['Internship' => 'per month', 'Contract' => 'per day']), 'default' => L('per year')]),
            ]),
            // Shown only when there is no salary to show.
            C('pill', [
              'visible' => A('is_set', ['value' => F('Salary from'), 'negate' => L(TRUE)]),
              'tone' => 'neutral',
              'text' => 'Compensation discussed in the first call',
            ]),
            // "Due in 3 weeks" counts down by itself and turns into
            // "Due 2 weeks ago". Hidden for roles without a deadline, where
            // the literal text would be left dangling.
            C('pill', [
              'visible' => A('is_set', ['value' => $deadline]),
              'tone' => A('mapping', ['value' => $status, 'cases' => L(['Closing soon' => 'caution', 'Closed' => 'critical']), 'default' => L('positive')]),
              'text' => A('combine', [L('Due '), A('format_date', ['date' => $deadline, 'format' => L('relative')])]),
            ]),
            C('action', [
              'label' => A('mapping', ['value' => $status, 'cases' => L(['Closing soon' => 'Apply before it closes', 'Closed' => 'No longer available']), 'default' => L('Apply now')]),
              // Roles without their own form go to the general application.
              'href' => A('fallback', ['value' => F('Application link'), 'default' => L('https://example.com/careers/apply')]),
              'variant' => 'primary',
              'disabled' => A('equals', ['value' => $status, 'comparison' => L('Closed'), 'then' => L(TRUE), 'else' => L(FALSE)]),
              'note' => A('mapping', ['value' => $status, 'cases' => L(['Closing soon' => 'Last call: applying takes about fifteen minutes.', 'Closed' => 'New roles are posted every month.']), 'default' => L('We reply to every application within five working days.')]),
            ]),
            // A lookup table from department to its listing page, with a label
            // that names the department. The link is a required prop, so the
            // default is mandatory: it catches departments added later.
            C('action', [
              'label' => A('combine', [L('More '), $department, L(' roles')]),
              'href' => A('mapping', ['value' => $department, 'cases' => L(['Engineering' => 'https://example.com/careers/engineering', 'Design' => 'https://example.com/careers/design', 'Data' => 'https://example.com/careers/data', 'Customer Success' => 'https://example.com/careers/customer-success', 'Marketing' => 'https://example.com/careers/marketing']), 'default' => L('https://example.com/careers')]),
              'variant' => 'quiet',
            ]),
          ],
        ]),
        C('panel', ['heading' => 'Role details'], [
          'content' => [
            C('fact', [
              'label' => 'Location',
              'icon' => 'pin',
              // The office, or the work arrangement for roles without one.
              'value' => A('fallback', ['value' => F('Office location'), 'default' => $arrangement]),
              // The policy behind each option lives in the template, not in
              // every posting.
              'detail' => A('mapping', ['value' => $arrangement, 'cases' => L(['On-site' => 'On-site, in the office with the team', 'Hybrid' => 'Hybrid, three office days a week', 'Remote (Europe)' => 'Anywhere between UTC−1 and UTC+3', 'Remote (worldwide)' => 'Anywhere, in any time zone'])]),
            ]),
            C('fact', [
              'label' => 'Employment',
              'icon' => 'briefcase',
              'value' => $type,
              // Numbers are welcome in composed text. The field is required,
              // so the unit never stands alone.
              'detail' => A('combine', [F('Weekly hours'), L(' hours per week')]),
            ]),
            // Hidden for internships: they have no seniority.
            C('fact', ['label' => 'Level', 'icon' => 'star', 'value' => F('Seniority')]),
            C('fact', [
              // A required prop: the mapping must have a default.
              'label' => A('mapping', ['value' => $status, 'cases' => L(['Closed' => 'Closed on']), 'default' => L('Apply by')]),
              'icon' => 'calendar',
              // The formatted date, or a phrase for roles without a deadline.
              'value' => A('fallback', ['value' => A('format_date', ['date' => $deadline, 'format' => L('job_day')]), 'default' => L('Open until filled')]),
            ]),
            C('fact', [
              'label' => 'Work permit',
              'icon' => 'globe',
              // A checkbox becomes a sentence, also when it is unchecked.
              'value' => A('equals', ['value' => F('Visa sponsorship'), 'comparison' => L('true'), 'then' => L('We sponsor your visa'), 'else' => L('No visa sponsorship for this role')]),
            ]),
          ],
        ]),
      ],
    ]),
  ],
];
