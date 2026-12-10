import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { Flex, Spinner, Strong, Text } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import Dialog from '@/components/Dialog';
import { getSectionListPath } from '@/features/build/BuildSectionPage';
import { COMPONENTS_PATH } from '@/features/build/sections/components';
import { useWorkspaceReturn } from '@/features/build/shell/workspaceReturn';
import { buildToast } from '@/features/build/toast';
import {
  closeAllDialogs,
  selectDialogStates,
  selectSelectedCodeComponent,
} from '@/features/ui/codeComponentDialogSlice';
import useReturnTo from '@/hooks/useReturnTo';
import { isBuildPath } from '@/hooks/useWorkspaceMode';
import {
  useDeleteCodeComponentMutation,
  useGetComponentUsageDetailsQuery,
  useGetComponentUsageListQuery,
} from '@/services/componentAndLayout';

import type { ComponentUsageDetailsResponse } from '@/services/componentAndLayout';
import type { CodeComponentSerialized } from '@/types/CodeComponent';

const DeleteCodeComponentDialog = () => {
  const selectedComponent = useAppSelector(
    selectSelectedCodeComponent,
  ) as CodeComponentSerialized;
  const [deleteCodeComponent, { isLoading, isSuccess, isError, error, reset }] =
    useDeleteCodeComponentMutation();
  const dispatch = useAppDispatch();
  const { isDeleteDialogOpen } = useAppSelector(selectDialogStates);
  const componentListName = `js.${selectedComponent?.machineName}`;
  const [statefulUsageDetails, setStatefulUsageDetails] =
    useState<ComponentUsageDetailsResponse | null>(null);
  const { codeComponentId, itemId } = useParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { from } = useWorkspaceReturn();
  const { returnToPage } = useReturnTo();
  // The open item page or editor, if the deleted component is shown in one.
  const openId = pathname.startsWith(`${COMPONENTS_PATH}/`)
    ? itemId
    : codeComponentId;

  // Get the full component usage list to see if the currently selected component
  // is being used. If it is not, this means it has never been made external, and
  // thus has no usage data. We need to skip the usage details query to avoid
  // the 404 that occurs when we request usage details for a component that lacks usage data.
  const {
    data: componentUsageList,
    isSuccess: componentUsageListSuccess,
    isError: isComponentUsageListError,
    error: componentUsageListError,
    isFetching,
  } = useGetComponentUsageListQuery(undefined, { skip: !isDeleteDialogOpen });
  const componentInComponentList = !!(componentUsageList?.data || {})[
    componentListName
  ];

  // If the selected component is not in the loaded component list, we should
  // not check usage.
  const noUsageToCheck =
    !isFetching && componentUsageListSuccess && !componentInComponentList;

  const {
    data: usageDetails,
    isSuccess: usageLoadingSuccess,
    isError: isUsageError,
    error: usageError,
    isFetching: isUsageFetching,
  } = useGetComponentUsageDetailsQuery(`js.${selectedComponent?.machineName}`, {
    skip: !isDeleteDialogOpen || noUsageToCheck || !componentUsageList,
    refetchOnMountOrArgChange: true,
  });

  const handleDelete = async () => {
    if (!selectedComponent) return;
    await deleteCodeComponent(selectedComponent.machineName);
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      reset();
      setStatefulUsageDetails(null);
      dispatch(closeAllDialogs());
    }
  };

  useEffect(() => {
    if (usageDetails && !isUsageFetching) {
      setStatefulUsageDetails(usageDetails);
    }
  }, [usageDetails, isUsageFetching]);

  useEffect(() => {
    if (isSuccess) {
      dispatch(closeAllDialogs());
      reset();
      // Build says what it deleted.
      if (isBuildPath(pathname)) {
        buildToast(`${selectedComponent?.name} deleted`);
      }
      if (openId && openId === selectedComponent?.machineName) {
        // The open component is gone: go back to the page Build was opened
        // from, else to the list. Its item page is gone too.
        if (from && codeComponentId) {
          returnToPage();
        } else {
          navigate(getSectionListPath(COMPONENTS_PATH, from));
        }
      }
    }
  }, [
    isSuccess,
    dispatch,
    returnToPage,
    navigate,
    from,
    openId,
    codeComponentId,
    selectedComponent?.machineName,
    selectedComponent?.name,
    pathname,
    reset,
  ]);

  useEffect(() => {
    if (isError) {
      console.error('Failed to delete component:', error);
    }
  }, [isError, error]);

  useEffect(() => {
    if (isUsageError) {
      console.error('Failed to get component usage data:', usageError);
    }
  }, [isUsageError, usageError]);

  useEffect(() => {
    if (isComponentUsageListError) {
      console.error(
        'Failed to get component usage list:',
        componentUsageListError,
      );
    }
  }, [isComponentUsageListError, componentUsageListError]);

  if (!selectedComponent) return null;

  const name = selectedComponent.name;
  const pastVersions =
    !isUsageFetching && statefulUsageDetails?.content
      ? statefulUsageDetails.content.length
      : 0;

  const formImpactingErrors = isUsageError || isComponentUsageListError;
  // The usage check is done when there is no usage to check, its details
  // loaded, or it failed (the dialog then says so, with Cancel only).
  const isUsageChecked =
    (noUsageToCheck ||
      usageLoadingSuccess ||
      isUsageError ||
      isComponentUsageListError) &&
    !isFetching &&
    !isUsageFetching;

  let dialogError: { title: string } | undefined;
  if (isError) {
    dialogError = { title: `Couldn't delete ${name}. Try again.` };
  } else if (formImpactingErrors) {
    dialogError = {
      title: `Couldn't check where ${name} is used. Close this and try again.`,
    };
  }

  return (
    <Dialog
      open={isDeleteDialogOpen}
      onOpenChange={handleOpenChange}
      title="Delete code component"
      error={dialogError}
      footer={{
        cancelText: 'Cancel',
        confirmText: (!formImpactingErrors && 'Delete') || undefined,
        onConfirm: (!formImpactingErrors && handleDelete) || undefined,
        // It opens at once, and can be confirmed once the usage check is
        // done.
        isConfirmDisabled: false,
        isConfirmLoading: isLoading || !isUsageChecked,
        isDanger: true,
      }}
      description={
        !formImpactingErrors && (
          <>
            <Strong>{name}</Strong> will be deleted. You can&apos;t undo this.
          </>
        )
      }
    >
      {!isUsageChecked && (
        <Flex justify="center" py="4" role="status" aria-label="Loading">
          <Spinner />
        </Flex>
      )}
      {isUsageChecked && pastVersions > 0 && (
        <Text as="p" size="2" color="gray">
          {pastVersions === 1
            ? 'A past version uses it, and will look broken if restored.'
            : `${pastVersions} past versions use it, and will look broken if restored.`}
        </Text>
      )}
    </Dialog>
  );
};

export default DeleteCodeComponentDialog;
