import { useEffect, useRef } from 'react';
import { Flex, Tabs, Text } from '@radix-ui/themes';

import BrandKitColorsSection from '@/features/brandKit/BrandKitColorsSection';
import BrandKitFontsSection from '@/features/brandKit/BrandKitFontsSection';

import styles from './BrandKitPanel.module.css';

const BrandKitPanel = () => {
  const tabsRef = useRef<HTMLDivElement>(null);

  // Opened from the color picker, the picker closes and the page under the
  // brand kit becomes read-only (inert), so focus falls to the document. Move
  // it into the panel. Radix returns focus on close in a timeout: run after it.
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const active = document.activeElement;
      if (!active || active === document.body || active.closest('[inert]')) {
        tabsRef.current
          ?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
          ?.focus();
      }
    });
    return () => window.clearTimeout(timeout);
  }, []);

  return (
    <Tabs.Root defaultValue="colors" ref={tabsRef}>
      <Tabs.List justify="start" mt="-2" size="1">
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
      <Flex py="2" className={styles.tabWrapper}>
        <Tabs.Content
          value="colors"
          className={styles.tabContent}
          data-testid="canvas-brand-kit-colors-tab-content"
        >
          {/* Colors are config entities saved as they change, not drafts. */}
          <Text as="p" size="1" color="gray" mb="2">
            Color changes are published right away.
          </Text>
          <BrandKitColorsSection />
        </Tabs.Content>
        <Tabs.Content
          value="fonts"
          className={styles.tabContent}
          data-testid="canvas-brand-kit-fonts-tab-content"
        >
          <BrandKitFontsSection />
        </Tabs.Content>
      </Flex>
    </Tabs.Root>
  );
};

export default BrandKitPanel;
