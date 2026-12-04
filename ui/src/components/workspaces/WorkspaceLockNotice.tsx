import { LockClosedIcon } from '@radix-ui/react-icons';
import { Box, Button, Flex, Text } from '@radix-ui/themes';
import { skipToken } from '@reduxjs/toolkit/query';

import { useAppSelector } from '@/app/hooks';
import { getTimeAgo } from '@/components/review/utils';
import { selectLatestError } from '@/features/error-handling/queryErrorSlice';
import { extractEntityParams } from '@/services/baseQuery';
import { useGetPageLayoutQuery } from '@/services/componentAndLayout';
import { useActivateWorkspaceMutation } from '@/services/workspacesApi';

import styles from './WorkspaceLockNotice.module.css';

// Notice (not a hard block) that another workspace's pending change locks the
// current content, naming the editor who made it. The layout response is the
// only source: every editor URL boots through the entity-less route, so the
// boot settings carry no per-entity data.
const WorkspaceLockNotice = () => {
  const latestError = useAppSelector(selectLatestError);
  // Mounted above the router, so read the entity from the URL like the base
  // query does.
  const params = extractEntityParams(window.location.href);
  const { entityType, entityId } = params;
  // Only a content entity route edits the entity the URL names. A template or
  // pattern route names its preview entity, and fetching that entity's layout
  // here would overwrite the editor's page data, preview and translations.
  const isContentEntityRoute =
    !('templateBundle' in params) &&
    entityType !== 'pattern' &&
    entityType !== 'template';
  const { data: layout } = useGetPageLayoutQuery(
    isContentEntityRoute && entityId && entityType
      ? { entityId, entityType }
      : skipToken,
  );
  const lockedInWorkspace = layout?.lockedInWorkspace ?? null;
  const [activateWorkspace, { isLoading }] = useActivateWorkspaceMutation();

  // Do not show lock error if a 409-triggered full-editor error is shown.
  const lockErrorShown =
    latestError?.status === '409' &&
    latestError.errors?.errors?.some((entry: any) => entry?.code === 8);

  if (!lockedInWorkspace || lockErrorShown) {
    return null;
  }

  const handleSwitch = async () => {
    try {
      await activateWorkspace(lockedInWorkspace.id).unwrap();
    } catch {
      // Errors surface through the global query error handling.
      return;
    }
    // Full reload on switch is deliberate; see WorkspaceSwitcher.
    window.location.reload();
  };

  const owner = lockedInWorkspace.owner ?? null;
  const updated = lockedInWorkspace.updated ?? null;
  const lockText = lockedInWorkspace.canSwitch
    ? 'It must be edited in that workspace. This draft is view-only.'
    : 'It can be edited again only after the pending changes are published or discarded in that workspace. This draft is view-only.';

  return (
    <Box
      className={styles.container}
      data-testid="canvas-workspace-lock-notice"
    >
      <Flex align="center" gap="3" className={styles.surface}>
        <Flex align="center" justify="center" className={styles.iconWrap}>
          <LockClosedIcon />
        </Flex>
        <Flex direction="column" gap="1" flexGrow="1" minWidth="0">
          <Text size="2">
            {owner ? `${owner.name} has` : 'This content has'} pending changes
            in workspace{' '}
            <Text as="span" weight="bold">
              {lockedInWorkspace.label}
            </Text>
            {updated ? ` ${getTimeAgo(updated)}` : ''}.{' '}
            <Text as="span" color="gray">
              {lockText}
            </Text>
          </Text>
        </Flex>
        {lockedInWorkspace.canSwitch && (
          <Button size="1" loading={isLoading} onClick={handleSwitch}>
            Switch workspace
          </Button>
        )}
      </Flex>
    </Box>
  );
};

export default WorkspaceLockNotice;
