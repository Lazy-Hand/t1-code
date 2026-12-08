import { expect, it } from "vite-plus/test";

import {
  INITIAL_OUTPUT_TOKEN_STATE,
  advanceOutputTokenState,
  appendOutputTokenSample,
  outputTokensPerSecond,
} from "./useOutputTokensPerSecond";

function samples(...entries: ReadonlyArray<[tokens: number, at: number]>) {
  return entries.reduce<ReturnType<typeof appendOutputTokenSample>>(
    (current, [tokens, at]) => appendOutputTokenSample(current, { tokens, at }),
    [],
  );
}

it("measures one message's tokens over the time it took", () => {
  expect(outputTokensPerSecond(samples([1, 0], [401, 8_000]))).toBe(50);
});

it("ignores a span too short to mean anything", () => {
  expect(outputTokensPerSecond(samples([100, 0], [140, 50]))).toBeNull();
});

it("keeps sampling a message that reports more than once", () => {
  expect(samples([1, 0], [200, 2_000], [400, 4_000])).toEqual([
    { tokens: 1, at: 0 },
    { tokens: 200, at: 2_000 },
    { tokens: 400, at: 4_000 },
  ]);
});

it("restarts when the provider begins a new message", () => {
  expect(samples([5_000, 0], [40, 1_000])).toEqual([{ tokens: 40, at: 1_000 }]);
});

it("drops a message that ended too long ago to describe the next one", () => {
  expect(samples([100, 0], [900, 35_000])).toEqual([{ tokens: 900, at: 35_000 }]);
});

it("resets samples instead of keeping or diffing across threads or turns", () => {
  const afterFirst = advanceOutputTokenState(INITIAL_OUTPUT_TOKEN_STATE, {
    scopeKey: "thread-a:turn-1",
    at: 1_000,
    tokens: 100,
  });
  const afterSecond = advanceOutputTokenState(afterFirst, {
    scopeKey: "thread-a:turn-1",
    at: 3_000,
    tokens: 300,
  });
  expect(outputTokensPerSecond(afterSecond.samples)).toBe(100);

  // Older timestamp on another thread must drop thread-a's rate rather than keeping it.
  const olderThread = advanceOutputTokenState(afterSecond, {
    scopeKey: "thread-b:turn-1",
    at: 2_000,
    tokens: 500,
  });
  expect(outputTokensPerSecond(olderThread.samples)).toBeNull();
  expect(olderThread.samples).toEqual([{ tokens: 500, at: 2_000 }]);

  // Newer timestamp with more tokens on another turn/thread must not diff against the old scope.
  const newerScope = advanceOutputTokenState(afterSecond, {
    scopeKey: "thread-a:turn-2",
    at: 5_000,
    tokens: 600,
  });
  expect(outputTokensPerSecond(newerScope.samples)).toBeNull();
  expect(newerScope.samples).toEqual([{ tokens: 600, at: 5_000 }]);
});

it("has no rate without two samples", () => {
  expect(outputTokensPerSecond(samples([100, 0]))).toBeNull();
  expect(outputTokensPerSecond(samples())).toBeNull();
});
