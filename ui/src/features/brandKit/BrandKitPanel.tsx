import { useEffect, useRef } from 'react';
import { Box, Tabs } from '@radix-ui/themes';

import BrandKitColorsSection from '@/features/brandKit/BrandKitColorsSection';
import BrandKitFontsSection from '@/features/brandKit/BrandKitFontsSection';

import styles from './BrandKitPanel.module.css';

/**
 * The brand kit's colors and fonts, in tabs: Build's Brand kit section's
 * panel.
 *
 * The tabs stay at the top while a long list scrolls.
 */
const BrandKitPanel = ({
  focusOnOpen = false,
}: {
  // Whether to focus the active tab: when the brand kit was opened from
  // Edit's color picker, which is gone, so focus fell to the document.
  // @see FOCUS_BRAND_KIT_STATE
  focusOnOpen?: boolean;
}) => {
  const tabsRef = useRef<HTMLDivElement>(null);

  // Radix returns focus on close in a timeout: run after it. Focus moved on
  // meanwhile, e.g. by a click, stays where it is.
  useEffect(() => {
    if (!focusOnOpen) {
      return;
    }
    const timeout = window.setTimeout(() => {
      const active = document.activeElement;
      if (!active || active === document.body || active.closest('[inert]')) {
        tabsRef.current
          ?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
          ?.focus();
      }
    });
    return () => window.clearTimeout(timeout);
  }, [focusOnOpen]);

  return (
    <Tabs.Root defaultValue="colors" ref={tabsRef}>
      <Tabs.List justify="start" size="2" className={styles.tabList}>
        <Tabs.Trigger
          value="colors"
          data-testid="canvas-brand-kit-colors-tab-select"
        >
          Colors
        </Tabs.Trigger>
        <Tabs.Trigger
          value="fonts"
          data-testid="canvas-brand-kit-fonts-tab-select"
        >
          Fonts
        </Tabs.Trigger>
      </Tabs.List>
      <Box px="6" pt="4" pb="5">
        {/* Not a tab stop of their own: their controls are. */}
        <Tabs.Content
          value="colors"
          tabIndex={-1}
          data-testid="canvas-brand-kit-colors-tab-content"
        >
          <BrandKitColorsSection />
        </Tabs.Content>
        <Tabs.Content
          value="fonts"
          tabIndex={-1}
          data-testid="canvas-brand-kit-fonts-tab-content"
        >
          <BrandKitFontsSection />
        </Tabs.Content>
      </Box>
    </Tabs.Root>
  );
};

export default BrandKitPanel;
