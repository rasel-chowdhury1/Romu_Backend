import { Request, Response } from "express";
import sendResponse from "../../utils/sendResponse";
import httpStatus from "http-status";
import { settingsService } from "./settting.service";
import catchAsync from "../../utils/catchAsync";
import { LEGAL_KEYS, LegalType } from "./setting.model";
import { Language } from "../user/user.constants";
import { DEFAULT_LANGUAGE } from "../../utils/language";

// Get the privacy policy
const getPrivacyPolicy = async (req: Request, res: Response) => {
        const policy = await settingsService.getSettingsByKey({key: "privacyPolicy"});

        sendResponse(res, {
            statusCode: httpStatus.OK,
            success: true,
            message: "Privacy policy retrieved successfully",
            data: policy || null,
        });
};

// Get the term conditions
const getTermConditions = async (req: Request, res: Response) => {
        const policy = await settingsService.getSettingsByKey({key: "termsAndConditions"});

        sendResponse(res, {
            statusCode: httpStatus.OK,
            success: true,
            message: "Term and conditions retrieved successfully",
            data: policy || null,
        });
};

// Get the term conditions
const getCookiesPolicy = async (req: Request, res: Response) => {
        const policy = await settingsService.getSettingsByKey({key: "cookiesPolicy"});

        sendResponse(res, {
            statusCode: httpStatus.OK,
            success: true,
            message: "Cookies policy retrieved successfully",
            data: policy || null,
        });
};

const getDynamicDocuments = async (req: Request, res: Response) => {
  const { key } = req.params as { 
    key: "privacyPolicy" | "cookiesPolicy" | "termsAndConditions"; 
  };

  const document = await settingsService.getSettingsByKey({ key });

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: `${key} retrieved successfully`,
    data: document || null,
  });
};

const legalJson = (type: LegalType, language: Language, doc: { content: string; updatedAt: Date } | null) => ({
    type,
    language,
    content: doc?.content ?? null,
    updatedAt: doc?.updatedAt ?? null,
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

// Studio: PUT /admin/legal/:type, live immediately at /app/legal/:type.
const saveLegal = catchAsync(async (req: Request, res: Response) => {
    const type = req.params.type as LegalType;
    const language: Language = req.body.language ?? DEFAULT_LANGUAGE;
    const doc = await settingsService.updateSettingsByKey(LEGAL_KEYS[type], req.body.content, language);

    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: "Document saved",
        data: legalJson(type, language, doc),
    });
});

export const settingsController = {
    getPrivacyPolicy,
    getTermConditions,
    getCookiesPolicy,
    getDynamicDocuments,
    getLegalForAdmin,
    saveLegal,
};
