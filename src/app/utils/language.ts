import { Language, LANGUAGES } from '../modules/user/user.constants';

export const DEFAULT_LANGUAGE: Language = 'en';

const isSupported = (value: unknown): value is Language =>
  typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);

// Best supported language from an Accept-Language header
// ("lt-LT,lt;q=0.9,en;q=0.8" → "lt"), or undefined.
export const pickLanguage = (header?: string | null): Language | undefined => {
  if (!header) return undefined;

  const ranked = header
    .split(',')
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(';');
      const q = params.find((p) => p.trim().startsWith('q='));
      return { primary: tag.trim().toLowerCase().split('-')[0], q: q ? Number(q.split('=')[1]) : 1, index };
    })
    .filter((l) => l.primary && !Number.isNaN(l.q) && l.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);

  return ranked.map((l) => l.primary).find(isSupported);
};

// For content endpoints: ?lang= wins, then Accept-Language, then English.
export const resolveContentLanguage = (queryLang: unknown, acceptLanguage?: string): Language =>
  (isSupported(queryLang) ? queryLang : undefined) ?? pickLanguage(acceptLanguage) ?? DEFAULT_LANGUAGE;
