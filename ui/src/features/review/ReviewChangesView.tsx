import { useState } from 'react';
import { ArrowLeftIcon, ArrowRightIcon } from '@radix-ui/react-icons';
import {
  Badge,
  Button,
  Flex,
  IconButton,
  Skeleton,
  Spinner,
  Text,
} from '@radix-ui/themes';

import Dialog from '@/components/Dialog';

import type { ReactNode } from 'react';

import styles from '@/features/versionComparison/VersionComparisonPage.module.css';

export interface ReviewChangesViewProps {
  label: string;
  comparison: ReactNode;
  onBack: () => void;
  reviewIndex: number;
  reviewTotal: number;
  isDiscarding: boolean;
  // Runs once the user confirms the discard.
  onDiscard: () => Promise<void>;
  // Undefined on the first and the last Page.
  onPrevious?: () => void;
  onNext?: () => void;
  onDone: () => void;
}

export const ReviewChangesView = ({
  comparison,
  onBack,
  ...footerProps
}: ReviewChangesViewProps) => (
  <div className={styles.page} data-testid="review-changes-page">
    <ReviewHeader label={footerProps.label} onBack={onBack} />
    <div className={styles.content}>{comparison}</div>
    <ReviewFooter {...footerProps} />
  </div>
);

export const ReviewLoadingState = ({ onBack }: { onBack: () => void }) => (
  <div className={styles.page} data-testid="review-changes-page">
    <ReviewHeader label="Loading" onBack={onBack} />
    {/* Two card-shaped placeholders, as the comparison lays out. */}
    <div className={styles.content}>
      <div className={styles.comparisonGrid}>
        <Skeleton width="100%" height="100%" />
        <Skeleton width="100%" height="100%" />
      </div>
    </div>
  </div>
);

// Review is an overlay on the editor, not a separate place, so the header has
// a back button (as extension pages do) instead of a breadcrumb.
const ReviewHeader = ({
  label,
  onBack,
}: {
  label: string;
  onBack: () => void;
}) => (
  <div className={styles.header}>
    <Flex align="center" gap="2" minWidth="0">
      <IconButton
        variant="ghost"
        color="gray"
        aria-label="Go back"
        onClick={onBack}
      >
        <ArrowLeftIcon />
      </IconButton>
      <Text size="1" className={styles.breadcrumbLabel}>
        {label}
      </Text>
      <Badge color="gray" variant="soft" radius="small">
        Page
      </Badge>
    </Flex>
  </div>
);

const ReviewFooter = ({
  label,
  reviewIndex,
  reviewTotal,
  isDiscarding,
  onDiscard,
  onPrevious,
  onNext,
  onDone,
}: Omit<ReviewChangesViewProps, 'comparison' | 'onBack'>) => {
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);

  return (
    <div className={styles.footer}>
      <Flex align="center" gap="5">
        <Text size="2" color="gray">
          Page {reviewIndex + 1} of {reviewTotal}
        </Text>
        <Button
          variant="ghost"
          color="red"
          disabled={isDiscarding}
          onClick={() => setIsConfirmOpen(true)}
        >
          Discard changes
          <Spinner loading={isDiscarding} />
        </Button>
      </Flex>
      <Flex align="center" gap="5">
        <Button
          variant="ghost"
          color="gray"
          disabled={!onPrevious || isDiscarding}
          onClick={onPrevious}
        >
          <ArrowLeftIcon />
          Previous
        </Button>
        {onNext ? (
          <Button disabled={isDiscarding} onClick={onNext}>
            Next
            <ArrowRightIcon />
          </Button>
        ) : (
          <Button disabled={isDiscarding} onClick={onDone}>
            Done
          </Button>
        )}
      </Flex>
      <Dialog
        open={isConfirmOpen}
        onOpenChange={setIsConfirmOpen}
        title="Discard changes?"
        width="360px"
        description={`The unpublished changes to "${label}" will be deleted. This cannot be undone.`}
        footer={{
          cancelText: 'Cancel',
          confirmText: 'Discard changes',
          isDanger: true,
          isConfirmLoading: isDiscarding,
          onConfirm: async () => {
            await onDiscard();
            setIsConfirmOpen(false);
          },
        }}
      />
    </div>
  );
};
