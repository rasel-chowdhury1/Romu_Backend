import { Router } from "express";
import { settingsController } from "./setting.controller";

export const settingsRoutes = Router();


settingsRoutes
     // Route to get the privacy policy
    .get("/privacy", settingsController.getPrivacyPolicy)
    .get("/termAndConditions", settingsController.getTermConditions)
    .get("/cookiesPolicy", settingsController.getCookiesPolicy)
    .get("/:key", settingsController.getDynamicDocuments);
// Editing moved to PUT /admin/legal/:type (adminAuth).

