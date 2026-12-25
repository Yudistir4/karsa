export interface Mailer {
  send(message: { to: string; subject: string; text: string }): Promise<void>;
}

export function openMailer(_config: { url: string; from: string }): Mailer {
  return { send: async () => {} };
}
