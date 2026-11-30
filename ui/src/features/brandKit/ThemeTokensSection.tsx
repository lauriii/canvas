import { useMemo, useState } from 'react';
import FolderIcon from '@assets/icons/folder.svg?react';
import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronRightIcon, DotsHorizontalIcon } from '@radix-ui/react-icons';
import {
  AlertDialog,
  Badge,
  Button,
  DropdownMenu,
  Flex,
  IconButton,
  Text,
} from '@radix-ui/themes';

import AddThemeValue from '@/features/brandKit/components/AddThemeValue';
import ThemeTokenRow from '@/features/brandKit/components/ThemeTokenRow';
import { BRAND_KIT_ID } from '@/features/brandKit/constants';
import {
  useGetBrandKitQuery,
  useSetDesignTokensEnabledMutation,
} from '@/services/brandKit';

import type { ReactNode } from 'react';
import type {
  BrandKitThemeToken,
  BrandKitThemeTokenGroup,
  ThemeTokenType,
} from '@/types/CodeComponent';

import styles from './components/ThemeTokens.module.css';

/** The brand kit tab that lists theme design values of a type. */
export type ThemeTokenTab = 'colors' | 'fonts' | 'spacing';

const FONT_TYPES = ['fontFamily', 'fontWeight', 'typography'];

const themeTokenTab = (type: string): ThemeTokenTab =>
  type === 'color' ? 'colors' : FONT_TYPES.includes(type) ? 'fonts' : 'spacing';

/**
 * The theme's design values for one brand kit tab, from its tokens.yml.
 *
 * Empty on core versions without the design tokens API.
 *
 * @param tab - The tab that lists them.
 * @param search - Filters by name and CSS variable.
 */
export const useThemeTokens = (
  tab: ThemeTokenTab,
  search = '',
): BrandKitThemeToken[] => {
  const { data: brandKit } = useGetBrandKitQuery(BRAND_KIT_ID);
  const available = !!brandKit?.designTokens?.available;
  const themeTokens = brandKit?.themeTokens;
  return useMemo(() => {
    const term = search.trim().toLowerCase();
    return available
      ? (themeTokens ?? []).filter(
          (t) =>
            themeTokenTab(t.type) === tab &&
            `${t.name} ${t.cssVariable}`.toLowerCase().includes(term),
        )
      : [];
  }, [available, themeTokens, tab, search]);
};

/**
 * Whether design values are listed in a tab: the theme has some, or the site
 * can add its own.
 */
export const useListsDesignValues = (tokens: BrandKitThemeToken[]) => {
  const { data: brandKit } = useGetBrandKitQuery(BRAND_KIT_ID);
  return tokens.length > 0 || !!brandKit?.designTokens?.available;
};

interface TokenGroup {
  key: string;
  title: string | null;
  description: string | null;
  tokens: BrandKitThemeToken[];
  /** "Other values" starts collapsed. */
  other: boolean;
}

/**
 * Groups follow the theme's tokens.yml: one per group path. A first level
 * that every group in the tab shares, such as `color`, is left out of the
 * titles, and a lone group needs no folder: the section heading names it.
 */
const groupTokens = (
  tokens: BrandKitThemeToken[],
  groups: BrandKitThemeTokenGroup[],
): TokenGroup[] => {
  const listed = tokens.filter((t) => t.provider !== null);
  const defaultProvider = listed[0]?.provider?.name;
  const firstLevels = new Set(listed.map((t) => t.groupPath[0] ?? ''));
  const shared =
    firstLevels.size === 1 && listed.every((t) => t.groupPath.length > 1)
      ? 1
      : 0;
  const groupName = (provider: string, path: string[]) =>
    groups.find(
      (g) => g.provider === provider && g.path.join('.') === path.join('.'),
    );

  const result = new Map<string, TokenGroup>();
  for (const token of tokens) {
    const provider = token.provider;
    const key = provider
      ? `${provider.name}:${token.groupPath.join('.')}`
      : 'other';
    if (!result.has(key)) {
      let title: string | null = 'Other values';
      let description: string | null = null;
      if (provider) {
        const names = token.groupPath
          .slice(shared)
          .map(
            (_, i) =>
              groupName(provider.name, token.groupPath.slice(0, shared + i + 1))
                ?.name,
          )
          .filter(Boolean);
        title = names.length ? names.join(' / ') : 'General';
        if (provider.name !== defaultProvider) {
          title = `${provider.label} / ${title}`;
        }
        description =
          groupName(provider.name, token.groupPath)?.description ?? null;
      }
      result.set(key, {
        key,
        title,
        description,
        tokens: [],
        other: !provider,
      });
    }
    result.get(key)!.tokens.push(token);
  }
  const list = [...result.values()];
  if (list.length === 1 && !list[0].other) {
    list[0].title = null;
  }
  return list;
};

