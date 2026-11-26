import { Router } from 'express';
import { storeNotificationController } from './storeNotification.controller';

// Mounted at /webhooks. No user auth: Apple payloads are verified by their
// signature chain, Google pushes by a Google-signed OIDC token. Exempt from
// the global per-IP rate limit (stores send from shared IPs).
export const webhookRoutes = Router();

webhookRoutes
  .post('/apple', storeNotificationController.apple)
  .post('/google', storeNotificationController.google);
