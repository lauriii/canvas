import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';

import { useAppSelector } from '@/app/hooks';
import { COMPONENT_PREVIEW_UPDATE_EVENT } from '@/components/form/react-hook-form/fields/componentPreviewEvents';
import {
  applyInPlaceUpdate,
  findInPlaceUpdate,
} from '@/features/layout/preview/inPlaceUpdate';
import { PREVIEW_HEAD_STYLES_ID } from '@/features/layout/preview/optimisticPreview';
import { isPreviewEditedSince } from '@/features/layout/preview/previewEdits';
import {
  selectPreviewHtmlEditsAtRequest,
  selectPreviewReloads,
} from '@/features/pagePreview/previewSlice';
import { selectDragging } from '@/features/ui/uiSlice';

import type { Dispatch, Ref, SetStateAction } from 'react';
import type { ComponentPreviewUpdateEvent } from '@/components/form/react-hook-form/fields/componentPreviewEvents';

import styles from '@/features/layout/preview/Preview.module.css';

interface IFrameSwapperProps {
  srcDocument: string;
  /**
   * CSS injected at the end of the preview document's <head> to guarantee it
   * takes precedence over server-provided styles. Modifying this CSS updates
   * the iframe dynamically without a full reload.
   */
  headStyles: string;
  setIsReloading: Dispatch<SetStateAction<boolean>>;
  /**
   * Counts updates applied in place, which complete without reloading.
   */
  setInPlaceUpdates: Dispatch<SetStateAction<number>>;
  interactive: boolean;
}

const applyHeadStyles = (frame: HTMLIFrameElement | null, css: string) => {
  const previewDocument = frame?.contentDocument;
  if (!previewDocument?.head) {
    return;
  }
  const style =
    previewDocument.getElementById(PREVIEW_HEAD_STYLES_ID) ??
    previewDocument.createElement('style');
  style.id = PREVIEW_HEAD_STYLES_ID;
  style.textContent = css;
  // Re-append even when the element already exists, so the block stays last in
  // the head if the document added stylesheets after it.
  previewDocument.head.append(style);
};

