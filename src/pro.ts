// Pro through GitHub Sponsors. product.yaml pro: holds the same values; fx check compares them.
// Every Pro check in the plugin calls isPro(); views redraw through onProChange().
import type { SponsorsConfig, SponsorsManager } from './license/index';
import { proValueCardUrl, showProNoticeWithWhatPro } from './license/github-obsidian';
import type { ProUpgradeSurface } from './types';

export const SPONSORS: SponsorsConfig = {
	clientId: 'Ov23lic5UPGPZqhBlBGg',
	sponsorLogin: 'theluckystrike',
	minMonthlyUsd: 9,
	oneTimeUsd: 29,
	oneTimeMonths: 0,
	scope: 'read:user',
};

export const PRO_UI = {
	proSummary:
		'Pro adds radial and top-down layouts, non-destructive re-layout preserving user annotations, batch folder mindmap atlases, and Markdown export from edited canvases.',
	priceText: 'Sponsor $9/mo (cancel anytime), or $29 once for lifetime Pro. When you have paid $29 in total, Pro stays on.',
};

export function proUpgradeUrl(surface: ProUpgradeSurface): string {
	return proValueCardUrl('canvas-mindmap-outline', surface);
}

type Listener = () => void;

let manager: SponsorsManager | null = null;
let unbind: (() => void) | null = null;
let whatPro: (() => void) | null = null;
const listeners = new Set<Listener>();

export function bindPro(pro: SponsorsManager | null): void {
	unbind?.();
	unbind = null;
	manager = pro;
	if (pro) {
		unbind = pro.onChange(() => {
			for (const cb of [...listeners]) cb();
		});
	}
}

export function resetPro(): void {
	unbind?.();
	unbind = null;
	manager = null;
	whatPro = null;
	listeners.clear();
}

export function isPro(): boolean {
	return manager?.isPro() ?? false;
}

export function onProChange(cb: Listener): () => void {
	listeners.add(cb);
	return () => {
		listeners.delete(cb);
	};
}

export function bindWhatPro(open: (() => void) | null): void {
	whatPro = open;
}

export function proNotice(lead: string): void {
	showProNoticeWithWhatPro(manager, lead, () => whatPro?.());
}