/**
 * The design values in a brand kit tab, after the site's own colors or
 * fonts, in the same rows and groups: the theme's, and those site builders
 * added.
 *
 * Site builders change them as drafts, which go live when published from
 * Review changes. Structure comes from the theme; added values join its
 * groups.
 */
export const ThemeTokensSection = ({
  tokens,
  title,
  addTypes = [],
  searching = false,
}: {
  tokens: BrandKitThemeToken[];
  title: string;
  /** Types site builders can add here. */
  addTypes?: ThemeTokenType[];
  /** A search hides an empty section. */
  searching?: boolean;
}) => {
  const { data: brandKit } = useGetBrandKitQuery(BRAND_KIT_ID);
  const groups = useMemo(
    () => groupTokens(tokens, brandKit?.themeTokenGroups ?? []),
    [tokens, brandKit?.themeTokenGroups],
  );
  const designTokens = brandKit?.designTokens;
  if (
    !designTokens?.available ||
    (tokens.length === 0 && (addTypes.length === 0 || searching))
  ) {
    return null;
  }
  const enabled = designTokens.enabled;

  return (
    <section
      className={styles.section}
      aria-label={title}
      data-testid="canvas-theme-tokens"
    >
      <Flex align="center" justify="between" className={styles.sectionHeader}>
        <Text size="1" weight="medium" color="gray">
          {title}
        </Text>
        {enabled && (
          <Flex align="center" gap="3">
            {addTypes.length > 0 && (
              <AddThemeValue types={addTypes} tokens={tokens} />
            )}
            <TurnOffMenu />
          </Flex>
        )}
      </Flex>
      {enabled && tokens.length === 0 && (
        <Text size="1" color="gray" className={styles.loneDescription}>
          None yet. Add your own with +.
        </Text>
      )}
      {!enabled && (
        <TurnOnCard
          tokens={brandKit?.themeTokens ?? []}
          impact={designTokens.enableImpact}
        />
      )}
      {groups.map((group) => {
        const rows = group.tokens.map((token) => (
          <ThemeTokenRow key={token.path} token={token} enabled={enabled} />
        ));
        return group.title ? (
          <TokenGroupFolder key={group.key} group={group}>
            {rows}
          </TokenGroupFolder>
        ) : (
          <Flex key={group.key} direction="column">
            {group.description && (
              <Text as="div" size="1" className={styles.loneDescription}>
                {group.description}
              </Text>
            )}
            {rows}
          </Flex>
        );
      })}
    </section>
  );
};

/** A theme group, shaped like a site color folder. */
const TokenGroupFolder = ({
  group,
  children,
}: {
  group: TokenGroup;
  children: ReactNode;
}) => (
  <Collapsible.Root defaultOpen={!group.other}>
    <Collapsible.Trigger className={styles.groupTrigger}>
      <FolderIcon className={styles.groupIcon} aria-hidden />
      <Text size="1" weight="medium" truncate className={styles.groupName}>
        {group.title}
      </Text>
      <Text size="1" weight="medium" className={styles.groupCount}>
        {group.tokens.length}
      </Text>
      <ChevronRightIcon className={styles.chevron} aria-hidden />
    </Collapsible.Trigger>
    <Collapsible.Content>
      {group.description && (
        <Text as="div" size="1" className={styles.groupDescription}>
          {group.description}
        </Text>
      )}
      <div className={styles.groupRows}>{children}</div>
    </Collapsible.Content>
  </Collapsible.Root>
);

