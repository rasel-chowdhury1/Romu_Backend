// ----------------------------------
// Helper: resolve system/admin sender

import mongoose from "mongoose";
import { getAdminId } from "../DB/adminStrore";
import { emitNotification } from "../../socketIo";
import { sendEmail } from "./mailSender";
import config from "../config";

const logoUrl = "https://res.cloudinary.com/dns84qf2p/image/upload/v1767433259/ChatGPT_Image_Oct_11_2025_11_27_08_AM_copy_1_xege02.png"; // Use your actual domain
  const primaryColor = '#0C3188';
    const supportEmail = 'frankedwards@staffsecure.ai';

// ----------------------------------
const getSystemSenderId = (): mongoose.Types.ObjectId => {
  return (
    getAdminId() ||
    new mongoose.Types.ObjectId("000000000000000000000000") // fallback system ID
  );
};

// ----------------------------------
// FULL FUNCTION
// ----------------------------------
interface SendPaymentNotificationParams {
  receiverId: mongoose.Types.ObjectId;
  receiverEmail?: string;
  receiverName?: string;
  message: string;
  emailSubject?: string;
  emailHtml?: string;
  type?: "message" | "other";
}

export const sendPaymentNotification = async ({
  receiverId,
  receiverEmail,
  receiverName,
  message,
  emailSubject,
  emailHtml,
  type = "other",
}: SendPaymentNotificationParams): Promise<void> => {
  try {
    // 1️⃣ Send socket + DB notification
    await emitNotification({
      senderId: getSystemSenderId(),
      receiverId,
      message,
      type,
    });

    // 2️⃣ Send email (optional)
    if (receiverEmail && emailSubject && emailHtml) {
      const finalHtml = receiverName
        ? emailHtml.replace("{{name}}", receiverName)
        : emailHtml;

      await sendEmail(receiverEmail, emailSubject, finalHtml);
    }
  } catch (error) {
    console.error("❌ Failed to send payment notification:", error);
  }
};



type SubscriptionEventType =
  | "activated"
  | "renewed"
  | "cancelled"
  | "payment_failed";

interface SubscriptionNotificationParams {
  receiverId: any; // User ID (Mongo ObjectId as string)
  receiverEmail: string;
  receiverName: string;
  subscriptionType: string; // Bronze | Platinum | Diamond
  eventType: SubscriptionEventType;
}

