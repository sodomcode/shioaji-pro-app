// src/lib/broker/waterland.test.ts — 期貨下單券商抽象化 Phase 1（國票微台）

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const snapshotMock = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('../market-snapshot-store', () => ({
    getMarketSnapshot: () => snapshotMock.current,
}));
vi.mock('../api', () => ({
    apiPost: vi.fn(async () => []),
}));

import {
    DEFAULT_FUTURES_BROKER_SETTINGS,
    getFuturesBrokerSettings,
    sanitizeFuturesBrokerSettings,
    setFuturesBrokerSettings,
} from './settings';
import {
    iocLimitPrice,
    placeWaterlandFuturesOrder,
    stopWaterlandPolling,
    waterlandUpdateToTrade,
} from './waterland';
import type { ContractBase } from '../types/contract';
import type { FuturesOrderReq } from '../types/order';

const TMF: ContractBase = {
    exchange: 'TAIFEX',
    code: 'TMFR1',
    security_type: 'FUT',
    target_code: 'TMFJ6',
};

const limitOrder: FuturesOrderReq = {
    action: 'Buy',
    price: 24000,
    quantity: 1,
    price_type: 'LMT',
    order_type: 'ROD',
    octype: 'New',
};

function mockFetch(handler: (url: string, init?: RequestInit) => Promise<Response> | Response) {
    const fn = vi.fn(handler);
    vi.stubGlobal('fetch', fn);
    return fn;
}

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}

describe('futures broker settings', () => {
    afterEach(() => {
        setFuturesBrokerSettings({ ...DEFAULT_FUTURES_BROKER_SETTINGS });
    });

    it('defaults to Sinotrade, localhost:5007, offset 27, formal not allowed', () => {
        expect(sanitizeFuturesBrokerSettings(null)).toEqual(DEFAULT_FUTURES_BROKER_SETTINGS);
        expect(DEFAULT_FUTURES_BROKER_SETTINGS.broker).toBe('sinotrade');
        expect(DEFAULT_FUTURES_BROKER_SETTINGS.marketOffsetPoints).toBe(27);
        expect(DEFAULT_FUTURES_BROKER_SETTINGS.allowWaterlandFormal).toBe(false);
    });

    it('sanitizes invalid stored values back to defaults', () => {
        expect(sanitizeFuturesBrokerSettings({ broker: 'x', marketOffsetPoints: -5 }).broker).toBe('sinotrade');
        expect(sanitizeFuturesBrokerSettings({ marketOffsetPoints: 10.6 }).marketOffsetPoints).toBe(11);
        expect(sanitizeFuturesBrokerSettings({ ibforderBaseUrl: 'http://localhost:5007/' }).ibforderBaseUrl)
            .toBe('http://localhost:5007');
    });
});

describe('iocLimitPrice', () => {
    it('buy adds N points, sell subtracts N points', () => {
        expect(iocLimitPrice('Buy', 24000, 27)).toBe(24027);
        expect(iocLimitPrice('Sell', 24000, 27)).toBe(23973);
        expect(iocLimitPrice('Buy', 24000, 0)).toBe(24000);
    });
});

describe('waterlandUpdateToTrade', () => {
    it('maps callback tags to Trade with waterland: id prefix', () => {
        const t = waterlandUpdateToTrade({
            Acno: '1234567',
            Symbol: 'TMFJ6',
            OrderNo: 'A001',
            OrderID: 'W99',
            Side: 'Sell',
            Qty: '2',
            Leaves: '1',
            CumQty: '1',
            Status: 'PartiallyFilled',
            OrderPrice: '24010',
            TIF: 'IOC',
            PositionEffect: 'Close',
            UserDefine: 'ud1',
        });
        expect(t.order.id).toBe('waterland:A001');
        expect(t.order.ordno).toBe('A001');
        expect(t.order.action).toBe('Sell');
        expect(t.order.octype).toBe('Cover');
        expect(t.order.account?.broker_id).toBe('國票');
        expect(t.contract.code).toBe('TMFJ6');
        expect(t.status.status).toBe('PartFilled');
        expect(t.status.deal_quantity).toBe(1);
        expect(t.status.cancel_quantity).toBe(0);
    });

    it('tolerates lowercase keys and canceled quantity derivation', () => {
        const t = waterlandUpdateToTrade({
            symbol: 'TMFJ6', orderno: 'B002', side: '買進', qty: 3, cumqty: 1,
            status: 'Canceled', orderprice: 23990,
        });
        expect(t.order.id).toBe('waterland:B002');
        expect(t.order.action).toBe('Buy');
        expect(t.status.status).toBe('Cancelled');
        expect(t.status.cancel_quantity).toBe(2);
    });
});

