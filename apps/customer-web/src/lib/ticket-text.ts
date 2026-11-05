import type { SupportTicket, TicketMessage } from "@bp/contracts";
import type { MessageKey, Translate } from "@bp/i18n";

/** Renders a ticket message: customer and agent text as written, AI and system messages from i18n. */
export function ticketMessageText(m: TicketMessage, t: Translate, money: (minor: number) => string): string {
  if (!m.keyed) return m.body;
  const p = m.params ?? {};
  const params: Record<string, string> = { ...p };
  if (p.state) params.state = t(`status.${p.state}` as MessageKey);
  if (p.category) params.category = t(`ticket.cat.${p.category}` as MessageKey);
  if (p.minorUnits) params.amount = money(Number(p.minorUnits));
  return t(m.body as MessageKey, params);
}

export const ticketTone = (s: SupportTicket["state"]) =>
  s === "RESOLVED" || s === "CLOSED"
    ? ("success" as const)
    : s === "WAITING_CUSTOMER"
      ? ("warning" as const)
      : ("info" as const);
