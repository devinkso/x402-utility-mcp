/** One payment option from an x402 challenge; only the amount matters here. */
export interface PaymentOption {
  amount: string;
}

/** USDC has 6 decimals, so 1 USD = 1,000,000 atomic units. */
export const usdToAtomic = (usd: number): bigint => BigInt(Math.round(usd * 1_000_000));
export const atomicToUsd = (atomic: bigint): number => Number(atomic) / 1_000_000;

/**
 * Session spending cap. The policy drops any payment option that would push total
 * spend past the cap or over the per-call limit, so the x402 client refuses to sign it.
 * Spend is counted only when the server returns a settlement receipt.
 */
export class Budget {
  private spent = 0n;
  private pending = 0n;

  constructor(
    private readonly cap: bigint,
    private readonly perCall: bigint,
  ) {}

  policy = <T extends PaymentOption>(_version: number, reqs: T[]): T[] => {
    const ok = reqs.filter((r) => {
      const amt = BigInt(r.amount);
      return amt <= this.perCall && this.spent + amt <= this.cap;
    });
    this.pending = ok.reduce((max, r) => (BigInt(r.amount) > max ? BigInt(r.amount) : max), 0n);
    return ok;
  };

  /** Call after each request; settled = the server returned a payment receipt. */
  commit(settled: boolean): void {
    if (settled) this.spent += this.pending;
    this.pending = 0n;
  }

  get spentAtomic(): bigint {
    return this.spent;
  }
  get remainingAtomic(): bigint {
    return this.cap - this.spent;
  }
  get capAtomic(): bigint {
    return this.cap;
  }
}
