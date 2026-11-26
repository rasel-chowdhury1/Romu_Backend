import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';

// Uploaded SVG icons are served from our media domain, so anything that can
// run script or pull in other resources must go: <script>, event handlers,
// <foreignObject>, links, <use>, animations that rewrite attributes, and
// every external reference (href / url(...) / @import). Only same-document
// paint references (`url(#gradient)`) survive. DOMPurify does the allow-list
// parsing; the hooks below add the external-reference rules.

const { window } = new JSDOM('');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const purify = createDOMPurify(window as any);

const FORBID_TAGS = [
  'script',
  'foreignObject',
  'a',
  'image',
  'iframe',
  'embed',
  'object',
  'animate',
  'animateMotion',
  'animateTransform',
  'set',
  'discard',
];

const URL_REF = /url\s*\(\s*(['"]?)([^'")]*)\1\s*\)/gi;
const DANGEROUS_CSS = /@import|expression\s*\(|javascript:|behavior\s*:|-moz-binding/i;

// Every url(...) in the value points inside this document.
const onlyFragmentUrls = (value: string) => {
  for (const match of value.matchAll(URL_REF)) {
    if (!match[2].trim().startsWith('#')) return false;
  }
  return true;
};

purify.addHook('uponSanitizeAttribute', (_node, data) => {
  const name = data.attrName.toLowerCase();
  const value = data.attrValue ?? '';

  if (name.startsWith('on')) data.keepAttr = false;
  if ((name === 'href' || name === 'xlink:href') && !value.trim().startsWith('#')) data.keepAttr = false;
  if (!onlyFragmentUrls(value) || DANGEROUS_CSS.test(value)) data.keepAttr = false;
});

purify.addHook('uponSanitizeElement', (node, data) => {
  // <style> blocks (Illustrator exports) may stay if they reference nothing.
  if (data.tagName === 'style') {
    const css = node.textContent ?? '';
    if (!onlyFragmentUrls(css) || DANGEROUS_CSS.test(css)) node.parentNode?.removeChild(node);
  }
});

export class InvalidSvgError extends Error {}

export const looksLikeSvg = (buf: Buffer) => {
  const head = buf.subarray(0, 2048).toString('utf8').replace(/^\uFEFF/, '');
  const withoutPrologue = head
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trimStart();
  return /^<svg[\s>]/i.test(withoutPrologue);
};

const numbers = (value: string | null) =>
  (value ?? '')
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);

const length = (value: string | null) => {
  const n = parseFloat(value ?? '');
  return /^\s*[\d.]+\s*(px)?\s*$/i.test(value ?? '') && Number.isFinite(n) ? n : null;
};

export interface SanitizedSvg {
  svg: string;
  width: number;
  height: number;
}

// Returns the cleaned markup and its intrinsic size. Throws InvalidSvgError
// for anything that isn't a single square <svg>.
export const sanitizeSvg = (input: Buffer | string): SanitizedSvg => {
  const raw = Buffer.isBuffer(input) ? input.toString('utf8') : input;

  // Entity tricks (XXE, billion laughs) have no place in an icon.
  if (/<!DOCTYPE|<!ENTITY/i.test(raw)) throw new InvalidSvgError('SVG files with a DOCTYPE are not allowed');

  const clean = purify.sanitize(raw, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS,
    ADD_TAGS: ['style'],
  });

  const container = window.document.createElement('div');
  container.innerHTML = clean;
  const roots = Array.from(container.children);
  const svg = roots[0];
  if (roots.length !== 1 || svg.tagName.toLowerCase() !== 'svg') {
    throw new InvalidSvgError('The icon must be a single SVG image');
  }

  const viewBox = numbers(svg.getAttribute('viewBox'));
  let width: number | null = null;
  let height: number | null = null;
  if (viewBox.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0) {
    [width, height] = [viewBox[2], viewBox[3]];
  } else {
    [width, height] = [length(svg.getAttribute('width')), length(svg.getAttribute('height'))];
  }
  if (!width || !height) {
    throw new InvalidSvgError('The SVG must have a viewBox (or width and height)');
  }
  if (Math.abs(width - height) > 1e-6 * Math.max(width, height)) {
    throw new InvalidSvgError('The icon must be square');
  }

  // A standalone .svg needs its namespace to render.
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  if (svg.outerHTML.includes('xlink:')) svg.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');

  return { svg: svg.outerHTML, width, height };
};
