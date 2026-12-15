/** Types for scripts/check-contract-inventory.mjs. */

export interface ContractInventorySummary {
  generator: string;
  sourceSha: string;
  inputsCount: number;
  outputsCount: number;
}

/** Verify the declared Website contract generator inventory offline. */
export function checkContractInventory(rootDir?: string): ContractInventorySummary;
