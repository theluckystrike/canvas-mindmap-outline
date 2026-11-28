import {
	type App,
	PluginSettingTab,
	type SettingDefinitionItem,
	type SettingGroupItem,
} from 'obsidian';
import {
	proValueCardSettingItem,
	redrawKeepFocus,
	sponsorsSettingItemsWithWhatPro,
} from './license/github-obsidian';
import { helloSettingItems } from './hello/settings';
import type CanvasMindmapOutlinePlugin from './main';
import { PRO_UI } from './pro';
import type { CanvasMindmapSettings, ColorMode, LayoutMode } from './types';

export const DEFAULT_SETTINGS: CanvasMindmapSettings = {
	defaultLayout: 'horizontal',
	colorMode: 'branch',
	includeBullets: true,
	maxDepth: 0,
	outputFolder: '',
	preserveCustomPositions: true,
	openPreviewOnRibbon: true,
};

function sanitizeFolderPath(raw: unknown): string {
	if (typeof raw !== 'string') return DEFAULT_SETTINGS.outputFolder;
	return raw
		.trim()
		.replace(/\\/g, '/')
		.replace(/^\/+|\/+$/g, '');
}

export function normalizeSettings(saved: unknown): CanvasMindmapSettings {
	const s =
		saved !== null && typeof saved === 'object' && !Array.isArray(saved)
			? (saved as Record<string, unknown>)
			: {};

	const rawLayout = s.defaultLayout;
	const defaultLayout: LayoutMode =
		rawLayout === 'horizontal' || rawLayout === 'top-down' || rawLayout === 'radial'
			? rawLayout
			: DEFAULT_SETTINGS.defaultLayout;

	const rawColor = s.colorMode;
	const colorMode: ColorMode =
		rawColor === 'branch' || rawColor === 'depth' || rawColor === 'none'
			? rawColor
			: DEFAULT_SETTINGS.colorMode;

	const rawDepth =
		typeof s.maxDepth === 'number'
			? s.maxDepth
			: typeof s.maxDepth === 'string'
				? Number(s.maxDepth)
				: DEFAULT_SETTINGS.maxDepth;
	const maxDepth =
		Number.isFinite(rawDepth) && rawDepth >= 0 && rawDepth <= 6
			? Math.round(rawDepth)
			: DEFAULT_SETTINGS.maxDepth;

	return {
		defaultLayout,
		colorMode,
		includeBullets:
			typeof s.includeBullets === 'boolean'
				? s.includeBullets
				: DEFAULT_SETTINGS.includeBullets,
		maxDepth,
		outputFolder: sanitizeFolderPath(s.outputFolder),
		preserveCustomPositions:
			typeof s.preserveCustomPositions === 'boolean'
				? s.preserveCustomPositions
				: DEFAULT_SETTINGS.preserveCustomPositions,
		openPreviewOnRibbon:
			typeof s.openPreviewOnRibbon === 'boolean'
				? s.openPreviewOnRibbon
				: DEFAULT_SETTINGS.openPreviewOnRibbon,
	};
}

export class CanvasMindmapSettingTab extends PluginSettingTab {
	declare plugin: CanvasMindmapOutlinePlugin;

	constructor(app: App, plugin: CanvasMindmapOutlinePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [...this.productSettingDefinitions(), ...helloSettingItems()];
	}

	productSettingDefinitions(): SettingDefinitionItem[] {
		const p = this.plugin;

		const proItems: SettingGroupItem[] = [
			{
				name: 'Preserve custom positions on update',
				desc: 'Keep manually moved cards in place when updating an existing mindmap canvas (Pro).',
				control: {
					type: 'toggle',
					key: 'preserveCustomPositions',
					defaultValue: DEFAULT_SETTINGS.preserveCustomPositions,
				},
			},
		];

		if (!p.isProActive()) {
			proItems.push(
				proValueCardSettingItem({
					pluginId: 'canvas-mindmap-outline',
					surface: 'settings',
					detail: PRO_UI.proSummary,
				}),
			);
		}

		const items: SettingDefinitionItem[] = [
			{
				name: 'Default layout mode',
				desc: 'Horizontal tree is free. Top-down tree and radial mindmap layouts unlock with Pro.',
				control: {
					type: 'dropdown',
					key: 'defaultLayout',
					defaultValue: DEFAULT_SETTINGS.defaultLayout,
					options: {
						horizontal: 'Horizontal tree (free)',
						'top-down': 'Top-down tree (Pro)',
						radial: 'Radial mindmap (Pro)',
					},
				},
			},
			{
				name: 'Branch color coding',
				desc: 'Assign JSON Canvas preset colors by top-level branch, by tree depth, or leave cards uncolored.',
				control: {
					type: 'dropdown',
					key: 'colorMode',
					defaultValue: DEFAULT_SETTINGS.colorMode,
					options: {
						branch: 'Color by top-level branch',
						depth: 'Color by tree depth',
						none: 'No automatic colors',
					},
				},
			},
			{
				name: 'Include nested bullets',
				desc: 'Turn bullet and numbered list items under headings into child mindmap cards.',
				control: {
					type: 'toggle',
					key: 'includeBullets',
					defaultValue: DEFAULT_SETTINGS.includeBullets,
				},
			},
			{
				name: 'Maximum outline depth',
				desc: 'Limit how many levels below the root card are included in generated mindmaps.',
				control: {
					type: 'dropdown',
					key: 'maxDepth',
					defaultValue: String(DEFAULT_SETTINGS.maxDepth),
					options: {
						'0': 'Unlimited depth',
						'2': 'Up to 2 levels',
						'3': 'Up to 3 levels',
						'4': 'Up to 4 levels',
						'5': 'Up to 5 levels',
						'6': 'Up to 6 levels',
					},
				},
			},
			{
				name: 'Output folder',
				desc: 'Vault folder for generated .canvas files. Leave empty to create each mindmap beside its source note.',
				control: {
					type: 'text',
					key: 'outputFolder',
					defaultValue: DEFAULT_SETTINGS.outputFolder,
					placeholder: 'Mindmaps',
				},
			},
			{
				name: 'Open preview modal from ribbon',
				desc: 'Show the interactive preview modal when clicking the ribbon icon. Turn off for instant 1-click generation.',
				control: {
					type: 'toggle',
					key: 'openPreviewOnRibbon',
					defaultValue: DEFAULT_SETTINGS.openPreviewOnRibbon,
				},
			},
			{
				type: 'group',
				heading: 'Non-destructive updates and layouts (Pro)',
				items: proItems,
			},
		];

		if (p.pro) {
			items.push(...sponsorsSettingItemsWithWhatPro(p.pro, PRO_UI, () => p.openWhatPro()));
		}

		return items;
	}

	getControlValue(key: string): unknown {
		if (key === 'defaultLayout') {
			return this.plugin.isProActive() ? this.plugin.settings.defaultLayout : 'horizontal';
		}
		if (key === 'colorMode') return this.plugin.settings.colorMode;
		if (key === 'includeBullets') return this.plugin.settings.includeBullets;
		if (key === 'maxDepth') return String(this.plugin.settings.maxDepth);
		if (key === 'outputFolder') return this.plugin.settings.outputFolder;
		if (key === 'preserveCustomPositions') return this.plugin.settings.preserveCustomPositions;
		if (key === 'openPreviewOnRibbon') return this.plugin.settings.openPreviewOnRibbon;
		return undefined;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const changed = await this.plugin.updateSetting(key, value);
		if (!changed) {
			redrawKeepFocus(this);
		}
	}
}
