import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import { Marked } from 'marked';
import { escapeHtml } from '../../utils/escapeHtml';

// Legal documents are stored as Markdown (the app renders it). For the public
// page the server turns it into HTML in two safe steps:
// 1. marked, with raw HTML in the source shown as text (never parsed);
// 2. DOMPurify with a small allow-list, links only to http(s) / mailto.
// The page also sends a CSP without scripts, so nothing here can run.

const marked = new Marked({
  gfm: true,
  async: false,
  renderer: {
    // Block and inline HTML tokens: escaped, so `<script>` shows as text.
    html: ({ text }) => escapeHtml(text),
    // No images on the page (the CSP blocks them too): show the alt text.
    image: ({ text }) => escapeHtml(text),
  },
});

const { window } = new JSDOM('');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const purify = createDOMPurify(window as any);

const ALLOWED_TAGS = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'br', 'hr', 'blockquote',
  'ul', 'ol', 'li',
  'strong', 'em', 'del', 'code', 'pre',
  'a',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
];
const ALLOWED_ATTR = ['href', 'title'];
const SAFE_URI = /^(?:https?:|mailto:)/i;

purify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName !== 'A') return;
  const href = node.getAttribute('href');
  if (!href || !SAFE_URI.test(href.trim())) {
    node.removeAttribute('href');
    return;
  }
  node.setAttribute('rel', 'noopener noreferrer nofollow');
});

export const renderLegalMarkdown = (markdown: string): string =>
  purify.sanitize(marked.parse(markdown) as string, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP: SAFE_URI,
    ADD_ATTR: ['rel'],
  });
