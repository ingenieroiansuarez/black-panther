import { ESTIMATOR_REFS, type EventQuote } from "@bp/api-client";
import type { EventDraft } from "@bp/contracts";
import { estimateEventNeeds, isoToLocalInput, localInputToIso } from "@bp/domain";
import { catalogs, type MessageKey } from "@bp/i18n";
import { AIProposalCard, Button, LoadingSkeleton, ProductCard, StatusBadge, TextField } from "@bp/ui-mobile";
import { useEffect, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { MyEvents } from "./workspace";
import { useApp, useAsync } from "../state";
import {
  ErrorState,
  H1,
  H2,
  Notice,
  P,
  Panel,
  Row,
  Screen,
  Strong,
  s,
  usePriceLabel,
  useProviders,
} from "../ui";

export function EventsScreen() {
  const { api, t, errorText, navigate } = useApp();
  const priceLabel = usePriceLabel();
  const providerName = useProviders();
  const { data, error, loading, reload } = useAsync(() => api.listCatalog(["PACKAGE"]), [api]);
  return (
    <Screen testID="events">
      <H1>{t("events.title")}</H1>
      <P>{t("events.body")}</P>
      <MyEvents />
      <Row>
        <Button
          variant="secondary"
          label={t("events.startScratch")}
          onPress={() => navigate({ name: "wizard" })}
          testID="event-scratch"
        />
        <Button variant="tertiary" label={t("events.orAskAI")} onPress={() => navigate({ name: "ai" })} />
      </Row>
      {loading && !data ? (
        <LoadingSkeleton label={t("common.loading")} lines={4} />
      ) : error ? (
        <ErrorState message={errorText(error)} onRetry={reload} />
      ) : (
        (data ?? []).map((p) => (
          <ProductCard
            key={p.id}
            title={p.title}
            priceLabel={priceLabel(p)}
            providerLabel={t("catalog.provider", { provider: providerName(p.providerId) })}
            kindLabel={t("catalog.kind.PACKAGE")}
            actionLabel={t("catalog.customize")}
            actionAccessibilityLabel={`${t("catalog.customize")}: ${p.title}`}
            onAction={() => navigate({ name: "wizard", packageId: p.id })}
          />
        ))
      )}
    </Screen>
  );
}

type Step = 1 | 2 | 3;

/** Event planner (FLOW-002), same three steps and validation as customer-web. */
export function WizardScreen({ packageId, draftId }: { packageId?: string; draftId?: string }) {
  const { api, t, money, locale, errorText, setCart, showToast, reset, live } = useApp();
  const initial = useAsync(
    () => (draftId ? api.getEventDraft(draftId) : api.newEventDraft({ packageId, locale })),
    [api, draftId, packageId]
  );
  // Refetched on shared-world changes, so a restock unblocks Next without a reload.
  const catalog = useAsync(() => api.listCatalog(), [api, live]);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [step, setStep] = useState<Step>(1);
  const [when, setWhen] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dj, setDj] = useState(false);
  const [quote, setQuote] = useState<EventQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (initial.data && !draft) {
      setDraft(initial.data);
      setWhen(isoToLocalInput(initial.data.dateTime).replace("T", " "));
      setDj(initial.data.items.some((i) => i.referenceId === ESTIMATOR_REFS.dj));
    }
  }, [initial.data, draft]);

  if (initial.error) return <ErrorState message={errorText(initial.error)} onRetry={initial.reload} />;
  if (!draft) return <LoadingSkeleton label={t("common.loading")} lines={6} />;

  const title = (id: string) => catalog.data?.find((c) => c.id === id)?.title ?? "…";
  /** Units left when fewer than the draft asks for, else null. The estimator doesn't look at stock. */
  const shortOf = (id: string, quantity: number) => {
    const left = catalog.data?.find((c) => c.id === id)?.available;
    return left != null && left < quantity ? left : null;
  };
  const blocked = draft.items.some((it) => shortOf(it.referenceId, it.quantity) !== null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setFormError(null);
    try {
      await fn();
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const save = async (d: EventDraft) => {
    const saved = await api.saveEventDraft(d);
    setDraft(saved);
    return saved;
  };

  const submitBasics = () =>
    run(async () => {
      const errs: Record<string, string> = {};
      const iso = localInputToIso(when.trim().replace(" ", "T"));
      if (!draft.title.trim()) errs.title = t("form.required");
      if (!iso) errs.dateTime = t("form.required");
      // The world's clock, not the device's: the draft picks its date from it, and the engine checks against it.
      else if (Date.parse(iso) <= Date.parse((await api.sim.clock()).now))
        errs.dateTime = t("wizard.mustBeFuture");
      if (!draft.guestCount || draft.guestCount < 1 || draft.guestCount > 500)
        errs.guestCount = t("wizard.guestRange");
      if (!draft.venue?.trim()) errs.venue = t("form.required");
      setErrors(errs);
      if (Object.keys(errs).length) return;
      let next: EventDraft = { ...draft, dateTime: iso! };
      if (next.items.length === 0) {
        const est = estimateEventNeeds(next.guestCount!, next.durationHours, ESTIMATOR_REFS, { dj });
        next = {
          ...next,
          items: est.items,
          assumptions: [...new Set([...next.assumptions, ...est.assumptions])],
        };
      }
      await save(next);
      setStep(2);
    });

  const setQty = (idx: number, q: number) =>
    setDraft({
      ...draft,
      items:
        q < 1
          ? draft.items.filter((_, i) => i !== idx)
          : draft.items.map((it, i) => (i === idx ? { ...it, quantity: Math.min(q, 99) } : it)),
    });

  const recalc = () => {
    const est = estimateEventNeeds(draft.guestCount ?? 1, draft.durationHours, ESTIMATOR_REFS, { dj });
    setDraft({
      ...draft,
      items: est.items,
      assumptions: [...new Set([...draft.assumptions, ...est.assumptions])],
    });
  };

  const numberOrUndefined = (v: string) => (v.trim() ? Math.floor(Number(v)) : undefined);

  return (
    <Screen testID="event-wizard">
      <H1>{t("wizard.title")}</H1>
      {draft.source === "AI" ? (
        <Panel testID="from-ai">
          <P>{t("wizard.fromAI")}</P>
        </Panel>
      ) : null}
      <Notice>{t("wizard.step", { current: step, total: 3 })}</Notice>

      {step === 1 ? (
        <View style={{ gap: 12 }}>
          <TextField
            label={t("wizard.field.title")}
            value={draft.title}
            error={errors.title}
            maxLength={80}
            onChangeText={(v) => setDraft({ ...draft, title: v })}
            testID="wz-title"
          />
          <TextField
            label={t("wizard.field.dateTime")}
            hint={t("mobile.dateFormat")}
            placeholder="2027-01-15 20:00"
            value={when}
            error={errors.dateTime}
            autoCapitalize="none"
            onChangeText={setWhen}
            testID="wz-date"
          />
          <TextField
            label={t("wizard.field.guestCount")}
            keyboardType="number-pad"
            value={draft.guestCount === undefined ? "" : String(draft.guestCount)}
            error={errors.guestCount}
            onChangeText={(v) => setDraft({ ...draft, guestCount: numberOrUndefined(v) })}
            testID="wz-guests"
          />
          <TextField
            label={t("wizard.field.venue")}
            value={draft.venue ?? ""}
            error={errors.venue}
            maxLength={120}
            onChangeText={(v) => setDraft({ ...draft, venue: v })}
            testID="wz-venue"
          />
          <TextField
            label={t("wizard.field.duration")}
            keyboardType="number-pad"
            value={String(draft.durationHours)}
            onChangeText={(v) =>
              setDraft({ ...draft, durationHours: Math.min(12, Math.max(1, Math.floor(Number(v) || 1))) })
            }
          />
          <Row>
            <Switch value={dj} onValueChange={setDj} accessibilityLabel={t("wizard.field.dj")} />
            <Text style={s.p}>{t("wizard.field.dj")}</Text>
          </Row>
          <Button
            label={t("wizard.next")}
            loading={busy}
            loadingLabel={t("common.loading")}
            onPress={() => void submitBasics()}
            testID="wz-next"
          />
        </View>
      ) : null}

      {step === 2 ? (
        <View style={{ gap: 12 }} testID="wz-items">
          <H2>{t("wizard.step.resources")}</H2>
          {draft.items.length === 0 ? <P>{t("wizard.noItems")}</P> : null}
          {draft.items.map((it, i) => (
            <View key={`${it.referenceId}-${i}`} style={{ gap: 4 }}>
              <Text style={s.p}>
                {title(it.referenceId)} · {t(`catalog.kind.${it.kind}`)}
              </Text>
              {shortOf(it.referenceId, it.quantity) !== null ? (
                <Notice>{t("wizard.stockShort", { count: shortOf(it.referenceId, it.quantity)! })}</Notice>
              ) : null}
              <Row>
                <Button
                  variant="secondary"
                  label="−"
                  accessibilityLabel={t("cart.decrease", { title: title(it.referenceId) })}
                  onPress={() => setQty(i, it.quantity - 1)}
                />
                <Text style={s.p} accessibilityLiveRegion="polite">
                  {it.quantity}
                </Text>
                <Button
                  variant="secondary"
                  label="+"
                  accessibilityLabel={t("cart.increase", { title: title(it.referenceId) })}
                  onPress={() => setQty(i, it.quantity + 1)}
                />
              </Row>
            </View>
          ))}
          {blocked ? <Notice>{t("wizard.stockBlocked")}</Notice> : null}
          {draft.assumptions.length ? (
            <>
              <Text style={s.cardTitle}>{t("ai.proposal.assumptions")}</Text>
              {draft.assumptions.map((a) => (
                <Notice key={a}>• {a in catalogs.en ? t(a as MessageKey) : a}</Notice>
              ))}
            </>
          ) : null}
          <Row>
            <Button variant="secondary" label={t("wizard.back")} onPress={() => setStep(1)} />
            <Button variant="tertiary" label={t("wizard.recalculate")} onPress={recalc} />
          </Row>
          <Button
            label={t("wizard.next")}
            loading={busy}
            loadingLabel={t("common.loading")}
            disabled={draft.items.length === 0 || blocked}
            onPress={() =>
              void run(async () => {
                const saved = await save(draft);
                setQuote(await api.quoteEventDraft(saved.id));
                setStep(3);
              })
            }
            testID="wz-next"
          />
        </View>
      ) : null}

      {step === 3 && quote ? (
        <View style={{ gap: 12 }} testID="wz-quote">
          <H2>{t("wizard.step.quote")}</H2>
          {quote.lines.map((l) => (
            <Row key={l.referenceId}>
              <View style={{ flex: 1 }}>
                <P>
                  {l.quantity} × {l.title}
                </P>
              </View>
              <P>{money(l.total.minorUnits)}</P>
            </Row>
          ))}
          <Row>
            <P>{t("checkout.summary.total")}:</P>
            <Strong testID="wz-total">{money(quote.total.minorUnits)}</Strong>
          </Row>
          <Notice>{t("wizard.quoteNote")}</Notice>
          {quote.overLimit.length ? (
            <StatusBadge
              tone="warning"
              label={t("wizard.overLimit", { items: quote.overLimit.map(title).join(", ") })}
            />
          ) : null}
          {quote.missingFields.length ? (
            <StatusBadge
              tone="warning"
              label={t("wizard.missing", {
                fields: quote.missingFields.map((f) => t(`field.${f}` as MessageKey)).join(", "),
              })}
            />
          ) : null}
          <Row>
            <Button variant="secondary" label={t("wizard.back")} onPress={() => setStep(2)} />
          </Row>
          <Button
            label={t("wizard.addToCart")}
            loading={busy}
            loadingLabel={t("common.loading")}
            disabled={!quote.confirmable}
            onPress={() =>
              void run(async () => {
                setCart(await api.addEventDraftToCart(draft.id));
                showToast(t("wizard.added"));
                reset({ name: "cart" });
              })
            }
            testID="wz-add"
          />
        </View>
      ) : null}

      {formError ? (
        <Panel tone="danger" alert>
          <P>{formError}</P>
        </Panel>
      ) : null}
    </Screen>
  );
}

/** Panther AI (FLOW-003): deterministic draft only; approval opens the planner, nothing is booked. */
export function AIScreen() {
  const { api, t, locale, dateTime, errorText, navigate } = useApp();
  const catalog = useAsync(() => api.listCatalog(), [api]);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string>();
  const [serviceError, setServiceError] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [decision, setDecision] = useState<"pending" | "approved" | "rejected">("pending");

  const submit = async () => {
    if (!prompt.trim()) return setError(t("ai.prompt.required"));
    setError(undefined);
    setServiceError(null);
    setDecision("pending");
    setDraft(null);
    setThinking(true);
    try {
      setDraft(await api.draftEventFromPrompt(prompt, locale));
    } catch (e) {
      setServiceError(errorText(e));
    } finally {
      setThinking(false);
    }
  };
  const title = (id: string) => catalog.data?.find((c) => c.id === id)?.title ?? "…";
  const fields = (d: EventDraft) => d.missingFields.map((f) => t(`field.${f}` as MessageKey)).join(", ");

  return (
    <Screen testID="ai">
      <H1>{t("nav.ai")}</H1>
      <Notice>{t("ai.demoNotice")}</Notice>
      <TextField
        label={t("ai.prompt.label")}
        placeholder={t("ai.prompt.placeholder")}
        value={prompt}
        maxLength={500}
        multiline
        onChangeText={setPrompt}
        error={error}
        testID="ai-prompt"
      />
      <Button
        label={t("ai.prompt.submit")}
        loading={thinking}
        loadingLabel={t("common.loading")}
        onPress={() => void submit()}
        testID="ai-submit"
      />
      {serviceError ? (
        <Panel tone="danger" alert testID="ai-error">
          <P>
            {t("ai.error")} {serviceError}
          </P>
          <Pressable accessibilityRole="link" onPress={() => navigate({ name: "wizard" })}>
            <Text style={s.link}>{t("ai.fallback")}</Text>
          </Pressable>
        </Panel>
      ) : null}
      {draft ? (
        <View testID="ai-proposal">
          <AIProposalCard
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
              navigate({ name: "wizard", draftId: draft.id });
            }}
            onReject={() => setDecision("rejected")}
          />
        </View>
      ) : null}
    </Screen>
  );
}
