/*
 * In-memory pilot store. It models the invariants the selected PostgreSQL service must keep
 * (immutable original bytes, append-only evidence, compare-and-swap pointer promotion with
 * retained history) without claiming persistence, recovery or concurrency qualification.
 * Restarting the process discards everything that was not seeded.
 */
import { createHash } from 'node:crypto';
import type { BuildSnapshot, CatalogSnapshot, ResourceEstimate } from './validation.ts';

export interface StoredSnapshot {
  readonly snapshotId: string;
  readonly revision: number;
  readonly capturedAt: string;
  readonly sha256: string;
  /** Exact bytes as received; served unchanged by the v1 read. */
  readonly bytes: Buffer;
  readonly ingestedAt: string;
}

export interface Activation {
  readonly activation_id: string;
  readonly snapshot_id: string;
  readonly snapshot_revision: number;
  readonly sha256: string;
  readonly activated_at: string;
  readonly previous_activation_id: string | null;
}

export interface StoredEstimate {
  readonly id: string;
  readonly sha256: string;
  readonly bytes: Buffer;
  readonly record: ResourceEstimate;
}

export type PutResult = { status: 'created' } | { status: 'replayed' } | { status: 'conflict' };

export type ActivateResult =
  | { status: 'activated'; activation: Activation }
  | { status: 'stale'; current: Activation | null }
  | { status: 'unknown_snapshot' }
  | { status: 'digest_mismatch'; actual: string };

export function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const revisionKey = (buildId: string, revision: number) => `${buildId}\u0000${revision}`;

export class PilotStore {
  private readonly snapshots = new Map<string, StoredSnapshot>();
  private readonly activations: Activation[] = [];
  private readonly builds = new Map<string, BuildSnapshot>();
  private readonly estimatesById = new Map<string, StoredEstimate>();
  /** Append-only per build revision: later publications only extend the tail. */
  private readonly estimatesByRevision = new Map<string, StoredEstimate[]>();
  private readonly now: () => Date;
  private sequence = 0;

  constructor(now: () => Date = () => new Date()) {
    this.now = now;
  }

  putSnapshot(snapshot: CatalogSnapshot, bytes: Buffer): PutResult {
    const sha256 = sha256Hex(bytes);
    const existing = this.snapshots.get(snapshot.id);
    if (existing)
      return existing.sha256 === sha256 ? { status: 'replayed' } : { status: 'conflict' };
    this.snapshots.set(snapshot.id, {
      snapshotId: snapshot.id,
      revision: snapshot.revision,
      capturedAt: snapshot.captured_at,
      sha256,
      bytes: Buffer.from(bytes),
      ingestedAt: this.now().toISOString(),
    });
    return { status: 'created' };
  }

  getSnapshot(snapshotId: string): StoredSnapshot | undefined {
    return this.snapshots.get(snapshotId);
  }

  getPublishedSnapshot(snapshotId: string): StoredSnapshot | undefined {
    if (!this.activations.some((item) => item.snapshot_id === snapshotId)) return undefined;
    return this.snapshots.get(snapshotId);
  }

  currentActivation(): Activation | null {
    return this.activations.at(-1) ?? null;
  }

  activationHistory(): readonly Activation[] {
    return this.activations;
  }

  /**
   * Promotes an already-ingested immutable snapshot. The caller must name the activation it
   * expects to replace (null when none exists), and the digest it reviewed. Rolling back is
   * activating an earlier retained snapshot; history is never rewritten.
   */
  activate(
    snapshotId: string,
    expectedSha256: string,
    expectedActivationId: string | null,
  ): ActivateResult {
    const current = this.currentActivation();
    if ((current?.activation_id ?? null) !== expectedActivationId)
      return { status: 'stale', current };
    const snapshot = this.snapshots.get(snapshotId);
    if (!snapshot) return { status: 'unknown_snapshot' };
    if (snapshot.sha256 !== expectedSha256) {
      return { status: 'digest_mismatch', actual: snapshot.sha256 };
    }
    this.sequence += 1;
    const activation: Activation = {
      activation_id: `activation.pilot.${this.sequence}`,
      snapshot_id: snapshot.snapshotId,
      snapshot_revision: snapshot.revision,
      sha256: snapshot.sha256,
      activated_at: this.now().toISOString(),
      previous_activation_id: current?.activation_id ?? null,
    };
    this.activations.push(activation);
    return { status: 'activated', activation };
  }

  /** Builds are seeded only; the pilot does not implement v1 build writes. */
  putBuildRevision(build: BuildSnapshot): void {
    this.builds.set(revisionKey(build.id, build.revision), build);
  }

  hasBuild(buildId: string): boolean {
    for (const build of this.builds.values()) if (build.id === buildId) return true;
    return false;
  }

  hasBuildRevision(buildId: string, revision: number): boolean {
    return this.builds.has(revisionKey(buildId, revision));
  }

  selectionIds(buildId: string, revision: number): ReadonlySet<string> {
    const build = this.builds.get(revisionKey(buildId, revision));
    return new Set(build?.selections.map((selection) => selection.id) ?? []);
  }

  putEstimate(record: ResourceEstimate, bytes: Buffer): PutResult {
    const sha256 = sha256Hex(bytes);
    const existing = this.estimatesById.get(record.id);
    if (existing)
      return existing.sha256 === sha256 ? { status: 'replayed' } : { status: 'conflict' };
    const stored: StoredEstimate = { id: record.id, sha256, bytes: Buffer.from(bytes), record };
    this.estimatesById.set(record.id, stored);
    const key = revisionKey(record.build_id, record.build_revision);
    const list = this.estimatesByRevision.get(key) ?? [];
    list.push(stored);
    this.estimatesByRevision.set(key, list);
    return { status: 'created' };
  }

  estimatesFor(buildId: string, revision: number): readonly StoredEstimate[] {
    return this.estimatesByRevision.get(revisionKey(buildId, revision)) ?? [];
  }
}