const IFrameSwapper = forwardRef<HTMLIFrameElement, IFrameSwapperProps>(
  (
    { srcDocument, headStyles, setIsReloading, setInPlaceUpdates, interactive },
    ref: Ref<HTMLIFrameElement>,
  ) => {
    const iFrameRefs = useRef<(HTMLIFrameElement | null)[]>([]);
    const whichActiveRef = useRef(0);
    // Edits to the shown preview before the loading one was requested.
    const editsAtRequest = useAppSelector(selectPreviewHtmlEditsAtRequest);
    const editsAtRequestRef = useRef(editsAtRequest);
    editsAtRequestRef.current = editsAtRequest;
    const editsAtLoadRef = useRef(0);
    // Draft code component and asset library files have constant URLs, so the
    // markup rendered after a draft changed can be the same as the shown
    // markup, or differ only in place, while the shown document still has the
    // old files. A reload loads the markup into a new document.
    const reloads = useAppSelector(selectPreviewReloads);
    const loadedReloadsRef = useRef(reloads);
    const [whichActive, setWhichActive] = useState(0);
    const { isDragging } = useAppSelector(selectDragging);
    // Latest-value ref, so writing a new srcdoc picks up the current styles
    // without re-running (and so reloading) the srcdoc effect on style changes.
    const headStylesRef = useRef(headStyles);
    headStylesRef.current = headStyles;
    // The markup loading in the inactive iframe, and the markup the active
    // iframe shows once no swap is pending. A change confined to one component
    // instance is applied to the active iframe in place, without a swap.
    const loadingSrcDocumentRef = useRef<string | null>(null);
    const swappedSrcDocumentRef = useRef<string | null>(null);
    const activeSrcDocumentRef = useRef<string | null>(null);
    // Counts documents loaded into the inactive iframe. A reload loads the
    // same markup again, so the markup can't tell a superseded load apart.
    const loadsRef = useRef(0);

    // Keep already-loaded preview documents in step when the styles change.
    useEffect(() => {
      iFrameRefs.current.forEach((frame) => applyHeadStyles(frame, headStyles));
    }, [headStyles]);

    useImperativeHandle(ref, () => {
      if (!iFrameRefs.current[0] || !iFrameRefs.current[1]) {
        throw new Error(
          'Error passing iFrame ref to parent: One of the iframe refs is null',
        );
      }
      return iFrameRefs.current[whichActive] as HTMLIFrameElement;
    });

    const getIFrames = useCallback(() => {
      const activeIFrame = iFrameRefs.current[whichActiveRef.current];
      const inactiveIFrame = iFrameRefs.current[whichActiveRef.current ? 0 : 1];

      if (!activeIFrame || !inactiveIFrame) {
        throw new Error(
          'Error initializing iFrameSwapper. One of the iframe refs is null',
        );
      }
      return { activeIFrame, inactiveIFrame };
    }, []);

    const swapIFrames = useCallback(
      (e: Event) => {
        // The event target is the iframe about to become active.
        const iframe = e.target as HTMLIFrameElement | null;
        if (!iframe?.srcdoc?.length) {
          // The load event in some browsers (e.g., Safari) fires on page load if the srcdoc is empty, but we don't want to swap in that case.
          return;
        }

        // The styles may have changed while this document was loading; the
        // in-place update only reaches documents that have finished parsing.
        applyHeadStyles(iframe, headStylesRef.current);

        iframe.style.display = '';

        const loadedSrcDocument = loadingSrcDocumentRef.current;
        const load = loadsRef.current;
        const swap = () => {
          swappedSrcDocumentRef.current = loadedSrcDocument;
          // Activate the iframe that loaded rather than toggling, so a second
          // swap for the same iframe can't bring back the other one.
          setWhichActive(iFrameRefs.current.indexOf(iframe));
        };

        const startTime = Date.now();
        const checkIFrameContent = () => {
          // A newer document has started loading into this iframe since this
          // one loaded. Its own load event swaps it in.
          if (loadsRef.current !== load) {
            return;
          }
          // The shown preview has been edited since this one was requested: it
          // is newer, and the render of the edit is on its way.
          if (isPreviewEditedSince(editsAtLoadRef.current)) {
            setIsReloading(false);
            return;
          }
          // Find all <template>s pending hydration by Astro. Once hydration is complete, there should be no pending templates remaining.
          const pendingTemplates = iframe?.contentDocument?.querySelectorAll(
            'template[data-astro-template]',
          ).length;

          // Ensure there are no pending templates (non-hydrated astro-islands) before swapping in the iframe.
          if (pendingTemplates === 0) {
            swap();
          } else if (Date.now() - startTime < 1000) {
            // If the hydration still hasn't finished and 1 second hasn't yet elapsed, try again after the next animation frame.
            requestAnimationFrame(checkIFrameContent);
          } else {
            // Fallback to ensure iframe is swapped after 1s in case the iframe content never loads (or is really slow).
            console.warn(
              'Astro hydration in iFrame did not complete within 1 second, swapping anyway.',
            );
            swap();
          }
        };

        // Continuously monitor the iframe content for non-hydrated templates every 'tick'.
        // Only swap the iframe once all templates are hydrated or 1 second has elapsed.
        requestAnimationFrame(checkIFrameContent);
      },
      [setIsReloading],
    );

    // Sync the whichActiveRef to the whichActive state and then set isReloading back to false.
    useEffect(() => {
      const listener = (e: ComponentPreviewUpdateEvent) => {
        const { activeIFrame } = getIFrames();
        // Find the canvas-island elements for the updated component.
        const component = activeIFrame.contentDocument?.querySelector(
          `canvas-island[uid="${e.componentUuid}"]`,
        );
        if (!component) {
          // We need a round trip to update the preview here.
          e.setPreviewBackgroundUpdate(false);
          return;
        }
        // We can update the preview in the background.
        e.setPreviewBackgroundUpdate(true);

        component.setAttribute(
          'props',
          JSON.stringify({
            ...JSON.parse(component.getAttribute('props')!),
            [e.propName]: JSON.stringify(e.propValue),
          }),
        );
      };
      document.addEventListener(
        COMPONENT_PREVIEW_UPDATE_EVENT,
        listener as any as EventListener,
      );
      return () => {
        document.removeEventListener(
          COMPONENT_PREVIEW_UPDATE_EVENT,
          listener as any as EventListener,
        );
      };
    }, [getIFrames]);

    useEffect(() => {
      whichActiveRef.current = whichActive;
      activeSrcDocumentRef.current = swappedSrcDocumentRef.current;
      // Mark the now-active iframe as initialized.
      const activeIFrame = iFrameRefs.current[whichActive];
      if (activeIFrame && activeIFrame.srcdoc) {
        activeIFrame.dataset.testCanvasContentInitialized = 'true';
      }
      setIsReloading(false);
    }, [getIFrames, setIsReloading, whichActive]);

    // Run when the srcDocument changes
    useEffect(() => {
      const { activeIFrame, inactiveIFrame } = getIFrames();

      // The shown preview has been edited since this render was requested, so
      // it would revert the edit, in place or by a swap. Compare the next
      // render against it, as it is close to what is shown.
      if (isPreviewEditedSince(editsAtRequestRef.current)) {
        // While a document loads, let it finish, so it is swapped in (or
        // checked for edits since it was requested, too) and loading ends. The
        // previous run's cleanup has removed its load listener. The next render
        // is then loaded as well, rather than applied in place.
        if (activeSrcDocumentRef.current === null) {
          inactiveIFrame.addEventListener('load', swapIFrames);
          return () => inactiveIFrame.removeEventListener('load', swapIFrames);
        }
        activeSrcDocumentRef.current = srcDocument;
        return;
      }

      const previousSrcDocument = activeSrcDocumentRef.current;
      const inPlaceUpdate =
        previousSrcDocument === null || reloads !== loadedReloadsRef.current
          ? null
          : findInPlaceUpdate(previousSrcDocument, srcDocument);
      if (
        inPlaceUpdate &&
        activeIFrame.contentDocument &&
        applyInPlaceUpdate(activeIFrame.contentDocument, inPlaceUpdate)
      ) {
        activeSrcDocumentRef.current = srcDocument;
        setInPlaceUpdates((count) => count + 1);
        return;
      }
      activeSrcDocumentRef.current = null;
      loadingSrcDocumentRef.current = srcDocument;
      loadsRef.current += 1;
      loadedReloadsRef.current = reloads;

      // Important to change a state ensure parent re-renders (and re-calls hooks) once the iframe is swapped.
      setIsReloading(true);
      editsAtLoadRef.current = editsAtRequestRef.current;

      // Insert the head styles into the markup itself, so a loading document
      // renders with them from its first paint.
      const srcDocumentWithStyles = srcDocument.replace(
        /<\/head>/i,
        () =>
          `<style id="${PREVIEW_HEAD_STYLES_ID}">${headStylesRef.current}</style></head>`,
      );

      // Initialize active iframe if not already initialized
      if (activeIFrame && !activeIFrame.srcdoc) {
        activeIFrame.style.display = 'block';
        activeIFrame.srcdoc = srcDocumentWithStyles;
      }

      // Immediately set the currently active iframe to not initialized
      if (activeIFrame) {
        activeIFrame.dataset.testCanvasContentInitialized = 'false';
      }

      // Set up load event listener and update content for inactive iframe. Once loaded, it will be swapped in.
      if (inactiveIFrame) {
        inactiveIFrame.removeEventListener('load', swapIFrames);
        // There is a flicker in Chrome when swapping in an iframe by changing the css display from none to block but the
        // flicker does not occur when swapping opacity from 0 to 1.
        // Here, we set the inactive iframe's display to block before updating its srcdoc (but the stylesheet still
        // maintains opacity: 0, so the iframe remains hidden until it has finished loading)
        // Once the iframe loads, its opacity changes to 1, making it visible while the newly inactive iframe becomes display: none.
        // This means that when the swap occurs, both iframes are display: block; and we are just swapping the opacity from 0/1
        inactiveIFrame.style.display = 'block';
        inactiveIFrame.addEventListener('load', swapIFrames);
        inactiveIFrame.srcdoc = srcDocumentWithStyles;
      }

      return () => {
        inactiveIFrame?.removeEventListener('load', swapIFrames);
        activeIFrame?.removeEventListener('load', swapIFrames);
      };
    }, [
      srcDocument,
      reloads,
      setIsReloading,
      setInPlaceUpdates,
      swapIFrames,
      getIFrames,
    ]);

    const commonIFrameProps = {
      className: clsx(styles.preview, {
        [styles.interactable]: isDragging || interactive,
      }),
      'data-canvas-preview': 'true',
      'data-test-canvas-content-initialized': 'false',
    };

    return (
      <>
        <iframe
          // Set the tab index to 0 when the iframe is interactive, -1 when it is not.
          tabIndex={!interactive || whichActive === 1 ? -1 : 0}
          ref={(el) => (iFrameRefs.current[0] = el)}
          data-canvas-swap-active={whichActive === 0 ? 'true' : 'false'}
          title={whichActive === 0 ? 'Preview' : 'Inactive preview'}
          data-canvas-iframe="A"
          scrolling="no"
          {...commonIFrameProps}
        ></iframe>
        <iframe
          tabIndex={!interactive || whichActive === 0 ? -1 : 0}
          ref={(el) => (iFrameRefs.current[1] = el)}
          data-canvas-swap-active={whichActive === 1 ? 'true' : 'false'}
          title={whichActive === 1 ? 'Preview' : 'Inactive preview'}
          data-canvas-iframe="B"
          scrolling="no"
          {...commonIFrameProps}
        ></iframe>
      </>
    );
  },
);
export default IFrameSwapper;
