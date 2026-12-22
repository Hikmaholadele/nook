import "server-only";
import { createTransport } from "nodemailer";

/**
 * Outgoing email over SMTP, so any provider works (a Gmail account, Resend,
 * Brevo, Postmark, ...). Configured with SMTP_HOST, SMTP_PORT, SMTP_USER,
 * SMTP_PASSWORD and EMAIL_FROM.
 */

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

function smtpConfig() {
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASSWORD: pass } = process.env;
  if (!host || !user || !pass) return null;
  const port = Number(process.env.SMTP_PORT || 465);
  return { host, port, user, pass, from: process.env.EMAIL_FROM || `Nook <${user}>` };
}

/** Whether email can be sent. In development, unsent email is printed to the console instead. */
export function emailAvailable(): boolean {
  return smtpConfig() !== null || process.env.NODE_ENV !== "production";
}

export async function sendEmail(email: Email): Promise<void> {
  const config = smtpConfig();
  if (!config) {
    if (process.env.NODE_ENV === "production") throw new Error("Email is not configured. Set SMTP_HOST, SMTP_USER and SMTP_PASSWORD.");
    console.info(`[email not configured] To: ${email.to}\nSubject: ${email.subject}\n\n${email.text}`);
    return;
  }
  const { host, port, user, pass, from } = config;
  const transport = createTransport({
    host,
    port,
    secure: port === 465,
    // On other ports, refuse to send the password unless the connection is upgraded to TLS.
    requireTLS: port !== 465 && process.env.NODE_ENV === "production",
    auth: { user, pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  try {
    await transport.sendMail({ from, ...email });
  } finally {
    transport.close();
  }
}
