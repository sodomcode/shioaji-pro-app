// src/lib/pivot.ts — 樞紐點 + ZigZag 指標（移植自使用者 kline.html 的
// pivot-core.js，規則定案版，行為保持一致）：
//
//   1. 樞紐窗口為左右各 k 根，共 2k+1 根。確認樞紐時，右側 k 根必須是
//      「已收線」的 K 棒（最新一根尚未收線，不參與確認）。
//   2. 窗口不共用：新樞紐的窗口不可與「上一個保留的樞紐」窗口重疊
//      （間隔至少 2k+1 根）。
//   3. 高低交替：同型態的新樞紐，更極端者取代舊的，不夠極端者不算。
//   4. 後線突破刪除：最後一個「尚未被反向樞紐鎖定」的樞紐（staging），
//      被後面任何 K 棒（含最新一根）突破就刪除。
//   5. 同一根 K 棒同時是樞紐高點與低點時：先判斷與前一個樞紐同型態且
//      更極端的，不成立再判斷另一型態。一根 K 棒最多只產生一個樞紐。
//   6. 潛在樞紐（potential）：只存在於最新一根 K 棒，只看左側 k 根，
//      同樣必須通過 (2)(3) 的規則。

import type { IndicatorPoint } from './indicators';
import type { Candle } from './types/market';

export interface Pivot {
    index: number;
    time: number;
    price: number;
    isHigh: boolean;
    locked: boolean;
}

export interface PotentialPivot {
    index: number;
    time: number;
    price: number;
    isHigh: boolean;
    /** 若成立將取代的既有樞紐 index（沒有則 null） */
    replaces: number | null;
}

function tryAddPivot(
    acc: Pivot[],
    e: Pivot,
    k: number,
): { ok: boolean; rep: Pivot | null } {
    const last = acc[acc.length - 1];
    let rep: Pivot | null = null;
    if (last && last.isHigh === e.isHigh) {
        const better = e.isHigh ? e.price > last.price : e.price < last.price;
        if (!better) return { ok: false, rep: null };
        rep = acc.pop()!;
    }
    const prev = acc[acc.length - 1];
    if (prev && e.index - k < prev.index + k + 1) {
        if (rep) acc.push(rep);
        return { ok: false, rep: null };
    }
    if (rep) {
        e.locked = rep.locked; // 取代者繼承鎖定狀態
    } else if (prev && prev.isHigh !== e.isHigh) {
        prev.locked = true; // 反向樞紐出現 → 前一個鎖定
    }
    acc.push(e);
    return { ok: true, rep };
}

function applyBreakout(acc: Pivot[], candle: Candle): Pivot | null {
    const last = acc[acc.length - 1];
    if (!last || last.locked) return null;
    const broken = last.isHigh
        ? candle.high > last.price
        : candle.low < last.price;
    if (!broken) return null;
    return acc.pop()!;
}

function makePivot(candles: Candle[], idx: number, isHigh: boolean): Pivot {
    const c = candles[idx]!;
    return {
        index: idx,
        time: c.time,
        price: isHigh ? c.high : c.low,
        isHigh,
        locked: false,
    };
}

/** 掃描「已收線」的 K 棒（index 0 ~ n-2），最新一根（n-1）不參與確認。 */
function scanClosedBars(candles: Candle[], k: number): Pivot[] {
    const n = candles.length;
    const acc: Pivot[] = [];
    for (let i = 0; i <= n - 2; i++) {
        applyBreakout(acc, candles[i]!);
        const mid = i - k;
        if (mid < k) continue;
        const cm = candles[mid]!;
        let isH = true;
        let isL = true;
        for (let j = 1; j <= k; j++) {
            // 左側嚴格、右側允許相等（與原版一致）
            if (
                candles[mid - j]!.high >= cm.high ||
                candles[mid + j]!.high > cm.high
            )
                isH = false;
            if (
                candles[mid - j]!.low <= cm.low ||
                candles[mid + j]!.low < cm.low
            )
                isL = false;
        }
        if (!isH && !isL) continue;
        // 規則 5：前一個是低點 → 先判斷低點；否則先判斷高點
        const last = acc[acc.length - 1];
        const firstHigh = !(last && !last.isHigh);
        for (const t of [firstHigh, !firstHigh]) {
            if (t ? !isH : !isL) continue;
            const np = makePivot(candles, mid, t);
            if (tryAddPivot(acc, np, k).ok) break;
        }
    }
    return acc;
}

