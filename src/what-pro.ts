import type { App } from 'obsidian';
import type { SponsorsManager } from './license/index';
import {
	demoText,
	showWhatProAdds,
	type WhatProDemoFeature,
	type WhatProModal,
} from './license/github-obsidian';
import { exportCanvasToMarkdown } from './exporter';
import {
	detectOverlaps,
	layoutAtlasCanvas,
	layoutMindmap,
	mergeMindmapUpdate,
} from './layout';
import { parseMarkdownOutline } from './parser';
import { PRO_FEATURES } from './pro-features';
import { PRO_UI, SPONSORS, proUpgradeUrl } from './pro';
import type { CanvasDocument } from './types';

const SAMPLE_OUTLINE = [
	'# Product Strategy',
	'## Discovery',
	'- User interviews',
	'  - Pain points',
	'  - Workflow gaps',
	'## Delivery',
	'- Milestone 1',
	'- Milestone 2',
].join('\n');

const DEMOS: Record<string, (el: HTMLElement) => void> = {
	'radial-topdown-layouts': (el) => {
		const tree = parseMarkdownOutline(SAMPLE_OUTLINE);
		const radial = layoutMindmap(tree, { layout: 'radial', colorMode: 'branch' });
		const overlaps = detectOverlaps(radial.nodes);
		const lines = radial.nodes
			.slice(0, 5)
			.map((n) => `${n.id}: x=${n.x}, y=${n.y}, ${n.width}x${n.height}`);
		lines.push(`... (${radial.nodes.length} nodes, ${overlaps.length} overlaps)`);
		demoText(el, 'Radial mindmap coordinates from sample outline:', lines.join('\n'));
	},
	'live-relayout-merge': (el) => {
		const tree = parseMarkdownOutline(SAMPLE_OUTLINE);
		const initial = layoutMindmap(tree, { layout: 'horizontal' });
		const withUserNote: CanvasDocument = {
			nodes: [
				...initial.nodes,
				{
					id: 'user-note-1',
					type: 'text',
					text: 'Keep Q4 budget review attached here',
					x: 40,
					y: 320,
					width: 240,
					height: 90,
				},
			],
			edges: [...initial.edges],
		};
		const updatedTree = parseMarkdownOutline(`${SAMPLE_OUTLINE}\n- Launch checklist`);
		const fresh = layoutMindmap(updatedTree, { layout: 'horizontal' });
		const merged = mergeMindmapUpdate(withUserNote, fresh, { preserveCustomPositions: true });
		demoText(
			el,
			'Non-destructive update summary:',
			`Added nodes: ${merged.summary.addedNodes}\nUpdated managed nodes: ${merged.summary.updatedNodes}\nPreserved user annotations: ${merged.summary.preservedUserNodes}`,
		);
	},
	'batch-folder-atlas': (el) => {
		const atlas = layoutAtlasCanvas([
			{ filePath: 'Projects/Roadmap Mindmap.canvas', title: 'Roadmap' },
			{ filePath: 'Projects/Architecture Mindmap.canvas', title: 'Architecture' },
			{ filePath: 'Projects/Launch Mindmap.canvas', title: 'Launch' },
		]);
		const lines = atlas.nodes.map((n) =>
			n.type === 'file' ? `${n.file} -> (${n.x}, ${n.y})` : n.id,
		);
		demoText(el, 'Generated Projects Atlas.canvas cards:', lines.join('\n'));
	},
	'canvas-to-markdown-export': (el) => {
		const tree = parseMarkdownOutline(SAMPLE_OUTLINE);
		const doc = layoutMindmap(tree, { layout: 'horizontal' });
		const exported = exportCanvasToMarkdown(doc);
		demoText(el, 'Round-trip Markdown outline exported from .canvas:', exported.trim());
	},
};

export function whatProFeatures(): WhatProDemoFeature[] {
	return PRO_FEATURES.map((f) => ({
		...f,
		demo: (el: HTMLElement) => {
			const render = DEMOS[f.id];
			if (render) {
				render(el);
			} else {
				el.createEl('p', { text: f.line });
			}
			const link = el.createEl('a', {
				text: 'Compare free and Pro',
				href: proUpgradeUrl('what-pro'),
				cls: 'cmo-upgrade-inline-link',
			});
			link.setAttr('target', '_blank');
			link.setAttr('rel', 'noopener noreferrer');
		},
	}));
}

export function openWhatPro(
	app: App,
	pro: SponsorsManager | null,
	pluginId: string,
	pluginName: string,
): WhatProModal {
	return showWhatProAdds(
		app,
		pro,
		{
			pluginId,
			pluginName,
			features: whatProFeatures(),
			priceText: PRO_UI.priceText,
		},
		SPONSORS,
	);
}
