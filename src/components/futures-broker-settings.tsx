// src/components/futures-broker-settings.tsx — 期貨下單券商設定（Phase 1）。
//
// 預設永豐。選國票時微台期貨下單改走本機 ibforder；報價與證券不變。
// 「允許國票正式環境下單」預設關閉（開啟後才會送正式環境委託）。

import { useState } from 'react';
import {
    setFuturesBrokerSettings,
    useFuturesBrokerSettings,
    type FuturesBrokerId,
} from '../lib/broker/settings';
import { fetchIbforderHealth, syncWaterlandPolling } from '../lib/broker/waterland';
import { maskAccountId, usePrivacyMode } from '../lib/privacy';
import * as hud from './hud-header.css';

const BROKER_OPTIONS: { key: FuturesBrokerId; label: string; title: string }[] = [
    { key: 'sinotrade', label: '永豐（預設）', title: '期貨下單走永豐 Shioaji，與原本相同' },
    { key: 'waterland', label: '國票（微台）', title: '微台期貨下單走本機 ibforder；證券與報價仍為永豐' },
];

export function FuturesBrokerSettings() {
    const settings = useFuturesBrokerSettings();
    const priv = usePrivacyMode();
    const [checking, setChecking] = useState(false);
    const [healthText, setHealthText] = useState<string | null>(null);

    const checkHealth = async () => {
        setChecking(true);
        try {
            const h = await fetchIbforderHealth();
            setHealthText(
                h.logged_in
                    ? `已連線並登入（${h.env}環境${h.account ? `，帳號 ${maskAccountId(h.account, priv)}` : ''}）`
                    : `已連線但尚未登入（${h.env}環境），請先登入 ibforder`,
            );
        } catch (e) {
            setHealthText(e instanceof Error ? e.message : '無法連線 ibforder');
        } finally {
            setChecking(false);
        }
    };

    return (
        <>
            <span className={hud.settingLabel}>期貨下單券商 Futures Broker</span>
            <div className={hud.settingGroup} role='group' aria-label='期貨下單券商'>
                {BROKER_OPTIONS.map((o) => (
                    <button
                        key={o.key}
                        className={hud.opt[settings.broker === o.key ? 'on' : 'off']}
                        title={o.title}
                        aria-pressed={settings.broker === o.key}
                        onClick={() => {
                            setFuturesBrokerSettings({ broker: o.key });
                            syncWaterlandPolling();
                        }}
                    >
                        {o.label}
                    </button>
                ))}
            </div>
            <span className={hud.emptyHint}>
                選國票時只有微台 TMF 期貨下單改走本機 ibforder；證券下單與所有報價仍為永豐。
                國票不支援改價／改量與持倉查詢，市價改以 IOC 限價模擬。
            </span>
            <div className={hud.saveRow}>
                <span className={hud.riskLabel}>ibforder 位址</span>
                <input
                    key={settings.ibforderBaseUrl}
                    className={hud.saveInput}
                    defaultValue={settings.ibforderBaseUrl}
                    aria-label='ibforder 位址'
                    onBlur={(e) => setFuturesBrokerSettings({ ibforderBaseUrl: e.target.value })}
                />
            </div>
            <div className={hud.saveRow}>
                <span className={hud.riskLabel}>市價偏移 N 點</span>
                <input
                    key={settings.marketOffsetPoints}
                    className={hud.saveInput}
                    inputMode='numeric'
                    defaultValue={settings.marketOffsetPoints}
                    aria-label='國票市價模擬 IOC 限價偏移點數'
                    onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isInteger(v) && v >= 0) {
                            setFuturesBrokerSettings({ marketOffsetPoints: v });
                        }
                    }}
                />
            </div>
            <span className={hud.emptyHint}>
                國票市價單改送 IOC 限價：買進為參考價加 N 點、賣出為參考價減 N 點（預設 27 點，可在此覆蓋）。
            </span>
            <div className={hud.switchRow}>
                <span
                    className={hud.switchLabel}
                    title='開啟後，ibforder 為正式環境時才允許送出國票委託；預設關閉，正式環境一律拒送'
                >
                    允許國票正式環境下單
                </span>
                <button
                    className={hud.switchTrack[settings.allowWaterlandFormal ? 'on' : 'off']}
                    aria-label='允許國票正式環境下單'
                    aria-pressed={settings.allowWaterlandFormal}
                    title={settings.allowWaterlandFormal ? '關閉國票正式環境下單' : '開啟國票正式環境下單'}
                    onClick={() =>
                        setFuturesBrokerSettings({
                            allowWaterlandFormal: !settings.allowWaterlandFormal,
                        })
                    }
                />
            </div>
            <button
                className={hud.updateBtn}
                disabled={checking}
                aria-busy={checking}
                onClick={() => void checkHealth()}
            >
                {checking ? '檢查中…' : '檢查國票連線狀態'}
            </button>
            {healthText && <span className={hud.emptyHint}>{healthText}</span>}
        </>
    );
}
