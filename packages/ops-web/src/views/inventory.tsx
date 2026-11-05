"use client";

import type { InventoryPosition } from "@bp/contracts";
import { Button, TextField } from "@bp/ui-web";
import { useState } from "react";
import { useCommand, useOps, useOpsQuery } from "../provider";
import { QueryState } from "../shell";

/** Partner stock counts; each save carries the version it was read at (VERSION_CONFLICT otherwise). */
export function InventoryView() {
  const { t } = useOps();
  const q = useOpsQuery((ops) => ops.listInventory());
  return (
    <section aria-labelledby="inv-title" className="ops-view">
      <h1 id="inv-title">{t("ops.inventory.title")}</h1>
      <QueryState query={q} isEmpty={(d) => d.length === 0} emptyTitle={t("ops.inventory.empty")}>
        {(rows) => (
          <ul className="ops-cards" data-testid="inventory">
            {rows.map((r) => (
              // Keyed by version so a refreshed record resets the draft count.
              <InventoryRow key={`${r.itemId}:${r.version}`} row={r} />
            ))}
          </ul>
        )}
      </QueryState>
    </section>
  );
}

function InventoryRow({ row }: { row: InventoryPosition }) {
  const { t, ops } = useOps();
  const { run, busy } = useCommand();
  const [value, setValue] = useState(String(row.onHand));
  const [error, setError] = useState<string>();
  const save = () => {
    const n = Number(value);
    if (!/^\d{1,4}$/.test(value.trim()) || !Number.isInteger(n)) return setError(t("ops.inventory.invalid"));
    void run(row.itemId, () => ops.adjustInventory(row.itemId, n, row.version), t("ops.inventory.saved"));
  };
  return (
    <li className="ops-card" data-testid={`inv-${row.itemId}`}>
      <div className="ops-card__head">
        <strong>{row.title}</strong>
        <span>
          {t("ops.inventory.onHand")}: <span data-testid="inv-onhand">{row.onHand}</span>
        </span>
      </div>
      <form
        className="ops-inline-form ops-inline-form--row"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <TextField
          label={t("ops.inventory.newCount", { title: row.title })}
          inputMode="numeric"
          value={value}
          error={error}
          onChange={(e) => {
            setValue(e.target.value);
            setError(undefined);
          }}
          data-testid="inv-input"
        />
        <Button type="submit" variant="secondary" loading={busy === row.itemId} data-testid="inv-save">
          {t("ops.inventory.save")}
        </Button>
      </form>
    </li>
  );
}
