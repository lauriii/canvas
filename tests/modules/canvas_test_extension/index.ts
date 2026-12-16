import {
  contributeLayerFacts,
  getPreviewHtml,
  getSelectedComponentUuid,
  registerComponentAction,
  selectComponent,
  subscribeToSelectedComponentUuid,
} from '@drupal-canvas/extensions';

document.addEventListener('DOMContentLoaded', async () => {
  // Example: Get preview HTML (one-time).
  const previewHtml = await getPreviewHtml();
  const getElement = document.getElementById('canvas-data-get');
  if (getElement) {
    getElement.textContent = previewHtml
      ? previewHtml.substring(0, 200) + '...'
      : 'No HTML';
  }

  // Example: Subscribe to selected component UUID changes (continuous).
  subscribeToSelectedComponentUuid((uuid) => {
    const subscribeElement = document.getElementById('canvas-data-subscribe');
    if (subscribeElement) {
      subscribeElement.textContent = uuid || 'No component selected';
    }
    // Example: Mark the selected component in the Layers panel.
    contributeLayerFacts(
      uuid
        ? {
            [uuid]: [{ tone: 'info', label: 'Selected in the test extension' }],
          }
        : {},
    );
  });

  // Example: Offer an action on every component, and select the component it
  // was last used on.
  let actionUuid: string | undefined;
  registerComponentAction(
    { id: 'test-action', label: 'Test extension action' },
    (uuid) => {
      actionUuid = uuid;
      const actionElement = document.getElementById('canvas-action-uuid');
      if (actionElement) {
        actionElement.textContent = uuid;
      }
    },
  );
  document
    .getElementById('canvas-select-action-component')
    ?.addEventListener('click', () => {
      if (actionUuid) {
        selectComponent(actionUuid);
      }
    });

  // Example: Get selected component UUID (one-time).
  const selectedComponentUuid = await getSelectedComponentUuid();
  const selectedElement = document.getElementById(
    'canvas-data-get-selected-component-uuid',
  );
  if (selectedElement) {
    selectedElement.textContent =
      selectedComponentUuid || 'No component selected';
  }
});
