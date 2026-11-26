import config from '../config';
import { Admin } from '../modules/admin/admin.model';
import { ADMIN_ROLE } from '../modules/admin/admin.constants';
import { logger } from '../utils/logger';

// At boot: if there is no Content Studio admin at all, create the owner from
// ADMIN_EMAIL / ADMIN_PASSWORD (same as `npm run seed`). Never touches
// existing admins.
const createDefaultAdmin = async () => {
  if (await Admin.exists({})) return;

  if (!config.admin_email || !config.admin_password) {
    // Runs un-awaited at boot: throwing here would crash the server.
    logger.warn('ADMIN_EMAIL / ADMIN_PASSWORD not set: no Content Studio admin exists yet');
    return;
  }
  if (config.admin_password.length < 8) {
    logger.warn('ADMIN_PASSWORD must be at least 8 characters: owner admin not created');
    return;
  }

  // create() so the pre-save hook hashes the password.
  await Admin.create({
    name: 'Admin',
    email: config.admin_email,
    password: config.admin_password,
    role: ADMIN_ROLE.OWNER,
  });
  logger.info(`Owner admin ${config.admin_email} created`);
};

export default createDefaultAdmin;
