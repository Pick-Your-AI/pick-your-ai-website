/** Types for scripts/check-generated-freshness.mjs. */

export type FreshnessCategory = 'inventory' | 'upstream-vendor' | 'local-generation';

export interface FreshnessFinding {
  category: FreshnessCategory;
  kind: string;
  path: string;
  message: string;
  repair: string;
  diff?: string;
}

export interface FreshnessSummary {
  generator?: string;
  regenerateCommand?: string;
  sourceSha?: string | null;
  runs: number;
  outputs: string[];
  gitChecked?: boolean;
}

export interface FreshnessResult {
  ok: boolean;
  findings: FreshnessFinding[];
  summary: FreshnessSummary;
}

export declare const INVENTORY_PATH: string;

/** Regenerate declared outputs in an isolated root and compare them with the committed ones. */
export function checkGeneratedFreshness(options?: {
  rootDir?: string;
  runs?: number;
  nodeBinary?: string;
}): FreshnessResult;

/** Bounded line diff, or sizes and hashes for binary content. */
export function describeDifference(committed: Buffer, regenerated: Buffer): string;

/** Plain-text report, or a Markdown CI step summary. */
export function formatReport(result: FreshnessResult, options?: { markdown?: boolean }): string;
