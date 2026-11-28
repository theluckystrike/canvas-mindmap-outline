import type { WhatProFeature } from './license/github-obsidian';

export const PRO_FEATURES: readonly WhatProFeature[] = [
	{
		id: 'radial-topdown-layouts',
		line: 'Generate radial and top-down mindmap layouts in addition to horizontal trees.',
		gate: {
			file: 'src/main.ts',
			text: 'Radial and top-down mindmap layouts need Pro.',
		},
	},
	{
		id: 'live-relayout-merge',
		line: 'Update and re-layout existing mindmap canvases non-destructively while preserving user-added annotations and custom positions.',
		gate: {
			file: 'src/main.ts',
			text: 'Non-destructive mindmap updates and live re-layout need Pro.',
		},
	},
	{
		id: 'batch-folder-atlas',
		line: 'Convert an entire folder of Markdown notes into mindmap canvases plus a master folder atlas canvas.',
		gate: {
			file: 'src/main.ts',
			text: 'Batch folder mindmap atlas generation needs Pro.',
		},
	},
	{
		id: 'canvas-to-markdown-export',
		line: 'Export any edited mindmap .canvas back into a structured Markdown heading and nested bullet outline.',
		gate: {
			file: 'src/main.ts',
			text: 'Exporting a mindmap canvas back to Markdown needs Pro.',
		},
	},
];
