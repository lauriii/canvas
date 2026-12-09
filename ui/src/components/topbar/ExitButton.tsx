import clsx from 'clsx';
import DropIcon from '@assets/icons/drop.svg?react';
import { Tooltip } from '@radix-ui/themes';

import styles from './Topbar.module.css';

const PREVIOUS_URL_STORAGE_KEY = 'CanvasPreviousURL';

/**
 * The Drupal logo that leaves Canvas, first in Edit's and Build's top bars.
 *
 * It goes back to the page Canvas was opened from, or else the front page.
 */
const ExitButton = () => {
  const backHref =
    window.sessionStorage.getItem(PREVIOUS_URL_STORAGE_KEY) ?? '/';

  return (
    <Tooltip content="Exit Drupal Canvas">
      <a
        href={backHref}
        aria-labelledby="back-to-previous-label"
        className={clsx(styles.topBarButton, styles.exitButton)}
      >
        <span className="visually-hidden" id="back-to-previous-label">
          Exit Drupal Canvas
        </span>
        <DropIcon className={styles.drupalLogo} height="24" width="auto" />
      </a>
    </Tooltip>
  );
};

export default ExitButton;
