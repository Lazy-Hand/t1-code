import { expect, it } from "vite-plus/test";

import { appendOutputTokenSample, outputTokensPerSecond } from "./useOutputTokensPerSecond";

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
  expect(samples([100, 0], [900, 6 * 60_000])).toEqual([{ tokens: 900, at: 6 * 60_000 }]);
});

it("has no rate without two samples", () => {
  expect(outputTokensPerSecond(samples([100, 0]))).toBeNull();
  expect(outputTokensPerSecond(samples())).toBeNull();
});
