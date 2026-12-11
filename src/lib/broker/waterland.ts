// src/lib/broker/waterland.ts — 國票期貨下單 Adapter（Phase 1：只支援微台 TMF）。
//
// 經使用者本機的 ibforder web service（預設 http://localhost:5007）下單。
// 報價維持永豐；本模組只負責期貨下單、刪單與委託回報輪詢。
// 安全原則：一筆委託只送一次；結果不明（timeout／網路中斷）不自動重送，
// 明示使用者到委託列表核對。改價／改量／持倉／保證金 Phase 1 不支援。

import { useSyncExternalStore } from 'react';
import { apiPost } from '../api';
import { getMarketSnapshot } from '../market-snapshot-store';
import type { ContractBase } from '../types/contract';
import type { Snapshot } from '../types/market';
import type { FuturesOrderReq, OrderStatusName, Trade } from '../types/order';
import { getFuturesBrokerSettings } from './settings';

export const WATERLAND_ID_PREFIX = 'waterland:';

export function isWaterlandTradeId(id: string): boolean {
    return id.startsWith(WATERLAND_ID_PREFIX);
}

function notStarted(message: string) {
    return Object.assign(new Error(message), { mutationNotStarted: true as const });
}

function outcomeUnknown(message: string) {
    return Object.assign(new Error(message), { mutationOutcomeUnknown: true as const });
}

export interface IbforderHealth {
    ok?: boolean;
    logged_in: boolean;
    env: string;
    account?: string;
    symbol?: string;
    accounts?: string;
}

type Dict = Record<string, unknown>;

function pick(d: Dict, ...keys: string[]): unknown {
    for (const k of keys) {
        if (d[k] !== undefined && d[k] !== null && d[k] !== '') return d[k];
        const lower = Object.keys(d).find((x) => x.toLowerCase() === k.toLowerCase());
        if (lower && d[lower] !== undefined && d[lower] !== null && d[lower] !== '') return d[lower];
    }
    return undefined;
}

function str(d: Dict, ...keys: string[]): string {
    const v = pick(d, ...keys);
    return v === undefined ? '' : String(v).trim();
}

function num(d: Dict, ...keys: string[]): number {
    const v = pick(d, ...keys);
    const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
}

async function ibforderFetch<T>(
    path: string,
    init: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
    const { timeoutMs = 8000, ...rest } = init;
    const base = getFuturesBrokerSettings().ibforderBaseUrl;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res: Response;
    try {
        res = await fetch(`${base}${path}`, {
            ...rest,
            signal: ctrl.signal,
            headers: { 'Content-Type': 'application/json', ...(rest.headers ?? {}) },
        });
    } catch (e) {
        // 連不上／timeout：呼叫端依操作種類決定是「未送出」還是「結果不明」
        throw Object.assign(
            new Error(
                ctrl.signal.aborted
                    ? `國票 ibforder 連線逾時（${base}）`
                    : `無法連線國票 ibforder（${base}），請確認服務已啟動（uv run python -m ibforder --serve）`,
            ),
            { ibforderUnreachable: true as const, cause: e },
        );
    } finally {
        clearTimeout(timer);
    }
    const text = await res.text().catch(() => '');
    let body: unknown = null;
    try {
        body = text ? JSON.parse(text) : null;
    } catch {
        body = text;
    }
    if (!res.ok) {
        const detail =
            body && typeof body === 'object'
                ? str(body as Dict, 'detail', 'message', 'error')
                : String(body ?? '');
        throw Object.assign(
            new Error(`國票 ibforder 回應 ${res.status}${detail ? `：${detail}` : ''}`),
            { status: res.status },
        );
    }
    return body as T;
}

export async function fetchIbforderHealth(): Promise<IbforderHealth> {
    return ibforderFetch<IbforderHealth>('/health', { timeoutMs: 5000 });
}

/** IOC 限價模擬市價：買進 = 參考價 + N 點，賣出 = 參考價 − N 點。 */
export function iocLimitPrice(action: 'Buy' | 'Sell', referencePrice: number, offsetPoints: number): number {
    const offset = Math.max(0, Math.round(offsetPoints));
    return action === 'Buy' ? referencePrice + offset : referencePrice - offset;
}

