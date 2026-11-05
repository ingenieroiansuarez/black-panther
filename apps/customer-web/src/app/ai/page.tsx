"use client";

import type { EventDraft } from "@bp/contracts";
import { catalogs, type MessageKey } from "@bp/i18n";
import {
  AIProposalCard,
  Button,
  LoadingSkeleton,
  PantherMark,
  TextField,
  type ProposalState,
} from "@bp/ui-web";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useApp } from "@/lib/app-state";
import { useAsync } from "@/lib/use-async";

/**
 * Panther AI event planner (FLOW-003). M2 uses a deterministic rule-based extractor in place
 * of an LLM adapter. The AI only drafts: approval opens the planner for review; nothing is
 * added to the cart or booked from here.
 */
export default function AIPage() {
  const { api, t, locale, dateTime, errorText } = useApp();
  const router = useRouter();
  const catalog = useAsync(() => api.listCatalog(), [api]);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [serviceError, setServiceError] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [decision, setDecision] = useState<ProposalState>("pending");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) {
      setError(t("ai.prompt.required"));
      return;
    }
    setError(undefined);
    setServiceError(null);
    setDecision("pending");
    setDraft(null);
    setThinking(true);
    try {
      setDraft(await api.draftEventFromPrompt(prompt, locale));
    } catch (err) {
      setServiceError(errorText(err));
    } finally {
      setThinking(false);
    }
  };

  const title = (id: string) => catalog.data?.find((c) => c.id === id)?.title ?? "…";
  const fields = (d: EventDraft) => d.missingFields.map((f) => t(`field.${f}` as MessageKey)).join(", ");

  return (
    <>
      <h1>
        <PantherMark label="" size={40} mood={thinking ? "thinking" : "idle"} /> {t("nav.ai")}
      </h1>
      <p className="notice">{t("ai.demoNotice")}</p>
      <form className="ai-form" onSubmit={(e) => void submit(e)} noValidate>
        <TextField
          label={t("ai.prompt.label")}
          placeholder={t("ai.prompt.placeholder")}
          value={prompt}
          maxLength={500}
          onChange={(e) => setPrompt(e.target.value)}
          error={error}
          name="prompt"
          data-testid="ai-prompt"
        />
        <div>
          <Button type="submit" loading={thinking} loadingLabel={t("common.loading")} data-testid="ai-submit">
            {t("ai.prompt.submit")}
          </Button>
        </div>
      </form>

      <div className="ai-result">
        {thinking ? <LoadingSkeleton label={t("common.loading")} lines={4} /> : null}
        {serviceError ? (
          <div className="panel panel--danger" role="alert" data-testid="ai-error">
            <p>
              {t("ai.error")} {serviceError}
            </p>
            <Link href="/events/new">{t("ai.fallback")}</Link>
          </div>
        ) : null}
        {draft ? (
          <>
            <AIProposalCard
              testId="ai-proposal"
              avatar={<PantherMark label="" size={32} mood={decision === "approved" ? "success" : "idle"} />}
              title={t("ai.proposal.title")}
              summary={t("ai.draft.summary", {
                theme: draft.title || t("ai.draft.unknown"),
                guests: draft.guestCount ?? t("ai.draft.unknown"),
                when: draft.dateTime ? dateTime(draft.dateTime) : t("ai.draft.unknown"),
              })}
              items={draft.items.map((i, n) => ({
                id: `${i.referenceId}-${n}`,
                label: title(i.referenceId),
                detail: `× ${i.quantity}`,
              }))}
              assumptionsTitle={t("ai.proposal.assumptions")}
              assumptions={[
                ...draft.assumptions.map((a) => (a in catalogs.en ? t(a as MessageKey) : a)),
                ...(draft.missingFields.length ? [t("ai.draft.missing", { fields: fields(draft) })] : []),
              ]}
              disclaimer={t("ai.proposal.disclaimer")}
              approveLabel={t("ai.draft.reviewInPlanner")}
              rejectLabel={t("ai.proposal.reject")}
              approvedMessage={t("ai.proposal.approved")}
              rejectedMessage={t("ai.proposal.rejected")}
              state={decision}
              onApprove={() => {
                setDecision("approved");
                router.push(`/events/new?draft=${draft.id}`);
              }}
              onReject={() => setDecision("rejected")}
            />
            {decision === "rejected" ? (
              <Button variant="tertiary" onClick={() => setDraft(null)}>
                {t("common.retry")}
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
    </>
  );
}
