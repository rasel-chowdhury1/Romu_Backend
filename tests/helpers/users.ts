import { User } from '../../src/app/modules/user/user.model';

export const PASSWORD = 'Secret123';

// A user who already verified their email (skips the OTP flow).
export const createVerifiedUser = (email = 'natasha@example.com', password = PASSWORD) =>
  User.create({ name: 'Natasha', email, password, emailVerifiedAt: new Date() });
