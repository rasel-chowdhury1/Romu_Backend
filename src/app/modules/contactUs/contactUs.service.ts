import httpStatus from "http-status";
import AppError from "../../error/AppError";
import { sendEmail } from "../../utils/mailSender";
import config from "../../config";
import { escapeHtml, singleLine } from "../../utils/escapeHtml";
import { logger } from "../../utils/logger";

interface ContactUsPayload {
  name: string;
  companyName?: string; // optional
  email: string;
  phone: string;
  message: string;
}

const contactUs = async (payload: ContactUsPayload) => {
  const { name, companyName, email, phone, message } = payload;

  // Basic validation
  if (!name || !email || !phone || !message) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      "Name, email, phone, and message are required"
    );
  }

  try {
    // Everything from the form is escaped: the admin's mail client renders
    // this HTML, so raw input could inject links, images or markup.
    const html = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6;">
        <h3>📩 New Contact Form Submission</h3>

        <p><strong>Name:</strong> ${escapeHtml(name)}</p>
        ${
          companyName
            ? `<p><strong>Company Name:</strong> ${escapeHtml(companyName)}</p>`
            : ""
        }
        <p><strong>Email:</strong> ${escapeHtml(email)}</p>
        <p><strong>Phone:</strong> ${escapeHtml(phone)}</p>

        <p><strong>Message:</strong></p>
        <p style="white-space: pre-wrap;">${escapeHtml(message)}</p>

        <hr />
        <small>This message was received from your website contact form.</small>
      </div>
    `;


    // Send email to admin
    await sendEmail(
      config.contact_email as string,
      `New Contact Message from ${singleLine(name).slice(0, 100)}`,
      html
    );

    return {
      message: "Your message has been sent successfully",
    };
  } catch (error) {
    logger.error(`Contact form email failed: ${(error as Error).message}`);

    throw new AppError(
      httpStatus.INTERNAL_SERVER_ERROR,
      "Failed to send message. Please try again later."
    );
  }
};

export const ContactService = {
  contactUs,
};