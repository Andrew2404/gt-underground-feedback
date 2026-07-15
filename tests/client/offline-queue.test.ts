import assert from "node:assert/strict";
import test from "node:test";

import {
  OfflineActionQueue,
  type QueueStorage,
} from "../../src/lib/client/offline-queue";

interface TaskAction {
  type: "task.status" | "task.note";
  taskId: string;
  payload: { status?: string; note?: string };
}

class MemoryStorage implements QueueStorage {
  readonly values = new Map<string, string>();
  failWrites = false;

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error("storage full");
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    if (this.failWrites) throw new Error("storage unavailable");
    this.values.delete(key);
  }
}

function deterministicQueue(storage: QueueStorage) {
  let id = 0;
  let second = 0;
  return new OfflineActionQueue<TaskAction>({
    storage,
    storageKey: "test-queue",
    createId: () => `action-${++id}`,
    now: () => `2026-07-15T10:00:${String(second++).padStart(2, "0")}Z`,
  });
}

function action(taskId: string): TaskAction {
  return { type: "task.status", taskId, payload: { status: "done" } };
}

test("enqueue persists immutable JSON actions in FIFO order", () => {
  const storage = new MemoryStorage();
  const queue = deterministicQueue(storage);
  const source = action("task-1");

  queue.enqueue(source);
  source.payload.status = "mutated-after-enqueue";
  queue.enqueue(action("task-2"));

  assert.deepEqual(
    queue.getSnapshot().map((entry) => entry.action.taskId),
    ["task-1", "task-2"],
  );
  assert.equal(queue.getSnapshot()[0]?.action.payload.status, "done");
  assert.equal(Object.isFrozen(queue.getSnapshot()), true);
  assert.equal(Object.isFrozen(queue.getSnapshot()[0]?.action.payload), true);

  const restored = new OfflineActionQueue<TaskAction>({
    storage,
    storageKey: "test-queue",
  });
  assert.deepEqual(
    restored.getSnapshot().map(({ id, state, attempts }) => ({ id, state, attempts })),
    [
      { id: "action-1", state: "queued", attempts: 0 },
      { id: "action-2", state: "queued", attempts: 0 },
    ],
  );
});

test("subscribers receive stable snapshots only after persisted changes", () => {
  const storage = new MemoryStorage();
  const queue = deterministicQueue(storage);
  const snapshots: Array<readonly unknown[]> = [];
  const unsubscribe = queue.subscribe(() => snapshots.push(queue.getSnapshot()));

  const initial = queue.getSnapshot();
  queue.enqueue(action("task-1"));
  assert.equal(queue.getSnapshot() === initial, false);
  assert.equal(queue.getSnapshot() === queue.getSnapshot(), true);
  assert.equal(snapshots.length, 1);

  unsubscribe();
  queue.enqueue(action("task-2"));
  assert.equal(snapshots.length, 1);
});

test("replay removes an action only after its handler resolves", async () => {
  const storage = new MemoryStorage();
  const queue = deterministicQueue(storage);
  const entry = queue.enqueue(action("task-1"));
  let resolveReplay!: () => void;
  const held = new Promise<void>((resolve) => {
    resolveReplay = resolve;
  });

  const replaying = queue.replay(async () => held, { maxItems: 1 });
  await Promise.resolve();
  assert.equal(queue.peek()?.id, entry.id);
  assert.equal(queue.peek()?.attempts, 1);

  resolveReplay();
  const summary = await replaying;
  assert.deepEqual(summary.succeededIds, [entry.id]);
  assert.equal(queue.size, 0);
  assert.equal(storage.getItem("test-queue"), null);
});

test("a failed head stays persisted and blocks later FIFO actions", async () => {
  const storage = new MemoryStorage();
  const queue = deterministicQueue(storage);
  queue.enqueue(action("task-1"));
  queue.enqueue(action("task-2"));
  queue.enqueue(action("task-3"));
  const replayed: string[] = [];

  const summary = await queue.replay(async (next) => {
    replayed.push(next.taskId);
    if (next.taskId === "task-2") throw new Error("network unavailable");
  });

  assert.deepEqual(replayed, ["task-1", "task-2"]);
  assert.deepEqual(summary.succeededIds, ["action-1"]);
  assert.equal(summary.failedId, "action-2");
  assert.deepEqual(
    queue.getSnapshot().map(({ id, state, attempts, lastError }) => ({
      id,
      state,
      attempts,
      lastError,
    })),
    [
      {
        id: "action-2",
        state: "failed",
        attempts: 1,
        lastError: "network unavailable",
      },
      { id: "action-3", state: "queued", attempts: 0, lastError: undefined },
    ],
  );

  const restored = new OfflineActionQueue<TaskAction>({
    storage,
    storageKey: "test-queue",
  });
  assert.equal(restored.peek()?.state, "failed");
  assert.equal(restored.hasFailedActions, true);
});

test("the next replay retries the failed head before later actions", async () => {
  const storage = new MemoryStorage();
  const queue = deterministicQueue(storage);
  queue.enqueue(action("task-1"));
  queue.enqueue(action("task-2"));
  await queue.replay(async () => {
    throw new Error("offline");
  });

  const order: string[] = [];
  const summary = await queue.replay(async (next) => {
    order.push(next.taskId);
  });

  assert.deepEqual(order, ["task-1", "task-2"]);
  assert.deepEqual(summary.succeededIds, ["action-1", "action-2"]);
  assert.equal(queue.size, 0);
});

test("concurrent replay calls cannot send the same head twice", async () => {
  const storage = new MemoryStorage();
  const queue = deterministicQueue(storage);
  queue.enqueue(action("task-1"));
  let calls = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const handler = async () => {
    calls += 1;
    await held;
  };

  const first = queue.replay(handler);
  const second = queue.replay(handler);
  assert.equal(first, second);
  release();
  await Promise.all([first, second]);
  assert.equal(calls, 1);
});

test("non-JSON actions are rejected without changing persisted state", () => {
  const storage = new MemoryStorage();
  const queue = deterministicQueue(storage);
  const invalid = {
    type: "task.note",
    taskId: "task-1",
    payload: { note: Number.NaN },
  } as unknown as TaskAction;

  assert.throws(() => queue.enqueue(invalid), /Offline actions must contain only/);
  assert.equal(queue.size, 0);
  assert.equal(storage.getItem("test-queue"), null);

  const sparse = action("task-2") as TaskAction & { values?: unknown[] };
  sparse.values = new Array(1);
  assert.throws(() => queue.enqueue(sparse), /Offline actions must contain only/);
  assert.equal(queue.size, 0);
});

test("storage failures do not create in-memory-only queue mutations", () => {
  const storage = new MemoryStorage();
  const queue = deterministicQueue(storage);
  storage.failWrites = true;

  assert.throws(() => queue.enqueue(action("task-1")), /storage full/);
  assert.equal(queue.size, 0);
});

test("malformed persisted data is ignored safely", () => {
  const storage = new MemoryStorage();
  storage.values.set("test-queue", "{ definitely not JSON");
  const queue = deterministicQueue(storage);

  assert.equal(queue.size, 0);
  assert.equal(storage.getItem("test-queue"), "{ definitely not JSON");
});
