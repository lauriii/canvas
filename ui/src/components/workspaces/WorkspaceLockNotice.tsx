import { LockClosedIcon } from '@radix-ui/react-icons';
import { Avatar, Badge, Box, Button, Flex, Text } from '@radix-ui/themes';
import { skipToken } from '@reduxjs/toolkit/query';

import { getAvatarInitialColor, getTimeAgo } from '@/components/review/utils';
import { extractEntityParams } from '@/services/baseQuery';
import { useGetPageLayoutQuery } from '@/services/componentAndLayout';
import { useActivateWorkspaceMutation } from '@/services/workspacesApi';

import styles from './WorkspaceLockNotice.module.css';

// Notice (not a hard block) that another workspace's pending change locks the
// current content, naming the editor who made it. The layout response is the
// only source: every editor URL boots through the entity-less route, so the
// boot settings carry no per-entity data.
const WorkspaceLockNotice = () => {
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

  if (!lockedInWorkspace) {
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

  return (
    <Box
      className={styles.container}
      data-testid="canvas-workspace-lock-notice"
    >
      <Flex align="center" gap="3" className={styles.surface}>
        <Flex align="center" justify="center" className={styles.iconWrap}>
          <LockClosedIcon />
        </Flex>
        <Flex align="center" gap="2" flexGrow="1" wrap="wrap">
          {owner && (
            <Avatar
              size="1"
              radius="full"
              src={owner.avatar ?? undefined}
              fallback={owner.name.charAt(0).toUpperCase()}
              color={getAvatarInitialColor(0)}
              alt={owner.name}
            />
          )}
          <Text size="2">
            {owner ? `${owner.name} has` : 'This content has'} pending changes
            in
          </Text>
          <Badge size="1" color="amber" variant="soft">
            {lockedInWorkspace.label}
          </Badge>
          {updated ? (
            <Text size="1" color="gray">
              {getTimeAgo(updated)}
            </Text>
          ) : null}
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
