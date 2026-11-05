import type { ReactNode } from "react";

export interface EmptyStateProps {
  title: string;
  body?: string;
  illustration?: ReactNode;
  action?: ReactNode;
  testId?: string;
}

export function EmptyState({ title, body, illustration, action, testId }: EmptyStateProps) {
  return (
    <section className="bp-empty" data-testid={testId}>
      {illustration ? <div className="bp-empty__art">{illustration}</div> : null}
      <h2 className="bp-empty__title">{title}</h2>
      {body ? <p className="bp-empty__body">{body}</p> : null}
      {action ? <div className="bp-empty__action">{action}</div> : null}
    </section>
  );
}
