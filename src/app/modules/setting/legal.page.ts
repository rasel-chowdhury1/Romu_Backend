import { Request, Response, Router } from 'express';
import { escapeHtml } from '../../utils/escapeHtml';
import { DEFAULT_LANGUAGE } from '../../utils/language';
import { Language, LANGUAGES } from '../user/user.constants';
import { LEGAL_KEYS, LEGAL_TITLES, LEGAL_TYPES, LegalType } from './setting.model';
import { settingsService } from './settting.service';
import { renderLegalMarkdown } from './legal.render';

// Public HTML pages for the store listings (App Store Connect privacy policy
// URL, Google Play) and anyone without the app:
//   /legal/privacy, /legal/privacy/lt, /legal/terms, /legal/terms/lt
// Same content and English fallback as GET /api/v1/app/legal/:type.

const isType = (v: string): v is LegalType => (LEGAL_TYPES as readonly string[]).includes(v);
const isLanguage = (v: string): v is Language => (LANGUAGES as readonly string[]).includes(v);

const TEXT = {
  en: {
    updated: 'Last updated',
    notTranslated: 'This document is not yet available in English.',
    notFound: 'This page does not exist.',
    notPublished: 'This document has not been published yet.',
    other: 'Lietuviškai',
    locale: 'en-GB',
  },
  lt: {
    updated: 'Atnaujinta',
    notTranslated: 'Šis dokumentas lietuvių kalba dar neparengtas, todėl rodoma versija anglų kalba.',
    notFound: 'Tokio puslapio nėra.',
    notPublished: 'Šis dokumentas dar nepaskelbtas.',
    other: 'English',
    locale: 'lt-LT',
  },
} as const;

const pathOf = (type: LegalType, language: Language) =>
  `/legal/${type}${language === DEFAULT_LANGUAGE ? '' : `/${language}`}`;

const formatDate = (date: Date, language: Language) =>
  new Intl.DateTimeFormat(TEXT[language].locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);

const STYLE = `
  :root { color-scheme: light; }
  body { margin: 0; background: #faf8f5; color: #1c1917; font: 16px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 40px 20px 64px; }
  header { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; margin-bottom: 8px; }
  .brand { font-weight: 700; letter-spacing: .02em; color: #57534e; }
  .meta { color: #78716c; font-size: 14px; margin: 0 0 28px; }
  .note { background: #f5f5f4; border-radius: 8px; padding: 10px 14px; font-size: 14px; color: #57534e; }
  h1 { font-size: 30px; line-height: 1.25; margin: 16px 0 4px; }
  h2 { font-size: 21px; margin: 32px 0 8px; }
  h3 { font-size: 17px; margin: 24px 0 6px; }
  a { color: #7c5c3b; }
  table { border-collapse: collapse; } th, td { border: 1px solid #e7e5e4; padding: 6px 10px; text-align: left; }
  blockquote { margin: 0; padding-left: 14px; border-left: 3px solid #e7e5e4; color: #57534e; }
  pre { white-space: pre-wrap; }
`;

const page = (o: { lang: Language; title: string; body: string; otherHref?: string; otherLabel?: string }) =>
  `<!DOCTYPE html>
<html lang="${o.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="index, follow">
<title>${escapeHtml(o.title)} – Romù</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header><span class="brand">Romù</span>${
    o.otherHref ? `<a href="${escapeHtml(o.otherHref)}" hreflang="${o.lang === 'en' ? 'lt' : 'en'}">${escapeHtml(o.otherLabel)}</a>` : ''
  }</header>
${o.body}
</main>
</body>
</html>`;

const send = (res: Response, status: number, html: string) => {
  res
    .status(status)
    .set({
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': status === 200 ? 'public, max-age=300' : 'no-store',
    })
    .send(html);
};

const notFound = (res: Response, language: Language, message: string) =>
  send(res, 404, page({ lang: language, title: '404', body: `<h1>404</h1><p>${escapeHtml(message)}</p>` }));

const show = async (req: Request, res: Response) => {
  const { type, lang } = req.params as { type: string; lang?: string };
  const requested: Language = lang === undefined ? DEFAULT_LANGUAGE : isLanguage(lang) ? lang : DEFAULT_LANGUAGE;
  // /legal/privacy/en is not a page: English lives at /legal/privacy.
  if (!isType(type) || (lang !== undefined && (!isLanguage(lang) || lang === DEFAULT_LANGUAGE))) {
    return notFound(res, requested, TEXT[requested].notFound);
  }

  const result = await settingsService.getDocument(LEGAL_KEYS[type], requested);
  if (!result) return notFound(res, requested, TEXT[requested].notPublished);

  const served = result.language;
  const other: Language = requested === 'en' ? 'lt' : 'en';
  const fallbackNote = served !== requested ? `<p class="note">${escapeHtml(TEXT[requested].notTranslated)}</p>` : '';
  const title = LEGAL_TITLES[type][served];
  const body = `${fallbackNote}
<div lang="${served}">
<h1>${escapeHtml(title)}</h1>
<p class="meta">${escapeHtml(TEXT[served].updated)}: <time datetime="${result.document.updatedAt.toISOString()}">${escapeHtml(
    formatDate(result.document.updatedAt, served),
  )}</time></p>
${renderLegalMarkdown(result.document.content)}
</div>`;

  send(res, 200, page({ lang: requested, title, body, otherHref: pathOf(type, other), otherLabel: TEXT[requested].other }));
};

const safe = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: (e?: unknown) => void) =>
  fn(req, res).catch(next);

// Mounted at /legal on the root app (outside /api/v1).
export const legalPageRoutes = Router();
legalPageRoutes.get('/:type', safe(show)).get('/:type/:lang', safe(show));
