import { useEffect } from 'react';
import { toast } from 'sonner';
import {
  ExclamationTriangleIcon,
  InfoCircledIcon,
} from '@radix-ui/react-icons';

import type { ExternalToast } from 'sonner';

import toastStyles from './BuildToast.module.css';

// How long a toast with an action, or an error, stays: long enough to read
// it and reach its button.
const LONG_DURATION = 6000;

/**
 * Build's toast: as wide as its message, up to 480px, neutral as Build's
 * other chrome, with its action in the accent's light shade.
 *
 * Edit's default toast is a word or two wide, in Edit's blue. A long message,
 * e.g. with a long folder name, wraps to two lines and then ends in "…". An
 * action stays inside, at the end.
 */
export const BUILD_TOAST_OPTIONS: ExternalToast = {
  style: {
    background: 'var(--gray-12)',
    color: 'var(--gray-1)',
    width: 'max-content',
    maxWidth: 'min(480px, calc(100vw - 32px))',
    height: 'auto',
    minHeight: '36px',
    padding: 'var(--space-1) var(--space-3)',
    gap: 'var(--space-3)',
    justifyContent: 'space-between',
    whiteSpace: 'normal',
    borderRadius: 'var(--radius-3)',
    fontSize: 'var(--font-size-2)',
  },
  classNames: {
    content: toastStyles.content,
    title: toastStyles.title,
    icon: toastStyles.icon,
    actionButton: toastStyles.action,
  },
  actionButtonStyle: {
    height: '28px',
    padding: '0 var(--space-2)',
    background: 'transparent',
    color: 'var(--violet-7)',
    fontSize: 'var(--font-size-2)',
    fontWeight: 500,
  },
};

/**
 * Says that something done in Build worked, with an action when there is
 * one to follow it up, e.g. Undo or Open.
 *
 * @param message
 *   What happened, without a period, e.g. "Footer moved to Menus".
 * @param action
 *   (optional) The button at its end.
 */
export const buildToast = (
  message: string,
  action?: { label: string; onClick: () => void },
) =>
  toast(message, {
    ...BUILD_TOAST_OPTIONS,
    ...(action && {
      action,
      duration: LONG_DURATION,
      // The action's own padding ends the toast.
      style: {
        ...BUILD_TOAST_OPTIONS.style,
        padding: 'var(--space-1) var(--space-2) var(--space-1) var(--space-3)',
      },
    }),
  });

/**
 * Says that a change made in Build was saved, with Undo when it can be
 * undone: Build saves every change at once.
 *
 * @param message
 *   What changed, without a period, e.g. "Footer moved to Menus".
 * @param undo
 *   Puts back what it was, if it can be undone.
 */
export const toastWithUndo = (message: string, undo?: () => void) =>
  buildToast(message, undo && { label: 'Undo', onClick: undo });

/**
 * Says that something done in Build failed, with a red warning icon.
 *
 * @param message
 *   One sentence, then how to recover: "Couldn't move Card. Try again."
 */
export const buildToastError = (message: string) =>
  toast.error(message, {
    ...BUILD_TOAST_OPTIONS,
    icon: <ExclamationTriangleIcon color="var(--red-9)" />,
    duration: LONG_DURATION,
  });

/**
 * Says something in Build that is neither a success nor a failure, e.g. why
 * a link went elsewhere.
 *
 * @param message
 *   One or two sentences, e.g. "You don't have access to Build."
 * @param id
 *   (optional) Shows the toast once, however often it is asked for, e.g.
 *   by a redirect that runs twice.
 */
export const buildToastInfo = (message: string, id?: string) =>
  toast.info(message, {
    ...BUILD_TOAST_OPTIONS,
    // The same outline icons as an error's, quieter.
    icon: <InfoCircledIcon color="var(--gray-8)" />,
    ...(id && { id }),
    duration: LONG_DURATION,
  });

/**
 * Says something once when a component mounts, e.g. why a redirect went
 * where it did.
 *
 * It waits for the mount to finish: on a page's first load, the toaster is
 * mounted after the routes, and a toast fired before it is lost.
 *
 * @param message
 *   What to say.
 * @param id
 *   Shows the toast once, however often it is asked for, e.g. by a redirect
 *   that runs twice in React's strict mode.
 * @param show
 *   (optional) Whether to say it. Defaults to true.
 */
export const useBuildNotice = (message: string, id: string, show = true) => {
  useEffect(() => {
    if (!show) {
      return;
    }
    // Not cancelled on unmount: a redirect unmounts it straight away. The
    // id keeps a second call, e.g. in strict mode, to the same toast.
    window.setTimeout(() => buildToastInfo(message, id));
  }, [message, id, show]);
};
