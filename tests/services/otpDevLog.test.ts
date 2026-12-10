// otpSendEmail prints the code only when NODE_ENV=development (local testing without an inbox),
// and never in any other environment.
jest.mock('../../src/app/utils/mailSender', () => ({ sendEmail: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../src/app/utils/logger', () => ({ logger: { info: jest.fn(), error: jest.fn() } }));

import config from '../../src/app/config';
import { otpSendEmail } from '../../src/app/utils/eamilNotifiacation';
import { logger } from '../../src/app/utils/logger';
import { sendEmail } from '../../src/app/utils/mailSender';

const info = logger.info as jest.Mock;
const originalEnv = config.NODE_ENV;

const send = () =>
  otpSendEmail({
    sentTo: 'test.signup01@example.com',
    subject: 'Your code',
    name: 'Jane',
    otp: '123456',
    expiredAt: new Date().toISOString(),
  });

afterEach(() => {
  config.NODE_ENV = originalEnv;
  jest.clearAllMocks();
});

it('logs the code in development and still sends the email', async () => {
  config.NODE_ENV = 'development';
  await send();
  expect(info).toHaveBeenCalledTimes(1);
  expect(info).toHaveBeenCalledWith('[dev] verification code for test.signup01@example.com: 123456');
  expect(sendEmail).toHaveBeenCalledTimes(1);
});

it.each(['production', 'test', 'staging', undefined])('never logs the code when NODE_ENV=%s', async (env) => {
  config.NODE_ENV = env;
  await send();
  expect(info).not.toHaveBeenCalled();
  expect(sendEmail).toHaveBeenCalledTimes(1);
});
