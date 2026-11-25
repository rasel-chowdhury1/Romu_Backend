export const ADMIN_ROLE = {
  OWNER: 'owner',
  EDITOR: 'editor',
} as const;

export type AdminRole = (typeof ADMIN_ROLE)[keyof typeof ADMIN_ROLE];
