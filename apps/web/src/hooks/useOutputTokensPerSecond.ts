import { useState } from "react";

export type OutputTokenSample = {
  readonly tokens: number;
  readonly at: number;
};

// A message gap this long means the samples no longer describe one generation.
const STALE_MS = 5 * 60_000;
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

type SampleState = {
  readonly at: number | null;
  readonly tokens: number | null;
  readonly samples: ReadonlyArray<OutputTokenSample>;
};

const INITIAL_STATE: SampleState = { at: null, tokens: null, samples: NO_SAMPLES };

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
): number | null {
  const parsedAt = usage === null ? Number.NaN : Date.parse(usage.updatedAt);
  const at = Number.isFinite(parsedAt) ? parsedAt : null;
  const tokens = usage?.outputTokens ?? null;
  const [state, setState] = useState(INITIAL_STATE);

  // Each provider report is a new sample; adjusting during render keeps the samples in step with
  // props without an effect that would render the previous pair first.
  if (state.at !== at || state.tokens !== tokens) {
    const samples =
      at === null || tokens === null
        ? NO_SAMPLES
        : appendOutputTokenSample(state.samples, { tokens, at });
    setState({ at, tokens, samples });
  }
  const samples = state.at === at && state.tokens === tokens ? state.samples : NO_SAMPLES;

  return outputTokensPerSecond(samples);
}
