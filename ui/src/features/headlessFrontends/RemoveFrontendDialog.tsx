import { Text } from '@radix-ui/themes';

import Dialog from '@/components/Dialog';

import type { HeadlessFrontend } from './types';

import styles from './HeadlessFrontends.module.css';

interface RemoveFrontendDialogProps {
  frontend: HeadlessFrontend | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  isRemoving: boolean;
}

const RemoveFrontendDialog = ({
  frontend,
  onOpenChange,
  onConfirm,
  isRemoving,
}: RemoveFrontendDialogProps) => (
  <Dialog
    open={frontend !== null}
    onOpenChange={onOpenChange}
    title="Remove frontend"
    width="400px"
    description={
      <>
        {/* One line, however long: the full URL is in its title. */}
        <Text
          as="div"
          size="2"
          weight="medium"
          truncate
          title={frontend?.url}
          className={styles.removeUrl}
        >
          {frontend?.url}
        </Text>
        You can add it again later.
      </>
    }
    footer={{
      cancelText: 'Cancel',
      confirmText: 'Remove',
      onConfirm,
      isConfirmDisabled: isRemoving,
      isConfirmLoading: isRemoving,
      isDanger: true,
    }}
  />
);

export default RemoveFrontendDialog;
