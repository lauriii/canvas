import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import BrandKitIcon from '@assets/icons/brand-kit.svg?react';
import ExtensionIcon from '@assets/icons/extension-sm.svg?react';
import HeadlessIcon from '@assets/icons/headless.svg?react';
import TemplateIcon from '@assets/icons/template.svg?react';
import {
  ArrowLeftIcon,
  CodeIcon,
  ComponentInstanceIcon,
  SectionIcon,
} from '@radix-ui/react-icons';
import { Button, Flex, Text } from '@radix-ui/themes';

import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { selectCodeComponentProperty } from '@/features/code-editor/codeEditorSlice';
import { setLastBuildPart } from '@/features/ui/uiSlice';
import useReturnTo from '@/hooks/useReturnTo';
import { getBundleName, getViewModeLabel } from '@/hooks/useTemplateCaption';
import useWorkspaceMode, {
  BUILD_HOME_PATH,
  closeTaskLocation,
  getPageExtension,
} from '@/hooks/useWorkspaceMode';
import {
  useGetComponentUsageDetailsQuery,
  useGetContentTemplatesQuery,
  useGetContentTemplateUsageQuery,
} from '@/services/componentAndLayout';
import { pageDataFormApi } from '@/services/pageDataForm';
import {
  PAGE_VARIANT_ENTITY_TYPE,
  useGetPageVariantQuery,
} from '@/services/pageVariants';
import { useGetPatternsQuery } from '@/services/patterns';

import type { ReactNode } from 'react';
import type {
  ComponentUsageDetailsResponse,
  ContentTemplateUsageResponse,
} from '@/services/componentAndLayout';

import styles from './BuildBar.module.css';

/**
 * The shared part a Build screen changes.
 */
export interface BuildPart {
  icon: ReactNode;
  // The part, e.g. "Card component".
  name: string;
  // One sentence of what a change to it reaches.
  scope: string;
  // Whether the part's name has loaded, so it can be remembered.
  isLoaded: boolean;
}

// The config entities whose component tree lays out pages or content items:
// page templates, the theme regions they replaced, and content templates.
const TEMPLATE_ENTITY_TYPES = [
  PAGE_VARIANT_ENTITY_TYPE,
  'page_region',
  'content_template',
];

/**
 * Returns a count with its noun, e.g. "1 template" or "2 templates".
 */
const count = (n: number, singular: string, plural: string): string =>
  `${n} ${n === 1 ? singular : plural}`;

/**
 * Returns the scope sentence for a code component's usage.
 *
 * It counts the saved pages, the templates and the patterns that use the
 * component, e.g. "Used on 3 saved pages and in 1 template". A template shows
 * it on every page or item it lays out, and a pattern adds it wherever the
 * pattern is added next.
 *
 * Pages are counted from saved content (published or latest revisions), each
 * once whatever its number of revisions. Auto-saved changes are not included.
 */
export const describeComponentUsage = (
  usage: ComponentUsageDetailsResponse | null | undefined,
): string => {
  const pages = new Set(
    (usage?.content ?? []).map((item) => `${item.type}:${item.id}`),
  ).size;
  const templates = TEMPLATE_ENTITY_TYPES.reduce(
    (sum, entityType) => sum + (usage?.[entityType]?.length ?? 0),
    0,
  );
  const patterns = usage?.pattern?.length ?? 0;
  const uses = [
    pages ? `on ${count(pages, 'saved page', 'saved pages')}` : '',
    templates ? `in ${count(templates, 'template', 'templates')}` : '',
    patterns ? `in ${count(patterns, 'pattern', 'patterns')}` : '',
  ].filter(Boolean);
  if (uses.length === 0) {
    return 'Not used on any saved page, template or pattern yet';
  }
  const last = uses.pop();
  return `Used ${uses.length ? `${uses.join(', ')} and ${last}` : last}`;
};

/**
 * Returns the scope sentence for a content template.
 *
 * With the usage, it says how many entities the template applies to, e.g.
 * "Applies to 34 Article content items shown as Full content". Until the
 * usage loads, or when it can't, it says the template applies to every
 * entity of the bundle, which is always true.
 */
