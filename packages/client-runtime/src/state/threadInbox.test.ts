import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createInboxReturnTracker,
  isThreadWorking,
  isThreadWatchingPullRequest,
  sortInboxThreadsByReturn,
} from "./threadInbox.ts";
import { resolveThreadListStatus } from "./threadStatus.ts";
import { planPinnedReorder } from "./threadSort.ts";

const environmentId = EnvironmentId.make("environment-1");

function thread(id: string, working: boolean) {
  return {
    id: ThreadId.make(id),
    environmentId,
    createdAt: "2026-06-01T00:00:00.000Z",
    unsettledAt: null,
    latestRun: null,
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    interactionMode: "default" as const,
    runtime: working
      ? {
          status: "running" as const,
          activeRunId: null,
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerName: "Codex",
          lastError: null,
          updatedAt: "2026-06-01T00:00:00.000Z",
        }
      : null,
  };
}

describe("background commands", () => {
  const running = thread("tests", true);
  const waitingForTests = {
    ...running,
    runtime: { ...running.runtime!, status: "completed" as const },
    pendingBackgroundTasks: [{ taskId: "gradle-tests", kind: "command" as const }],
  };

  it("keeps a finished turn working until its background command finishes", () => {
    expect(isThreadWorking(waitingForTests)).toBe(true);
    expect(isThreadWorking({ ...waitingForTests, pendingBackgroundTasks: [] })).toBe(false);
    expect(waitingForTests.runtime.status).toBe("completed");
  });

  it("keeps approvals, questions, and failures in the inbox", () => {
    expect(isThreadWorking({ ...waitingForTests, hasPendingApprovals: true })).toBe(false);
    expect(isThreadWorking({ ...waitingForTests, hasPendingUserInput: true })).toBe(false);
    expect(isThreadWorking({ ...waitingForTests, pendingSubagentRequest: "approval" })).toBe(false);
    expect(
      isThreadWorking({
        ...waitingForTests,
        runtime: { ...waitingForTests.runtime, status: "failed" },
      }),
    ).toBe(false);
  });
});

describe("PR watch placement", () => {
  const running = thread("pr", true);
  const watching = {
    ...running,
    runtime: { ...running.runtime!, status: "completed" as const },
    pendingBackgroundTasks: [
      { taskId: "pull-request-watch:github.com/acme/app#1", kind: "monitor" as const },
    ],
  };

  it.each([
    ["finished checks", watching, true],
    [
      "pending checks",
      {
        ...watching,
        runtime: { ...watching.runtime, status: "idle" as const },
        pendingBackgroundTasks: [{ ...watching.pendingBackgroundTasks[0]!, awaited: true }],
      },
      true,
    ],
    [
      "child still running",
      {
        ...watching,
        pendingBackgroundTasks: [
          ...watching.pendingBackgroundTasks,
          { taskId: "child", kind: "subagent" as const },
        ],
      },
      false,
    ],
    ["agent resumed", { ...watching, runtime: running.runtime }, false],
    ["approval", { ...watching, hasPendingApprovals: true }, false],
    ["question", { ...watching, hasPendingUserInput: true }, false],
    ["child question", { ...watching, pendingSubagentRequest: "user_input" as const }, false],
    ["failed", { ...watching, runtime: { ...watching.runtime, status: "failed" as const } }, false],
    ["watch stopped", { ...watching, pendingBackgroundTasks: [] }, false],
    [
      "other monitor",
      {
        ...watching,
        pendingBackgroundTasks: [{ taskId: "monitor:build", kind: "monitor" as const }],
      },
      false,
    ],
    [
      "background command",
      {
        ...watching,
        pendingBackgroundTasks: [
          ...watching.pendingBackgroundTasks,
          { taskId: "tests", kind: "command" as const },
        ],
      },
      false,
    ],
    [
      "plan prompt",
      { ...watching, interactionMode: "plan" as const, hasActionableProposedPlan: true },
      false,
    ],
  ] as const)("classifies %s", (_label, value, expected) => {
    expect(isThreadWatchingPullRequest(value)).toBe(expected);
  });
});

