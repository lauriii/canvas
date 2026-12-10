import { useEffect, useRef } from 'react';
import clsx from 'clsx';
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  CheckCircledIcon,
  CrossCircledIcon,
  DragHandleDots2Icon,
  ExclamationTriangleIcon,
  PlusIcon,
  TrashIcon,
} from '@radix-ui/react-icons';
import {
  Badge,
  Button,
  Flex,
  IconButton,
  Link,
  Spinner,
  Text,
  Tooltip,
} from '@radix-ui/themes';

import { TruncatedText } from '@/features/build/BuildSectionPage';

import { checkFrontendConnection } from './checkFrontendConnection';

import type { DragEndEvent } from '@dnd-kit/core';
import type { ConnectionStatus, HeadlessFrontend } from './types';

import styles from './HeadlessFrontends.module.css';

// How often a frontend in a failed state is re-checked.
const RETRY_INTERVAL_MS = 5000;

// Do not let an unresponsive frontend leave a row checking indefinitely.
const CONNECTION_CHECK_TIMEOUT_MS = 3000;

interface FrontendsListProps {
  frontends: HeadlessFrontend[];
  onAdd: () => void;
  onReorder: (oldIndex: number, newIndex: number) => void;
  onRemove: (id: string) => void;
  onStatusChange: (id: string, status: ConnectionStatus) => void;
  onOpenSetupGuide: () => void;
  disabled: boolean;
}

const FrontendsList = ({
  frontends,
  onAdd,
  onReorder,
  onRemove,
  onStatusChange,
  onOpenSetupGuide,
  disabled,
}: FrontendsListProps) => {
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      const oldIndex = frontends.findIndex((item) => item.id === active.id);
      const newIndex = frontends.findIndex((item) => item.id === over.id);
      onReorder(oldIndex, newIndex);
    }
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={frontends.map((item) => item.id)}
        strategy={verticalListSortingStrategy}
      >
        <Flex direction="column" gap="2">
          {frontends.map((frontend, index) => (
            <FrontendRow
              key={frontend.id}
              frontend={frontend}
              onRemove={() => onRemove(frontend.id)}
              onStatusChange={(status) => onStatusChange(frontend.id, status)}
              onOpenSetupGuide={onOpenSetupGuide}
              disabled={disabled}
              data-testid={`canvas-headless-frontend-row-${index}`}
            />
          ))}
          <Button
            variant="ghost"
            color="gray"
            onClick={onAdd}
            disabled={disabled}
            className={styles.addRow}
            data-testid="canvas-headless-add-frontend"
          >
            <PlusIcon />
            Add frontend
          </Button>
        </Flex>
      </SortableContext>
    </DndContext>
  );
};

interface FrontendRowProps {
  frontend: HeadlessFrontend;
  onRemove: () => void;
  onStatusChange: (status: ConnectionStatus) => void;
  onOpenSetupGuide: () => void;
  disabled: boolean;
  'data-testid'?: string;
}

const FrontendRow = ({
  frontend,
  onRemove,
  onStatusChange,
  onOpenSetupGuide,
  disabled,
  'data-testid': dataTestId,
}: FrontendRowProps) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: frontend.id, disabled });

  const onStatusChangeRef = useRef(onStatusChange);
  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let activeController: AbortController | undefined;

    const check = async () => {
      activeController = new AbortController();
      const timeout = setTimeout(
        () => activeController?.abort(),
        CONNECTION_CHECK_TIMEOUT_MS,
      );
      const status = await checkFrontendConnection(
        frontend.url,
        activeController.signal,
      );
      clearTimeout(timeout);

      if (cancelled) {
        return;
      }
      onStatusChangeRef.current(status);
      if (status !== 'ready') {
        // Failed frontends are re-checked silently: the badge stays in place
        // instead of flickering through the checking state.
        retryTimer = setTimeout(() => void check(), RETRY_INTERVAL_MS);
      }
    };

    void check();
    return () => {
      cancelled = true;
      activeController?.abort();
      clearTimeout(retryTimer);
    };
  }, [frontend.url]);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  // Each row's controls say which frontend they are for.
  return (
    <Flex
      ref={setNodeRef}
      px="2"
      gap="2"
      align="center"
      className={clsx(styles.frontendRow, {
        [styles.frontendRowDragging]: isDragging,
      })}
      style={style}
      data-testid={dataTestId}
    >
      <IconButton
        {...attributes}
        {...listeners}
        size="1"
        variant="ghost"
        color="gray"
        aria-label={`Reorder ${frontend.url}`}
        disabled={disabled}
        className={clsx(styles.rowControl, styles.dragHandle)}
      >
        <DragHandleDots2Icon />
      </IconButton>
      <TruncatedText size="2" className={styles.frontendUrl}>
        {frontend.url}
      </TruncatedText>
      <Flex align="center" gap="3" ml="auto" flexShrink="0">
        <ConnectionStatusIndicator
          status={frontend.status}
          onOpenSetupGuide={onOpenSetupGuide}
        />
        {/* Gray until the pointer is on it: one red per row, the status's. */}
        <IconButton
          size="1"
          variant="ghost"
          color="gray"
          onClick={onRemove}
          aria-label={`Remove ${frontend.url}`}
          disabled={disabled}
          className={clsx(styles.rowControl, styles.removeButton)}
        >
          <TrashIcon />
        </IconButton>
      </Flex>
    </Flex>
  );
};

const ConnectionStatusIndicator = ({
  status,
  onOpenSetupGuide,
}: {
  status: ConnectionStatus;
  onOpenSetupGuide: () => void;
}) => {
  if (status === 'checking') {
    return (
      <Flex gap="1" align="center">
        <Spinner size="1" />
        <Text size="1" color="gray">
          Checking…
        </Text>
      </Flex>
    );
  }
  if (status === 'unreachable') {
    return (
      <Tooltip content="The URL did not respond. Check that the site is deployed and the URL is correct.">
        <Badge size="1" color="red" variant="soft">
          <CrossCircledIcon width="12" height="12" />
          Unreachable
        </Badge>
      </Tooltip>
    );
  }
  if (status === 'setup-needed') {
    return (
      <Tooltip
        aria-label="The site responded, but no Canvas adapter was found. Install the adapter for your framework — see the setup guide."
        content={
          <>
            The site responded, but no Canvas adapter was found. Install the
            adapter for your framework — see the{' '}
            <Link
              href="#canvas-headless-setup-guide"
              className={styles.setupGuideTooltipLink}
              onClick={(event) => {
                event.preventDefault();
                onOpenSetupGuide();
              }}
            >
              setup guide
            </Link>
            .
          </>
        }
      >
        <Badge size="1" color="amber" variant="soft">
          <ExclamationTriangleIcon width="12" height="12" />
          Setup needed
        </Badge>
      </Tooltip>
    );
  }
  return (
    <Badge size="1" color="green" variant="soft">
      <CheckCircledIcon width="12" height="12" />
      Ready
    </Badge>
  );
};

export default FrontendsList;
