// src/lib/broker/settings.ts — 期貨下單券商設定（Phase 1）。
//
// 預設永豐（sinotrade），行為與抽象化之前完全一致。選國票（waterland）時
// 期貨下單改走使用者本機的 ibforder web service；報價與證券不受影響。

import { useSyncExternalStore } from 'react';

export type FuturesBrokerId = 'sinotrade' | 'waterland';

export interface FuturesBrokerSettings {
    /** 期貨下單券商；預設永豐 */
    broker: FuturesBrokerId;
    /** ibforder web service 位址 */
    ibforderBaseUrl: string;
    /** 國票市價模擬：IOC 限價偏移點數 N（買進加、賣出減） */
    marketOffsetPoints: number;
    /** 允許國票正式環境下單（預設關閉；關閉時 ibforder 為正式環境一律拒送） */
    allowWaterlandFormal: boolean;
}

export const FUTURES_BROKER_SETTINGS_KEY = 'sj-pro-futures-broker';

export const DEFAULT_FUTURES_BROKER_SETTINGS: FuturesBrokerSettings = {
    broker: 'waterland',
    ibforderBaseUrl: 'http://localhost:5007',
    marketOffsetPoints: 27,
    allowWaterlandFormal: false,
};

/** 能力宣告：UI 與後端都依此停用不支援的操作（Phase 1 國票無改價/改量/持倉/保證金/市價）。 */
export interface FuturesBrokerCapabilities {
    marketOrder: boolean;
    modifyPrice: boolean;
    modifyQty: boolean;
    positions: boolean;
    margin: boolean;
    pushEvents: boolean;
}

export const FUTURES_BROKER_CAPABILITIES: Record<FuturesBrokerId, FuturesBrokerCapabilities> = {
    sinotrade: {
        marketOrder: true,
        modifyPrice: true,
        modifyQty: true,
        positions: true,
        margin: true,
        pushEvents: true,
    },
    waterland: {
        // 市價以 IOC 限價 ± N 點模擬，不送真正的市價單
        marketOrder: false,
        modifyPrice: false,
        modifyQty: false,
        positions: false,
        margin: false,
        pushEvents: false,
    },
};

export function sanitizeFuturesBrokerSettings(raw: unknown): FuturesBrokerSettings {
    const d = DEFAULT_FUTURES_BROKER_SETTINGS;
    if (!raw || typeof raw !== 'object') return { ...d };
    const r = raw as Record<string, unknown>;
    const broker: FuturesBrokerId = r.broker === 'sinotrade' ? 'sinotrade' : 'waterland';
    const baseUrl = typeof r.ibforderBaseUrl === 'string' && r.ibforderBaseUrl.trim()
        ? r.ibforderBaseUrl.trim().replace(/\/+$/, '')
        : d.ibforderBaseUrl;
    const offset = typeof r.marketOffsetPoints === 'number' && Number.isFinite(r.marketOffsetPoints)
        ? Math.min(1000, Math.max(0, Math.round(r.marketOffsetPoints)))
        : d.marketOffsetPoints;
    return {
        broker,
        ibforderBaseUrl: baseUrl,
        marketOffsetPoints: offset,
        allowWaterlandFormal: r.allowWaterlandFormal === true,
    };
}

function readStored(): FuturesBrokerSettings {
    try {
        const raw = localStorage.getItem(FUTURES_BROKER_SETTINGS_KEY);
        return sanitizeFuturesBrokerSettings(raw ? JSON.parse(raw) : null);
    } catch {
        return { ...DEFAULT_FUTURES_BROKER_SETTINGS };
    }
}

let settings = readStored();
const listeners = new Set<() => void>();

function emit() {
    listeners.forEach((l) => l());
}

// 彈出視窗與主視窗共用 localStorage；storage 事件同步其他視窗的設定
try {
    window.addEventListener('storage', (e) => {
        if (e.key !== FUTURES_BROKER_SETTINGS_KEY && e.key !== null) return;
        const next = readStored();
        if (JSON.stringify(next) !== JSON.stringify(settings)) {
            settings = next;
            emit();
        }
    });
} catch {
    // non-browser environment
}

export function getFuturesBrokerSettings(): FuturesBrokerSettings {
    return settings;
}

export function isWaterlandFutures(): boolean {
    return settings.broker === 'waterland';
}

export function setFuturesBrokerSettings(patch: Partial<FuturesBrokerSettings>) {
    settings = sanitizeFuturesBrokerSettings({ ...settings, ...patch });
    try {
        localStorage.setItem(FUTURES_BROKER_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
        // session only
    }
    emit();
}

function subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => {
        listeners.delete(l);
    };
}

export function useFuturesBrokerSettings(): FuturesBrokerSettings {
    return useSyncExternalStore(subscribe, getFuturesBrokerSettings);
}