export const describeTemplateUsage = (
  bundleLabel: string,
  viewModeLabel: string,
  usage: ContentTemplateUsageResponse | null | undefined,
): string => {
  if (!usage) {
    return `Applies to every ${bundleLabel} shown as ${viewModeLabel}`;
  }
  if (usage.count === 0) {
    return `No ${usage.label} yet. Applies to each new one shown as ${viewModeLabel}`;
  }
  return `Applies to ${usage.count} ${usage.label} shown as ${viewModeLabel}`;
};

/**
 * Returns a page template's name, e.g. "Default page template".
 */
export const pageTemplateName = (label: string): string =>
  /template$/i.test(label) ? label : `${label} page template`;

/**
 * Describes the shared part that the current Build screen changes.
 */
export const useBuildPart = (): BuildPart | null => {
  const { pathname } = useLocation();
  const { hasBuildBar: isBuild, isBrandKitTask } = useWorkspaceMode();
  const segments = pathname.split('/');
  const [, root, first, second, third] = segments;

  // Code components.
  const codeComponentId =
    isBuild && root === 'code-editor' && first === 'component' ? second : '';
  // The code editor keeps the previous component until the next one loads:
  // use its data only once it is the component in the URL.
  const loadedMachineName = useAppSelector(
    selectCodeComponentProperty('machineName'),
  );
  const isComponentLoaded =
    !!codeComponentId && loadedMachineName === codeComponentId;
  const loadedName = useAppSelector(selectCodeComponentProperty('name'));
  const loadedStatus = useAppSelector(selectCodeComponentProperty('status'));
  const componentName = isComponentLoaded ? loadedName : '';
  const componentStatus = isComponentLoaded && loadedStatus;
  // Only an exposed code component has a component entity, and so usage. The
  // count is fetched once per component and cached.
  const {
    data: usage,
    isFetching: isUsageFetching,
    isError: isUsageError,
  } = useGetComponentUsageDetailsQuery(`js.${codeComponentId}`, {
    skip: !componentStatus || isBrandKitTask,
  });

  // Content templates.
  const isTemplate = isBuild && root === 'template';
  const { data: templatesData } = useGetContentTemplatesQuery(undefined, {
    skip: !isTemplate || isBrandKitTask,
  });
  // How many entities the template applies to: fetched once per bundle, and
  // cached.
  const { data: templateUsage, isError: isTemplateUsageError } =
    useGetContentTemplateUsageQuery(
      { entityTypeId: first, bundle: second },
      { skip: !isTemplate || !first || !second || isBrandKitTask },
    );

  // Page templates.
  const pageVariantId =
    isBuild && root === 'editor' && first === PAGE_VARIANT_ENTITY_TYPE
      ? second
      : '';
  const { data: pageVariant } = useGetPageVariantQuery(pageVariantId, {
    skip: !pageVariantId || isBrandKitTask,
  });

  // Patterns.
  const patternId = isBuild && root === 'pattern' ? first : '';
  const { data: patterns } = useGetPatternsQuery(undefined, {
    skip: !patternId || isBrandKitTask,
  });

  if (!isBuild) {
    return null;
  }
  if (isBrandKitTask) {
    return {
      icon: <BrandKitIcon />,
      name: 'Brand kit',
      scope: 'Colors and fonts used across the site',
      isLoaded: true,
    };
  }
  if (pathname === BUILD_HOME_PATH) {
    return {
      icon: <ComponentInstanceIcon />,
      name: 'Build',
      scope: 'Templates, code components, patterns and the brand kit',
      isLoaded: false,
    };
  }
  if (root === 'code-editor') {
    if (!codeComponentId) {
      return {
        icon: <CodeIcon />,
        name: 'Code components',
        scope: 'Pick a component to change it on every page that uses it',
        isLoaded: false,
      };
    }
    let scope = describeComponentUsage(null);
    if (!isComponentLoaded || (componentStatus && isUsageFetching)) {
      scope = 'Checking where it is used…';
    } else if (componentStatus) {
      // A failed lookup must not read as "not used".
      scope = isUsageError
        ? 'Could not check where it is used'
        : describeComponentUsage(usage);
    }
    return {
      icon: <CodeIcon />,
      name: `${componentName || codeComponentId} component`,
      scope,
      isLoaded: !!componentName,
    };
  }
  if (isTemplate) {
    const bundleLabel = getBundleName(templatesData, first, second);
    return {
      icon: <TemplateIcon />,
      name: `${bundleLabel} template`,
      scope: describeTemplateUsage(
        bundleLabel,
        getViewModeLabel(templatesData, first, second, third),
        isTemplateUsageError ? null : templateUsage,
      ),
      isLoaded: !!templatesData,
    };
  }
  if (pageVariantId) {
    return {
      icon: <TemplateIcon />,
      name: pageVariant?.label
        ? pageTemplateName(pageVariant.label)
        : 'Page template',
      scope: 'Header, footer and sidebars for every page that uses it',
      isLoaded: !!pageVariant,
    };
  }
  if (patternId) {
    const patternName = patterns?.[patternId]?.name;
    return {
      icon: <SectionIcon />,
      name: `${patternName || 'Untitled'} pattern`,
      scope:
        'Applies the next time someone adds it. Pages that already use it keep their copy.',
      isLoaded: !!patternName,
    };
  }
  // Pages of extensions that appear in Build only, or in both modes when
  // opened from Build.
  // @see getExtensionOrigin()
  const pageExtension = root === 'app' ? getPageExtension(pathname) : null;
  if (pageExtension) {
    return {
      icon: <ExtensionIcon />,
      name: pageExtension.name,
      scope: 'An extension for building the site',
      isLoaded: true,
    };
  }
  if (root === 'headless') {
    return {
      icon: <HeadlessIcon />,
      name: 'Headless frontends',
      scope: 'The frontends that render your site outside Drupal',
      isLoaded: true,
    };
  }
  return null;
};

