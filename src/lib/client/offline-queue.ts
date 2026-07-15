export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

/** The subset of the browser Storage API used by the queue. */
export interface QueueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type OfflineActionState = "queued" | "failed";

export interface OfflineAction<TAction = JsonObject> {
  readonly id: string;
  readonly action: TAction;
  readonly state: OfflineActionState;
  readonly attempts: number;
  readonly queuedAt: string;
  readonly lastAttemptAt?: string;
  readonly lastError?: string;
}

interface PersistedQueue<TAction> {
  readonly version: 1;
  readonly entries: readonly OfflineAction<TAction>[];
}

export interface OfflineActionQueueOptions {
  readonly storage: QueueStorage;
  readonly storageKey?: string;
  readonly createId?: () => string;
  readonly now?: () => string;
}

export type ReplayHandler<TAction> = (
  action: TAction,
  entry: Readonly<OfflineAction<TAction>>,
) => void | Promise<void>;

export interface ReplaySummary {
  readonly succeededIds: readonly string[];
  readonly failedId?: string;
  readonly remaining: number;
}

export interface ReplayOptions {
  /** Useful for replaying only one or a small batch after reconnecting. */
  readonly maxItems?: number;
}

const DEFAULT_STORAGE_KEY = "gt:offline-task-actions:v1";

