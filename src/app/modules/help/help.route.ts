import { Router } from 'express';
import { z } from 'zod';
import validateRequest from '../../middleware/validateRequest';
import { LANGUAGES } from '../user/user.constants';
import { helpController } from './help.controller';
import { LEGAL_TYPES } from '../setting/setting.model';

const langQuery = z.object({ lang: z.enum(LANGUAGES).optional() });

const helpSchema = z.object({ query: langQuery });
const legalSchema = z.object({
  params: z.object({ type: z.enum(LEGAL_TYPES) }),
  query: langQuery,
});

// Mounted at /app. No auth: Help and Privacy & terms are reachable before sign-in.
export const helpRoutes = Router();

helpRoutes
  .get('/help', validateRequest(helpSchema), helpController.getHelp)
  .get('/legal/:type', validateRequest(legalSchema), helpController.getLegal);