describe("createInboxReturnTracker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });
  it("stamps a thread when it stops working, but never on the first observation", () => {
    const tracker = createInboxReturnTracker();
    const first = tracker.observe([thread("a", true), thread("b", false)]);
    expect(first.returnedAt(thread("a", true))).toBeUndefined();
    expect(first.returnedAt(thread("b", false))).toBeUndefined();

    const held = tracker.observe([thread("a", false), thread("b", false)]);
    vi.advanceTimersByTime(2_000);
    const second = tracker.observe([thread("a", false), thread("b", false)]);
    expect(second.returnedAt(thread("a", false))).toBeDefined();
    expect(second.returnedAt(thread("b", false))).toBeUndefined();
    expect(tracker.returnedAt(thread("a", false))).toBe(second.returnedAt(thread("a", false)));
    // An earlier observation keeps its answer, so lists built from it stay valid.
    expect(held.isWorking(thread("a", false))).toBe(true);
    expect(held.returnedAt(thread("a", false))).toBeUndefined();
  });

  it("holds only placement, then expires and notifies without another shell event", () => {
    const tracker = createInboxReturnTracker();
    const notify = vi.fn();
    const unsubscribe = tracker.subscribe(notify);
    tracker.observe([thread("a", true)]);
    tracker.observe([thread("a", false)]);
    expect(isThreadWorking(thread("a", false))).toBe(false);
    expect(tracker.isWorking(thread("a", false))).toBe(true);
    vi.advanceTimersByTime(1_999);
    tracker.observe([thread("a", false)]);
    expect(tracker.isWorking(thread("a", false))).toBe(true);
    expect(tracker.returnedAt(thread("a", false))).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(tracker.isWorking(thread("a", false))).toBe(false);
    expect(tracker.returnedAt(thread("a", false))).toBe(12_000);
    expect(notify).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("cancels a transient return on resume and grants a fresh grace after the next finish", () => {
    const tracker = createInboxReturnTracker();
    tracker.observe([thread("a", false)]);
    expect(tracker.isWorking(thread("a", false))).toBe(false);
    tracker.observe([thread("a", true)]);
    expect(tracker.isWorking(thread("a", true))).toBe(true);
    tracker.observe([thread("a", false)]);
    vi.advanceTimersByTime(1_500);
    tracker.observe([thread("a", true)]);
    vi.advanceTimersByTime(1_000);
    expect(tracker.returnedAt(thread("a", true))).toBeUndefined();
    tracker.observe([thread("a", false)]);
    vi.advanceTimersByTime(1_999);
    expect(tracker.isWorking(thread("a", false))).toBe(true);
    vi.advanceTimersByTime(1);
    expect(tracker.returnedAt(thread("a", false))).toBe(14_500);
  });

  it.each([{ hasPendingApprovals: true }, { pinnedAt: "2026-06-01T00:00:01Z" }])(
    "ends a grace immediately for attention or manual placement: %j",
    (change) => {
      const tracker = createInboxReturnTracker();
      tracker.observe([thread("a", true)]);
      tracker.observe([thread("a", false)]);
      tracker.observe([{ ...thread("a", false), ...change }]);
      expect(tracker.isWorking(thread("a", false))).toBe(false);
      expect(tracker.returnedAt(thread("a", false))).toBe(10_000);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("stamps only stable returns and sorts them in their actual return order", () => {
    const tracker = createInboxReturnTracker();
    const a = { ...thread("a", false), createdAt: "1970-01-01T00:00:00Z" };
    const b = { ...thread("b", false), createdAt: "1970-01-01T00:00:00Z" };
    tracker.observe([thread("a", true), thread("b", true)]);
    tracker.observe([a, thread("b", true)]);
    vi.advanceTimersByTime(500);
    tracker.observe([a, b]);
    vi.advanceTimersByTime(1_500);
    expect(tracker.returnedAt(a)).toBe(12_000);
    expect(tracker.returnedAt(b)).toBeUndefined();
    vi.advanceTimersByTime(500);
    expect(sortInboxThreadsByReturn([a, b], tracker.returnedAt).map((entry) => entry.id)).toEqual([
      "b",
      "a",
    ]);
  });
});

describe("sortInboxThreadsByReturn", () => {
  it("keeps a saved manual order while unarranged returns lead the inbox", () => {
    const older = { ...thread("older", false), activeOrderKey: null as string | null };
    const newer = {
      ...thread("newer", false),
      createdAt: "2026-06-01T01:00:00.000Z",
      activeOrderKey: null as string | null,
    };
    const initial = sortInboxThreadsByReturn([older, newer]);
    expect(initial.map((entry) => entry.id)).toEqual(["newer", "older"]);
    const assignments = planPinnedReorder({
      orderedIds: ["older", "newer"],
      keysById: new Map(initial.map((entry) => [entry.id, entry.activeOrderKey])),
      movedId: "older",
    });
    const ordered = initial.map((entry) => ({
      ...entry,
      activeOrderKey: assignments.find(({ id }) => id === entry.id)?.orderKey ?? null,
    }));
    const returned = { ...thread("returned", false), createdAt: "2026-06-01T02:00:00.000Z" };
    expect(sortInboxThreadsByReturn([...ordered, returned]).map((entry) => entry.id)).toEqual([
      "returned",
      "older",
      "newer",
    ]);
  });
});

describe("resolveThreadListStatus", () => {
  const runtime = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: "2026-03-09T10:00:00.000Z",
  };
  const idle = { hasPendingApprovals: false, hasPendingUserInput: false, runtime: null };

  it("prioritizes awaiting input over a running runtime, below approval", () => {
    expect(
      resolveThreadListStatus({
        ...idle,
        hasPendingUserInput: true,
        runtime,
        blockedOnThreadWait: true,
      }),
    ).toBe("input");
    expect(
      resolveThreadListStatus({
        ...idle,
        hasPendingApprovals: true,
        hasPendingUserInput: true,
        blockedOnThreadWait: true,
        runtime,
      }),
    ).toBe("approval");
  });

  it("reports worktree setup as preparing, and failed only while the latest run failed", () => {
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "preparing" as const },
      }),
    ).toBe("preparing");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "failed" as const, lastError: "boom" },
      }),
    ).toBe("failed");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "completed" as const, lastError: "persisted" },
      }),
    ).toBe("ready");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "idle" as const, lastError: "persisted" },
      }),
    ).toBe("waiting");
  });
});
