import { Language } from '../user/user.constants';
import { DEFAULT_LANGUAGE } from '../../utils/language';
import content from './help.content.json';

interface HelpFaq {
  id: string;
  question: string;
  answer: string;
  draft: boolean;
}
interface HelpContent {
  title: string;
  subtitle: string;
  faqs: HelpFaq[];
  contact: { email: string; responseTime: string };
}

const byLanguage = content as unknown as Partial<Record<Language, HelpContent>>;

// Static FAQ (no admin page per SPEC §6). Falls back to English when the
// requested language has no translation yet.
const getHelp = (language: Language) => {
  const served: Language = byLanguage[language] ? language : DEFAULT_LANGUAGE;
  const help = byLanguage[served]!;

  return {
    language: served,
    title: help.title,
    subtitle: help.subtitle,
    faqs: help.faqs.map(({ id, question, answer }) => ({ id, question, answer })),
    contact: help.contact,
  };
};

export const helpService = {
  getHelp,
};
