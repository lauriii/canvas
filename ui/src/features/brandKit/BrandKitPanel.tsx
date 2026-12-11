import { Flex, Tabs } from '@radix-ui/themes';

import BrandKitColorsSection from '@/features/brandKit/BrandKitColorsSection';
import BrandKitFontsSection from '@/features/brandKit/BrandKitFontsSection';
import {
  StyleGuideBanner,
  StyleGuideMenu,
  ThemeTokens,
  useThemeTokens,
} from '@/features/brandKit/BrandKitStyleGuideSection';

import styles from './BrandKitPanel.module.css';

const BrandKitPanel = () => {
  // Theme values that are neither colors nor fonts, such as a spacing scale.
  const spacing = useThemeTokens('spacing');
  return (
    <Tabs.Root defaultValue="colors">
      <StyleGuideBanner />
      <Flex align="center" gap="2">
        <Tabs.List justify="start" mt="-2" size="1" style={{ flexGrow: 1 }}>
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
          {spacing.length > 0 && (
            <Tabs.Trigger
              value="spacing"
              data-testid="canvas-brand-kit-spacing-tab-select"
            >
              Spacing
            </Tabs.Trigger>
          )}
        </Tabs.List>
        <StyleGuideMenu />
      </Flex>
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
        {spacing.length > 0 && (
          <Tabs.Content
            value="spacing"
            className={styles.tabContent}
            data-testid="canvas-brand-kit-spacing-tab-content"
          >
            <ThemeTokens tokens={spacing} />
          </Tabs.Content>
        )}
      </Flex>
    </Tabs.Root>
  );
};

export default BrandKitPanel;
