import config from '../config';
import { USER_ROLE } from '../modules/user/user.constants';
import { User } from '../modules/user/user.model';
import { setAdminData } from './adminStrore';
import { logger } from '../utils/logger';

// Transitional: the dashboard still authenticates admins as `User` documents
// with role 'admin' until the Admin model phase (the seed creates the Admin).
const AdminUser = {
  name: 'Admin',
  email: config.admin_email,
  password: config.admin_password,
  role: USER_ROLE.ADMIN,
  emailVerifiedAt: new Date(),
};

const createDefaultAdmin = async () => {
  const existingAdmin = await User.findOne({ role: USER_ROLE.ADMIN });

  if (!existingAdmin && (!config.admin_email || !config.admin_password)) {
    // Runs un-awaited at boot: throwing here would crash the server.
    logger.warn('ADMIN_EMAIL / ADMIN_PASSWORD not set: skipping default admin user');
    return;
  }

  if (!existingAdmin) {
    const result = await User.create(AdminUser);
    setAdminData(result); // store to memory
    return;
  }

  // Login now requires a verified email; admins created before that change
  // have none.
  if (!existingAdmin.emailVerifiedAt) {
    existingAdmin.emailVerifiedAt = new Date();
    await existingAdmin.save();
  }
  setAdminData(existingAdmin); // store to memory
};

export default createDefaultAdmin;
