// Vitest setup: tests never read the published shioaji-data site.
// The product search hook loads US Chinese names from it on the first letter
// or Chinese input; a real download finishing mid-test would re-run searches
// at a random moment. Requests there fail like an offline network; tests that
// need the data use the fake host in lib/company-data/__fixtures__.
const realFetch = globalThis.fetch;
if (typeof realFetch === 'function') {
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.startsWith('https://sinotrade.github.io/shioaji-data/')) {
            return Promise.reject(new TypeError('shioaji-data is offline in tests'));
        }
        return realFetch(input, init);
    }) as typeof fetch;
}

// 產品預設期貨下單券商為國票（waterland）；上游測試以永豐下單為前提，
// 測試環境預先寫入 sinotrade，避免期貨委託被路由到 ibforder。
try {
    if (typeof localStorage === 'undefined') {
        const store = new Map<string, string>();
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            writable: true,
            value: {
                getItem: (k: string) => store.get(k) ?? null,
                setItem: (k: string, v: string) => { store.set(k, String(v)); },
                removeItem: (k: string) => { store.delete(k); },
                clear: () => { store.clear(); },
            },
        });
    }
    localStorage.setItem('sj-pro-futures-broker', JSON.stringify({ broker: 'sinotrade' }));
} catch {
    // non-browser test environment
}
