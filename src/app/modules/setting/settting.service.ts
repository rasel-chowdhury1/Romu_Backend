import httpStatus from "http-status";
import mongoose, { ClientSession } from "mongoose";
import AppError from "../../error/AppError";
import config from "../../config";
import Settings, { ISettings, LEGAL_KEYS, LEGAL_TITLES, LegalType, SettingKey } from "./setting.model";
import { Language } from "../user/user.constants";
import { DEFAULT_LANGUAGE } from "../../utils/language";
import { auditLogService } from "../auditLog/auditLog.service";
import { AUDIT_ACTION } from "../auditLog/auditLog.constants";

// English documents, including ones saved before the language field existed.
const ENGLISH = { $or: [{ language: DEFAULT_LANGUAGE }, { language: { $exists: false } }] };

const exactFilter = (key: SettingKey, language: Language) =>
    language === DEFAULT_LANGUAGE ? { key, ...ENGLISH } : { key, language };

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
const getExactDocument = async (key: SettingKey, language: Language, session?: ClientSession) =>
    Settings.findOne(exactFilter(key, language)).sort({ updatedAt: -1 }).session(session ?? null);

// Create or update a document in one language (seed; Studio saves use saveLegal).
const updateSettingsByKey = async (
    key: SettingKey,
    content: string,
    language: Language = DEFAULT_LANGUAGE,
): Promise<ISettings> => {
    let policy = await Settings.findOne(exactFilter(key, language));
    if (!policy) {
        policy = new Settings({ key, content, language });
    } else {
        policy.content = content;
        policy.language = language;
    }
    return await policy.save();
};

// CRLF → LF, no control characters other than tab / newline, trimmed.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
export const normalizeLegalContent = (content: string) =>
    content.replace(/\r\n?/g, "\n").replace(CONTROL_CHARS, "").trim();

// Stable public page for App Store Connect / Google Play (English has no suffix).
export const legalPublicUrl = (type: LegalType, language: Language) => {
    const base = config.server_url?.trim().replace(/\/+$/, "");
    if (!base) return null;
    return `${base}/legal/${type}${language === DEFAULT_LANGUAGE ? "" : `/${language}`}`;
};

// Studio save (owner only), live immediately. Saving the same text again is a
// no-op: no write, no audit entry, "Last updated" unchanged. The document and
// its audit entry (lengths only, never the text) commit together.
const saveLegal = async (
    adminId: string,
    type: LegalType,
    language: Language,
    rawContent: string,
): Promise<ISettings> => {
    const content = normalizeLegalContent(rawContent);
    if (!content) throw new AppError(httpStatus.BAD_REQUEST, "Content is required");
    const key = LEGAL_KEYS[type];

    let saved: ISettings | null = null;
    await mongoose.connection.transaction(async (session) => {
        saved = null;
        const existing = await getExactDocument(key, language, session);
        if (existing && existing.content === content) {
            saved = existing;
            return;
        }

        const doc = existing ?? new Settings({ key, language });
        const fromLength = existing ? existing.content.length : null;
        doc.content = content;
        doc.language = language;
        await doc.save({ session });

        await auditLogService.record(
            adminId,
            {
                entityType: "legal",
                entityId: doc._id as mongoose.Types.ObjectId,
                action: existing ? AUDIT_ACTION.LEGAL_UPDATED : AUDIT_ACTION.LEGAL_PUBLISHED,
                entityName: `${LEGAL_TITLES[type].en} (${language.toUpperCase()})`,
                changes: { type, language, length: { from: fromLength, to: content.length } },
            },
            session,
        );
        saved = doc;
    });
    return saved!;
};

export const settingsService = {
    getSettingsByKey,
    getDocument,
    getExactDocument,
    updateSettingsByKey,
    saveLegal,
};