/**
 * Returns the location to remember for "Continue" on the Build home.
 *
 * A selected component is left out: it may since have been removed, and the
 * part is what "Continue" leads to. The code editor's own route has the same
 * shape (/code-editor/component/:id), so it is kept as is.
 */
export const continueLocation = (pathname: string, search: string): string =>
  `${
    pathname.startsWith('/code-editor/')
      ? pathname
      : pathname.replace(/\/component\/[^/]+\/?$/, '')
  }${search}`;

/**
 * A strip under the top bar on every Build screen.
 *
 * It names the shared part being changed, says what a change reaches, and
 * offers the way back: "Back to <page>", or "Done" when no page is known (and
 * for the brand kit, which is open over the page).
 *
 * @see useWorkspaceMode()
 */
const BuildBar = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { isBrandKitTask } = useWorkspaceMode();
  const { returnTo, returnToPage } = useReturnTo();
  const part = useBuildPart();
  const location = continueLocation(pathname, search);

  // Remember the part, for "Continue" on the Build home.
  useEffect(() => {
    if (part?.isLoaded) {
      dispatch(setLastBuildPart({ path: location, label: part.name }));
    }
  }, [dispatch, location, part?.isLoaded, part?.name]);

  if (!part) {
    return null;
  }

  let action: ReactNode = null;
  if (isBrandKitTask) {
    action = (
      <Button
        size="1"
        variant="solid"
        onClick={() => {
          dispatch(
            pageDataFormApi.util.invalidateTags([
              { type: 'PageDataForm', id: 'FORM' },
            ]),
          );
          navigate(closeTaskLocation(pathname, search));
        }}
      >
        Done
      </Button>
    );
  } else if (returnTo) {
    action = (
      <Button
        size="1"
        variant="soft"
        onClick={returnToPage}
        className={styles.backButton}
        title={returnTo.label}
      >
        <ArrowLeftIcon />
        <span className={styles.backLabel}>Back to {returnTo.label}</span>
      </Button>
    );
  } else if (pathname !== BUILD_HOME_PATH) {
    action = (
      <Button size="1" variant="soft" onClick={returnToPage}>
        Done
      </Button>
    );
  }

  return (
    <Flex
      className={styles.buildBar}
      data-accent-color="violet"
      data-testid="canvas-build-bar"
      role="region"
      aria-label="Build"
      align="center"
      justify="between"
      gap="3"
      px="3"
    >
      <Flex align="center" gap="2" minWidth="0">
        <span className={styles.icon} aria-hidden="true">
          {part.icon}
        </span>
        <Text size="1" weight="medium" className={styles.name}>
          {part.name}
        </Text>
        <Text size="1" color="gray" aria-hidden="true">
          ·
        </Text>
        <Text size="1" color="gray" className={styles.scope}>
          {part.scope}
        </Text>
      </Flex>
      {action}
    </Flex>
  );
};

export default BuildBar;
