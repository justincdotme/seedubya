import type { MessageDto, MessageSummaryDto, SenderDto, UserDto } from "../../shared/protocol";
import { formatTime, type ClockView } from "../clock";
import type { ApiFailure } from "../net/api";
import { GLYPH } from "../ui/dom";
import { DAILY_LIMIT_TEXT } from "../ui/view-model";

// The other party of a direct message, the sender of a room message, nothing for my own room message.
export function replyTarget(message: MessageDto, meId: number): number | null {
  if (message.from.id !== meId) return message.from.id;
  return message.kind === "direct" && message.to ? message.to.id : null;
}

export function defaultRecipient(users: readonly UserDto[], meId: number, wanted: number | null): number {
  const active = users.filter((u) => u.status === "active");
  if (wanted !== null && active.some((u) => u.id === wanted)) return wanted;
  return active.find((u) => u.id !== meId)?.id ?? meId;
}

// myState is present exactly when the caller is a recipient, which includes a message sent to oneself.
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
  if (failure.error === "daily_limit") return DAILY_LIMIT_TEXT;
  if (failure.error === "invalid") return `The server refused this message (${failure.field ?? "invalid"}). Fix it, then press <SK> again.`;
  return "Could not send. Your message is still here; press <SK> to try again.";
}

export const PEOPLE_FAILURE = "Could not load people.";
export const NO_RECIPIENT = "Choose a recipient, then press <SK>.";

export function openFailureText(failure: ApiFailure): string {
  return failure.error === "not_found" ? "That message does not exist." : "Could not open the message.";
}

// A composer without its original or its member list would quietly send to the default recipient instead.
export function composeLoadFailure(original: ApiFailure | null, users: ApiFailure | null): string | null {
  if (original) return openFailureText(original);
  return users ? PEOPLE_FAILURE : null;
}

// The picker can be empty or name someone removed since it was drawn; neither may reach the API as a member id.
export function chosenRecipient(value: string, users: readonly UserDto[]): number | null {
  const id = Number(value);
  return value !== "" && users.some((u) => u.id === id && u.status === "active") ? id : null;
}

export function inboxMeta(summary: MessageSummaryDto, at: ClockView): string {
  const sep = ` ${GLYPH.sep} `;
  return `${summary.read ? "read" : "UNREAD"}${sep}${formatTime(summary.createdAt, at)}${sep}${summary.length} glyphs`;
}
