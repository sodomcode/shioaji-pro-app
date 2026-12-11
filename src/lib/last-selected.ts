// src/lib/last-selected.ts — 記住上次選取的商品，F5 / 重啟後自動還原。
// 原本 selected 只存在記憶體，啟動時靠自選清單第一檔決定；自選清單
// 同步失敗（例如 API key 無交易權限回 403）時就沒有商品被選取，
// K 線停在舊資料、五檔沒資料，每次都要 Ctrl+K 重新導入。
// 存整個 ContractInfo（純 JSON）讓還原同步完成；參考價/漲跌停等欄位
// 可能跨日過期，App 啟動後會 ensureContract 刷新 contract cache，
// cachedSelected effect 再把 selected 換成新物件。

import type { ContractInfo } from './types/contract';

export const LAST_SELECTED_KEY = 'sj-pro-last-selected';

export function loadLastSelected(): ContractInfo | null {
    try {
        const raw = localStorage.getItem(LAST_SELECTED_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<ContractInfo> | null;
        if (!parsed || typeof parsed.code !== 'string' || !parsed.code) return null;
        if (typeof parsed.security_type !== 'string' || !parsed.security_type) return null;
        return parsed as ContractInfo;
    } catch {
        return null;
    }
}

export function saveLastSelected(contract: ContractInfo | null): void {
    try {
        if (contract) localStorage.setItem(LAST_SELECTED_KEY, JSON.stringify(contract));
    } catch {
        // 儲存空間不可用：只是不能還原，不影響當下使用
    }
}
