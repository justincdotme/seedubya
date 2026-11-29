import type { MessageDto, MessageSummaryDto, SenderDto, UserDto } from "../../shared/protocol";
import { formatTime, type ClockView } from "../clock";
import type { ApiFailure } from "../net/api";
import { GLYPH } from "../ui/dom";

// Spec 15.3: the other party of a direct message, the sender of a room message, nothing for my own room message.
export function replyTarget(message: MessageDto, meId: number): number | null {
  if (message.from.id !== meId) return message.from.id;
  return message.kind === "direct" && message.to ? message.to.id : null;
}

export function defaultRecipient(users: readonly UserDto[], meId: number, wanted: number | null): number {
  const active = users.filter((u) => u.status === "active");
  if (wanted !== null && active.some((u) => u.id === wanted)) return wanted;
  return active.find((u) => u.id !== meId)?.id ?? meId;
}

// myState is present exactly when the caller is a recipient, which includes a message sent to oneself (spec 15.5).
export function shouldUnmask(message: MessageDto, alreadyRequested: boolean): boolean {
  return !alreadyRequested && message.myState !== null && message.myState.firstUnmaskedAt === null;
}

export function sentRecipients(message: MessageDto): SenderDto[] {
  if (message.kind === "room") return message.recipients ?? [];
  return message.to ? [message.to] : [];
}

export function sendFailureText(failure: ApiFailure): string {
  if (failure.error === "invalid" && failure.field === "to") {
    return "That member can no longer receive messages. Choose another recipient, then press <SK>.";
  }
  if (failure.error === "invalid") return `The server refused this message (${failure.field ?? "invalid"}). Fix it, then press <SK> again.`;
  return "Could not send. Your message is still here; press <SK> to try again.";
}

export function inboxMeta(summary: MessageSummaryDto, at: ClockView): string {
  const sep = ` ${GLYPH.sep} `;
  return `${summary.read ? "read" : "UNREAD"}${sep}${formatTime(summary.createdAt, at)}${sep}${summary.length} glyphs`;
}
