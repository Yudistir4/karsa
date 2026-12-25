import type { Attachment } from "@karsa/shared";

export type AttachmentTarget = { taskId: string } | { leaveId: string };

export function Attachments(_props: { target: AttachmentTarget; files: Attachment[]; canAdd: boolean }) {
  return null;
}
