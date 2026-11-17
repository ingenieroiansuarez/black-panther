"use client";

import { ESTIMATOR_REFS, type EventQuote } from "@bp/api-client";
import type { EventDraft } from "@bp/contracts";
import { estimateEventNeeds } from "@bp/domain";
import { catalogs, type MessageKey } from "@bp/i18n";
import { Button, LoadingSkeleton, StatusBadge, TextField } from "@bp/ui-web";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useApp } from "@/lib/app-state";
import { ErrorState } from "@/lib/catalog-view";
import { isoToLocalInput, localInputToIso } from "@/lib/time";
import { useAsync } from "@/lib/use-async";

type Step = 1 | 2 | 3;

export default function EventWizardPage() {
  return (
    <Suspense>
      <EventWizard />
    </Suspense>
  );
}

function EventWizard() {
  const params = useSearchParams();
  const router = useRouter();
  const { api, t, money, locale, errorText, setCart, showToast, live } = useApp();
  const draftId = params.get("draft");
  const packageId = params.get("package") ?? undefined;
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
      setWhen(isoToLocalInput(initial.data.dateTime));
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
  const fieldNames = (fs: EventDraft["missingFields"]) =>
    fs.map((f) => t(`field.${f}` as MessageKey)).join(", ");

  const save = async (d: EventDraft) => {
    const saved = await api.saveEventDraft(d);
    setDraft(saved);
    return saved;
  };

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

  const submitBasics = () =>
    run(async () => {
      const errs: Record<string, string> = {};
      const iso = localInputToIso(when);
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

  const recalc = () => {
    const est = estimateEventNeeds(draft.guestCount ?? 1, draft.durationHours, ESTIMATOR_REFS, { dj });
    setDraft({
      ...draft,
      items: est.items,
      assumptions: [...new Set([...draft.assumptions, ...est.assumptions])],
    });
  };

  const setQty = (idx: number, q: number) =>
    setDraft({
      ...draft,
      items:
        q < 1
          ? draft.items.filter((_, i) => i !== idx)
          : draft.items.map((it, i) => (i === idx ? { ...it, quantity: Math.min(q, 99) } : it)),
    });

  const submitResources = () =>
    run(async () => {
      const saved = await save(draft);
      setQuote(await api.quoteEventDraft(saved.id));
      setStep(3);
    });

  const addToCart = () =>
    run(async () => {
      setCart(await api.addEventDraftToCart(draft.id));
      showToast(t("wizard.added"));
      router.push("/cart");
    });

  const steps: Array<[Step, MessageKey]> = [
    [1, "wizard.step.basics"],
    [2, "wizard.step.resources"],
    [3, "wizard.step.quote"],
  ];

  return (
    <div className="wizard" data-testid="event-wizard">
      <h1>{t("wizard.title")}</h1>
      {draft.source === "AI" ? (
        <p className="notice" data-testid="from-ai">
          {t("wizard.fromAI")}
        </p>
      ) : null}
      <ol className="stepper" aria-label={t("wizard.step", { current: step, total: 3 })}>
        {steps.map(([n, key]) => (
          <li
            key={n}
            className={n === step ? "is-current" : n < step ? "is-done" : ""}
            aria-current={n === step ? "step" : undefined}
          >
            <span className="stepper__n" aria-hidden="true">
              {n}
            </span>{" "}
            {t(key)}
          </li>
        ))}
      </ol>

      {step === 1 ? (
        <form
          className="wizard__form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submitBasics();
          }}
        >
          <TextField
            label={t("wizard.field.title")}
            value={draft.title}
            error={errors.title}
            maxLength={80}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            data-testid="wz-title"
          />
          <TextField
            type="datetime-local"
            label={t("wizard.field.dateTime")}
            value={when}
            error={errors.dateTime}
            onChange={(e) => setWhen(e.target.value)}
            data-testid="wz-date"
          />
          <TextField
            type="number"
            inputMode="numeric"
            min={1}
            max={500}
            label={t("wizard.field.guestCount")}
            value={draft.guestCount ?? ""}
            error={errors.guestCount}
            onChange={(e) =>
              setDraft({
                ...draft,
                guestCount: e.target.value ? Math.floor(Number(e.target.value)) : undefined,
              })
            }
            data-testid="wz-guests"
          />
          <TextField
            label={t("wizard.field.venue")}
            value={draft.venue ?? ""}
            error={errors.venue}
            maxLength={120}
            onChange={(e) => setDraft({ ...draft, venue: e.target.value })}
            data-testid="wz-venue"
          />
          <TextField
            type="number"
            min={1}
            max={12}
            label={t("wizard.field.duration")}
            value={draft.durationHours}
            onChange={(e) =>
              setDraft({
                ...draft,
                durationHours: Math.min(12, Math.max(1, Math.floor(Number(e.target.value) || 1))),
              })
            }
          />
          <label className="choice">
            <input type="checkbox" checked={dj} onChange={(e) => setDj(e.target.checked)} />
            <span>{t("wizard.field.dj")}</span>
          </label>
          <div className="wizard__nav">
            <Button type="submit" loading={busy} loadingLabel={t("common.loading")} data-testid="wz-next">
              {t("wizard.next")}
            </Button>
          </div>
        </form>
      ) : null}

      {step === 2 ? (
        <section className="wizard__form" aria-labelledby="res-title">
          <h2 id="res-title">{t("wizard.step.resources")}</h2>
          {draft.items.length === 0 ? <p>{t("wizard.noItems")}</p> : null}
          <ul className="resource-list" data-testid="wz-items">
            {draft.items.map((it, i) => (
              <li key={`${it.referenceId}-${i}`}>
                <span className="resource-list__title">
                  {title(it.referenceId)} <span className="notice">· {t(`catalog.kind.${it.kind}`)}</span>
                  {shortOf(it.referenceId, it.quantity) !== null ? (
                    <span className="form-error" data-testid="wz-stock-short">
                      {" "}
                      {t("wizard.stockShort", { count: shortOf(it.referenceId, it.quantity)! })}
                    </span>
                  ) : null}
                </span>
                <span className="qty">
                  <Button
                    variant="secondary"
                    aria-label={t("cart.decrease", { title: title(it.referenceId) })}
                    onClick={() => setQty(i, it.quantity - 1)}
                  >
                    −
                  </Button>
                  <output aria-live="polite">{it.quantity}</output>
                  <Button
                    variant="secondary"
                    aria-label={t("cart.increase", { title: title(it.referenceId) })}
                    onClick={() => setQty(i, it.quantity + 1)}
                  >
                    +
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          {blocked ? (
            <p role="alert" className="form-error" data-testid="wz-stock-blocked">
              {t("wizard.stockBlocked")}
            </p>
          ) : null}
          {draft.assumptions.length ? (
            <>
              <h3 className="bp-proposal__subtitle">{t("ai.proposal.assumptions")}</h3>
              <ul>
                {draft.assumptions.map((a) => (
                  <li key={a}>{a in catalogs.en ? t(a as MessageKey) : a}</li>
                ))}
              </ul>
            </>
          ) : null}
          <div className="wizard__nav">
            <Button variant="secondary" onClick={() => setStep(1)}>
              {t("wizard.back")}
            </Button>
            <Button variant="tertiary" onClick={recalc} data-testid="wz-recalc">
              {t("wizard.recalculate")}
            </Button>
            <Button
              loading={busy}
              loadingLabel={t("common.loading")}
              onClick={() => void submitResources()}
              disabled={draft.items.length === 0 || blocked}
              data-testid="wz-next"
            >
              {t("wizard.next")}
            </Button>
          </div>
        </section>
      ) : null}

      {step === 3 && quote ? (
        <section className="wizard__form" aria-labelledby="quote-title" data-testid="wz-quote">
          <h2 id="quote-title">{t("wizard.step.quote")}</h2>
          <table className="quote-table">
            <tbody>
              {quote.lines.map((l) => (
                <tr key={l.referenceId}>
                  <td>
                    {l.quantity} × {l.title}
                  </td>
                  <td className="num">{money(l.total.minorUnits)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{t("checkout.summary.total")}</th>
                <td className="num" data-testid="wz-total">
                  {money(quote.total.minorUnits)}
                </td>
              </tr>
            </tfoot>
          </table>
          <p className="notice">{t("wizard.quoteNote")}</p>
          {quote.overLimit.length ? (
            <StatusBadge
              tone="warning"
              label={t("wizard.overLimit", { items: quote.overLimit.map(title).join(", ") })}
            />
          ) : null}
          {quote.missingFields.length ? (
            <StatusBadge
              tone="warning"
              label={t("wizard.missing", { fields: fieldNames(quote.missingFields) })}
            />
          ) : null}
          <div className="wizard__nav">
            <Button variant="secondary" onClick={() => setStep(2)}>
              {t("wizard.back")}
            </Button>
            <Button
              loading={busy}
              loadingLabel={t("common.loading")}
              disabled={!quote.confirmable}
              onClick={() => void addToCart()}
              data-testid="wz-add"
            >
              {t("wizard.addToCart")}
            </Button>
          </div>
        </section>
      ) : null}

      {formError ? (
        <p role="alert" className="form-error">
          {formError}
        </p>
      ) : null}
    </div>
  );
}
