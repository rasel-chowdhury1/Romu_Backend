import config from "../config";
import { sendEmail } from "./mailSender";

interface OtpSendEmailParams {
  sentTo: string;
  subject: string;
  name: string;
  otp: string | number;
  expiredAt: string;
}

interface WelcomeEmailParams {
  sentTo: string;
  name: string;
}

const primaryColor = '#2F5D50';

const layout = (title: string, body: string) => `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">
    <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
      ${config.logo_url ? `<img src="${config.logo_url}" alt="${config.project_name}" style="max-width: 120px; height: auto; display: block; margin: 0 auto 12px;" />` : ''}
      <h1 style="color: #ffffff; margin: 0; font-size: 22px;">${title}</h1>
    </div>
    <div style="padding: 24px; color: #333333;">
      ${body}
      <p style="margin-top: 32px;">The ${config.project_name} team</p>
    </div>
    <div style="background-color: #f5f5f5; text-align: center; padding: 14px; font-size: 12px; color: #777;">
      © ${new Date().getFullYear()} ${config.project_name}
    </div>
  </div>
`;

const otpSendEmail = async ({
  sentTo,
  subject,
  name,
  otp,
  expiredAt,
}: OtpSendEmailParams): Promise<void> => {
  const body = `
    <p>Hello${name ? ` <strong>${name}</strong>` : ''},</p>
    <p>Use this code to continue. It is valid for a limited time.</p>
    <div style="background-color: #f4f6f5; border: 1px dashed ${primaryColor}; padding: 20px; text-align: center; border-radius: 6px; margin: 24px 0;">
      <p style="margin: 0; font-size: 28px; font-weight: bold; color: ${primaryColor}; letter-spacing: 4px;">${otp}</p>
    </div>
    <p style="font-size: 14px; color: #666;">This code expires at <strong>${new Date(expiredAt).toUTCString()}</strong>.</p>
    <p style="font-size: 14px; color: #666;">If you didn't request this code, you can ignore this email.</p>
  `;

  await sendEmail(sentTo, subject, layout('Your verification code', body));
};

const sendWelcomeEmail = async ({
  sentTo,
  name,
}: WelcomeEmailParams): Promise<void> => {
  const body = `
    <p>Hello${name ? ` <strong>${name}</strong>` : ''},</p>
    <p>Your ${config.project_name} account is ready.</p>
  `;

  await sendEmail(
    sentTo,
    `Welcome to ${config.project_name}`,
    layout(`Welcome to ${config.project_name}`, body),
  );
};

export { otpSendEmail, sendWelcomeEmail };
