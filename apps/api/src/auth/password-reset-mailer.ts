import type { AppConfig } from '@assetnest/config';

/**
 * Mail delivery for password-reset messages. The API sends these itself
 * (unlike workspace notifications, which flow through the worker outbox):
 * a reset token must never be written into the outbox payloads that webhook
 * subscribers can observe.
 */

export const PASSWORD_RESET_MAILER = 'PASSWORD_RESET_MAILER';

export interface PasswordResetMail {
  to: string;
  subject: string;
  text: string;
}

export interface PasswordResetMailer {
  readonly kind: string;
  send(mail: PasswordResetMail): Promise<void>;
}

/**
 * Dev/self-hosted default: logs the envelope. The reset link itself is only
 * logged outside production (MAIL_TRANSPORT=log in production delivers
 * nothing by design, and a link in production logs would be a credential).
 */
export class LogPasswordResetMailer implements PasswordResetMailer {
  readonly kind = 'log';
  constructor(private readonly config: AppConfig) {}

  send(mail: PasswordResetMail): Promise<void> {
    const entry: Record<string, unknown> = {
      time: new Date().toISOString(),
      level: 'warn',
      msg: 'password_reset.mail',
      transport: 'log',
      to: mail.to,
      subject: mail.subject,
    };
    if (this.config.NODE_ENV !== 'production') {
      entry.text = mail.text;
    }
    console.warn(JSON.stringify(entry));
    return Promise.resolve();
  }
}

export class SmtpPasswordResetMailer implements PasswordResetMailer {
  readonly kind = 'smtp';
  private readonly transporterPromise: Promise<import('nodemailer').Transporter>;

  constructor(private readonly config: AppConfig) {
    this.transporterPromise = import('nodemailer').then((mailer) =>
      mailer.createTransport({
        host: config.SMTP_HOST,
        port: config.SMTP_PORT ?? 587,
        secure: (config.SMTP_PORT ?? 587) === 465,
        ...(config.SMTP_USER ? { auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } } : {}),
      }),
    );
  }

  async send(mail: PasswordResetMail): Promise<void> {
    const transporter = await this.transporterPromise;
    await transporter.sendMail({
      from: this.config.SMTP_FROM,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
    });
  }
}

export function createPasswordResetMailer(config: AppConfig): PasswordResetMailer {
  switch (config.MAIL_TRANSPORT) {
    case 'log':
      return new LogPasswordResetMailer(config);
    case 'smtp':
      return new SmtpPasswordResetMailer(config);
    default: {
      const exhaustive: never = config.MAIL_TRANSPORT;
      throw new Error(`Unsupported MAIL_TRANSPORT: ${String(exhaustive)}`);
    }
  }
}
