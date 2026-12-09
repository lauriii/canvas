import { useCallback } from 'react';
import { CodeIcon, PlusIcon } from '@radix-ui/react-icons';
import { Button, DropdownMenu } from '@radix-ui/themes';

import { useAppDispatch } from '@/app/hooks';
import { openAddDialog } from '@/features/ui/codeComponentDialogSlice';

/**
 * Opens the dialog that creates a code component, then its editor.
 *
 * @param variant
 *   "menuItem" (default) for a "New" menu, "button" for the primary action of
 *   Build's Code components section.
 */
const AddCodeComponentButton = ({
  variant = 'menuItem',
}: {
  variant?: 'menuItem' | 'button';
}) => {
  const dispatch = useAppDispatch();

  const handleClick = useCallback(() => {
    dispatch(openAddDialog());
  }, [dispatch]);

  if (variant === 'button') {
    return (
      <Button
        onClick={handleClick}
        data-testid="canvas-build-new-code-component-button"
      >
        <PlusIcon />
        New code component
      </Button>
    );
  }

  return (
    <DropdownMenu.Item
      onClick={handleClick}
      data-testid="canvas-library-new-code-component-button"
    >
      <CodeIcon />
      Code component
    </DropdownMenu.Item>
  );
};

export default AddCodeComponentButton;
