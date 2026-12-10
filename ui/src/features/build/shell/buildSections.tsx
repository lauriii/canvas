import { useCallback } from 'react';
import BrandKitIcon from '@assets/icons/brand-kit.svg?react';
import GlobalCssIcon from '@assets/icons/global-css.svg?react';
import HeadlessIcon from '@assets/icons/headless.svg?react';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  CodeIcon,
  Component1Icon,
  CounterClockwiseClockIcon,
  LayoutIcon,
  SectionIcon,
} from '@radix-ui/react-icons';

import { canChooseEditModeKit } from '@/features/build/editModeKit';
import { useCanvasHeadlessSettings } from '@/hooks/useCanvasHeadlessSettings';
import { BUILD_PATH, canBuild } from '@/hooks/useWorkspaceMode';
import { getCanvasSettings } from '@/utils/drupal-globals';
import { hasPermission } from '@/utils/permissions';

import type { ReactNode } from 'react';

/**
 * The sections of Build, each a route under /build.
 */
export type BuildSectionId =
  | 'changes'
  | 'components'
  | 'global-css'
  | 'patterns'
  | 'content-templates'
  | 'page-templates'
  | 'brand-kit'
  | 'library'
  | 'headless';

/**
 * The labeled groups of Build's navigation, in order.
 *
 * Unpublished changes has no group label: it sits apart, at the end of the
 * navigation.
 */
export type BuildNavGroup =
  '' | 'Code' | 'Layouts' | 'Style' | 'What editors see' | 'Connections';

export interface BuildSection {
  id: BuildSectionId;
  path: string;
  label: string;
  group: BuildNavGroup;
  icon: ReactNode;
}

/**
 * Returns a Build section's path, e.g. "/build/patterns".
 */
export const getBuildSectionPath = (id: BuildSectionId) =>
  `${BUILD_PATH}/${id}`;

const section = (
  id: BuildSectionId,
  label: string,
  group: BuildNavGroup,
  icon: ReactNode,
): BuildSection => ({ id, path: getBuildSectionPath(id), label, group, icon });

/**
 * Build's sections, in the order of its navigation.
 */
export const BUILD_SECTIONS: BuildSection[] = [
  section('changes', 'Unpublished changes', '', <CounterClockwiseClockIcon />),
  section('components', 'Code components', 'Code', <CodeIcon />),
  section('global-css', 'Global CSS', 'Code', <GlobalCssIcon />),
  section('patterns', 'Patterns', 'Layouts', <SectionIcon />),
  section(
    'content-templates',
    'Content templates',
    'Layouts',
    <TemplateIcon />,
  ),
  section('page-templates', 'Page templates', 'Layouts', <LayoutIcon />),
  section('brand-kit', 'Brand kit', 'Style', <BrandKitIcon />),
  section(
    'library',
    "Editors' library",
    'What editors see',
    <Component1Icon />,
  ),
  section('headless', 'Headless frontends', 'Connections', <HeadlessIcon />),
];

/**
 * The sections /build goes to when no section was open before, in order.
 */
export const BUILD_FALLBACK_ORDER: BuildSectionId[] = [
  'components',
  'patterns',
  'content-templates',
  'page-templates',
  'library',
  'brand-kit',
  'global-css',
  'headless',
];

/**
 * Returns a Build section by its id.
 */
export const getBuildSection = (id: string | null | undefined) =>
  BUILD_SECTIONS.find((buildSection) => buildSection.id === id) ?? null;

/**
 * Returns a Build section's name as it reads inside a sentence: each word
 * lowercased but abbreviations, e.g. "global CSS", "page templates".
 */
export const getBuildSectionNoun = (id: string | null | undefined) =>
  getBuildSection(id)
    ?.label.split(' ')
    .map((word) => (word === word.toUpperCase() ? word : word.toLowerCase()))
    .join(' ') ?? null;

/**
 * Returns whether the current user may use each Build section.
 *
 * Each section needs the permission for what it lists: code components,
 * patterns, content templates, page templates or the brand kit. Unpublished
 * changes need only access to Build. Editors' library also needs permission
 * to manage components or patterns, the kinds of items it chooses: others
 * could change nothing there. Global CSS is the
 * code editor's "Global CSS" tab, so it is gated as code components are.
 * Both are off while a headless frontend is set: its components come from
 * the frontend. The server enforces every permission; this only hides what
 * would fail.
 */
export const useBuildSectionAccess = () => {
  const headlessSettings = useCanvasHeadlessSettings();
  const externalComponentsOnly = (headlessSettings?.frontends.length ?? 0) > 0;
  return useCallback(
    (id: BuildSectionId): boolean => {
      switch (id) {
        case 'changes':
          return canBuild();
        case 'library':
          return (
            canBuild() &&
            (canChooseEditModeKit('component') ||
              canChooseEditModeKit('pattern'))
          );
        case 'components':
        case 'global-css':
          return hasPermission('codeComponents') && !externalComponentsOnly;
        case 'patterns':
          return hasPermission('patterns');
        case 'content-templates':
          return hasPermission('contentTemplates');
        case 'page-templates':
          return hasPermission('pageVariants');
        case 'brand-kit':
          return hasPermission('brandKit');
        case 'headless':
          return !!getCanvasSettings()?.canAdministerHeadlessFrontends;
      }
      return false;
    },
    [externalComponentsOnly],
  );
};
