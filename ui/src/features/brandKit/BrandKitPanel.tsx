import { Flex, Tabs } from '@radix-ui/themes';

import BrandKitColorsSection from '@/features/brandKit/BrandKitColorsSection';
import BrandKitFontsSection from '@/features/brandKit/BrandKitFontsSection';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import {
  ThemeTokensSection,
  useThemeTokens,
} from '@/features/brandKit/ThemeTokensSection';
import { useGetBrandKitQuery } from '@/services/brandKit';

import styles from './BrandKitPanel.module.css';

const BrandKitPanel = () => {
  // Theme values that are neither colors nor fonts, such as a spacing scale.
  const spacing = useThemeTokens('spacing');
  // Shown wherever design values are available: while off, it offers to
  // turn them on, so the starting point is where spacing is.
  const { data: brandKit } = useGetBrandKitQuery(BRAND_KIT_ID);
  const showSpacing = spacing.length > 0 || !!brandKit?.designTokens?.available;
  return (
    <Tabs.Root defaultValue="colors">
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
        {showSpacing && (
          <Tabs.Trigger
            value="spacing"
            data-testid="canvas-brand-kit-spacing-tab-select"
          >
            Spacing
          </Tabs.Trigger>
        )}
      </Tabs.List>
      <Flex py="2" className={styles.tabWrapper}>
        <Tabs.Content
          value="colors"
          className={styles.tabContent}
          data-testid="canvas-brand-kit-colors-tab-content"
        >
          <BrandKitColorsSection />
        </Tabs.Content>
        <Tabs.Content
          value="fonts"
          className={styles.tabContent}
          data-testid="canvas-brand-kit-fonts-tab-content"
        >
          <BrandKitFontsSection />
        </Tabs.Content>
        {showSpacing && (
          <Tabs.Content
            value="spacing"
            className={styles.tabContent}
            data-testid="canvas-brand-kit-spacing-tab-content"
          >
            <ThemeTokensSection
              tokens={spacing}
              title="Spacing values"
              addTypes={['dimension', 'number']}
            />
          </Tabs.Content>
        )}
      </Flex>
    </Tabs.Root>
  );
};

export default BrandKitPanel;
