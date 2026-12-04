// The catalog of the adapters, as the server sends it in the suggestions
// response: the adapters of Canvas and of its submodules Time-based
// Transforms and Extra Transforms (`build_url` and `calculate`), on a site
// with the date formats of Drupal core, and
// `text_length` and `truncate` of the test module canvas_test_adapters,
// adapters as another module would declare them. The editor knows no adapter
// ID: what it does with an adapter follows from this.
// @see \Drupal\canvas\ShapeMatcher\AdapterCatalog::build()
// @see \Drupal\Tests\canvas\Kernel\ShapeMatcher\AdapterCatalogTest

import { withAdapterCatalog } from '@/components/form/components/drupal/adapterSource';

import type {
  AdapterCatalogEntry,
  AdapterDefinition,
  AdapterSuggestion,
} from '@/components/form/components/drupal/adapterSource';

export const adapterCatalog: Record<string, AdapterCatalogEntry> = {
  build_url: {
    label: 'Build URL',
    inputs: {
      value: {
        label: 'Value',
      },
      prefix: {
        label: 'Prefix',
      },
      suffix: {
        label: 'Suffix',
      },
    },
  },
  calculate: {
    label: 'Calculate',
    inputs: {
      a: {
        label: 'A',
      },
      operation: {
        label: 'Operation',
        enumLabels: {
          add: 'Add',
          subtract: 'Subtract',
          multiply: 'Multiply',
          divide: 'Divide',
          minimum: 'Minimum',
          maximum: 'Maximum',
          percent_difference: 'Percent difference',
        },
      },
      b: {
        label: 'B',
      },
    },
  },
  combine: {
    label: 'Compose text',
    inputs: {
      text_1: {
        label: 'Text 1',
      },
      text_2: {
        label: 'Text 2',
      },
      text_3: {
        label: 'Text 3',
      },
      text_4: {
        label: 'Text 4',
      },
      text_5: {
        label: 'Text 5',
      },
      text_6: {
        label: 'Text 6',
      },
      text_7: {
        label: 'Text 7',
      },
      text_8: {
        label: 'Text 8',
      },
      text_9: {
        label: 'Text 9',
      },
      text_10: {
        label: 'Text 10',
      },
      separator: {
        label: 'Separator',
      },
      pattern: {
        label: 'Pattern',
      },
    },
    editor: 'pattern',
  },
  compare: {
    label: 'Compare numbers',
    inputs: {
      value: {
        label: 'Value',
      },
      operator: {
        label: 'Operator',
        enumLabels: {
          greater_than: 'Greater than',
          at_least: 'At least',
          less_than: 'Less than',
          at_most: 'At most',
        },
      },
      comparison: {
        label: 'Comparison',
      },
      then: {
        label: 'Then',
        branch: true,
      },
      else: {
        label: 'Else',
        branch: true,
      },
    },
    condition: {
      weight: -20,
      operand: 'comparison',
      operators: {
        greater_than: {
          label: 'is greater than',
          settings: {
            operator: 'greater_than',
          },
          fieldKinds: ['number'],
          defaultFor: ['number'],
        },
        at_least: {
          label: 'is at least',
          settings: {
            operator: 'at_least',
          },
          fieldKinds: ['number'],
        },
        less_than: {
          label: 'is less than',
          settings: {
            operator: 'less_than',
          },
          fieldKinds: ['number'],
        },
        at_most: {
          label: 'is at most',
          settings: {
            operator: 'at_most',
          },
          fieldKinds: ['number'],
        },
      },
    },
  },
  contains: {
    label: 'Contains',
    inputs: {
      text: {
        label: 'Text',
      },
      needle: {
        label: 'Needle',
      },
      position: {
        label: 'Position',
        enumLabels: {
          contains: 'Contains',
          starts_with: 'Starts with',
          ends_with: 'Ends with',
        },
        default: 'contains',
      },
      negate: {
        label: 'Negate',
        default: false,
      },
      then: {
        label: 'Then',
        branch: true,
      },
      else: {
        label: 'Else',
        branch: true,
      },
    },
    condition: {
      weight: -30,
      operand: 'needle',
      operators: {
        contains: {
          label: 'contains',
          settings: {
            negate: false,
            position: 'contains',
          },
          fieldKinds: ['text', 'link', 'list'],
        },
        not_contains: {
          label: 'does not contain',
          settings: {
            negate: true,
            position: 'contains',
          },
          fieldKinds: ['text', 'link', 'list'],
        },
        starts_with: {
          label: 'starts with',
          settings: {
            negate: false,
            position: 'starts_with',
          },
          fieldKinds: ['text', 'link', 'list'],
        },
        not_starts_with: {
          label: 'does not start with',
          settings: {
            negate: true,
            position: 'starts_with',
          },
          fieldKinds: [],
        },
        ends_with: {
          label: 'ends with',
          settings: {
            negate: false,
            position: 'ends_with',
          },
          fieldKinds: ['text', 'link', 'list'],
        },
        not_ends_with: {
          label: 'does not end with',
          settings: {
            negate: true,
            position: 'ends_with',
          },
          fieldKinds: [],
        },
      },
    },
  },
  date_condition: {
    label: 'Compare date with now',
    inputs: {
      date: {
        label: 'Date',
      },
      condition: {
        label: 'Condition',
        enumLabels: {
          is_past: 'In the past',
          is_future: 'In the future',
          within_next: 'Within the next … days',
          within_last: 'Within the last … days',
        },
      },
      days: {
        label: 'Days',
        appliesWhen: {
          condition: ['within_next', 'within_last'],
        },
      },
      then: {
        label: 'Then',
        branch: true,
      },
      else: {
        label: 'Else',
        branch: true,
      },
    },
    condition: {
      weight: -10,
      operators: {
        is_past: {
          label: 'is in the past',
          settings: {
            condition: 'is_past',
          },
          fieldKinds: ['date'],
          defaultFor: ['date'],
        },
        is_future: {
          label: 'is in the future',
          settings: {
            condition: 'is_future',
          },
          fieldKinds: ['date'],
        },
        within_next: {
          label: 'is within the next … days',
          settings: {
            condition: 'within_next',
          },
          fieldKinds: ['date'],
        },
        within_last: {
          label: 'was within the last … days',
          settings: {
            condition: 'within_last',
          },
          fieldKinds: ['date'],
        },
      },
    },
  },
  day_count: {
    label: 'Count days',
    inputs: {
      oldest: {
        label: 'Oldest',
      },
      newest: {
        label: 'Newest',
      },
    },
  },
  days_from_today: {
    label: 'Count days from today',
    inputs: {
      date: {
        label: 'Date',
      },
    },
  },
  equals: {
    label: 'Equals',
    inputs: {
      value: {
        label: 'Value',
      },
      comparison: {
        label: 'Comparison',
      },
      then: {
        label: 'Then',
        branch: true,
      },
      else: {
        label: 'Else',
        branch: true,
      },
      negate: {
        label: 'Negate',
        default: false,
      },
    },
    condition: {
      weight: -40,
      operand: 'comparison',
      operators: {
        is_on: {
          label: 'is on',
          settings: {
            negate: false,
          },
          operandValue: 'true',
          fieldKinds: ['boolean'],
          defaultFor: ['boolean'],
        },
        is_off: {
          label: 'is off',
          settings: {
            negate: false,
          },
          operandValue: 'false',
          fieldKinds: ['boolean'],
        },
        equals: {
          label: 'equals',
          settings: {
            negate: false,
          },
          fieldKinds: ['text', 'link', 'list', 'number'],
        },
        not_equals: {
          label: 'does not equal',
          settings: {
            negate: true,
          },
          fieldKinds: ['boolean', 'text', 'link', 'list', 'number'],
        },
      },
    },
    fieldConversion: {
      weight: -30,
      forProp: 'boolean',
      fields: 'list',
      prefersKeys: true,
      literals: {
        then: true,
        else: false,
      },
      opensPanel: true,
    },
  },
  fallback: {
    label: 'Fallback',
    inputs: {
      value: {
        label: 'Value',
      },
      default: {
        label: 'Default',
        branch: true,
      },
    },
    fieldConversion: {
      weight: -60,
      forProp: 'any',
      fields: 'optional',
      opensPanel: true,
    },
  },
  format_date: {
    label: 'Date conversion',
    inputs: {
      date: {
        label: 'Date',
      },
      format: {
        label: 'Format',
        choices: [
          {
            adapter: 'relative_date',
            label: 'Relative ("2 days ago")',
          },
          {
            value: 'long',
            label: 'Default long date',
          },
          {
            value: 'medium',
            label: 'Default medium date',
          },
          {
            value: 'short',
            label: 'Default short date',
          },
        ],
      },
    },
    fieldConversion: {
      weight: -50,
      forProp: 'text',
      fields: 'any',
      literals: {
        format: 'medium',
      },
      opensPanel: true,
      appliesAtOnceFor: ['number'],
    },
  },
  format_number: {
    label: 'Format number',
    inputs: {
      number: {
        label: 'Number',
      },
      decimals: {
        label: 'Decimals',
        description:
          'The number of digits after the decimal separator. Empty: as many as the number has.',
      },
      thousands_separator: {
        label: 'Thousands separator',
        description: 'Per language: the separator of the language of the page.',
        enumLabels: {
          language: 'Per language',
          comma: 'Comma',
          period: 'Period',
          space: 'Space',
          apostrophe: 'Apostrophe',
          none: 'None',
        },
        default: 'language',
        defaultWhen: {
          decimal_separator: {
            comma: 'period',
            period: 'comma',
          },
        },
      },
      decimal_separator: {
        label: 'Decimal separator',
        description: 'Per language: the separator of the language of the page.',
        enumLabels: {
          language: 'Per language',
          period: 'Period',
          comma: 'Comma',
        },
        default: 'language',
        defaultWhen: {
          thousands_separator: {
            comma: 'period',
            period: 'comma',
          },
        },
      },
      prefix: {
        label: 'Prefix',
      },
      suffix: {
        label: 'Suffix',
      },
    },
    fieldConversion: {
      weight: -40,
      forProp: 'text',
      fields: 'any',
      opensPanel: false,
    },
  },
  image_apply_style: {
    label: 'Apply image style',
    inputs: {
      image: {
        label: 'Image',
      },
      imageStyle: {
        label: 'Image style',
      },
    },
  },
  image_extract_url: {
    label: 'Extract image URL',
    inputs: {
      imageUri: {
        label: 'Image URI',
      },
    },
  },
  image_url_rel_to_abs: {
    label: 'Make relative image URL absolute',
    inputs: {
      image: {
        label: 'Image',
      },
    },
  },
  is_set: {
    label: 'Is set / not set',
    inputs: {
      value: {
        label: 'Value',
      },
      negate: {
        label: 'Negate',
        default: false,
      },
    },
    condition: {
      weight: -60,
      operators: {
        is_set: {
          label: 'is set',
          settings: {
            negate: false,
          },
        },
        is_not_set: {
          label: 'is not set',
          settings: {
            negate: true,
          },
        },
      },
    },
    fieldConversion: {
      weight: -20,
      forProp: 'boolean',
      fields: 'optional',
      opensPanel: false,
      hint: 'Is set',
    },
  },
  mapping: {
    label: 'Mapping',
    inputs: {
      value: {
        label: 'Value',
      },
      case_1: {
        label: 'Case 1',
      },
      output_1: {
        label: 'Output 1',
        branch: true,
      },
      case_2: {
        label: 'Case 2',
      },
      output_2: {
        label: 'Output 2',
        branch: true,
      },
      case_3: {
        label: 'Case 3',
      },
      output_3: {
        label: 'Output 3',
        branch: true,
      },
      case_4: {
        label: 'Case 4',
      },
      output_4: {
        label: 'Output 4',
        branch: true,
      },
      case_5: {
        label: 'Case 5',
      },
      output_5: {
        label: 'Output 5',
        branch: true,
      },
      case_6: {
        label: 'Case 6',
      },
      output_6: {
        label: 'Output 6',
        branch: true,
      },
      case_7: {
        label: 'Case 7',
      },
      output_7: {
        label: 'Output 7',
        branch: true,
      },
      case_8: {
        label: 'Case 8',
      },
      output_8: {
        label: 'Output 8',
        branch: true,
      },
      case_9: {
        label: 'Case 9',
      },
      output_9: {
        label: 'Output 9',
        branch: true,
      },
      case_10: {
        label: 'Case 10',
      },
      output_10: {
        label: 'Output 10',
        branch: true,
      },
      case_11: {
        label: 'Case 11',
      },
      output_11: {
        label: 'Output 11',
        branch: true,
      },
      case_12: {
        label: 'Case 12',
      },
      output_12: {
        label: 'Output 12',
        branch: true,
      },
      case_13: {
        label: 'Case 13',
      },
      output_13: {
        label: 'Output 13',
        branch: true,
      },
      case_14: {
        label: 'Case 14',
      },
      output_14: {
        label: 'Output 14',
        branch: true,
      },
      case_15: {
        label: 'Case 15',
      },
      output_15: {
        label: 'Output 15',
        branch: true,
      },
      case_16: {
        label: 'Case 16',
      },
      output_16: {
        label: 'Output 16',
        branch: true,
      },
      case_17: {
        label: 'Case 17',
      },
      output_17: {
        label: 'Output 17',
        branch: true,
      },
      case_18: {
        label: 'Case 18',
      },
      output_18: {
        label: 'Output 18',
        branch: true,
      },
      case_19: {
        label: 'Case 19',
      },
      output_19: {
        label: 'Output 19',
        branch: true,
      },
      case_20: {
        label: 'Case 20',
      },
      output_20: {
        label: 'Output 20',
        branch: true,
      },
      default: {
        label: 'Default',
        branch: true,
      },
    },
    fieldConversion: {
      weight: -10,
      forProp: 'list',
      fields: 'choices',
      prefersKeys: true,
      opensPanel: true,
    },
    editor: 'pairs',
  },
  plural: {
    label: 'Singular or plural',
    inputs: {
      count: {
        label: 'Count',
      },
      forms: {
        label: 'Text',
        description: '@count is replaced by the number.',
        pluralForms: ['Singular form', 'First plural form'],
      },
    },
  },
  relative_date: {
    label: 'Relative date',
    inputs: {
      date: {
        label: 'Date',
      },
      granularity: {
        label: 'Granularity',
        description:
          'The number of units: 1 shows "2 days ago", 2 shows "2 days 3 hours ago".',
      },
    },
    choiceOf: {
      adapter: 'format_date',
      input: 'format',
    },
  },
  text_length: {
    label: 'Text length',
    inputs: {
      text: {
        label: 'Text',
      },
      comparison: {
        label: 'Comparison',
        enumLabels: {
          shorter_than: 'Shorter than',
          longer_than: 'Longer than',
        },
        default: 'shorter_than',
      },
      length: {
        label: 'Number of characters',
        description: 'Counted in characters, not bytes.',
      },
      then: {
        label: 'Then',
        branch: true,
      },
      else: {
        label: 'Else',
        branch: true,
      },
    },
    condition: {
      weight: 0,
      operand: 'length',
      operators: {
        shorter_than: {
          label: 'is shorter than',
          settings: {
            comparison: 'shorter_than',
          },
          fieldKinds: ['text'],
        },
        longer_than: {
          label: 'is longer than',
          settings: {
            comparison: 'longer_than',
          },
          fieldKinds: ['text'],
        },
      },
    },
  },
  truncate: {
    label: 'Shorten text',
    inputs: {
      text: {
        label: 'Text',
      },
      length: {
        label: 'Maximum length',
        description: 'In characters, including the ending.',
      },
      ending: {
        label: 'Ending',
        enumLabels: {
          ellipsis: 'Ellipsis (…)',
          none: 'None',
        },
        default: 'ellipsis',
      },
    },
  },
  unix_to_date: {
    label: 'UNIX timestamp to date',
    inputs: {
      unix: {
        label: 'Timestamp',
      },
    },
  },
  when_set: {
    label: 'If set',
    inputs: {
      value: {
        label: 'Value',
      },
      negate: {
        label: 'Negate',
        default: false,
      },
      then: {
        label: 'Then',
        branch: true,
      },
      else: {
        label: 'Else',
        branch: true,
      },
    },
    condition: {
      weight: -50,
      operators: {
        is_set: {
          label: 'is set',
          settings: {
            negate: false,
          },
        },
        is_not_set: {
          label: 'is not set',
          settings: {
            negate: true,
          },
        },
      },
    },
  },
};

// An adapter with what the catalog declares about it, as the editor reads it
// from the suggestions response (see expandPropSuggestions).
export const catalogAdapter = (adapter: AdapterDefinition): AdapterDefinition =>
  withAdapterCatalog(adapter, adapterCatalog[adapter.id]);

// A suggestion with what the catalog declares about its adapter.
export const withCatalog = <T extends AdapterSuggestion>(suggestion: T): T => ({
  ...suggestion,
  adapter: catalogAdapter(suggestion.adapter),
});
