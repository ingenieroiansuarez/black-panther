import type { PaymentMethod } from "@bp/contracts";

/**
 * Card payments go through an adapter (ADR-026 §5). The prototype has only the simulated one: no
 * card data is accepted anywhere, and a real provider is its own gate after M6.
 */
export interface PaymentAdapter {
  /** Authorizes and captures `amountMinor`. Returns false for a decline. */
  charge(input: {
    method: Exclude<PaymentMethod, "SIM_WALLET">;
    amountMinor: number;
    reference: string;
  }): Promise<boolean>;
}

export const PAYMENT_ADAPTER = Symbol("PaymentAdapter");

/** SIM_CARD_OK is approved and SIM_CARD_DECLINE is declined, every time. */
export class SimulatedPaymentAdapter implements PaymentAdapter {
  async charge(input: { method: Exclude<PaymentMethod, "SIM_WALLET"> }): Promise<boolean> {
    return input.method === "SIM_CARD_OK";
  }
}
