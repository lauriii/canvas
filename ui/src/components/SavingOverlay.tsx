import { useEffect, useRef } from 'react';
import { useBlocker } from 'react-router';
import { toast } from 'sonner';

import { useAppSelector } from '@/app/hooks';
import { selectIsProcessing } from '@/features/code-editor/codeEditorSlice';

import styles from '@/components/SavingOverlay.module.css';

const SavingOverlay = () => {
  const isProcessing = useAppSelector(selectIsProcessing);
  const toastIdRef = useRef<string | number>('');

  const blocker = useBlocker(isProcessing);

  useEffect(() => {
    if (blocker.state === 'blocked' && isProcessing) {
      // Show toast when blocked and processing.
      toastIdRef.current = toast.loading('Saving changes');
    } else {
      // Dismiss toast and proceed with navigation.
      toast.dismiss(toastIdRef.current);
      toastIdRef.current = '';
      blocker.proceed?.();
    }
  }, [blocker, isProcessing]);

  // Only show overlay if blocked and processing.
  return blocker.state === 'blocked' && isProcessing ? (
    <div className={styles.overlay} />
  ) : null;
};

export default SavingOverlay;
