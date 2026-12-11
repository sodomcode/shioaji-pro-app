import { describe, expect, it } from 'vitest';
import { computePivots, pivotOutputs } from './pivot';
import type { Candle } from './types/market';

const bars = (closes: number[]): Candle[] =>
    closes.map((c, i) => ({
        time: 1_700_000_000 + i * 60,
        open: c,
        high: c + 1,
        low: c - 1,
        close: c,
        volume: 1,
    }));

describe('pivot indicator (ported pivot-core rules)', () => {
    it('finds alternating high/low pivots with k=2', () => {
        const closes = [
            10, 11, 12, 13, 20, 13, 12, 11, 10, 9, 5, 9, 10, 11, 12, 13, 18,
            13, 12, 11, 10, 10,
        ];
        const { pivots } = computePivots(bars(closes), 2);
        expect(pivots.map((p) => [p.index, p.price, p.isHigh])).toEqual([
            [4, 21, true],
            [10, 4, false],
            [16, 19, true],
        ]);
    });

    it('zigzag output connects pivot points in order', () => {
        const closes = [
            10, 11, 12, 13, 20, 13, 12, 11, 10, 9, 5, 9, 10, 11, 12, 13, 18,
            13, 12, 11, 10, 10,
        ];
        const out = pivotOutputs(bars(closes), 2);
        expect(out.zigzag!.map((p) => p.value)).toEqual([21, 4, 19]);
        expect(out.highs!.map((p) => p.value)).toEqual([21, 19]);
        expect(out.lows!.map((p) => p.value)).toEqual([4]);
    });

    it('deletes the staging pivot when later bars break through it', () => {
        // 高點樞紐後價格再創新高突破 → 該樞紐被刪除
        const closes = [
            10, 11, 12, 13, 20, 13, 12, 11, 10, 9, 5, 9, 10, 11, 12, 13, 18,
            13, 12, 11, 10, 25,
        ];
        const { pivots } = computePivots(bars(closes), 2);
        expect(pivots.map((p) => p.price)).toEqual([21, 4]);
    });

    it('reports a potential pivot on the latest unclosed bar', () => {
        const closes = [
            10, 11, 12, 13, 20, 13, 12, 11, 10, 9, 5, 9, 10, 11, 12, 13, 14,
        ];
        const { potential } = computePivots(bars(closes), 2);
        expect(potential).toMatchObject({ index: 16, price: 15, isHigh: true });
    });

    it('returns empty for too few bars', () => {
        expect(computePivots(bars([1, 2, 3]), 2).pivots).toEqual([]);
    });
});