describe('placeWaterlandFuturesOrder', () => {
    beforeEach(() => {
        snapshotMock.current = undefined;
        setFuturesBrokerSettings({
            broker: 'waterland',
            ibforderBaseUrl: 'http://localhost:5007',
            marketOffsetPoints: 27,
            allowWaterlandFormal: false,
        });
    });
    afterEach(() => {
        stopWaterlandPolling();
        vi.unstubAllGlobals();
        setFuturesBrokerSettings({ ...DEFAULT_FUTURES_BROKER_SETTINGS });
    });

    it('rejects Auto/DayTrade octype without sending', async () => {
        const fetchFn = mockFetch(() => json({}));
        await expect(placeWaterlandFuturesOrder(TMF, { ...limitOrder, octype: 'Auto' }))
            .rejects.toThrow(/新倉／平倉/);
        await expect(placeWaterlandFuturesOrder(TMF, { ...limitOrder, octype: 'DayTrade' }))
            .rejects.toThrow(/新倉／平倉/);
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('rejects non-TMF contracts without sending', async () => {
        const fetchFn = mockFetch(() => json({}));
        await expect(placeWaterlandFuturesOrder(
            { exchange: 'TAIFEX', code: 'TXFR1', security_type: 'FUT', target_code: 'TXFJ6' },
            limitOrder,
        )).rejects.toThrow(/只支援微台/);
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('rejects formal environment when not allowed, never posts the order', async () => {
        const fetchFn = mockFetch((url) => {
            if (url.endsWith('/health')) return json({ logged_in: true, env: '正式', account: '1' });
            return json({ sent: true });
        });
        await expect(placeWaterlandFuturesOrder(TMF, limitOrder)).rejects.toThrow(/正式環境/);
        expect(fetchFn.mock.calls.some(([u]) => String(u).endsWith('/orders'))).toBe(false);
    });

    it('places a limit order in test env and maps the update to Trade', async () => {
        const bodies: unknown[] = [];
        mockFetch((url, init) => {
            if (url.endsWith('/health')) return json({ logged_in: true, env: '測試', account: '1' });
            if (url.endsWith('/orders')) {
                bodies.push(JSON.parse(String(init?.body)));
                return json({
                    sent: true,
                    user_define: 'ud9',
                    update: {
                        Symbol: 'TMFJ6', OrderNo: 'C003', Side: 'Buy', Qty: 1,
                        Leaves: 1, CumQty: 0, Status: 'Working', OrderPrice: 24000,
                        TIF: 'ROD', PositionEffect: 'Open', UserDefine: 'ud9',
                    },
                });
            }
            return json([]);
        });
        const trade = await placeWaterlandFuturesOrder(TMF, limitOrder);
        expect(trade.order.id).toBe('waterland:C003');
        expect(bodies[0]).toMatchObject({
            symbol: 'TMFJ6', side: '買進', position: '新倉', tif: 'ROD',
            qty: 1, price: 24000, confirm_formal: false,
        });
        expect(getFuturesBrokerSettings().broker).toBe('waterland');
    });

    it('converts market order to IOC limit at reference ± N', async () => {
        snapshotMock.current = {
            code: 'TMFJ6', exchange: 'TAIFEX', datetime: new Date().toISOString(),
            open: 0, high: 0, low: 0, close: 24000, average_price: 0,
            buy_price: 23999, buy_volume: 1, sell_price: 24001, sell_volume: 1,
            volume: 0, total_volume: 0, amount: 0, total_amount: 0,
            change_price: 0, change_rate: 0, change_type: '', tick_type: '',
            volume_ratio: 0, yesterday_volume: 0,
        };
        const bodies: Record<string, unknown>[] = [];
        mockFetch((url, init) => {
            if (url.endsWith('/health')) return json({ logged_in: true, env: '測試' });
            if (url.endsWith('/orders')) {
                bodies.push(JSON.parse(String(init?.body)));
                return json({ sent: true, user_define: 'ud10', update: null });
            }
            return json([]);
        });
        await placeWaterlandFuturesOrder(TMF, {
            ...limitOrder, price: 0, price_type: 'MKT', order_type: 'IOC', octype: 'Cover',
        });
        // 買進參考價取賣一 24001 + 27 = 24028
        expect(bodies[0]).toMatchObject({ price: 24028, tif: 'IOC', position: '平倉' });
    });

    it('refuses market order when no reference price is available', async () => {
        const fetchFn = mockFetch(() => json({ logged_in: true, env: '測試' }));
        await expect(placeWaterlandFuturesOrder(TMF, {
            ...limitOrder, price: 0, price_type: 'MKT', order_type: 'IOC',
        })).rejects.toThrow(/參考價/);
        expect(fetchFn.mock.calls.some(([u]) => String(u).endsWith('/orders'))).toBe(false);
    });

    it('surfaces sent=false as rejection with reason hint', async () => {
        mockFetch((url) => {
            if (url.endsWith('/health')) return json({ logged_in: true, env: '測試' });
            return json({ sent: false, user_define: 'ud11', update: null, reason_hint: ['價格不合法'] });
        });
        await expect(placeWaterlandFuturesOrder(TMF, limitOrder)).rejects.toThrow(/價格不合法/);
    });
});
