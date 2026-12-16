"use strict";
(() => {
  // ../../../packages/extensions/dist/index.js
  function get(type) {
    return new Promise((resolve) => {
      const handler = (event) => {
        if (event.data.type === `canvas:data:get:${type}`) {
          resolve(event.data.payload);
          window.removeEventListener("message", handler);
        }
      };
      window.addEventListener("message", handler);
      window.parent.postMessage({ type: `canvas:data:get:${type}` }, window.location.origin);
    });
  }
  function subscribe(type, callback) {
    const handler = (event) => {
      if (event.data.type === `canvas:data:subscribe:${type}`) {
        callback(event.data.payload);
      }
    };
    window.addEventListener("message", handler);
    window.parent.postMessage({ type: `canvas:data:subscribe:${type}` }, window.location.origin);
    return () => {
      window.parent.postMessage({ type: `canvas:data:unsubscribe:${type}` }, window.location.origin);
      window.removeEventListener("message", handler);
    };
  }
  function getPreviewHtml() {
    return get("previewHtml");
  }
  function getSelectedComponentUuid() {
    return get("selectedComponentUuid");
  }
  function subscribeToSelectedComponentUuid(callback) {
    return subscribe("selectedComponentUuid", callback);
  }
  function post(type, payload) {
    window.parent.postMessage({ type, payload }, window.location.origin);
  }
  function contributeLayerFacts(facts) {
    post("canvas:contribute:layerFacts", facts);
  }
  var actions = /* @__PURE__ */ new Map();
  var listening = false;
  function listenForActions() {
    if (listening)
      return;
    listening = true;
    window.addEventListener("message", (event) => {
      const type = event.data?.type;
      const uuid = event.data?.payload?.uuid;
      if (event.source !== window.parent || typeof type !== "string" || !type.startsWith("canvas:action:") || typeof uuid !== "string") {
        return;
      }
      actions.get(type.slice("canvas:action:".length))?.onSelect(uuid);
    });
  }
  function registerComponentAction(action, onSelect) {
    listenForActions();
    const registration = { action, onSelect };
    actions.set(action.id, registration);
    const contribute = () => post("canvas:contribute:componentActions", [...actions.values()].map((entry) => entry.action));
    contribute();
    return () => {
      if (actions.get(action.id) === registration) {
        actions.delete(action.id);
        contribute();
      }
    };
  }
  function selectComponent(uuid) {
    post("canvas:command:select", { uuid });
  }

  // index.ts
  document.addEventListener("DOMContentLoaded", async () => {
    const previewHtml = await getPreviewHtml();
    const getElement = document.getElementById("canvas-data-get");
    if (getElement) {
      getElement.textContent = previewHtml ? previewHtml.substring(0, 200) + "..." : "No HTML";
    }
    subscribeToSelectedComponentUuid((uuid) => {
      const subscribeElement = document.getElementById("canvas-data-subscribe");
      if (subscribeElement) {
        subscribeElement.textContent = uuid || "No component selected";
      }
      contributeLayerFacts(
        uuid ? {
          [uuid]: [{ tone: "info", label: "Selected in the test extension" }]
        } : {}
      );
    });
    let actionUuid;
    registerComponentAction(
      { id: "test-action", label: "Test extension action" },
      (uuid) => {
        actionUuid = uuid;
        const actionElement = document.getElementById("canvas-action-uuid");
        if (actionElement) {
          actionElement.textContent = uuid;
        }
      }
    );
    document.getElementById("canvas-select-action-component")?.addEventListener("click", () => {
      if (actionUuid) {
        selectComponent(actionUuid);
      }
    });
    const selectedComponentUuid = await getSelectedComponentUuid();
    const selectedElement = document.getElementById(
      "canvas-data-get-selected-component-uuid"
    );
    if (selectedElement) {
      selectedElement.textContent = selectedComponentUuid || "No component selected";
    }
  });
})();
