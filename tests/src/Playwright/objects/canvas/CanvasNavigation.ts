import { expect } from '@playwright/test';

import type { CanvasBase } from './CanvasBase.js';

type Constructor<T = {}> = new (...args: any[]) => T;

export function CanvasNavigationMixin<TBase extends Constructor<CanvasBase>>(
  Base: TBase,
) {
  return class extends Base {
    async openCanvasRoot() {
      const response = await this.page.goto('/canvas');
      if (!response || response.status() !== 200) {
        console.error(response);
        console.error('status', response?.status);
        throw new Error("Canvas didn't load");
      }

      await this.waitForCanvasSideMenu();
      await this.waitForCanvasTopbar();
    }

    async createCanvas({ title }: { title?: string } = {}) {
      await this.openCanvasRoot();
      await this.page.getByTestId('canvas-navigation-button').click();
      const newButton = this.page.getByTestId('canvas-navigation-new-button');
      await expect(newButton).toBeVisible();
      await newButton.click();
      const newPageButton = this.page.getByTestId(
        'canvas-navigation-new-page-button',
      );
      await expect(newPageButton).toBeVisible();
      await newPageButton.click();
      const titleInput = this.page.locator(
        '[data-drupal-selector="edit-title-0-value"]',
      );
      await expect(titleInput).toBeHidden();
      await expect(titleInput).toBeVisible();
      await this.waitForEditorUi();
      const url = this.page.url();
      const match = url.match(/\/canvas\/editor\/([^/]+)\/(\d+)$/);
      const [, entityType, entityId] = match!;
      const entityIdNumber = parseInt(entityId, 10);

      if (title) {
        // Fill the title input
        await this.page
          .locator('[data-drupal-selector="edit-title-0-value"]')
          .fill(title);

        // Check the navigation button reflects the new value
        await expect(
          this.page.locator('[data-testid="canvas-navigation-button"]'),
        ).toContainText(title);
      }
      return { entity_type: entityType, entity_id: entityIdNumber };
    }

    async openCanvas({
      entity_type,
      entity_id,
    }: {
      entity_type: string;
      entity_id: number;
    }) {
      await this.page.goto(`/canvas/editor/${entity_type}/${entity_id}`);
      await this.page.waitForLoadState('domcontentloaded');
      await expect(
        this.page.getByTestId('canvas-contextual-panel--page-data'),
      ).toBeVisible();
      await expect(this.page.getByTestId('canvas-side-menu')).toBeVisible();
      await expect(
        this.page.getByTestId('canvas-publish-review'),
      ).toBeVisible();
      await expect(
        this.page
          .locator(
            '[data-testid="canvas-empty-region-drop-zone-content"], [data-testid="canvas-name-tag"], [data-testid="canvas-region-drop-zone-start-content"]',
          )
          .first(),
      ).toBeVisible();
    }

    /**********************
     * Main UI navigation *
     **********************/
    /**
     * Opens the Library, titled "Add" in both Edit and Build's editors.
     */
    async openLibraryPanel() {
      const libraryHeading = this.page.getByRole('heading', {
        name: /^(Add|Library)$/,
      });
      if (!(await libraryHeading.isVisible())) {
        await this.page
          .getByTestId('canvas-side-menu')
          .getByLabel(/^(Add|Library)$/)
          .click();

        await expect(
          this.page.getByTestId('canvas-components-library-loading'),
        ).toBeHidden();
        try {
          await expect(libraryHeading).toBeVisible();
        } catch (error) {
          throw new Error(
            'openLibraryPanel: Library panel did not open.\n' +
              (error instanceof Error ? error.message : String(error)),
          );
        }
      }

      // Ensure we are on the Components tab.
      await this.page
        .getByTestId('canvas-library-components-tab-select')
        .click();
    }

    /**
     * Opens Build's Editors' library section on its Components tab.
     *
     * It chooses what Edit's Library ("Add") offers, folder by folder, and
     * manages folders. Code components are made in the Code components
     * section, patterns are renamed in the Patterns section.
     */
    async openBuildLibraryPanel() {
      await (await this.revealBuildTool("Editors' library")).click();
      const section = this.page.getByTestId('canvas-build-section-library');
      await expect(section).toBeVisible();
      await expect(
        section.getByRole('heading', { name: "Editors' library" }),
      ).toBeVisible();
      await section.getByRole('tab', { name: 'Components' }).click();
      await expect(
        section.getByRole('tab', { name: 'Components', selected: true }),
      ).toBeVisible();
    }

    async openLayersPanel() {
      await this.page
        .getByTestId('canvas-side-menu')
        .getByLabel('Layers')
        .click();

      try {
        await expect(
          this.page.getByRole('heading', { name: 'Layers' }),
        ).toBeVisible();
      } catch (error) {
        throw new Error(
          'openLayersPanel: Layers panel did not open - was it already open?\n' +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    }

    /**
     * Shows a Build section in Build's navigation, switching to Build if
     * needed.
     *
     * Build's sections (Code components, Content templates, Editors' library,
     * Brand kit…) are in Build's own navigation. From an Edit route, the mode
     * switch's Build segment goes to Build.
     */
    async revealBuildTool(label: string) {
      const nav = this.page.getByTestId('canvas-build-nav');
      if (!(await nav.isVisible())) {
        await this.page.getByRole('radio', { name: 'Build' }).click();
      }
      await expect(nav).toBeVisible();
      // Expanded entries are named by their text and count, rail entries by
      // their label.
      const item = nav
        .getByRole('link', { name: new RegExp(`^${label}`) })
        .first();
      await expect(item).toBeVisible();
      return item;
    }

    /**
     * Opens a Build section's list by its navigation label, such as "Page
     * templates" or "Patterns".
     *
     * Its rows are table rows named by the item's label. Clicking one opens
     * the item's page; its "Edit <label>" button opens the editor, and its
     * "More for <label>" button opens its menu.
     */
    async openBuildSection(label: string) {
      await (await this.revealBuildTool(label)).click();
      await expect(
        this.page.getByRole('heading', { name: label, level: 1 }),
      ).toBeVisible();
    }

    async openCodePanel() {
      await (await this.revealBuildTool('Code components')).click();

      try {
        await expect(
          this.page.getByRole('heading', { name: 'Code components' }),
        ).toBeVisible();
        await expect(
          this.page.getByTestId('canvas-build-section-components'),
        ).toBeVisible();
      } catch (error) {
        throw new Error(
          'openCodePanel: Code components did not open.\n' +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    }

    /**
     * Shows an Edit tool in the side menu, switching to Edit if needed.
     *
     * Pages and Content are only in the side menu on Edit routes. From a
     * Build route, the mode switch's Edit segment returns to the page.
     */
    async revealEditTool(label: string) {
      const sideMenu = this.page.getByTestId('canvas-side-menu');
      await expect(sideMenu).toBeVisible();
      const item = sideMenu.getByLabel(label, { exact: true });
      if (!(await item.isVisible())) {
        await this.page.getByRole('radio', { name: 'Edit' }).click();
      }
      await expect(item).toBeVisible();
      return item;
    }

    async openPagesPanel() {
      await (await this.revealEditTool('Pages')).click();
      try {
        await expect(
          this.page.getByRole('heading', { name: 'Pages' }),
        ).toBeVisible();
        await expect(
          this.page.locator('[data-testid="canvas-page-list"]'),
        ).toBeVisible();
      } catch (error) {
        throw new Error(
          'openPagesPanel: Pages panel did not open - was it already open?\n' +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    }

    /**
     * Opens Build's Content templates section. Page templates are in their own
     * section: see openBuildSection('Page templates').
     */
    async openTemplatesPanel() {
      await (await this.revealBuildTool('Content templates')).click();
      try {
        await expect(
          this.page.getByRole('heading', { name: 'Content templates' }),
        ).toBeVisible();
        await expect(
          this.page.locator('[data-testid="big-add-template-button"]'),
        ).toBeVisible();
      } catch (error) {
        throw new Error(
          'openTemplatesPanel: Content templates did not open.\n' +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    }

    /**
     * Opens the Brand Kit, a Build section.
     *
     * From an Edit route it goes through ?task=brand-kit, as old links do,
     * which keeps the page as the way back.
     */
    async openBrandKitPanel() {
      const nav = this.page.getByTestId('canvas-build-nav');
      if (await nav.isVisible()) {
        await nav
          .getByRole('link', { name: /^Brand kit/ })
          .first()
          .click();
      } else {
        // An in-app navigation, so the editor state is kept.
        await this.page.evaluate(() => {
          const url = new URL(window.location.href);
          url.searchParams.set('task', 'brand-kit');
          window.history.pushState(window.history.state, '', url);
          window.dispatchEvent(
            new PopStateEvent('popstate', { state: window.history.state }),
          );
        });
      }
      await expect(this.page).toHaveURL(/\/build\/brand-kit/);
      try {
        await expect(
          this.page.getByRole('heading', { name: 'Brand Kit' }),
        ).toBeVisible();
      } catch (error) {
        throw new Error(
          'openBrandKitPanel: Brand Kit did not open.\n' +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    }

    /**
     * Leaves the Brand Kit for the page it was opened from, with the
     * breadcrumb's "← <page>".
     */
    async closeBrandKit() {
      await this.page
        .getByRole('navigation', { name: 'Breadcrumb' })
        .getByRole('link', { name: /^Back to / })
        .click();
      await expect(this.page).not.toHaveURL(/\/build\/brand-kit/);
      await expect(
        this.page.getByRole('heading', { name: 'Brand Kit' }),
      ).toBeHidden();
    }

    async openContentPanel() {
      await (await this.revealEditTool('Content')).click();
      try {
        await expect(
          this.page.getByRole('heading', { name: 'Content' }),
        ).toBeVisible();
        await expect(
          this.page.locator('[data-testid="canvas-content-panel"]'),
        ).toBeVisible();
      } catch (error) {
        throw new Error(
          'openContentPanel: Content panel did not open - was it already open?\n' +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    }

    async openContentNavigation() {
      await this.page.getByTestId('canvas-navigation-button').click();
      await expect(
        this.page.locator('#canvas-navigation-search'),
      ).toBeVisible();
    }

    async closeContentNavigation() {
      await expect(async () => {
        await this.page.keyboard.press('Escape');
        await this.page.keyboard.press('Escape');
        await expect(
          this.page.getByTestId('canvas-navigation-content'),
        ).toBeHidden();
      }).toPass();
    }

    async openPreview() {
      await this.page
        .locator('[data-testid="canvas-topbar"]')
        .getByRole('button', { name: 'Preview' })
        .click();
      // SPA navigation does not reload the document; wait for preview content.
      const previewMain = this.page
        .locator('iframe[class^="_PagePreviewIframe"]')
        .contentFrame()
        .locator('main');
      await expect(previewMain.locator(':scope > *').first()).toBeAttached();
      await expect(previewMain).toBeVisible();
    }

    async closePreview() {
      await this.page
        .locator('[data-testid="canvas-topbar"]')
        .getByRole('button', { name: 'Exit Preview' })
        .click();
      await this.waitForEditorUi();
    }

    async publishAllChanges(expectedTitles: string[] = []) {
      await this.page
        .getByRole('button', { name: /Review \d+ changes?/ })
        .click();
      await expect(async () => {
        await this.page
          .getByLabel('Select all changes', { exact: true })
          .click();
        if (expectedTitles.length > 0) {
          await Promise.all(
            expectedTitles.map(async (title: string) =>
              expect(
                this.page.getByLabel(`Select change ${title}`),
              ).toBeChecked(),
            ),
          );
        }
        await this.page
          .getByRole('button', { name: /Publish \d+ selected?/ })
          .click();
        await expect(
          this.page.getByText('All changes published!'),
        ).toBeVisible();
      }).toPass({
        // Probe, wait 1s, probe, wait 2s, probe, wait 10s, probe, wait 10s, probe
        intervals: [1_000, 2_000, 10_000],
        // Fail after a minute of trying.
        timeout: 60_000,
      });
    }
  };
}