function snapshotReference(contract: ContractBase, action: 'Buy' | 'Sell', snap: Snapshot | undefined): number | null {
    if (!snap) return null;
    // 快照太舊不拿來定價（避免用過期價格模擬市價）
    const ts = Date.parse(snap.datetime);
    if (Number.isFinite(ts) && Date.now() - ts > 180_000) return null;
    const sidePrice = action === 'Buy' ? snap.sell_price : snap.buy_price;
    const ref = sidePrice > 0 ? sidePrice : snap.close;
    return Number.isFinite(ref) && ref > 0 ? ref : null;
}

async function referencePrice(contract: ContractBase, action: 'Buy' | 'Sell'): Promise<number> {
    const cached = snapshotReference(contract, action, getMarketSnapshot(contract));
    if (cached !== null) return cached;
    // 向永豐 snapshot API 抓一次最新快照（報價維持永豐）
    let rows: Snapshot[] = [];
    try {
        rows = await apiPost<Snapshot[]>('/api/v1/data/snapshots', {
            contracts: [{
                security_type: contract.security_type,
                region: contract.region ?? 'TW',
                exchange: contract.exchange,
                code: contract.code,
                target_code: contract.target_code || null,
            }],
        }, { timeoutMs: 5000 });
    } catch {
        rows = [];
    }
    const code = contract.target_code || contract.code;
    const snap = rows.find((s) => s.code === code || s.code === contract.code) ?? rows[0];
    const ref = snapshotReference(contract, action, snap);
    if (ref === null) {
        throw notStarted(
            `國票下單未送出：取不到 ${contract.code} 的即時參考價，無法以 IOC 限價模擬市價；請待行情恢復後再試，或改用限價單`,
        );
    }
    return ref;
}

const STATUS_MAP: Record<string, OrderStatusName> = {
    working: 'Submitted',
    pendingnew: 'PendingSubmit',
    pendingcancel: 'Submitted',
    pendingreplace: 'Submitted',
    replaced: 'Submitted',
    partiallyfilled: 'PartFilled',
    partfilled: 'PartFilled',
    filled: 'Filled',
    canceled: 'Cancelled',
    cancelled: 'Cancelled',
    rejected: 'Failed',
    error: 'Failed',
    expired: 'Cancelled',
    timeout: 'Failed',
    undefine: 'PendingSubmit',
    undefined: 'PendingSubmit',
    sendinquiry: 'Submitted',
};

export function waterlandStatus(raw: string): OrderStatusName {
    return STATUS_MAP[raw.trim().toLowerCase()] ?? 'Submitted';
}

