import {
  FontBoldIcon,
  FontFamilyIcon,
  LockClosedIcon,
  TextIcon,
  WidthIcon,
} from '@radix-ui/react-icons';

import {
  EDITABLE_TYPES,
  PX_PER_REM,
  tokenValueToCss,
} from '@/features/brandKit/themeTokens';

import type { CSSProperties } from 'react';
import type {
  BrandKitThemeToken,
  ThemeTokenDimension,
  ThemeTokenTypography,
} from '@/types/CodeComponent';

import styles from './ThemeTokens.module.css';

/**
 * How a design value looks in a list: its leading visual, its name's face,
 * and a short value. Brand Kit rows and the prop picker share these.
 */

export const pxOf = (d: ThemeTokenDimension) =>
  d.unit === 'rem' ? d.value * PX_PER_REM : d.value;

/** The value at the end of the row: typography leaves out its family. */
export const summary = (type: string, value: unknown, css: string | null) => {
  if (css === null) {
    return 'No value';
  }
  if (type === 'color') {
    return css.toUpperCase();
  }
  if (type === 'typography') {
    const t = value as ThemeTokenTypography;
    return `${t.fontWeight} · ${tokenValueToCss('dimension', t.fontSize)}/${t.lineHeight}`;
  }
  return css;
};

/**
 * A leading visual where the name cannot show the value: a color swatch, a
 * size bar, or a lock for a value Canvas cannot edit.
 */
export const Leading = ({
  token,
  value,
  css,
}: {
  token: BrandKitThemeToken;
  value: unknown;
  css: string | null;
}) => {
  if (css === null || !EDITABLE_TYPES.includes(token.type)) {
    return (
      <span className={styles.glyph}>
        <LockClosedIcon color="var(--gray-9)" />
      </span>
    );
  }
  if (token.type === 'color') {
    return <span className={styles.swatch} style={{ background: css }} />;
  }
  if (token.type === 'number') {
    return (
      <span className={styles.glyph} data-kind aria-hidden>
        #
      </span>
    );
  }
  // Every row leads with a 16px visual, so names line up across tabs. Font
  // kinds look alike by name: an icon tells families, styles and weights
  // apart.
  const Icon = KIND_ICONS[token.type];
  return Icon ? (
    <span className={styles.glyph} aria-hidden>
      <Icon color="var(--gray-10)" />
    </span>
  ) : null;
};

const KIND_ICONS: Record<string, typeof TextIcon> = {
  fontFamily: FontFamilyIcon,
  typography: TextIcon,
  fontWeight: FontBoldIcon,
  dimension: WidthIcon,
};

/** Fonts, weights and text styles show their name in their own face. */
export const nameStyle = (
  type: string,
  value: unknown,
  css: string | null,
): CSSProperties | undefined => {
  if (css === null) {
    return undefined;
  }
  if (type === 'fontFamily') {
    return { fontFamily: css };
  }
  if (type === 'fontWeight') {
    return { fontWeight: css };
  }
  if (type === 'typography') {
    const t = value as ThemeTokenTypography;
    return { fontFamily: t.fontFamily.join(', '), fontWeight: t.fontWeight };
  }
  return undefined;
};