function checkPotentialPivot(
    candles: Candle[],
    k: number,
    pivotCache: Pivot[],
): PotentialPivot | null {
    if (candles.length < k + 1) return null;
    const last = candles.length - 1;
    const c = candles[last]!;
    let leftH = true;
    let leftL = true;
    for (let i = 1; i <= k; i++) {
        if (candles[last - i]!.high >= c.high) leftH = false;
        if (candles[last - i]!.low <= c.low) leftL = false;
    }
    if (!leftH && !leftL) return null;
    const copy = pivotCache.map((p) => ({ ...p }));
    if (copy.length > 0 && copy[copy.length - 1]!.index === last) return null;
    const lp = copy[copy.length - 1];
    const firstHigh = !(lp && !lp.isHigh);
    for (const t of [firstHigh, !firstHigh]) {
        if (t ? !leftH : !leftL) continue;
        const e: Pivot = {
            index: last,
            time: c.time,
            price: t ? c.high : c.low,
            isHigh: t,
            locked: false,
        };
        const r = tryAddPivot(copy, e, k);
        if (r.ok) {
            return {
                index: last,
                time: c.time,
                price: e.price,
                isHigh: t,
                replaces: r.rep ? r.rep.index : null,
            };
        }
    }
    return null;
}

export interface PivotResult {
    /** confirmed + staging（最後一個未鎖定者）的完整樞紐序列 */
    pivots: Pivot[];
    potential: PotentialPivot | null;
}

export function computePivots(
    candles: Candle[],
    k: number,
    showPotential = true,
): PivotResult {
    const kk = Math.max(1, Math.round(k) || 1);
    if (candles.length < kk * 2 + 1) return { pivots: [], potential: null };
    const acc = scanClosedBars(candles, kk);
    // 最新一根（未收線）只做後線突破刪除
    applyBreakout(acc, candles[candles.length - 1]!);
    const potential = showPotential
        ? checkPotentialPivot(candles, kk, acc)
        : null;
    return { pivots: acc, potential };
}

/** 指標輸出序列：zigzag 連線、高/低樞紐點、潛在樞紐點與其延伸線。 */
export function pivotOutputs(
    candles: Candle[],
    k: number,
    showPotential = true,
): Record<string, IndicatorPoint[]> {
    const { pivots, potential } = computePivots(candles, k, showPotential);
    const zigzag = pivots.map((p) => ({ time: p.time, value: p.price }));
    const highs = pivots
        .filter((p) => p.isHigh)
        .map((p) => ({ time: p.time, value: p.price }));
    const lows = pivots
        .filter((p) => !p.isHigh)
        .map((p) => ({ time: p.time, value: p.price }));
    const potentialPts: IndicatorPoint[] = potential
        ? [{ time: potential.time, value: potential.price }]
        : [];
    // 潛在樞紐延伸線：從「不會被取代的最後一個樞紐」連到潛在樞紐
    const potentialLine: IndicatorPoint[] = [];
    if (potential) {
        let li = pivots.length - 1;
        if (
            potential.replaces !== null &&
            li >= 0 &&
            pivots[li]!.index === potential.replaces
        )
            li--;
        const anchor = li >= 0 ? pivots[li] : undefined;
        if (anchor) {
            potentialLine.push(
                { time: anchor.time, value: anchor.price },
                { time: potential.time, value: potential.price },
            );
        }
    }
    return {
        zigzag,
        highs,
        lows,
        potential: potentialPts,
        potentialLine,
    };
}
