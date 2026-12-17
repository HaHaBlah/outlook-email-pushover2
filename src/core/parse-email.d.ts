import type { ParseEmailModule } from "../types";

export declare const parseEmail: ParseEmailModule["parseEmail"];
export declare function decodeMimeHeader(header: string): string;
export declare function stripHtml(html: string): string;
export declare function parseEmailSimple(rawEmail: string, maxBodyLength?: number): {
  from: string;
  to: string;
  replyTo: string;
  subject: string;
  body: string;
  date: string;
  messageId: string;
};