/** 國票委託更新 dict → 現有 Trade 型別（欄位大小寫容錯）。 */
export function waterlandUpdateToTrade(d: Dict, fallback?: Partial<{
    symbol: string;
    action: 'Buy' | 'Sell';
    price: number;
    quantity: number;
    tif: string;
    octype: 'New' | 'Cover';
    userDefine: string;
}>): Trade {
    const orderNo = str(d, 'OrderNo', 'order_no', 'orderNo');
    const orderId = str(d, 'OrderID', 'order_id', 'orderId');
    const userDefine = str(d, 'UserDefine', 'user_define', 'userDefine') || fallback?.userDefine || '';
    const symbol = (str(d, 'Symbol', 'symbol') || fallback?.symbol || '').toUpperCase();
    const sideRaw = str(d, 'Side', 'side');
    const action: 'Buy' | 'Sell' =
        /sell|賣|^s$/i.test(sideRaw) ? 'Sell'
        : /buy|買|^b$/i.test(sideRaw) ? 'Buy'
        : (fallback?.action ?? 'Buy');
    const quantity = num(d, 'Qty', 'qty', 'quantity') || fallback?.quantity || 0;
    const dealQty = num(d, 'CumQty', 'cum_qty', 'deal_quantity', 'filled_qty');
    const leavesRaw = pick(d, 'Leaves', 'leaves', 'remaining');
    const leaves = leavesRaw === undefined ? null : num(d, 'Leaves', 'leaves', 'remaining');
    const status = waterlandStatus(str(d, 'Status', 'status') || 'Working');
    let cancelQty = 0;
    if (status === 'Cancelled') cancelQty = Math.max(0, quantity - dealQty);
    else if (leaves !== null && quantity > 0) cancelQty = Math.max(0, quantity - dealQty - leaves);
    const price = num(d, 'OrderPrice', 'order_price', 'price') || fallback?.price || 0;
    const posRaw = str(d, 'PositionEffect', 'position_effect', 'position');
    const octype = /close|平/i.test(posRaw) ? 'Cover' : /open|新/i.test(posRaw) ? 'New' : fallback?.octype;
    const accountId = str(d, 'Acno', 'account', 'account_id');
    const msg = str(d, 'Message', 'Nessage', 'message', 'msg');
    const tsRaw = num(d, 'Time', 'time', 'order_ts', 'timestamp');
    return {
        contract: {
            exchange: 'TAIFEX',
            code: symbol,
            security_type: 'FUT',
            target_code: null,
            name: '微型臺指期貨（國票）',
        },
        order: {
            id: `${WATERLAND_ID_PREFIX}${orderNo || orderId || userDefine}`,
            seqno: orderId,
            ordno: orderNo,
            action,
            price,
            quantity,
            order_type: (str(d, 'TIF', 'tif') || fallback?.tif || 'ROD') as Trade['order']['order_type'],
            price_type: 'LMT',
            ...(octype ? { octype } : {}),
            ...(userDefine ? { custom_field: userDefine } : {}),
            account: { broker_id: '國票', account_id: accountId || 'ibforder', account_type: 'F' },
        },
        status: {
            id: `${WATERLAND_ID_PREFIX}${orderNo || orderId || userDefine}`,
            status,
            status_code: str(d, 'Status', 'status'),
            ...(tsRaw > 0 ? { order_ts: tsRaw } : {}),
            order_quantity: quantity,
            deal_quantity: dealQty,
            cancel_quantity: cancelQty,
            modified_price: 0,
            msg: msg || '國票委託',
            deals: [],
        },
    };
}

// ---- 國票委託 store（獨立於 trading-state，委託列表合併顯示）----

let waterlandTrades: Trade[] = [];
const tradeListeners = new Set<() => void>();
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollInFlight = false;

function emitTrades() {
    tradeListeners.forEach((l) => l());
}

export function getWaterlandTrades(): Trade[] {
    return waterlandTrades;
}

export function useWaterlandTrades(): Trade[] {
    return useSyncExternalStore(
        (l) => {
            tradeListeners.add(l);
            return () => tradeListeners.delete(l);
        },
        getWaterlandTrades,
    );
}

function upsertTrade(trade: Trade) {
    const idx = waterlandTrades.findIndex((t) => t.order.id === trade.order.id);
    // 下單回傳先以 user_define 佔位；輪詢拿到正式委託書號後取代佔位列
    const placeholderIdx = trade.order.custom_field
        ? waterlandTrades.findIndex(
            (t) => t.order.id !== trade.order.id && t.order.custom_field === trade.order.custom_field,
        )
        : -1;
    const next = [...waterlandTrades];
    if (placeholderIdx >= 0) next.splice(placeholderIdx, 1);
    const at = next.findIndex((t) => t.order.id === trade.order.id);
    if (at >= 0) {
        // 保留已知的成交明細（updates 不帶 deals，matches 另外併入）
        next[at] = { ...trade, status: { ...trade.status, deals: next[at]!.status.deals } };
    } else if (idx >= 0) {
        next[idx] = trade;
    } else {
        next.push(trade);
    }
    waterlandTrades = next.slice(-200);
    emitTrades();
}

function applyMatches(matches: Dict[]) {
    let changed = false;
    const next = waterlandTrades.map((t) => {
        const orderNo = t.order.ordno;
        const mine = matches.filter((m) => {
            const no = str(m, 'OrderNo', 'order_no', 'orderNo');
            const ud = str(m, 'UserDefine', 'user_define');
            return (orderNo && no === orderNo) || (t.order.custom_field && ud === t.order.custom_field);
        });
        if (mine.length === 0) return t;
        const deals = mine.map((m, i) => ({
            seq: str(m, 'OrderID', 'MatchID', 'seq') || `${orderNo}-${i}`,
            price: num(m, 'MatchPrice', 'match_price', 'Price', 'price'),
            quantity: num(m, 'MatchQty', 'match_qty', 'Qty', 'qty', 'CumQty'),
            ts: num(m, 'Time', 'time', 'timestamp'),
        })).filter((d) => d.quantity > 0);
        if (deals.length === 0) return t;
        changed = true;
        return { ...t, status: { ...t.status, deals } };
    });
    if (changed) {
        waterlandTrades = next;
        emitTrades();
    }
}