export const notifySubscription = async ({
  receiverId,
  receiverEmail,
  receiverName,
  subscriptionType,
  eventType,
}: SubscriptionNotificationParams) => {
  // Define titles and messages based on event
  const eventConfig: Record<
    SubscriptionEventType,
    { title: string; message: string; emailSubject: string }
  > = {
    activated: {
      title: "Subscription Activated",
      message: `🎉 Your ${subscriptionType} subscription has been activated successfully.`,
      emailSubject: `Your ${subscriptionType} Subscription is Active`,
    },
    renewed: {
      title: "Subscription Renewed",
      message: `🔄 Your ${subscriptionType} subscription has been renewed successfully.`,
      emailSubject: `Your ${subscriptionType} Subscription has been Renewed`,
    },
    cancelled: {
      title: "Subscription Cancelled",
      message: `⚠️ Your ${subscriptionType} subscription has been cancelled.`,
      emailSubject: `Your ${subscriptionType} Subscription has been Cancelled`,
    },
    payment_failed: {
      title: "Payment Failed",
      message: `❌ Payment for your ${subscriptionType} subscription has failed.`,
      emailSubject: `Payment Failed for Your ${subscriptionType} Subscription`,
    },
  };

  const { title, message, emailSubject } = eventConfig[eventType];

  // Send notification + email (non-blocking)
  process.nextTick(() => {
    sendPaymentNotification({
      receiverId,
      receiverEmail,
      receiverName,
      message,
      emailSubject,
      emailHtml: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">
          
          <!-- Header -->
          <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
            <img src="${logoUrl}" alt="Staff Secure Logo" style="max-width: 150px; height: auto; display: block; margin: 0 auto 16px;" />
            <h1 style="color: #ffffff; font-size: 24px; margin: 0;">
              ${title}
            </h1>
          </div>

          <!-- Body -->
          <div style="padding: 24px; color: #333333;">
            <p>Hello <strong>${receiverName}</strong>,</p>

            <p>${message}</p>

            <p><strong>Next steps:</strong></p>
            <ul>
              ${
                eventType === "activated" || eventType === "renewed"
                  ? `<li>You now have full access to all ${subscriptionType} features</li>
                     <li>Your subscription will automatically renew monthly</li>
                     <li>You can manage your subscription from your dashboard</li>`
                  : eventType === "cancelled"
                  ? `<li>You will lose access to ${subscriptionType} features at the end of your billing period</li>`
                  : eventType === "payment_failed"
                  ? `<li>Please update your payment method to continue uninterrupted access</li>`
                  : ""
              }
            </ul>

            <p>
              If you need assistance, our support team is available via email us at
              <a href="mailto:${supportEmail}">${supportEmail}</a>.
            </p>

            <p style="margin-top: 32px;">
              Kind regards,<br />
              <strong>Staff Secure Team</strong><br />
              Staff Secure Ltd
            </p>
          </div>

          <!-- Footer -->
          <div style="background-color: #f5f5f5; text-align: center; padding: 16px; font-size: 12px; color: #666666;">
            &copy; ${new Date().getFullYear()} Staff Secure Ltd. All rights reserved.
          </div>
        </div>
      `,
      type: "other",
    }).catch(console.error);
  });
};


interface CandidateSelectionNotificationParams {
  senderId: string;
  candidateId: string;
  candidateEmail: string;
  candidateName: string;
  jobTitle: string;
  companyName: string;
}

const buildCandidateSelectionEmailHtml = ({
  candidateName,
  jobTitle,
  companyName,
}: {
  candidateName: string;
  jobTitle: string;
  companyName: string;
}) => `
<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">

  <div style="background-color: ${primaryColor}; text-align: center; padding: 24px;">
    <img src="${logoUrl}" alt="Staff Secure Logo" style="max-width: 150px; margin-bottom: 16px;" />
    <h1 style="color: #ffffff; margin: 0;">🎉 Congratulations!</h1>
  </div>

  <div style="padding: 24px; color: #333333;">
    <p>Hello <strong>${candidateName}</strong>,</p>

    <p>
      We are pleased to inform you that you have been
      <strong>successfully selected</strong> for the position of
      <strong>${jobTitle}</strong> at <strong>${companyName}</strong>.
    </p>

    <p>
      The employer’s team will contact you shortly with the next steps.
    </p>

    <div style="background-color: #f9f9f9; padding: 16px; border-radius: 6px; margin: 20px 0;">
      <p style="margin: 0;"><strong>Position:</strong> ${jobTitle}</p>
      <p style="margin: 4px 0 0;"><strong>Company:</strong> ${companyName}</p>
    </div>

    <a
      href="https://staffsecure.ai/dashboard"
      style="display: inline-block; background-color: ${primaryColor}; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 4px; margin-top: 16px;"
    >
      View Dashboard
    </a>

    <p style="margin-top: 32px;">
      Kind regards,<br />
      <strong>Staff Secure Team</strong>
    </p>
  </div>

  <div style="background-color: #f5f5f5; text-align: center; padding: 16px; font-size: 12px; color: #666666;">
    &copy; ${new Date().getFullYear()} Staff Secure Ltd. All rights reserved.
  </div>
</div>
`;

export const notifyCandidateSelection = async ({
  senderId,
  candidateId,
  candidateEmail,
  candidateName,
  jobTitle,
  companyName,
}: CandidateSelectionNotificationParams): Promise<void> => {
  // 🔔 Socket + DB notification
  await emitNotification({
    senderId: new mongoose.Types.ObjectId(senderId),
    receiverId: new mongoose.Types.ObjectId(candidateId),
    type: "message",
    message: `🎉 Congratulations ${candidateName}! You have been selected for a ${jobTitle} at ${companyName}. Our team will contact you soon with the next steps.`,
  });

  // 📧 Email notification
  if (candidateEmail) {
    await sendEmail(
      candidateEmail,
      "🎉 You’ve Been Selected – Staff Secure",
      buildCandidateSelectionEmailHtml({
        candidateName,
        jobTitle,
        companyName,
      })
    );
  }
};