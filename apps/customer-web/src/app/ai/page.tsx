"use client";

import {
  AIProposalCard,
  Button,
  LoadingSkeleton,
  PantherMark,
  TextField,
  type ProposalState,
} from "@bp/ui-web";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useApp } from "@/lib/app-state";
import { demoProposal, findItem } from "@/lib/fixtures";

type Phase = "idle" | "thinking" | "proposed";

/**
 * Panther AI shell (SCR-CW-014 preview). No model is called in M1: the proposal is a
 * deterministic fixture. Approval adds draft lines to the cart; nothing is booked.
 */
export default function AIPage() {
  const { t, dispatch } = useApp();
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [phase, setPhase] = useState<Phase>("idle");
  const [decision, setDecision] = useState<ProposalState>("pending");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) {
      setError(t("ai.prompt.required"));
      return;
    }
    setError(undefined);
    setDecision("pending");
    setPhase("thinking");
    timer.current = setTimeout(() => setPhase("proposed"), 600);
  };

  const items = demoProposal.lines.flatMap((l) => {
    const item = findItem(l.id);
    return item ? [{ id: l.id, label: item.title, detail: l.detail, item, quantity: l.quantity }] : [];
  });

  const approve = () => {
    for (const i of items) dispatch({ type: "add", item: i.item, quantity: i.quantity });
    // The proposal card announces the outcome through its live region.
    setDecision("approved");
  };

  return (
    <>
      <h1>
        <PantherMark label="" size={40} mood={phase === "thinking" ? "thinking" : "idle"} /> {t("nav.ai")}
      </h1>
      <p className="notice">{t("ai.demoNotice")}</p>
      <form className="ai-form" onSubmit={submit} noValidate>
        <TextField
          label={t("ai.prompt.label")}
          placeholder={t("ai.prompt.placeholder")}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          error={error}
          name="prompt"
          data-testid="ai-prompt"
        />
        <div>
          <Button
            type="submit"
            loading={phase === "thinking"}
            loadingLabel={t("common.loading")}
            data-testid="ai-submit"
          >
            {t("ai.prompt.submit")}
          </Button>
        </div>
      </form>

      <div className="ai-result">
        {phase === "thinking" ? <LoadingSkeleton label={t("common.loading")} lines={4} /> : null}
        {phase === "proposed" ? (
          <>
            <AIProposalCard
              testId="ai-proposal"
              avatar={<PantherMark label="" size={32} mood={decision === "approved" ? "success" : "idle"} />}
              title={t("ai.proposal.title")}
              summary={demoProposal.summary}
              items={items.map(({ id, label, detail }) => ({ id, label, detail }))}
              assumptionsTitle={t("ai.proposal.assumptions")}
              assumptions={demoProposal.assumptions}
              disclaimer={t("ai.proposal.disclaimer")}
              approveLabel={t("ai.proposal.approve")}
              rejectLabel={t("ai.proposal.reject")}
              approvedMessage={t("ai.proposal.approved")}
              rejectedMessage={t("ai.proposal.rejected")}
              state={decision}
              onApprove={approve}
              onReject={() => setDecision("rejected")}
            />
            {decision === "approved" ? <Link href="/cart">{t("nav.cart")}</Link> : null}
          </>
        ) : null}
      </div>
    </>
  );
}
