import { beforeEach, describe, expect, it } from 'vitest';
import { LAST_SELECTED_KEY, loadLastSelected, saveLastSelected } from './last-selected';
import type { ContractInfo } from './types/contract';

const tmf = { code: 'TMFR1', security_type: 'FUT', name: '微型臺指期貨近月' } as ContractInfo;

describe('last-selected', () => {
    beforeEach(() => localStorage.clear());

    it('round-trips the selected contract', () => {
        saveLastSelected(tmf);
        expect(loadLastSelected()).toEqual(tmf);
    });

    it('returns null when nothing stored or data is malformed', () => {
        expect(loadLastSelected()).toBeNull();
        localStorage.setItem(LAST_SELECTED_KEY, '{broken');
        expect(loadLastSelected()).toBeNull();
        localStorage.setItem(LAST_SELECTED_KEY, JSON.stringify({ name: 'no code' }));
        expect(loadLastSelected()).toBeNull();
    });

    it('saving null keeps the previous selection', () => {
        saveLastSelected(tmf);
        saveLastSelected(null);
        expect(loadLastSelected()).toEqual(tmf);
    });
});
