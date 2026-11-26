import express from "express";
import { contactUs } from "./contactUs.controller";
import validateRequest from "../../middleware/validateRequest";
import { contactUsValidation } from "./contactUs.validation";
import { limiter } from "../../utils/limiter";

const router = express.Router();

// POST /api/v1/contactUs
router.post(
  "/",
  limiter.contactLimiter,
  validateRequest(contactUsValidation.contactUsSchema),
  contactUs,
);

export const ContactRoutes = router;
