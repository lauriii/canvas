import { useCallback } from 'react';
import { PlusIcon } from '@radix-ui/react-icons';
import { Button } from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import { openAddDialog } from '@/features/ui/codeComponentDialogSlice';

/**
 * "New code component": opens the dialog that creates a code component, then
 * its editor. The primary action of Build's Code components section.
 */
const AddCodeComponentButton = () => {
  const dispatch = useAppDispatch();

  const handleClick = useCallback(() => {
    dispatch(openAddDialog());
  }, [dispatch]);

  return (
    <Button
      onClick={handleClick}
      data-testid="canvas-build-new-code-component-button"
    >
      <PlusIcon />
      New code component
    </Button>
  );
};

export default AddCodeComponentButton;
