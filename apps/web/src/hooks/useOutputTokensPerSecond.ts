import { useState } from "react";

export type OutputTokenSample = {
  readonly tokens: number;
  readonly at: number;
};

// A gap this long means the samples no longer describe one continuous generation burst.
const STALE_MS = 30_000;
const MIN_SPAN_MS = 100;
const NO_SAMPLES: ReadonlyArray<OutputTokenSample> = [];

export function appendOutputTokenSample(
  samples: ReadonlyArray<OutputTokenSample>,
  sample: OutputTokenSample,
): ReadonlyArray<OutputTokenSample> {
  const last = samples.at(-1);
  if (last === undefined) return [sample];
  if (sample.at <= last.at) return samples;
  // Providers report usage per message, so a drop is the next message starting, not a slowdown.
  if (sample.tokens < last.tokens || sample.at - last.at > STALE_MS) return [sample];
  return [...samples, sample];
}

export function outputTokensPerSecond(samples: ReadonlyArray<OutputTokenSample>): number | null {
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (first === undefined || last === undefined || samples.length < 2) return null;
  const span = last.at - first.at;
  if (span < MIN_SPAN_MS) return null;
  const tokens = last.tokens - first.tokens;
  if (tokens <= 0) return null;
  return Math.round((tokens / span) * 1000);
}

export type ScopedOutputTokenState = {
  readonly scopeKey: string | null;
  readonly at: number | null;
  readonly tokens: number | null;
  readonly samples: ReadonlyArray<OutputTokenSample>;
};

export const INITIAL_OUTPUT_TOKEN_STATE: ScopedOutputTokenState = {
  scopeKey: null,
  at: null,
  tokens: null,
  samples: NO_SAMPLES,
};

export function advanceOutputTokenState(
  state: ScopedOutputTokenState,
  input: {
    readonly scopeKey: string | null;
    readonly at: number | null;
    readonly tokens: number | null;
  },
): ScopedOutputTokenState {
  if (state.scopeKey === input.scopeKey && state.at === input.at && state.tokens === input.tokens) {
    return state;
  }
  if (input.at === null || input.tokens === null) {
    return {
      scopeKey: input.scopeKey,
      at: input.at,
      tokens: input.tokens,
      samples: NO_SAMPLES,
    };
  }
  const sample = { tokens: input.tokens, at: input.at };
  // Never mix or hold samples across threads or provider turns.
  const samples =
    state.scopeKey !== input.scopeKey ? [sample] : appendOutputTokenSample(state.samples, sample);
  return {
    scopeKey: input.scopeKey,
    at: input.at,
    tokens: input.tokens,
    samples,
  };
}

/**
 * Output tokens per second of the message the provider last reported. Usage arrives per message
 * or per step rather than per delta, so the number lands when that message finishes and stays for
 * the turn's next message.
 */
export function useOutputTokensPerSecond(
  usage: {
    readonly outputTokens?: number | null | undefined;
    readonly updatedAt: string;
  } | null,
  scopeKey: string | null = null,
): number | null {
  const parsedAt = usage === null ? Number.NaN : Date.parse(usage.updatedAt);
  const at = Number.isFinite(parsedAt) ? parsedAt : null;
  const tokens = usage?.outputTokens ?? null;
  const [state, setState] = useState(INITIAL_OUTPUT_TOKEN_STATE);

  // Each provider report is a new sample; adjusting during render keeps the samples in step with
  // props without an effect that would render the previous pair first.
  const nextState = advanceOutputTokenState(state, { scopeKey, at, tokens });
  if (nextState !== state) {
    setState(nextState);
  }

  return outputTokensPerSecond(nextState.samples);
}
