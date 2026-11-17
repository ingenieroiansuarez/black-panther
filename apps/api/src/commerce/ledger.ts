import { randomUUID } from "node:crypto";
import type { Money, Wallet, WalletEntry } from "@bp/contracts";
import type { Queryable } from "../db/database";

/*
 * Simulated money in double entry (docs/04 "Wallet", REQ-PAY-01). Nothing here moves real money:
 * `card:<user>` stands for the simulated card outside the platform.
 */

export const walletAccount = (userId: string) => `wallet:${userId}`;
export const cardAccount = (userId: string) => `card:${userId}`;
export const ORDERS_ACCOUNT = "orders";

type Kind = "CARD_PAYMENT" | WalletEntry["kind"];

interface Posting {
  account: string;
  amountMinor: number;
}

/** Writes one balanced transaction; the database refuses it at commit if its postings don't sum to zero. */
export async function post(
  c: Queryable,
  t: {
    userId: string;
    kind: Kind;
    amount: Money;
    source: WalletEntry["source"];
    reasonKey: string;
    from: string;
    to: string;
  }
): Promise<void> {
  if (t.amount.minorUnits <= 0) return;
  const id = randomUUID();
  await c.query(
    `INSERT INTO ledger_transactions (id, user_id, kind, amount_minor, currency, source_type, source_id, reason_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, t.userId, t.kind, t.amount.minorUnits, t.amount.currency, t.source.type, t.source.id, t.reasonKey]
  );
  const postings: Posting[] = [
    { account: t.from, amountMinor: -t.amount.minorUnits },
    { account: t.to, amountMinor: t.amount.minorUnits },
  ];
  for (const p of postings)
    await c.query("INSERT INTO ledger_postings (transaction_id, account, amount_minor) VALUES ($1, $2, $3)", [
      id,
      p.account,
      p.amountMinor,
    ]);
}

export async function walletBalance(c: Queryable, userId: string): Promise<number> {
  const { rows } = await c.query<{ n: string | null }>(
    "SELECT sum(amount_minor) AS n FROM ledger_postings WHERE account = $1",
    [walletAccount(userId)]
  );
  return Number(rows[0]?.n ?? 0);
}

/** The customer's wallet: its balance and the movements they are told about, newest first. */
export async function wallet(c: Queryable, userId: string): Promise<Wallet> {
  const { rows } = await c.query<{
    id: string;
    kind: WalletEntry["kind"];
    amount_minor: number;
    currency: string;
    source_type: WalletEntry["source"]["type"];
    source_id: string;
    reason_key: string;
    created_at: Date;
  }>(
    `SELECT id, kind, amount_minor, currency, source_type, source_id, reason_key, created_at
       FROM ledger_transactions WHERE user_id = $1 AND kind <> 'CARD_PAYMENT' ORDER BY position DESC`,
    [userId]
  );
  return {
    balance: { currency: "USD", minorUnits: await walletBalance(c, userId) },
    entries: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      amount: { currency: r.currency, minorUnits: r.amount_minor },
      source: { type: r.source_type, id: r.source_id },
      reasonKey: r.reason_key,
      at: r.created_at.toISOString(),
    })),
  };
}

/**
 * Refunds an order that ended unfulfilled. Money taken from the wallet goes back to it as credit;
 * money taken from the simulated card goes back to the card (same rule as the simulator).
 */
export async function refundOrder(
  c: Queryable,
  o: { id: string; userId: string; total: Money; paidByWallet: boolean },
  reasonKey: string
): Promise<void> {
  await post(c, {
    userId: o.userId,
    kind: o.paidByWallet ? "CREDIT" : "REFUND",
    amount: o.total,
    source: { type: "ORDER", id: o.id },
    reasonKey,
    from: ORDERS_ACCOUNT,
    to: o.paidByWallet ? walletAccount(o.userId) : cardAccount(o.userId),
  });
}
