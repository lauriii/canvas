import type { AgentsContextProvider } from '../agents-context';

/**
 * How code components receive styles. Written next to the snapshot so
 * agents use real style IDs and do not turn looks into props.
 */
export const STYLES_CONTRACT = [
  'Styles are named looks from the core Style API (for example surface, spacing) that site builders pick per component instance.',
  "A code component opts in with `styles` in component.yml: a list of style IDs, a map of style ID to a limit (or null), or '*' for every style that sets a class or inline style. Omitted or [] accepts none. A limit narrows the choices (`options`, `colors`, `folders`, `custom: false`) or, with `advanced: true`, lists the style under the Style tab's + menu until set.",
  "Named parts take styles of their own under `styleParts` in component.yml (each with `label` and `styles`, in the same shape). The component receives each part's `className` and `style` in its `styleParts` prop, for example `styleParts?.title?.className`.",
  "A component that accepts styles receives React's standard `className` and `style` props and must apply both on its root element, for example `<div className={cn('…', className)} style={style}>`.",
  'Do not declare props named `className`, `style`, or `styleParts` in component.yml for a component that accepts styles: Canvas rejects them.',
  "Read the selected option IDs with `useStyleOptions()` from 'drupal-canvas' when logic depends on them, for example `useStyleOptions().tone === 'dark'`. Styles that set attributes other than class or style (data-*, aria-*) need this hook. It returns option IDs, not values: set the attribute to the option's `value` from this file. When any ID differs from its value, map every option, for example `data-theme={{ light: 'light', dark_mode: 'dark' }[useStyleOptions().theme]}`.",
  'Use styles for cross-cutting looks shared by many components (color scheme, spacing, width). Keep component-specific variants, such as a card layout or a button kind, as enum props.',
  'Only use style IDs listed in this file or in .canvas/styles.json. Run `canvas pull` to refresh them, and `canvas validate` to check usage.',
];

export const stylesContextProvider: AgentsContextProvider = {
  name: 'styles',
  description:
    'Writes the styles the site provides and the code component styles contract.',
  default: true,
  execute: async ({ apiService, writeContextFile, writeMessage }) => {
    const response = await apiService.getStyles();
    const active = response?.active ?? false;
    const styles = (active ? (response?.styles ?? []) : []).map((style) => ({
      id: style.id,
      label: style.label,
      ...(style.description ? { description: style.description } : {}),
      ...(style.category ? { category: style.category } : {}),
      providerType: style.providerType,
      options: style.options.map((option) => ({
        id: option.id,
        label: option.label,
        attribute: option.attribute,
        // What a component sets the attribute to for styles that need code.
        ...(option.attribute !== 'class' && option.attribute !== 'style'
          ? { value: option.value }
          : {}),
      })),
    }));
    const filePath = await writeContextFile('styles.json', {
      active,
      contract: STYLES_CONTRACT,
      styles,
    });
    writeMessage(
      active
        ? `Saved ${styles.length} ${styles.length === 1 ? 'style' : 'styles'} and the code component styles contract to ${filePath}.`
        : `Component styles are not active on the site. Saved the code component styles contract to ${filePath}.`,
    );
  },
};
