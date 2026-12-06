/**
 * A small VADER-style scorer for crypto headlines: word valences, negation, intensifiers,
 * and the same normalization (x / sqrt(x² + 15)) to a compound score in [-1, 1].
 */
const LEXICON: Record<string, number> = {
  surge: 2.5,
  surges: 2.5,
  soar: 2.8,
  soars: 2.8,
  rally: 2.3,
  rallies: 2.3,
  jump: 1.8,
  jumps: 1.8,
  gain: 1.6,
  gains: 1.6,
  rise: 1.4,
  rises: 1.4,
  climb: 1.5,
  climbs: 1.5,
  record: 1.5,
  high: 0.8,
  bullish: 2.6,
  breakout: 2.0,
  upgrade: 1.8,
  approval: 2.2,
  approved: 2.2,
  adoption: 1.8,
  inflows: 1.9,
  inflow: 1.9,
  partnership: 1.4,
  launch: 1.0,
  launches: 1.0,
  recover: 1.6,
  recovers: 1.6,
  rebound: 1.8,
  rebounds: 1.8,
  strong: 1.3,
  growth: 1.5,
  buy: 1.0,
  accumulate: 1.4,
  etf: 0.6,
  plunge: -2.8,
  plunges: -2.8,
  crash: -3.0,
  crashes: -3.0,
  tumble: -2.4,
  tumbles: -2.4,
  drop: -1.7,
  drops: -1.7,
  fall: -1.5,
  falls: -1.5,
  slide: -1.6,
  slides: -1.6,
  sink: -1.8,
  sinks: -1.8,
  low: -0.8,
  bearish: -2.6,
  selloff: -2.5,
  'sell-off': -2.5,
  liquidations: -2.2,
  liquidation: -2.2,
  hack: -3.0,
  hacked: -3.0,
  exploit: -2.8,
  exploited: -2.8,
  ban: -2.4,
  bans: -2.4,
  lawsuit: -2.0,
  sues: -2.0,
  fraud: -3.0,
  outflows: -1.9,
  outflow: -1.9,
  fear: -1.8,
  warning: -1.4,
  risk: -0.8,
  crackdown: -2.3,
  delay: -1.2,
  delays: -1.2,
  rejected: -2.0,
  rejects: -2.0,
  weak: -1.3,
  loss: -1.6,
  losses: -1.6,
  dump: -2.2,
  dumps: -2.2,
  collapse: -3.0,
  collapses: -3.0,
  investigation: -1.6,
  probe: -1.4,
};
const NEGATIONS = new Set([
  'not',
  'no',
  'never',
  "isn't",
  "aren't",
  "won't",
  "doesn't",
  "don't",
  'without',
  'fails',
  'failed',
]);
const BOOSTERS: Record<string, number> = {
  very: 0.293,
  sharply: 0.293,
  massive: 0.293,
  huge: 0.293,
  slightly: -0.293,
  barely: -0.293,
};

export function headlineScore(text: string): number {
  const words = text.toLowerCase().match(/[a-z'-]+/g) ?? [];
  let sum = 0;
  words.forEach((w, i) => {
    let v = LEXICON[w];
    if (v === undefined) return;
    const prev = words.slice(Math.max(0, i - 3), i);
    if (prev.some((p) => NEGATIONS.has(p))) v *= -0.74;
    const boost = BOOSTERS[words[i - 1] ?? ''];
    if (boost) v += Math.sign(v) * boost;
    sum += v;
  });
  sum += Math.sign(sum) * Math.min(4, (text.match(/!/g) ?? []).length) * 0.292;
  return sum === 0 ? 0 : sum / Math.sqrt(sum * sum + 15);
}

export type Headline = {
  title: string;
  source: string;
  url?: string;
  publishedAt: number;
};
export type ScoredHeadline = Headline & {
  score: number;
  label: 'up' | 'down' | 'neutral';
  /** 1-10: how strongly the headline leans, as the news panel shows it. */
  impact: number;
};
export type SentimentSnapshot = {
  /** Recency-weighted mean of headline scores, in [-1, 1]. */
  score: number;
  label: 'bullish' | 'bearish' | 'neutral';
  /** How much the planner should weigh it: strength times coverage, in [0, 1]. */
  impact: number;
  count: number;
  bullish: number;
  bearish: number;
  source: 'newsapi' | 'newsdata' | 'none';
  headlines: ScoredHeadline[];
};

export function aggregate(
  headlines: Headline[],
  now: number,
  source: SentimentSnapshot['source'],
): SentimentSnapshot {
  const scored: ScoredHeadline[] = headlines.map((h) => {
    const score = Math.round(headlineScore(h.title) * 1000) / 1000;
    return {
      ...h,
      score,
      label: score >= 0.05 ? 'up' : score <= -0.05 ? 'down' : 'neutral',
      impact: Math.round((4 + Math.abs(score) * 6) * 10) / 10,
    };
  });
  let wSum = 0;
  let sSum = 0;
  for (const h of scored) {
    const w = 0.5 ** (Math.max(0, now - h.publishedAt) / (12 * 3_600_000));
    wSum += w;
    sSum += w * h.score;
  }
  const score = wSum ? Math.round((sSum / wSum) * 1000) / 1000 : 0;
  return {
    score,
    label: score > 0.15 ? 'bullish' : score < -0.15 ? 'bearish' : 'neutral',
    impact:
      Math.round(Math.abs(score) * Math.min(1, scored.length / 10) * 1000) /
      1000,
    count: scored.length,
    bullish: scored.filter((h) => h.label === 'up').length,
    bearish: scored.filter((h) => h.label === 'down').length,
    source,
    headlines: [...scored]
      .sort((a, b) => b.publishedAt - a.publishedAt)
      .slice(0, 8),
  };
}
