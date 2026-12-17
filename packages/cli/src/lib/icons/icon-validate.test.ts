import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { validateIconLibraryEntry, validateSvgSafety } from './icon-validate';

import type { IconLibraryEntry } from '../../config';

// cspell:ignore avascript xpression

const BENIGN_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/></svg>';

/** Wraps SVG content in a root element in the SVG namespace. */
const svg = (content: string, rootAttributes = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg"${rootAttributes}>${content}</svg>`;

describe('validateSvgSafety', () => {
  it('accepts a benign SVG', () => {
    expect(validateSvgSafety(BENIGN_SVG)).toEqual([]);
  });

  it('accepts a license comment and XML declaration before the root', () => {
    expect(
      validateSvgSafety(
        `<?xml version="1.0"?>\n<!-- @license ISC -->\n${BENIGN_SVG}`,
      ),
    ).toEqual([]);
  });

  it('accepts comments that both parsers end at the same place', () => {
    expect(
      validateSvgSafety(
        `${svg('<!--! Font Awesome Free 6.5.1 - License --><path d="M0 0"/>', ' data-x="1>2" xmlns:onx="urn:x"')}\n<!-- end -->`,
      ),
    ).toEqual([]);
  });

  it('accepts fragment references, gradients, filters, and text', () => {
    expect(
      validateSvgSafety(
        svg(
          '<title>Star</title><defs><linearGradient id="g"><stop offset="0"/></linearGradient><filter id="f"><feGaussianBlur stdDeviation="1"/></filter></defs><use href="#icon"/><use xlink:href="#g"/><rect fill="url(#g)" filter="url(\'#f\')"/>',
          ' xmlns:xlink="http://www.w3.org/1999/xlink"',
        ),
      ),
    ).toEqual([]);
  });

  it('rejects relative href references', () => {
    const issues = validateSvgSafety(
      svg('<use xlink:href="sprites.svg#star"/>'),
    );
    expect(issues.join('\n')).toContain('sprites.svg#star');
  });

  it('rejects non-fragment url() references', () => {
    const issues = validateSvgSafety(svg('<rect fill="url(other.svg#g)"/>'));
    expect(issues.join('\n')).toContain('url(other.svg#g)');
  });

  it('rejects script elements', () => {
    const issues = validateSvgSafety(svg('<script>alert(1)</script>'));
    expect(issues.join('\n')).toContain('<script>');
  });

  it('rejects event handler attributes', () => {
    const issues = validateSvgSafety(
      svg('<path d="M0 0"/>', ' onload="alert(1)"'),
    );
    expect(issues.join('\n')).toContain('event handler');
  });

  it('rejects style elements', () => {
    const issues = validateSvgSafety(
      svg('<style>body { display: none }</style><rect/>'),
    );
    expect(issues.join('\n')).toContain('<style>');
  });

  it('allows style attributes', () => {
    expect(
      validateSvgSafety(svg('<rect style="fill: currentColor"/>')),
    ).toEqual([]);
  });

  it('rejects javascript: URLs, including encoded ones', () => {
    expect(
      validateSvgSafety(svg('<a href="javascript:alert(1)">x</a>')).join('\n'),
    ).toContain('javascript:');
    expect(
      validateSvgSafety(svg('<a href="&#106;avascript:alert(1)">x</a>')).join(
        '\n',
      ),
    ).toContain('javascript:');
  });

  it('rejects DOCTYPE declarations', () => {
    const issues = validateSvgSafety(
      `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "svg11.dtd">${svg('')}`,
    );
    expect(issues.join('\n')).toContain('DOCTYPE');
  });

  it('rejects absolute href/src URLs', () => {
    const issues = validateSvgSafety(
      svg('<image href="https://evil.example.com/x.png"/>'),
    );
    expect(issues.join('\n')).toContain('https://evil.example.com/x.png');
  });

  it('rejects protocol-relative href/src URLs', () => {
    const issues = validateSvgSafety(
      svg('<image src="//evil.example.com/x.png"/>'),
    );
    expect(issues.join('\n')).toContain('//evil.example.com/x.png');
  });

  it('rejects a root element outside the SVG namespace', () => {
    const issues = validateSvgSafety('<svg><path d="M0 0"/></svg>');
    expect(issues.join('\n')).toContain('root element must be <svg>');
  });

  it.each([
    [
      'comment breakout',
      '<g><!--><img src=x onerror=alert(1)>--></g>',
      'comment',
    ],
    [
      'comment that HTML ends with --->',
      '<g><!---><img src=x>--></g>',
      'comment',
    ],
    [
      'unclosed external url()',
      '<path mask="url(https://evil.example/m.svg#m"/>',
      'url(https://evil.example/m.svg#m)',
    ],
    [
      'image-set()',
      '<rect style="background:-webkit-image-set(\'https://evil.example/i.png\' 1x)"/>',
      'image-set()',
    ],
    [
      'CDATA after a breakout element',
      '<g><p/><![CDATA[><img src=x>]]></g>',
      'CDATA',
    ],
    [
      'XHTML meta refresh inside desc',
      '<desc><meta xmlns="http://www.w3.org/1999/xhtml" http-equiv="refresh" content="0;url=https://evil.example/"/></desc>',
      'outside the SVG namespace',
    ],
    [
      'element inside title',
      '<title><image/></title>',
      '<title> element must only contain text',
    ],
    [
      'meta breakout element',
      '<meta http-equiv="refresh" content="0;url=https://evil.example/"/>',
      '<meta>',
    ],
    [
      'img srcset breakout element',
      '<img srcset="https://evil.example/t.png"/>',
      '<img>',
    ],
    [
      'form breakout element',
      '<form action="https://evil.example/c"/>',
      '<form>',
    ],
    ['font breakout element', '<font color="red"/>', '<font>'],
    [
      'prefixed element',
      '<x:path xmlns:x="http://www.w3.org/2000/svg"/>',
      'namespace-prefixed',
    ],
    [
      'CSS-escaped url()',
      '<rect fill="\\75rl(https://evil.example/f.svg#a)"/>',
      'url(https://evil.example/f.svg#a)',
    ],
    [
      'CSS expression()',
      '<rect style="width: e\\xpression(1)"/>',
      'expression(',
    ],
  ])('rejects %s', (_label, content, expected) => {
    const issues = validateSvgSafety(svg(content));
    expect(issues.join('\n')).toContain(expected);
  });

  it('rejects processing instructions before the root element', () => {
    const issues = validateSvgSafety(
      `<?xml-stylesheet href="https://evil.example/x.css"?>${BENIGN_SVG}`,
    );
    expect(issues.join('\n')).toContain('processing instruction');
  });

  it('says how to fix content that an SVG optimizer removes', () => {
    const issues = validateSvgSafety(`<!DOCTYPE svg>${svg('<!--> x --><p/>')}`);
    expect(issues).toHaveLength(3);
    for (const issue of issues) {
      expect(issue).toContain('SVGO');
    }
  });
});

describe('validateIconLibraryEntry', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'icon-validate-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function writeSvgDir(
    relativeDir: string,
    files: Record<string, string>,
  ): Promise<void> {
    const dir = path.join(tmpDir, relativeDir);
    await fs.mkdir(dir, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      await fs.writeFile(path.join(dir, name), content, 'utf-8');
    }
  }

  it('validates a declared entry with explicit fields', async () => {
    await writeSvgDir('icons/my_icons', {
      'b.svg': BENIGN_SVG,
      'a.svg': BENIGN_SVG,
      'README.txt': 'ignored',
    });

    const result = await validateIconLibraryEntry(
      { id: 'my_icons', label: 'My icons', description: 'A set' },
      tmpDir,
    );

    expect(result.id).toBe('my_icons');
    expect(result.label).toBe('My icons');
    expect(result.description).toBe('A set');
    expect(result.filesDir).toBe(path.join(tmpDir, 'icons', 'my_icons'));
    expect(result.svgFiles).toEqual(['a.svg', 'b.svg']);
  });

  it('rejects an entry without a label', async () => {
    await writeSvgDir('icons/lucide_icons', { 'arrow.svg': BENIGN_SVG });

    await expect(
      validateIconLibraryEntry(
        { id: 'lucide_icons' } as IconLibraryEntry,
        tmpDir,
      ),
    ).rejects.toThrow(/missing or empty "label"/);
  });

  it('validates an entry with an explicit label', async () => {
    await writeSvgDir('icons/lucide_icons', { 'arrow.svg': BENIGN_SVG });

    const result = await validateIconLibraryEntry(
      { id: 'lucide_icons', label: 'Lucide icons' },
      tmpDir,
    );

    expect(result.label).toBe('Lucide icons');
  });

  it('reads SVG files from the entry source directory', async () => {
    await writeSvgDir('node_modules/some-icons', { 'star.svg': BENIGN_SVG });

    const result = await validateIconLibraryEntry(
      {
        id: 'some_icons',
        label: 'Some icons',
        source: 'node_modules/some-icons',
      },
      tmpDir,
    );

    expect(result.filesDir).toBe(
      path.join(tmpDir, 'node_modules', 'some-icons'),
    );
    expect(result.svgFiles).toEqual(['star.svg']);
  });

  it('rejects a missing library directory', async () => {
    await expect(
      validateIconLibraryEntry({ id: 'missing', label: 'Missing' }, tmpDir),
    ).rejects.toThrow(/The library directory does not exist: icons\/missing/);
  });

  it('rejects an invalid library id', async () => {
    await writeSvgDir('icons/My-Icons', { 'a.svg': BENIGN_SVG });

    await expect(
      validateIconLibraryEntry(
        { id: 'My-Icons', label: 'My icons', source: 'icons/My-Icons' },
        tmpDir,
      ),
    ).rejects.toThrow(/Invalid library id "My-Icons"/);
  });

  it('rejects a library without any SVG icons', async () => {
    await writeSvgDir('icons/my_icons', { 'README.txt': 'no icons here' });

    await expect(
      validateIconLibraryEntry({ id: 'my_icons', label: 'My icons' }, tmpDir),
    ).rejects.toThrow(/contains no SVG icons/);
  });

  it('rejects invalid icon filenames', async () => {
    await writeSvgDir('icons/my_icons', {
      'ok.svg': BENIGN_SVG,
      'bad name.svg': BENIGN_SVG,
    });

    await expect(
      validateIconLibraryEntry({ id: 'my_icons', label: 'My icons' }, tmpDir),
    ).rejects.toThrow(/bad name\.svg: invalid icon filename/);
  });

  it('rejects a declared template', async () => {
    await writeSvgDir('icons/my_icons', { 'a.svg': BENIGN_SVG });

    await expect(
      validateIconLibraryEntry(
        {
          id: 'my_icons',
          label: 'My icons',
          template: '<svg>{{ content }}</svg>',
        } as IconLibraryEntry,
        tmpDir,
      ),
    ).rejects.toThrow(/"template" is not supported/);
  });

  it('rejects unsafe SVG content and lists every issue', async () => {
    await writeSvgDir('icons/my_icons', {
      'evil.svg': svg('<script>alert(1)</script>'),
      'sneaky.svg': svg('<path d="M0 0"/>', ' onload="x()"'),
      'styled.svg': svg('<style>body { display: none }</style><rect/>'),
    });

    const error = await validateIconLibraryEntry(
      { id: 'my_icons', label: 'My icons' },
      tmpDir,
    ).catch((e: unknown) => e as Error);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(
      'evil.svg: contains a <script> element',
    );
    expect((error as Error).message).toContain(
      'sneaky.svg: contains an event handler attribute',
    );
    expect((error as Error).message).toContain(
      'styled.svg: contains a <style> element',
    );
  });
});
