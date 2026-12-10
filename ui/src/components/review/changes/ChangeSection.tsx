import { Box, Checkbox, Flex, Text } from '@radix-ui/themes';

import { REVIEW_SECTION_LABELS } from '../utils';
import ChangeList from './ChangeList';
import useChangesSelection from './useChangesSelection';

import type { ComponentProps } from 'react';
import type { UnpublishedChange } from '@/types/Review';
import type { ReviewSection } from '../utils';

type ChangeSectionProps = ComponentProps<typeof ChangeList> & {
  section: ReviewSection;
  // Every change in the section's groups.
  changes: UnpublishedChange[];
};

/**
 * A section of the review list: "This page and content" or "Used across
 * the site".
 *
 * Its checkbox selects every change in it. The selection is published with
 * the other section's: publishing never depends on the section.
 *
 * @see getReviewSection()
 */
const ChangeSection = ({
  section,
  changes,
  ...listProps
}: ChangeSectionProps) => {
  const { isBusy, selectedChanges, setSelectedChanges } = listProps;
  const { selectableChanges, isSelected, toggle } = useChangesSelection(
    changes,
    selectedChanges,
    setSelectedChanges,
  );
  const label = REVIEW_SECTION_LABELS[section];

  return (
    <Box asChild mb="3">
      <section aria-label={label} data-testid={`review-section-${section}`}>
        <Text as="label" size="2" weight="bold">
          <Flex as="div" direction="row" align="center" gap="2" mb="1">
            <Checkbox
              size="1"
              disabled={isBusy || selectableChanges.length === 0}
              checked={isSelected}
              onCheckedChange={toggle}
              aria-label={`Select all changes in ${label}`}
            />
            {label}
          </Flex>
        </Text>
        {section === 'shared' && (
          <Text as="p" size="1" color="gray" mb="2">
            Changes to components, templates and the brand kit reach every page
            that uses them. Pattern changes apply the next time a pattern is
            added.
          </Text>
        )}
        <ChangeList {...listProps} />
      </section>
    </Box>
  );
};

export default ChangeSection;