function defaultId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `offline-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function isJsonValue(value: unknown, ancestors = new Set<object>()): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (ancestors.has(value)) return false;

  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return false;

  ancestors.add(value);
  let valid: boolean;
  if (Array.isArray(value)) {
    const ownKeys = Reflect.ownKeys(value);
    const hasOnlyIndexes = ownKeys.every(
      (key) =>
        key === "length" ||
        (typeof key === "string" && /^\d+$/.test(key) && Number(key) < value.length),
    );
    valid = hasOnlyIndexes;
    for (let index = 0; valid && index < value.length; index += 1) {
      valid = index in value && isJsonValue(value[index], ancestors);
    }
  } else {
    const ownKeys = Reflect.ownKeys(value);
    const objectValue = value as Record<string, unknown>;
    valid = ownKeys.every(
      (key) => typeof key === "string" && isJsonValue(objectValue[key], ancestors),
    );
  }
  ancestors.delete(value);
  return valid;
}

function cloneJson<T>(value: T): T {
  if (!isJsonValue(value)) {
    throw new TypeError(
      "Offline actions must contain only finite numbers, strings, booleans, null, arrays, and plain objects.",
    );
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function freezeJson<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach((nested) => freezeJson(nested));
    Object.freeze(value);
  }
  return value;
}

function freezeEntries<TAction>(
  entries: readonly OfflineAction<TAction>[],
): readonly OfflineAction<TAction>[] {
  return Object.freeze(
    entries.map((entry) =>
      Object.freeze({
        ...entry,
        action: freezeJson(entry.action),
      }),
    ),
  );
}

function isStoredEntry(value: unknown): value is OfflineAction<JsonValue> {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<OfflineAction<unknown>>;
  return (
    typeof entry.id === "string" &&
    entry.id.trim().length > 0 &&
    isJsonValue(entry.action) &&
    (entry.state === "queued" || entry.state === "failed") &&
    Number.isSafeInteger(entry.attempts) &&
    (entry.attempts ?? -1) >= 0 &&
    typeof entry.queuedAt === "string" &&
    (entry.lastAttemptAt === undefined || typeof entry.lastAttemptAt === "string") &&
    (entry.lastError === undefined || typeof entry.lastError === "string")
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  try {
    const encoded = JSON.stringify(error);
    return encoded && encoded !== "{}" ? encoded : "Replay failed";
  } catch {
    return "Replay failed";
  }
}

/**
 * A small persistent FIFO queue for client-side task mutations.
 *
 * `getSnapshot` and `subscribe` intentionally follow the external-store shape used by React,
 * while keeping this module framework-independent. There is no arbitrary removal method:
 * entries are removed only by `replay` after the replay handler resolves successfully.
 */
export class OfflineActionQueue<TAction = JsonObject> {
  private readonly storage: QueueStorage;
  private readonly storageKey: string;
  private readonly createId: () => string;
  private readonly now: () => string;
  private readonly listeners = new Set<() => void>();
  private snapshot: readonly OfflineAction<TAction>[];
  private activeReplay: Promise<ReplaySummary> | null = null;

  constructor(options: OfflineActionQueueOptions) {
    this.storage = options.storage;
    this.storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
    this.createId = options.createId ?? defaultId;
    this.now = options.now ?? (() => new Date().toISOString());
    this.snapshot = freezeEntries(this.readPersisted());
  }

  getSnapshot = (): readonly OfflineAction<TAction>[] => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get size(): number {
    return this.snapshot.length;
  }

  get hasFailedActions(): boolean {
    return this.snapshot.some((entry) => entry.state === "failed");
  }

  enqueue(action: TAction): Readonly<OfflineAction<TAction>> {
    const storedAction = cloneJson(action);
    const id = this.uniqueId();
    const entry: OfflineAction<TAction> = {
      id,
      action: storedAction,
      state: "queued",
      attempts: 0,
      queuedAt: this.now(),
    };
    this.commit([...this.snapshot, entry]);
    return this.snapshot[this.snapshot.length - 1]!;
  }

  peek(): Readonly<OfflineAction<TAction>> | undefined {
    return this.snapshot[0];
  }

  /**
   * Replays actions in FIFO order. A failure remains at the head and stops the batch,
   * preventing later actions from overtaking it. Concurrent calls share one replay.
   */
  replay(
    handler: ReplayHandler<TAction>,
    options: ReplayOptions = {},
  ): Promise<ReplaySummary> {
    if (this.activeReplay) return this.activeReplay;
    const maxItems = options.maxItems ?? Number.POSITIVE_INFINITY;
    if (!(maxItems > 0)) {
      return Promise.resolve({ succeededIds: [], remaining: this.size });
    }
    this.activeReplay = this.runReplay(handler, maxItems).finally(() => {
      this.activeReplay = null;
    });
    return this.activeReplay;
  }

  private async runReplay(
    handler: ReplayHandler<TAction>,
    maxItems: number,
  ): Promise<ReplaySummary> {
    const succeededIds: string[] = [];
    while (this.snapshot.length > 0 && succeededIds.length < maxItems) {
      const head = this.snapshot[0]!;
      const attemptedAt = this.now();
      const attempting: OfflineAction<TAction> = {
        ...head,
        state: "queued",
        attempts: head.attempts + 1,
        lastAttemptAt: attemptedAt,
        lastError: undefined,
      };
      this.commit([attempting, ...this.snapshot.slice(1)]);

      try {
        await handler(attempting.action, this.snapshot[0]!);
      } catch (error) {
        const failed: OfflineAction<TAction> = {
          ...this.snapshot[0]!,
          state: "failed",
          lastError: errorMessage(error),
        };
        this.commit([failed, ...this.snapshot.slice(1)]);
        return {
          succeededIds,
          failedId: failed.id,
          remaining: this.snapshot.length,
        };
      }

      // The head is still present until the handler has resolved successfully.
      if (this.snapshot[0]?.id !== head.id) {
        throw new Error("Offline queue head changed during replay.");
      }
      this.commit(this.snapshot.slice(1));
      succeededIds.push(head.id);
    }
    return { succeededIds, remaining: this.snapshot.length };
  }

  private readPersisted(): OfflineAction<TAction>[] {
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as Partial<PersistedQueue<unknown>>;
      if (
        parsed.version !== 1 ||
        !Array.isArray(parsed.entries) ||
        !parsed.entries.every(isStoredEntry)
      ) {
        return [];
      }
      const ids = new Set(parsed.entries.map((entry) => entry.id));
      if (ids.size !== parsed.entries.length) return [];
      return parsed.entries.map((entry) => ({
        ...entry,
        action: cloneJson(entry.action) as TAction,
      }));
    } catch {
      // Leave corrupt storage untouched for diagnostics; the next successful enqueue replaces it.
      return [];
    }
  }

  private commit(entries: readonly OfflineAction<TAction>[]): void {
    const payload: PersistedQueue<TAction> = { version: 1, entries };
    const encoded = JSON.stringify(payload);

    // Persist first so a quota/storage failure cannot create an in-memory-only mutation.
    if (entries.length === 0) this.storage.removeItem(this.storageKey);
    else this.storage.setItem(this.storageKey, encoded);

    this.snapshot = freezeEntries(entries);
    this.listeners.forEach((listener) => listener());
  }

  private uniqueId(): string {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const id = this.createId();
      if (id.trim() && !this.snapshot.some((entry) => entry.id === id)) return id;
    }
    throw new Error("Could not create a unique offline action ID.");
  }
}
