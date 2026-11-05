"use client";

import type { NewAddress } from "@bp/contracts";
import { Button, EmptyState, LoadingSkeleton, TextField } from "@bp/ui-web";
import { useState } from "react";
import { useApp } from "@/lib/app-state";
import { ErrorState } from "@/lib/catalog-view";
import { useAsync } from "@/lib/use-async";

const EMPTY: NewAddress = { label: "", line1: "", city: "San Diego", postalCode: "", deliveryNotes: "" };

/**
 * SCR-CW-037: saved addresses. The prototype has no map or geocoding provider (ADR-021), so an
 * address is typed and validated; use test addresses only.
 */
export default function AddressesPage() {
  const { api, t, errorText, showToast } = useApp();
  const list = useAsync(() => api.listAddresses(), [api]);
  const [form, setForm] = useState<NewAddress>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof NewAddress, string>>>({});
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const e: typeof errors = {};
    if (!form.label.trim()) e.label = t("form.required");
    if (!form.line1.trim()) e.line1 = t("form.required");
    if (!form.city.trim()) e.city = t("form.required");
    if (!/^\d{5}$/.test(form.postalCode)) e.postalCode = t("checkout.address.invalidZip");
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const a = await api.addAddress({ ...form, deliveryNotes: form.deliveryNotes || undefined });
      list.setData([...(list.data ?? []), a]);
      setForm(EMPTY);
      showToast(t("addresses.saved"));
    } catch (err) {
      showToast(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <h1>{t("addresses.title")}</h1>
      <p className="notice">{t("checkout.address.testOnly")}</p>
      {list.loading && !list.data ? (
        <LoadingSkeleton label={t("common.loading")} lines={3} />
      ) : list.error ? (
        <ErrorState message={errorText(list.error)} onRetry={list.reload} />
      ) : !list.data?.length ? (
        <EmptyState title={t("addresses.empty")} testId="addresses-empty" />
      ) : (
        <ul className="card-list" data-testid="address-list">
          {list.data.map((a) => (
            <li key={a.id} className="panel">
              <strong>{a.label}</strong>
              <p className="muted">
                {a.line1}, {a.city} {a.postalCode}
              </p>
              {a.deliveryNotes ? <p className="muted">{a.deliveryNotes}</p> : null}
            </li>
          ))}
        </ul>
      )}
      <section className="panel" aria-labelledby="addr-new">
        <h2 id="addr-new">{t("checkout.address.add")}</h2>
        <p className="notice">{t("addresses.noMap")}</p>
        <form
          className="stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          data-testid="address-form"
        >
          <TextField
            label={t("checkout.address.label")}
            value={form.label}
            maxLength={40}
            error={errors.label}
            onChange={(e) => setForm({ ...form, label: e.target.value })}
            data-testid="addr-label"
          />
          <TextField
            label={t("checkout.address.line1")}
            value={form.line1}
            maxLength={120}
            autoComplete="off"
            error={errors.line1}
            onChange={(e) => setForm({ ...form, line1: e.target.value })}
            data-testid="addr-line1"
          />
          <div className="form-row">
            <TextField
              label={t("checkout.address.city")}
              value={form.city}
              error={errors.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
            />
            <TextField
              label={t("checkout.address.postalCode")}
              value={form.postalCode}
              inputMode="numeric"
              maxLength={5}
              error={errors.postalCode}
              onChange={(e) => setForm({ ...form, postalCode: e.target.value })}
              data-testid="addr-zip"
            />
          </div>
          <TextField
            label={t("checkout.address.notes")}
            requirementLabel={t("form.optional")}
            value={form.deliveryNotes ?? ""}
            maxLength={200}
            onChange={(e) => setForm({ ...form, deliveryNotes: e.target.value })}
          />
          <Button type="submit" loading={busy} data-testid="addr-save">
            {t("checkout.address.save")}
          </Button>
        </form>
      </section>
    </div>
  );
}