/** Offers to turn theme values on, where they are listed. */
const TurnOnCard = ({
  tokens,
  impact,
}: {
  tokens: BrandKitThemeToken[];
  impact: { otherModuleValues: number; collidingSiteColors: number } | null;
}) => {
  const [setEnabled, { isLoading }] = useSetDesignTokensEnabledMutation();
  const listed = tokens.filter((t) => t.provider?.type === 'theme');
  const kept = tokens.filter((t) => t.overridden).length;
  const theme = listed[0]?.provider?.label;
  return (
    <div className={styles.turnOnCard} data-testid="canvas-style-guide-banner">
      <Flex align="center" gap="2">
        <Text size="1" weight="bold">
          {theme ? 'Edit theme values' : 'Add design values'}
        </Text>
        <Badge size="1" color="gray">
          Experimental
        </Badge>
      </Flex>
      <Text size="1" color="gray">
        {theme
          ? `${theme} defines ${listed.length} design values. Turn them on to change them here, add your own, and use theme colors in components.`
          : 'Turn them on to add your own font stacks, type styles, and spacing as CSS variables.'}
      </Text>
      <AlertDialog.Root>
        <AlertDialog.Trigger>
          <Button size="1" loading={isLoading} style={{ alignSelf: 'start' }}>
            Turn on
          </Button>
        </AlertDialog.Trigger>
        <AlertDialog.Content maxWidth="450px">
          <AlertDialog.Title>
            {theme ? `Use ${theme}'s design values?` : 'Turn on design values?'}
          </AlertDialog.Title>
          <AlertDialog.Description size="2">
            This changes your live site now.{' '}
            {theme &&
              "Your theme's colors, fonts, and spacing become editable in the Brand Kit, and its colors appear in color pickers. "}
            You can add values of your own. Changes are drafts until you publish
            them. You can turn this off without losing changes.
          </AlertDialog.Description>
          {!!impact?.otherModuleValues && (
            <Text as="p" size="2" mt="2">
              {impact.otherModuleValues} values set by other modules will also
              take effect.
            </Text>
          )}
          {!!impact?.collidingSiteColors && (
            <Text as="p" size="2" mt="2">
              {impact.collidingSiteColors} site colors share a name with a theme
              color and will now take priority over the theme.
            </Text>
          )}
          {kept > 0 && (
            <Text as="p" size="2" mt="2">
              Your {kept} changes are kept and return when you turn this on.
            </Text>
          )}
          <Text as="p" size="2" mt="2" color="gray">
            If this site&apos;s configuration is deployed from code, a deploy
            can undo published changes. Ask your developer.
          </Text>
          <Flex gap="3" mt="4" justify="end">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray">
                Not now
              </Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action>
              <Button onClick={() => setEnabled(true)}>Turn on</Button>
            </AlertDialog.Action>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </div>
  );
};

const TurnOffMenu = () => {
  const [setEnabled] = useSetDesignTokensEnabledMutation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          <IconButton
            size="1"
            variant="ghost"
            color="gray"
            aria-label="Theme values options"
          >
            <DotsHorizontalIcon />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content size="1">
          <DropdownMenu.Item onSelect={() => setOpen(true)}>
            Turn off theme values
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <AlertDialog.Root open={open} onOpenChange={setOpen}>
        <AlertDialog.Content maxWidth="450px">
          <AlertDialog.Title>Turn off theme values?</AlertDialog.Title>
          <AlertDialog.Description size="2">
            This changes your live site right away. Customized design values
            return to their defaults until you turn this back on. Drafts are
            kept, but can&apos;t be published while this is off. Values you
            added are kept, but not output. Site colors return to their previous
            priority.
          </AlertDialog.Description>
          <Flex gap="3" mt="4" justify="end">
            <AlertDialog.Cancel>
              <Button variant="soft" color="gray">
                Cancel
              </Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action>
              <Button color="red" onClick={() => setEnabled(false)}>
                Turn off
              </Button>
            </AlertDialog.Action>
          </Flex>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </>
  );
};
