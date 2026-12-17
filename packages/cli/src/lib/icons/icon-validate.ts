import fs from 'fs/promises';
import path from 'path';

import type { IconLibraryEntry } from '../../config.js';

/** Directory in the project root that holds local icon libraries and packs. */
export const ICONS_DIR = 'icons';

/** Icon library ids are Drupal config machine names. */
export const ICON_LIBRARY_ID_PATTERN = /^[a-z0-9_]+$/;

/** Icon filenames become icon ids (minus .svg), so keep them restricted. */
export const ICON_FILENAME_PATTERN = /^[a-zA-Z0-9._-]+\.svg$/;

/** A validated local icon library, ready to push. */
export interface ValidatedIconLibrary {
  id: string;
  label: string;
  description?: string;
  /** Directory the SVG files are read from. */
  filesDir: string;
  /** Sorted icon filenames relative to `filesDir`. */
  svgFiles: string[];
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** Suggestion appended to issues that an SVG optimizer resolves. */
const EXPORT_HINT =
  'export the icon as plain SVG, for example by running it through SVGO';

/**
 * SVG element names allowed in an icon, mirroring the server's allow-list in
 * `\Drupal\canvas\Icon\SvgSanitizer`.
 */
const ALLOWED_ELEMENTS = new Set([
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'switch',
  'view',
  'a',
  'image',
  'title',
  'desc',
  'metadata',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'textPath',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'pattern',
  'marker',
  'filter',
  'feBlend',
  'feColorMatrix',
  'feComponentTransfer',
  'feComposite',
  'feConvolveMatrix',
  'feDiffuseLighting',
  'feDisplacementMap',
  'feDistantLight',
  'feDropShadow',
  'feFlood',
  'feFuncA',
  'feFuncB',
  'feFuncG',
  'feFuncR',
  'feGaussianBlur',
  'feImage',
  'feMerge',
  'feMergeNode',
  'feMorphology',
  'feOffset',
  'fePointLight',
  'feSpecularLighting',
  'feSpotLight',
  'feTile',
  'feTurbulence',
  'animate',
  'animateTransform',
  'animateMotion',
  'set',
  'mpath',
]);

/** Decodes XML character references, as the server's XML parser does. */
function decodeXmlReferences(value: string): string {
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
  };
  return value.replace(
    /&(?:#x([0-9a-f]+)|#([0-9]+)|(amp|lt|gt|quot|apos));/gi,
    (reference, hex?: string, decimal?: string, name?: string) => {
      if (name !== undefined) return named[name.toLowerCase()] ?? reference;
      const codePoint = parseInt(hex ?? decimal ?? '', hex ? 16 : 10);
      return codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : reference;
    },
  );
}

/**
 * Client-side SVG safety pre-checks that mirror the server sanitizer
 * (`\Drupal\canvas\Icon\SvgSanitizer`) for fast feedback: only allow-listed
 * SVG elements in the SVG namespace, no CDATA sections or comments that HTML
 * ends early (`<!-->`, `<!--->`) inside the root element, no element children of `<desc>` and `<title>`, no event
 * handler attributes, `javascript:` or `data:text/html` URLs, or DOCTYPE
 * declarations, and `href`, `src`, and `url()` references only to local
 * fragments. These are text-based, best-effort early errors; the server
 * parses the file and remains authoritative.
 * Returns human-readable issue descriptions (empty array means no issues).
 */
export function validateSvgSafety(content: string): string[] {
  const issues = new Set<string>();

  if (/<!DOCTYPE/i.test(content)) {
    issues.add(`contains a DOCTYPE declaration (${EXPORT_HINT})`);
  }

  // Comments and the XML declaration before the root element are never
  // rendered; everything after them is the root element and its content.
  // Other processing instructions are rejected wherever they are.
  const prolog =
    /^(?:\s|<\?xml\s[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*/i.exec(
      content,
    );
  // Comments after the root element are never rendered either.
  const body = content
    .slice(prolog?.[0].length ?? 0)
    .replace(/(?:\s|<!--(?:(?!-->)[\s\S])*-->)*$/, '');

  // XML forbids `--` inside a comment, so only a comment whose text starts
  // with `>` or `->` ends earlier in an HTML parser than in an XML one.
  if (/<!---?>/.test(body)) {
    issues.add(
      `contains a comment that starts with ">" or "->", which an HTML parser ends early (${EXPORT_HINT})`,
    );
  }
  if (body.includes('<![CDATA[')) {
    issues.add(`contains a CDATA section (${EXPORT_HINT})`);
  }
  if (/<\?(?!xml\s)/.test(content)) {
    issues.add('contains a processing instruction');
  }

  const rootTag = /^<([^\s/>]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(body);
  const rootNamespace = /\sxmlns\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(
    rootTag?.[2] ?? '',
  );
  if (
    rootTag?.[1] !== 'svg' ||
    (rootNamespace?.[1] ?? rootNamespace?.[2]) !== SVG_NAMESPACE
  ) {
    issues.add(`the root element must be <svg> with xmlns="${SVG_NAMESPACE}"`);
  }
  // Child elements must not switch to another default namespace.
  for (const match of body.matchAll(/\sxmlns\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if ((match[1] ?? match[2]) !== SVG_NAMESPACE) {
      issues.add(
        `contains an element outside the SVG namespace (${EXPORT_HINT})`,
      );
    }
  }

  // HTML parses the contents of <desc> and <title> as HTML, so the server
  // only allows text in them.
  for (const match of body.matchAll(
    /<(desc|title)(?:\s[^>]*)?(?<!\/)>[^<]*<(?!\/)/g,
  )) {
    issues.add(
      `the <${match[1]}> element must only contain text (an HTML page parses elements inside it as HTML)`,
    );
  }

  for (const [, tag, attributeSource] of body.matchAll(
    /<([A-Za-z_][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g,
  )) {
    if (tag === 'style') {
      // The server rejects `<style>` elements outright: inlined into the
      // page, their rules would apply to the whole document.
      issues.add(
        'contains a <style> element (move the styles into presentation attributes)',
      );
    } else if (tag.includes(':')) {
      issues.add(
        `contains a namespace-prefixed <${tag}> element (${EXPORT_HINT})`,
      );
    } else if (!ALLOWED_ELEMENTS.has(tag)) {
      issues.add(`contains a <${tag}> element (${EXPORT_HINT})`);
    }
    const attributes = [
      ...attributeSource.matchAll(/([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
    ].map((match) => ({
      name: match[1],
      value: decodeXmlReferences(match[2] ?? match[3] ?? ''),
    }));
    for (const { name, value } of attributes) {
      const localName = name.replace(/^[^:]*:/, '').toLowerCase();
      if (localName.startsWith('on') && !/^xmlns(?::|$)/.test(name)) {
        issues.add('contains an event handler attribute (on*)');
      }
      // Like the server, drop whitespace and control characters (U+0000 to
      // U+0020), which browsers ignore inside URL schemes.
      const normalized = [...value]
        .filter((character) => character > ' ')
        .join('')
        .toLowerCase();
      if (normalized.includes('javascript:')) {
        issues.add('contains a "javascript:" URL');
      }
      if (normalized.includes('data:text/html')) {
        issues.add('contains a "data:text/html" URL');
      }
      // Like the server, only allow local fragment references (`#id`).
      const trimmed = value.trim();
      if (
        (localName === 'href' || localName === 'src') &&
        trimmed !== '' &&
        !trimmed.startsWith('#')
      ) {
        issues.add(
          `references "${trimmed}"; href and src may only reference local fragments (starting with "#")`,
        );
      }
      // Attribute values are parsed with CSS syntax (presentation attributes,
      // `style`), so decode CSS escapes as browsers do before checking them.
      const css = value
        .replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex: string) =>
          String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)),
        )
        .replace(/\\(.)/gs, '$1');
      if (css.includes('/*')) {
        issues.add('contains a CSS comment in an attribute');
      }
      if (/@import/i.test(css)) {
        issues.add('contains "@import"');
      }
      if (/expression\s*\(/i.test(css)) {
        issues.add('contains a CSS "expression("');
      }
      // CSS also accepts a `url(` left open at the end of a value, and
      // `image-set()` and `src()` load plain string URLs.
      if (/(?:image-set|\bsrc)\s*\(/i.test(css)) {
        issues.add('contains image-set() or src()');
      }
      for (const url of css.matchAll(/url\s*\(([^)]*)(?:\)|$)/gi)) {
        const target = url[1]
          .trim()
          .replace(/^["']|["']$/g, '')
          .trim();
        if (!target.startsWith('#')) {
          issues.add(
            `references "url(${target})"; url() may only reference local fragments (starting with "#")`,
          );
        }
      }
      if (
        (tag === 'animate' || tag === 'set') &&
        name === 'attributeName' &&
        /href/i.test(value)
      ) {
        issues.add(
          `contains an <${tag}> element that targets an href attribute`,
        );
      }
    }
  }

  return [...issues];
}

/**
 * Validates one icon library entry before push: id, entry fields, the source
 * directory, icon filename rules, and SVG safety pre-checks. Throws with all
 * errors listed so the user can fix the library in one go.
 *
 * Entries come from `canvas.brand-kit.json` (`icons.libraries`, mirroring
 * `fonts.families`) and must declare at least a human-readable `label`.
 */
export async function validateIconLibraryEntry(
  entry: IconLibraryEntry,
  projectRoot: string,
): Promise<ValidatedIconLibrary> {
  const id = entry.id;
  const errors: string[] = [];

  if (typeof id !== 'string' || !ICON_LIBRARY_ID_PATTERN.test(id)) {
    errors.push(
      `Invalid library id "${id}". Ids may only contain lowercase letters, digits, and underscores.`,
    );
  }
  // A human-readable label is required, mirroring a font family's "name".
  const label = typeof entry.label === 'string' ? entry.label.trim() : '';
  if (label === '') {
    errors.push('missing or empty "label".');
  }
  if (
    entry.description !== undefined &&
    typeof entry.description !== 'string'
  ) {
    errors.push('"description" must be a string.');
  }
  // Pack templates are trusted code, so the server does not accept them.
  if ('template' in entry) {
    errors.push(
      '"template" is not supported: Canvas-managed icon libraries render with a fixed template. A custom template belongs in a Drupal module\'s *.icons.yml.',
    );
  }
  if (entry.source !== undefined && typeof entry.source !== 'string') {
    errors.push('"source" must be a string.');
  }

  const relativeDir = entry.source ?? path.join(ICONS_DIR, id);
  const filesDir = path.resolve(projectRoot, relativeDir);
  const sourceExists = await fs
    .stat(filesDir)
    .then((stat) => stat.isDirectory())
    .catch(() => false);
  if (!sourceExists) {
    errors.push(`The library directory does not exist: ${relativeDir}`);
    throw new Error(
      `Icon library "${id}" validation failed:\n${errors.join('\n')}`,
    );
  }

  const svgFiles: string[] = [];
  const directoryEntries = await fs.readdir(filesDir, { withFileTypes: true });
  const fileNames = directoryEntries
    .filter((dirent) => dirent.isFile())
    .map((dirent) => dirent.name)
    .sort((a, b) => a.localeCompare(b));
  for (const name of fileNames) {
    // Only files intended as icons are validated; other files are ignored.
    if (!/\.svg$/i.test(name)) {
      continue;
    }
    if (!ICON_FILENAME_PATTERN.test(name)) {
      errors.push(
        `${name}: invalid icon filename. Filenames may only contain letters, digits, dots, underscores, and dashes, and must end in .svg.`,
      );
      continue;
    }
    const content = await fs.readFile(path.join(filesDir, name), 'utf-8');
    for (const issue of validateSvgSafety(content)) {
      errors.push(`${name}: ${issue}.`);
    }
    svgFiles.push(name);
  }

  if (svgFiles.length === 0) {
    errors.push(
      'The library contains no SVG icons. Add at least one .svg file (the filename, minus .svg, becomes the icon id).',
    );
  }

  if (errors.length > 0) {
    throw new Error(
      `Icon library "${id}" validation failed:\n${errors.join('\n')}`,
    );
  }

  return {
    id,
    label,
    ...(entry.description !== undefined && { description: entry.description }),
    filesDir,
    svgFiles,
  };
}
