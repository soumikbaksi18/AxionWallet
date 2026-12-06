import { describe, expect, it } from 'vitest';
import { aggregate, headlineScore } from './lexicon.js';

describe('sentiment', () => {
  it('scores bullish and bearish headlines', () => {
    expect(
      headlineScore('Ethereum surges to record high as ETF inflows soar'),
    ).toBeGreaterThan(0.2);
    expect(
      headlineScore('Ether plunges after exchange hack, liquidations mount'),
    ).toBeLessThan(-0.2);
  });

  it('weighs recent headlines more', () => {
    const now = Date.UTC(2026, 11, 6);
    const s = aggregate(
      [
        { title: 'Ethereum rallies strongly', source: 'a', publishedAt: now },
        {
          title: 'Ethereum crashes hard',
          source: 'b',
          publishedAt: now - 48 * 3_600_000,
        },
      ],
      now,
      'newsapi',
    );
    expect(s.score).toBeGreaterThan(0);
    expect(s.count).toBe(2);
  });
});
