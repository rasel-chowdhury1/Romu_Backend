import { z } from 'zod';

// 24 hex characters. (Types.ObjectId.isValid also accepts any 12-char string.)
export const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, { message: 'Invalid id' });
