import  Settings, { ISettings, SettingKey } from "./setting.model";
import { Language } from "../user/user.constants";
import { DEFAULT_LANGUAGE } from "../../utils/language";

// English documents, including ones saved before the language field existed.
const ENGLISH = { $or: [{ language: DEFAULT_LANGUAGE }, { language: { $exists: false } }] };

// Get the settings (English by default)
const getSettingsByKey = async (payload: { key: SettingKey }): Promise<ISettings | null> => {
    return await Settings.findOne({ ...payload, ...ENGLISH }).sort({ updatedAt: -1 });
};

// The document in `language`, falling back to English.
const getDocument = async (key: SettingKey, language: Language) => {
    const translated =
        language === DEFAULT_LANGUAGE
            ? null
            : await Settings.findOne({ key, language }).sort({ updatedAt: -1 });
    if (translated) return { document: translated, language };

    const english = await getSettingsByKey({ key });
    return english ? { document: english, language: DEFAULT_LANGUAGE } : null;
};

// Exactly this language, no fallback (Studio editor).
const getExactDocument = async (key: SettingKey, language: Language) =>
    language === DEFAULT_LANGUAGE
        ? getSettingsByKey({ key })
        : Settings.findOne({ key, language }).sort({ updatedAt: -1 });

// Create or update a document in one language
const updateSettingsByKey = async (
    key: SettingKey,
    content: string,
    language: Language = DEFAULT_LANGUAGE,
): Promise<ISettings> => {
    let policy = await Settings.findOne(
        language === DEFAULT_LANGUAGE ? { key, ...ENGLISH } : { key, language },
    );
    if (!policy) {
        policy = new Settings({ key, content, language });
    } else {
        policy.content = content;
        policy.language = language;
    }
    return await policy.save();
};

export const settingsService = {
    getSettingsByKey,
    getDocument,
    getExactDocument,
    updateSettingsByKey
};