export async function pollWaterlandOrders(): Promise<void> {
    if (pollInFlight) return;
    pollInFlight = true;
    try {
        const [updates, matches] = await Promise.all([
            ibforderFetch<Dict[]>('/orders/updates?limit=100', { timeoutMs: 5000 }),
            ibforderFetch<Dict[]>('/orders/matches?limit=100', { timeoutMs: 5000 }).catch(() => [] as Dict[]),
        ]);
        // 只顯示微台委託（Phase 1 範圍）；同委託以最新一筆更新為準
        const byId = new Map<string, Trade>();
        for (const u of Array.isArray(updates) ? updates : []) {
            const symbol = str(u, 'Symbol', 'symbol').toUpperCase();
            if (symbol && !symbol.startsWith('TMF')) continue;
            const trade = waterlandUpdateToTrade(u);
            if (!trade.contract.code.startsWith('TMF')) continue;
            byId.set(trade.order.id, trade);
        }
        for (const trade of byId.values()) upsertTrade(trade);
        if (Array.isArray(matches)) applyMatches(matches);
    } catch {
        // 輪詢失敗不吵使用者；下單/刪單路徑會自行呈現連線錯誤
    } finally {
        pollInFlight = false;
    }
}

export function startWaterlandPolling() {
    if (pollTimer !== null) return;
    void pollWaterlandOrders();
    pollTimer = setInterval(() => void pollWaterlandOrders(), 1000);
}

export function stopWaterlandPolling() {
    if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
}

/** 依目前設定啟停輪詢（選國票時每約 1 秒更新委託）。 */
export function syncWaterlandPolling() {
    if (getFuturesBrokerSettings().broker === 'waterland') startWaterlandPolling();
    else stopWaterlandPolling();
}

// ---- 下單 / 刪單 ----

