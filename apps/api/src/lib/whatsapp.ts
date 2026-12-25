export interface WhatsApp {
  send(message: { phone: string; text: string }): Promise<void>;
}

export function openWhatsApp(_config: { url: string; key: string; session: string }): WhatsApp {
  return { send: async () => {} };
}
