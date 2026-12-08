import { Request, Response } from "express";
import sendResponse from "../../utils/sendResponse";
import httpStatus from "http-status";
import { legalPublicUrl, settingsService } from "./settting.service";
import catchAsync from "../../utils/catchAsync";
import { LEGAL_KEYS, LegalType } from "./setting.model";
import { Language } from "../user/user.constants";
import { DEFAULT_LANGUAGE } from "../../utils/language";

const legalJson = (type: LegalType, language: Language, doc: { content: string; updatedAt: Date } | null) => ({
    type,
    language,
    content: doc?.content ?? null,
    updatedAt: doc?.updatedAt ?? null,
    publicUrl: legalPublicUrl(type, language),
});

// Studio: GET /admin/legal/:type?lang, the document in exactly that language.
const getLegalForAdmin = catchAsync(async (req: Request, res: Response) => {
    const type = req.params.type as LegalType;
    const language = (req.query.lang as Language) ?? DEFAULT_LANGUAGE;
    const doc = await settingsService.getExactDocument(LEGAL_KEYS[type], language);

    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: "Document retrieved",
        data: legalJson(type, language, doc),
    });
});

// Studio: PUT /admin/legal/:type (owner only), live immediately at
// /app/legal/:type and the public /legal/:type page.
const saveLegal = catchAsync(async (req: Request, res: Response) => {
    const type = req.params.type as LegalType;
    const language: Language = req.body.language ?? DEFAULT_LANGUAGE;
    const doc = await settingsService.saveLegal(req.admin.adminId, type, language, req.body.content);

    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: "Document published",
        data: legalJson(type, language, doc),
    });
});

export const settingsController = {
    getLegalForAdmin,
    saveLegal,
};
