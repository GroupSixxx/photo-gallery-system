import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
  verify(): Promise<boolean>;
  close(): void;
}

const transporter: Transporter = nodemailer.createTransport({
  host: config.SMTP_HOST,
  port: config.SMTP_PORT,
  secure: config.SMTP_SECURE,
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 15_000,
  ...(config.SMTP_USER && config.SMTP_PASSWORD
    ? { auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } }
    : {}),
});

export const emailSender: EmailSender = {
  async send(message: EmailMessage): Promise<void> {
    await transporter.sendMail({
      from: config.EMAIL_FROM,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  },

  async verify(): Promise<boolean> {
    try {
      await transporter.verify();
      return true;
    } catch {
      return false;
    }
  },

  close(): void {
    transporter.close();
  },
};
