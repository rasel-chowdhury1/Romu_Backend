import mongoose, { Schema, Document } from "mongoose";
import { LANGUAGES } from "../user/user.constants";

export type SettingKey = "privacyPolicy" | "cookiesPolicy" | "termsAndConditions";

// URL type → setting key, for /app/legal/:type and /admin/legal/:type.
export const LEGAL_TYPES = ["privacy", "terms"] as const;
export type LegalType = (typeof LEGAL_TYPES)[number];
export const LEGAL_KEYS: Record<LegalType, SettingKey> = {
  privacy: "privacyPolicy",
  terms: "termsAndConditions",
};
// Document titles (public page, audit-log names).
export const LEGAL_TITLES: Record<LegalType, Record<(typeof LANGUAGES)[number], string>> = {
  privacy: { en: "Privacy policy", lt: "Privatumo politika" },
  terms: { en: "Terms of use", lt: "Naudojimosi sąlygos" },
};

// Legal documents edited by the admin (SPEC §6 legal_documents, kept here).
export interface ISettings extends Document {
  content: string;
  key: SettingKey;
  // Documents saved before languages existed have no value: treated as en.
  language: (typeof LANGUAGES)[number];
  updatedAt: Date;
}

const settingsSchema = new Schema<ISettings>(
  {
    content: {
      type: String,
      required: true,
    },
    key: {
      type: String,
      enum: [ "privacyPolicy","cookiesPolicy","termsAndConditions" ], // enum ensures that only these values are valid
      required: true,
    },
    language: {
      type: String,
      enum: LANGUAGES,
      default: "en",
    },
  },
  { timestamps: true }
);

settingsSchema.index({ key: 1, language: 1 });

const Settings = mongoose.model<ISettings>("Settings", settingsSchema);

export default Settings;
