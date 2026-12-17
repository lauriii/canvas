import { STYLE_LIBRARY_RESPONSIVE_CLASS } from 'drupal-canvas';

import { useAppDispatch } from '@/app/hooks';
import useCompileCss from '@/features/code-editor/hooks/useCompileCss';
import {
  getClassNameCandidatesFromComment,
  styleOptionClassCandidates,
} from '@/features/code-editor/utils/classNameCandidates';
import { setUpdatePreview } from '@/features/layout/layoutModelSlice';
import {
  assetLibraryApi,
  useUpdateAutoSaveMutation,
} from '@/services/assetLibrary';

import type { AssetLibrary } from '@/types/CodeComponent';
import type { LibraryStyle, StyleLibrary } from '@/types/Styles';

const GLOBAL = 'global';

/** A library style in the shape `styleOptionClassCandidates()` reads. */
export const classSources = (style: LibraryStyle) => ({
  options: Object.values(style.options ?? {}).map((option) => ({
    attribute: option.attribute ?? style.attribute ?? 'class',
    value: option.value,
  })),
  tokens: style.tokens
    ? {
        value: style.tokens.value,
        onDark: style.tokens.on_dark,
        property: style.tokens.property,
      }
    : null,
  custom: style.custom ?? null,
  responsive:
    style.responsive === false ? null : STYLE_LIBRARY_RESPONSIVE_CLASS,
});

/**
 * Rebuilds the global CSS with the in-browser Tailwind build the code editor
 * uses, so classes in style options defined outside code get CSS. The result
 * is saved as a draft of the global asset library, like a code editor change.
 *
 * Candidates are the code components' index, kept in the global JS, plus
 * every option class: the styles the editor knows, and `libraries`, which may
 * be newer than those.
 */
export const useRebuildGlobalCss = () => {
  const dispatch = useAppDispatch();
  const { buildTailwindCssFromClassNameCandidates } = useCompileCss();
  const [updateAutoSave] = useUpdateAutoSaveMutation();

  return async (libraries: StyleLibrary[]) => {
    const fetch = async <T>(request: {
      unwrap: () => Promise<T>;
      unsubscribe: () => void;
    }) => {
      try {
        return await request.unwrap();
      } finally {
        request.unsubscribe();
      }
    };
    // The draft, if there is one: it also records the auto-save hash that
    // saving the draft needs.
    const { data: draft } = await fetch(
      dispatch(
        assetLibraryApi.endpoints.getAutoSave.initiate(GLOBAL, {
          forceRefetch: true,
        }),
      ),
    );
    const global: AssetLibrary =
      draft ??
      (await fetch(
        dispatch(assetLibraryApi.endpoints.getAssetLibrary.initiate(GLOBAL)),
      ));
    const { css, error } = await buildTailwindCssFromClassNameCandidates(
      [
        ...new Set([
          ...getClassNameCandidatesFromComment(global.js.original),
          ...styleOptionClassCandidates(
            libraries.flatMap((library) =>
              Object.values(library.styles).map(classSources),
            ),
          ),
        ]),
      ],
      global.css.original,
    );
    if (error) {
      throw new Error(error);
    }
    await updateAutoSave({
      id: GLOBAL,
      data: { css: { original: global.css.original, compiled: css } },
    }).unwrap();
    dispatch(setUpdatePreview(true));
  };
};
