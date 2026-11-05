import type { ReactNode } from "react";
import { Button } from "./Button";
import { StatusBadge } from "./StatusBadge";

export type ProposalState = "pending" | "approved" | "rejected";

export interface AIProposalItem {
  id: string;
  label: string;
  detail?: string;
}

export interface AIProposalCardProps {
  title: string;
  summary: string;
  items: AIProposalItem[];
  assumptionsTitle: string;
  assumptions: string[];
  disclaimer: string;
  approveLabel: string;
  rejectLabel: string;
  /** Translated outcome messages shown once the user decides. */
  approvedMessage: string;
  rejectedMessage: string;
  state: ProposalState;
  onApprove: () => void;
  onReject: () => void;
  avatar?: ReactNode;
  testId?: string;
}

/**
 * Shows an AI-drafted proposal. Per ADR-005 nothing is applied until the user
 * explicitly approves; the card only reports the decision back to the caller.
 */
export function AIProposalCard({
  title,
  summary,
  items,
  assumptionsTitle,
  assumptions,
  disclaimer,
  approveLabel,
  rejectLabel,
  approvedMessage,
  rejectedMessage,
  state,
  onApprove,
  onReject,
  avatar,
  testId,
}: AIProposalCardProps) {
  return (
    <section className="bp-card bp-proposal" aria-label={title} data-testid={testId}>
      <header className="bp-proposal__header">
        {avatar}
        <h3 className="bp-proposal__title">{title}</h3>
      </header>
      <p>{summary}</p>
      <ul className="bp-proposal__items">
        {items.map((item) => (
          <li key={item.id}>
            <strong>{item.label}</strong>
            {item.detail ? <span className="bp-proposal__detail"> · {item.detail}</span> : null}
          </li>
        ))}
      </ul>
      {assumptions.length > 0 ? (
        <>
          <h4 className="bp-proposal__subtitle">{assumptionsTitle}</h4>
          <ul className="bp-proposal__assumptions">
            {assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="bp-proposal__disclaimer">{disclaimer}</p>
      <div role="status" aria-live="polite">
        {state === "approved" ? <StatusBadge tone="success" label={approvedMessage} /> : null}
        {state === "rejected" ? <StatusBadge tone="neutral" label={rejectedMessage} /> : null}
      </div>
      {state === "pending" ? (
        <div className="bp-proposal__actions">
          <Button onClick={onApprove}>{approveLabel}</Button>
          <Button variant="secondary" onClick={onReject}>
            {rejectLabel}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
