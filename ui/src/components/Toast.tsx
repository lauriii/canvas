import { Toaster } from 'sonner';
import { Spinner } from '@radix-ui/themes';

import type { CSSProperties } from 'react';

const toastStyles: CSSProperties = {
  alignItems: 'center',
  borderRadius: 'var(--radius-4)',
  border: 'none',
  background: 'var(--blue-9)',
  boxShadow: 'var(--shadow-4)',
  color: '#fff',
  // A word or two fits the pill; a longer message widens it, then wraps.
  width: 'max-content',
  minWidth: '144px',
  maxWidth: 'min(480px, calc(100vw - 32px))',
  height: 'auto',
  minHeight: '32px',
  whiteSpace: 'normal',
  padding: '6px 12px',
  fontSize: '12px',
  justifyContent: 'center',
  position: 'relative',
  left: '50%',
  transform: 'translateX(-50%)',
};

const Toast = () => {
  return (
    <Toaster
      position="bottom-center"
      visibleToasts={1}
      toastOptions={{
        style: toastStyles,
      }}
      icons={{
        loading: <Spinner style={{ color: 'white' }} />,
      }}
    />
  );
};

export default Toast;