export async function placeWaterlandFuturesOrder(
    contract: ContractBase,
    order: FuturesOrderReq,
    opts?: { beforeDispatch?: () => void },
): Promise<Trade> {
    const settings = getFuturesBrokerSettings();
    const symbol = (contract.target_code || contract.code || '').toUpperCase();
    if (!symbol.startsWith('TMF') || /R[12]$/.test(symbol)) {
        throw notStarted(
            `國票期貨下單未送出：Phase 1 只支援微台 TMF 實際月份合約（收到 ${contract.code}）；請改選永豐或切換到微台實際月份`,
        );
    }
    if (order.octype !== 'New' && order.octype !== 'Cover') {
        throw notStarted(
            `國票期貨下單未送出：國票倉別只接受新倉／平倉（目前為 ${order.octype ?? 'Auto'}），請改選新倉或平倉後再送`,
        );
    }
    if (!Number.isInteger(order.quantity) || order.quantity <= 0) {
        throw notStarted('國票期貨下單未送出：口數必須為正整數');
    }
    const isMarket = order.price_type === 'MKT' || order.price_type === 'MKP';
    let price = order.price;
    let tif = order.order_type;
    if (isMarket) {
        const ref = await referencePrice(contract, order.action);
        price = iocLimitPrice(order.action, ref, settings.marketOffsetPoints);
        tif = 'IOC';
        if (price <= 0) throw notStarted('國票期貨下單未送出：IOC 限價計算結果不合法');
    } else if (!Number.isFinite(price) || price <= 0) {
        throw notStarted('國票期貨下單未送出：限價單需要有效價格');
    }

    // 送出前確認 ibforder 登入狀態與環境；正式環境需使用者在設定開啟允許
    let health: IbforderHealth;
    try {
        health = await fetchIbforderHealth();
    } catch (e) {
        throw notStarted(e instanceof Error ? `國票期貨下單未送出：${e.message}` : '國票期貨下單未送出：無法連線 ibforder');
    }
    if (!health.logged_in) {
        throw notStarted('國票期貨下單未送出：ibforder 尚未登入，請先啟動並登入 ibforder 服務');
    }
    const formal = health.env === '正式';
    if (formal && !settings.allowWaterlandFormal) {
        throw notStarted(
            '國票期貨下單未送出：ibforder 目前為正式環境，且設定「允許國票正式環境下單」未開啟；確認後請到設定開啟',
        );
    }

    opts?.beforeDispatch?.();
    let result: { sent?: boolean; user_define?: string; update?: Dict | null; reason_hint?: unknown };
    try {
        result = await ibforderFetch('/orders', {
            method: 'POST',
            timeoutMs: 20000,
            body: JSON.stringify({
                symbol,
                side: order.action === 'Buy' ? '買進' : '賣出',
                position: order.octype === 'New' ? '新倉' : '平倉',
                tif,
                qty: order.quantity,
                price,
                note: '',
                wait_timeout: 10,
                confirm_formal: formal,
            }),
        });
    } catch (e) {
        const err = e as { status?: number; ibforderUnreachable?: boolean };
        if (typeof err.status === 'number') {
            // ibforder 明確回 HTTP 錯誤（參數/未登入/正式防呆）：視為未送出並呈現原因
            throw notStarted(e instanceof Error ? e.message : '國票下單被 ibforder 拒絕');
        }
        // timeout／網路中斷：單可能已送出，絕不自動重送
        throw outcomeUnknown(
            '國票下單結果不明：ibforder 無回應，委託可能已送出。請到委託列表核對，確認前請勿重新下單',
        );
    }
    if (!result || result.sent !== true) {
        const hint = Array.isArray(result?.reason_hint) ? result.reason_hint.join('；') : '';
        throw notStarted(`國票下單被拒絕（ibforder 回 sent=false）${hint ? `：${hint}` : ''}；未送出`);
    }
    const fallback = {
        symbol,
        action: order.action,
        price,
        quantity: order.quantity,
        tif,
        octype: order.octype,
        userDefine: result.user_define ?? '',
    };
    const trade = result.update && typeof result.update === 'object'
        ? waterlandUpdateToTrade(result.update, fallback)
        : waterlandUpdateToTrade({}, fallback);
    upsertTrade(trade);
    startWaterlandPolling();
    void pollWaterlandOrders();
    return trade;
}

export async function cancelWaterlandOrder(tradeId: string, opts?: { beforeSend?: () => void }): Promise<Trade> {
    const orderNo = tradeId.slice(WATERLAND_ID_PREFIX.length);
    const existing = waterlandTrades.find((t) => t.order.id === tradeId);
    if (!orderNo || (existing && !existing.order.ordno)) {
        throw notStarted('國票刪單未送出：尚未取得委託書號，請待委託回報更新後再刪');
    }
    opts?.beforeSend?.();
    try {
        await ibforderFetch(`/orders/${encodeURIComponent(orderNo)}`, { method: 'DELETE', timeoutMs: 10000 });
    } catch (e) {
        const err = e as { status?: number };
        if (typeof err.status === 'number') {
            throw notStarted(e instanceof Error ? e.message : '國票刪單被 ibforder 拒絕');
        }
        throw outcomeUnknown('國票刪單結果不明：ibforder 無回應，請到委託列表核對，勿自動重送');
    }
    // 等回報確認（最多約 3 秒輪詢）；未確認就回目前狀態，摘要會標未確認
    for (let i = 0; i < 3; i++) {
        await pollWaterlandOrders();
        const now = waterlandTrades.find((t) => t.order.id === tradeId);
        if (now && (now.status.status === 'Cancelled' || now.status.status === 'Filled')) return now;
        if (i < 2) await new Promise((r) => setTimeout(r, 700));
    }
    const now = waterlandTrades.find((t) => t.order.id === tradeId);
    if (now) return now;
    throw outcomeUnknown('國票刪單已送出但未取得回報確認，請到委託列表核對，勿自動重送');
}

export function waterlandModifyRefusal(): Error {
    return notStarted('國票委託不支援改價／改量（Phase 1）；需要調整請先刪單再重新下單');
}
