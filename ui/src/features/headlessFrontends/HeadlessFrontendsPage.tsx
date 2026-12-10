import { useState } from 'react';
import { arrayMove } from '@dnd-kit/sortable';
import { ReaderIcon } from '@radix-ui/react-icons';
import { Box, Button, Flex, Skeleton } from '@radix-ui/themes';

import Dialog from '@/components/Dialog';
import {
  BuildSectionHeader,
  LoadError,
} from '@/features/build/BuildSectionPage';
import { buildToastError } from '@/features/build/toast';
import ConflictWarning from '@/features/editor/ConflictWarning';
import {
  useGetFrontendsQuery,
  useSetFrontendsMutation,
} from '@/services/headlessFrontends';
import { setCanvasHeadlessFrontends } from '@/utils/drupal-globals';

import AddFrontendDialog from './AddFrontendDialog';
import FrontendsList from './FrontendsList';
import RemoveFrontendDialog from './RemoveFrontendDialog';
import SetupGuide from './SetupGuide';
import SubsectionLabel from './SubsectionLabel';

import type {
  ConnectionStatus,
  HeadlessFrontend,
  PackageManager,
} from './types';

import buildStyles from '@/features/build/BuildSection.module.css';

const HeadlessFrontendsPage = () => {
  const { data: snapshot, isLoading, error, refetch } = useGetFrontendsQuery();
  const storedFrontends = snapshot?.frontends;
  const [setFrontends, { isLoading: isSaving }] = useSetFrontendsMutation();
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [hasConflict, setHasConflict] = useState(false);
  const [isSetupGuideOpen, setIsSetupGuideOpen] = useState(false);
  const [frontendToRemove, setFrontendToRemove] =
    useState<HeadlessFrontend | null>(null);
  // The status checks are client-side: the browser probes each frontend, so
  // statuses live next to the component instead of in the stored config.
  const [statuses, setStatuses] = useState<Record<string, ConnectionStatus>>(
    {},
  );
  // One package manager choice drives every command snippet on the page.
  const [packageManager, setPackageManager] = useState<PackageManager>('npm');

  // The URL doubles as the row id since the API refuses duplicates.
  const frontends: HeadlessFrontend[] = (storedFrontends ?? []).map(
    (frontend) => ({
      id: frontend.url,
      url: frontend.url,
      status: statuses[frontend.url] ?? 'checking',
    }),
  );

  // The setup content is one-time guidance: it is part of the page only until
  // the first frontend is connected, and lives in the setup guide dialog
  // afterwards.
  const hasFrontends = frontends.length > 0;
  const isGuideInline = !isLoading && error === undefined && !hasFrontends;

  const saveList = async (list: HeadlessFrontend[]) => {
    if (!snapshot || isSaving || hasConflict) {
      throw new Error('The frontend list is not ready to save.');
    }
    try {
      const saved = await setFrontends({
        frontendUrlsHash: snapshot.frontendUrlsHash,
        frontends: list.map(({ url }) => ({ url })),
      }).unwrap();
      setCanvasHeadlessFrontends(
        saved.frontends.map((frontend) => frontend.url),
      );
    } catch (error) {
      if (isFrontendConflict(error)) {
        setHasConflict(true);
      }
      throw error;
    }
  };

  const handleAdd = async (url: string) => {
    await saveList([...frontends, { id: url, url, status: 'checking' }]);
  };

  const handleReorder = (oldIndex: number, newIndex: number) => {
    void saveList(arrayMove(frontends, oldIndex, newIndex)).catch((error) => {
      if (!isFrontendConflict(error))
        buildToastError("Couldn't save the frontend order. Try again.");
    });
  };

  const handleRemoveConfirm = async () => {
    try {
      await saveList(
        frontends.filter((item) => item.id !== frontendToRemove?.id),
      );
      // Dropping the status entry makes a later re-add of the same URL start
      // from a fresh check.
      setStatuses(({ [frontendToRemove?.url ?? '']: _, ...rest }) => rest);
      setFrontendToRemove(null);
    } catch (error) {
      if (!isFrontendConflict(error))
        buildToastError(
          `Couldn't remove ${frontendToRemove?.url ?? 'the frontend'}. Try again.`,
        );
    }
  };

  const handleStatusChange = (id: string, status: ConnectionStatus) => {
    setStatuses((current) => ({ ...current, [id]: status }));
  };

  return (
    <Box
      width="100%"
      className={buildStyles.page}
      data-testid="canvas-headless-frontends-page"
    >
      {/* Laid out as Build's list pages: their header, then the frontends
          and the setup guide, as wide as the header. */}
      <Box className={buildStyles.content}>
        <BuildSectionHeader
          section="headless"
          description="Connect the frontend apps that show your Canvas content."
          action={
            // Whenever the guide isn't on the page: while the frontends load,
            // when they can't be, and once there is one.
            !isGuideInline && (
              // It opens the guide in a dialog.
              <Button
                size="2"
                variant="soft"
                color="gray"
                onClick={() => setIsSetupGuideOpen(true)}
                data-testid="canvas-headless-setup-guide-button"
              >
                <ReaderIcon aria-hidden />
                Setup guide…
              </Button>
            )
          }
        />
        {hasConflict ? (
          // A stale change can't be saved: the list must be loaded again.
          <ConflictWarning />
        ) : (
          <Flex direction="column" gap="5">
            <Flex direction="column" gap="2">
              <SubsectionLabel>Frontends</SubsectionLabel>
              {isLoading && (
                // Rows of the loaded rows' height, so nothing moves.
                <Flex direction="column" gap="2" aria-busy="true">
                  <Skeleton height="44px" />
                  <Skeleton height="44px" />
                </Flex>
              )}
              {!isLoading && error !== undefined && (
                <LoadError
                  message="Couldn't load frontends."
                  onRetry={() => void refetch()}
                />
              )}
              {!isLoading && error === undefined && (
                <FrontendsList
                  frontends={frontends}
                  onAdd={() => setIsAddDialogOpen(true)}
                  onReorder={handleReorder}
                  onRemove={(id) =>
                    setFrontendToRemove(
                      frontends.find((item) => item.id === id) ?? null,
                    )
                  }
                  onStatusChange={handleStatusChange}
                  onOpenSetupGuide={() => setIsSetupGuideOpen(true)}
                  disabled={isSaving}
                />
              )}
            </Flex>

            {isGuideInline && (
              <SetupGuide
                packageManager={packageManager}
                onPackageManagerChange={setPackageManager}
              />
            )}
          </Flex>
        )}
      </Box>
      <AddFrontendDialog
        open={isAddDialogOpen}
        onOpenChange={setIsAddDialogOpen}
        onAdd={handleAdd}
        existingUrls={frontends.map((frontend) => frontend.url)}
      />
      <RemoveFrontendDialog
        frontend={frontendToRemove}
        onOpenChange={(open) => {
          if (!open) {
            setFrontendToRemove(null);
          }
        }}
        onConfirm={() => void handleRemoveConfirm()}
        isRemoving={isSaving}
      />
      <Dialog
        open={isSetupGuideOpen}
        onOpenChange={setIsSetupGuideOpen}
        title="Setup guide"
        width="640px"
        headerClose
        footer={{ hidden: true }}
      >
        <Box pt="2">
          <SetupGuide
            packageManager={packageManager}
            onPackageManagerChange={setPackageManager}
            isInDialog
          />
        </Box>
      </Dialog>
    </Box>
  );
};

export default HeadlessFrontendsPage;

function isFrontendConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    error.status === 409
  );
}
