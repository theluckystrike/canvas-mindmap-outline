import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { missingGates, whatProModel } from '../src/license/github-obsidian';
import {
	COPY_TAG,
	PRO_MONTHLY_CHECKOUT_URL_V2,
	PRO_SPONSOR_CHECKOUT_URL_V2,
	TIER2_CUTOFF_MS,
	monthlySponsorUrl,
	sponsorUrl,
} from '../src/license/github';
import { PRO_VALUE_HEADLINE } from '../src/license/pro-value-card';
import { exportCanvasToMarkdown } from '../src/exporter';
import {
	buildMindmapSummary,
	detectOverlaps,
	layoutAtlasCanvas,
	layoutMindmap,
	measureNodeSize,
	mergeMindmapUpdate,
	rebuildOutlineFromManagedCanvas,
	relayoutCanvasPreservingAnnotations,
	validateCanvasDocument,
} from '../src/layout';
import {
	getOutlineStats,
	isManagedNodeId,
	parseMarkdownOutline,
} from '../src/parser';
import { PRO_FEATURES } from '../src/pro-features';
import { PRO_UI, SPONSORS, proUpgradeUrl } from '../src/pro';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';
import type { CanvasDocument } from '../src/types';

describe('Markdown outline parser', () => {
	it('parses headings and nested bullets while skipping frontmatter and fenced code blocks', () => {
		const md = [
			'---',
			'tags: [plan]',
			'---',
			'# Strategy',
			'```markdown',
			'# Ignored heading',
			'- Ignored bullet',
			'```',
			'## Discovery',
			'- User interviews',
			'  * Pain points',
			'  - Feature gaps',
			'~~~',
			'## Also ignored',
			'~~~',
			'## Delivery',
			'1. Milestone one',
			'\t- Subtask alpha',
		].join('\n');

		const root = parseMarkdownOutline(md);
		expect(root.text).toBe('Strategy');
		expect(root.children.map((c) => c.text)).toEqual(['Discovery', 'Delivery']);
		expect(root.children[0]?.children[0]?.children.map((c) => c.text)).toEqual([
			'Pain points',
			'Feature gaps',
		]);
		expect(root.children[1]?.children[0]?.children.map((c) => c.text)).toEqual([
			'Subtask alpha',
		]);
		expect(getOutlineStats(root)).toEqual({ nodeCount: 8, edgeCount: 7, maxDepth: 3 });
	});

	it('generates deterministic managed IDs and disambiguates duplicate sibling labels', () => {
		const md = '# Root\n## Section\n- Item\n- Item\n- Item';
		const first = parseMarkdownOutline(md);
		const second = parseMarkdownOutline(md);

		expect(first.id).toBe(second.id);
		expect(isManagedNodeId(first.id)).toBe(true);
		const items = first.children[0]!.children;
		expect(new Set(items.map((n) => n.id)).size).toBe(3);
	});

	it('handles empty notes gracefully with fallback root title', () => {
		const root = parseMarkdownOutline('   \n\n', { rootTitle: 'Empty Note' });
		expect(root.text).toBe('Empty Note');
		expect(root.children).toEqual([]);
	});

	it('strips UTF-8 BOM and ignores inline and multi-line Obsidian comments while preserving source lines', () => {
		const md = [
			'\uFEFF# Launch Plan %% internal %%',
			'%%',
			'## Draft section to hide',
			'- Hidden bullet',
			'```',
			'%%',
			'## Active Goals',
			'- Ship v1.1.1 %% review note %%',
			'```md',
			'%% literal percent inside fence',
			'# Ignored fence heading',
			'```',
			'- Verify release',
		].join('\n');

		const root = parseMarkdownOutline(md);
		expect(root.text).toBe('Launch Plan');
		expect(root.sourceLine).toBe(1);
		expect(root.children.map((c) => c.text)).toEqual(['Active Goals']);
		expect(root.children[0]?.sourceLine).toBe(7);
		expect(root.children[0]?.children.map((c) => c.text)).toEqual([
			'Ship v1.1.1',
			'Verify release',
		]);
		expect(root.children[0]?.children[1]?.sourceLine).toBe(13);
	});
});

describe('Mindmap layout engine and JSON Canvas 1.0 validation', () => {
	const richMarkdown = [
		'# Quarterly Engineering Roadmap',
		'## Platform Architecture',
		'- Event bus migration with zero downtime',
		'  - Schema registry validation',
		'  - Dead letter replay worker',
		'- Multi-region read replicas',
		'## Developer Experience',
		'- Instant local preview environment',
		'- Automated release notes generator',
		'  - Changelog parser',
		'  - Breaking change detector',
		'## Reliability',
		'- SLO burn rate alerts',
		'- Chaos testing in staging',
		'## Security',
		'- Token rotation audit',
		'- Dependency provenance checks',
	].join('\n');

	it('produces valid, collision-free horizontal, top-down, and radial mindmaps', () => {
		const root = parseMarkdownOutline(richMarkdown);
		for (const layout of ['horizontal', 'top-down', 'radial'] as const) {
			const doc = layoutMindmap(root, { layout, colorMode: 'branch' });
			const validation = validateCanvasDocument(doc);
			expect(validation.errors).toEqual([]);
			expect(validation.valid).toBe(true);
			expect(detectOverlaps(doc.nodes)).toEqual([]);
			expect(doc.nodes.length).toBe(17);
			expect(doc.edges.length).toBe(16);
		}
	});

	it('measures larger boxes for longer text and respects min/max width', () => {
		const shortSize = measureNodeSize('Hi', 'bullet', 160, 320);
		const longSize = measureNodeSize(
			'This is a much longer mindmap card description that should wrap across multiple lines cleanly',
			'bullet',
			160,
			320,
		);
		expect(shortSize.width).toBe(160);
		expect(longSize.width).toBe(320);
		expect(longSize.height).toBeGreaterThan(shortSize.height);
	});

	it('rejects invalid JSON Canvas documents in schema validator', () => {
		const bad = validateCanvasDocument({
			nodes: [{ id: 'a', type: 'text', text: 'x', x: 0, y: 0, width: -10, height: 50 }],
			edges: [{ id: 'e1', fromNode: 'a', toNode: 'missing' }],
		});
		expect(bad.valid).toBe(false);
		expect(bad.errors.length).toBeGreaterThanOrEqual(2);
	});

	it('produces deterministic buildMindmapSummary output', () => {
		const summary = buildMindmapSummary('# A\n## B\n- C', { layout: 'horizontal' });
		expect(summary).toEqual({
			valid: true,
			overlapCount: 0,
			nodeCount: 3,
			edgeCount: 2,
			rootText: 'A',
			childTexts: ['B'],
			edgeSides: ['right->left'],
		});
	});
});

describe('Pro non-destructive updates, re-layout, batch atlas, and Markdown export', () => {
	it('merges updates non-destructively while preserving user annotations and custom positions', () => {
		const initialTree = parseMarkdownOutline('# Plan\n## Phase 1\n- Task A');
		const initialDoc = layoutMindmap(initialTree, { layout: 'horizontal' });

		// Simulate user dragging root to a custom position and adding a manual annotation card + edge.
		const movedNodes = initialDoc.nodes.map((n, i) =>
			i === 0 ? { ...n, x: 500, y: 250 } : { ...n },
		);
		const existing: CanvasDocument = {
			nodes: [
				...movedNodes,
				{
					id: 'user-annotation-1',
					type: 'text',
					text: 'Owner sign-off required',
					x: 100,
					y: 400,
					width: 220,
					height: 80,
				},
			],
			edges: [
				...initialDoc.edges,
				{
					id: 'user-edge-1',
					fromNode: movedNodes[0]!.id,
					toNode: 'user-annotation-1',
				},
			],
		};

		const updatedTree = parseMarkdownOutline('# Plan\n## Phase 1\n- Task A\n- Task B');
		const freshDoc = layoutMindmap(updatedTree, { layout: 'horizontal' });

		const merged = mergeMindmapUpdate(existing, freshDoc, { preserveCustomPositions: true });
		expect(validateCanvasDocument(merged.document).valid).toBe(true);
		expect(merged.summary.addedNodes).toBe(1);
		expect(merged.summary.preservedUserNodes).toBe(1);
		expect(merged.summary.preservedCustomPositions).toBeGreaterThanOrEqual(1);

		const mergedRoot = merged.document.nodes.find((n) => n.id === movedNodes[0]!.id);
		expect(mergedRoot?.x).toBe(500);
		expect(mergedRoot?.y).toBe(250);
		expect(merged.document.nodes.some((n) => n.id === 'user-annotation-1')).toBe(true);
		expect(merged.document.edges.some((e) => e.id === 'user-edge-1')).toBe(true);
	});

	it('re-layouts managed nodes cleanly without duplicating user annotations or mutating bullets to headings', () => {
		const tree = parseMarkdownOutline('# Hub\n## A\n- Bullet one\n## B\n- Bullet two');
		const initial = layoutMindmap(tree, { layout: 'horizontal' });
		const existing: CanvasDocument = {
			nodes: [
				...initial.nodes,
				{
					id: 'custom-sticky',
					type: 'text',
					text: 'Sticky note',
					x: initial.nodes[0]!.x,
					y: initial.nodes[0]!.y,
					width: 180,
					height: 80,
				},
			],
			edges: [
				...initial.edges,
				{ id: 'user-edge-sticky', fromNode: initial.nodes[0]!.id, toNode: 'custom-sticky' },
			],
		};

		// Run re-layout twice (top-down then radial) to ensure idempotency and zero duplication.
		const rebuilt1 = rebuildOutlineFromManagedCanvas(existing);
		expect(rebuilt1).not.toBeNull();
		const fresh1 = layoutMindmap(rebuilt1!, { layout: 'top-down' });
		const relaid1 = relayoutCanvasPreservingAnnotations(existing, fresh1);

		const rebuilt2 = rebuildOutlineFromManagedCanvas(relaid1);
		expect(rebuilt2).not.toBeNull();
		const fresh2 = layoutMindmap(rebuilt2!, { layout: 'radial' });
		const relaid2 = relayoutCanvasPreservingAnnotations(relaid1, fresh2);

		expect(validateCanvasDocument(relaid2).valid).toBe(true);
		expect(detectOverlaps(relaid2.nodes)).toEqual([]);
		const stickyCopies = relaid2.nodes.filter(
			(n) => n.type === 'text' && n.text.includes('Sticky note'),
		);
		expect(stickyCopies.length).toBe(1);
		expect(relaid2.edges.some((e) => e.id === 'user-edge-sticky')).toBe(true);
		const bulletOne = relaid2.nodes.find((n) => n.type === 'text' && n.text.includes('Bullet one'));
		expect(bulletOne?.type === 'text' ? bulletOne.text : '').toBe('Bullet one');
	});

	it('updates renamed headings in place while preserving custom positions, descendant positions, user edges, and reporting removals', () => {
		const initialTree = parseMarkdownOutline('# Plan\n## Research\n- Interviews\n- Surveys');
		const initialDoc = layoutMindmap(initialTree, { layout: 'horizontal' });
		const researchNode = initialDoc.nodes.find(
			(n) => n.type === 'text' && n.text === '## Research',
		)!;
		const movedNodes = initialDoc.nodes.map((n) =>
			n.id === researchNode.id ? { ...n, x: 420, y: 180 } : { ...n },
		);
		const existing: CanvasDocument = {
			nodes: [
				...movedNodes,
				{
					id: 'user-note-research',
					type: 'text',
					text: 'Keep user edge attached',
					x: 820,
					y: 360,
					width: 220,
					height: 80,
				},
			],
			edges: [
				...initialDoc.edges,
				{ id: 'user-edge-research', fromNode: researchNode.id, toNode: 'user-note-research' },
			],
		};

		// Rename ## Research -> ## User Research and remove "- Surveys" (same layout mode preserves custom position).
		const updatedTree = parseMarkdownOutline('# Plan\n## User Research\n- Interviews');
		const freshDoc = layoutMindmap(updatedTree, { layout: 'horizontal' });
		const merged = mergeMindmapUpdate(existing, freshDoc, { preserveCustomPositions: true });

		expect(validateCanvasDocument(merged.document).valid).toBe(true);
		expect(merged.summary.removedManagedNodes).toBe(1);
		const updatedResearch = merged.document.nodes.find((n) => n.id === researchNode.id);
		expect(updatedResearch?.type === 'text' ? updatedResearch.text : '').toBe('## User Research');
		expect(updatedResearch?.x).toBe(420);
		expect(updatedResearch?.y).toBe(180);
		expect(merged.document.edges.some((e) => e.id === 'user-edge-research')).toBe(true);
		expect(detectOverlaps(merged.document.nodes)).toEqual([]);
	});

	it('applies the new layout coordinates when switching layout mode while preserving user annotations', () => {
		const tree = parseMarkdownOutline('# Plan\n## Alpha\n- One\n## Beta\n- Two');
		const horizontal = layoutMindmap(tree, { layout: 'horizontal' });
		const existing: CanvasDocument = {
			nodes: [
				...horizontal.nodes,
				{
					id: 'user-note-switch',
					type: 'text',
					text: 'Annotation survives layout switch',
					x: 0,
					y: 0,
					width: 220,
					height: 80,
				},
			],
			edges: [...horizontal.edges],
		};

		const topDown = layoutMindmap(tree, { layout: 'top-down' });
		const merged = mergeMindmapUpdate(existing, topDown, { preserveCustomPositions: true });
		expect(validateCanvasDocument(merged.document).valid).toBe(true);
		expect(detectOverlaps(merged.document.nodes)).toEqual([]);
		expect(merged.document.nodes.some((n) => n.id === 'user-note-switch')).toBe(true);
		expect(
			merged.document.edges.every((e) => e.fromSide === 'bottom' && e.toSide === 'top'),
		).toBe(true);
	});

	it('resolves overlaps when an existing card grows taller during preserveCustomPositions update', () => {
		const initialTree = parseMarkdownOutline('# Plan\n## Branch\n- Short one\n- Short two\n- Short three');
		const initialDoc = layoutMindmap(initialTree, { layout: 'horizontal' });
		const updatedTree = parseMarkdownOutline(
			'# Plan\n## Branch\n- This bullet was expanded into a much longer multi-line description that wraps across several lines and significantly increases card height\n- Short two\n- Short three',
		);
		const freshDoc = layoutMindmap(updatedTree, { layout: 'horizontal' });
		const merged = mergeMindmapUpdate(initialDoc, freshDoc, { preserveCustomPositions: true });
		expect(validateCanvasDocument(merged.document).valid).toBe(true);
		expect(detectOverlaps(merged.document.nodes)).toEqual([]);
	});

	it('avoids overlaps with user annotations when preserveCustomPositions is false', () => {
		const tree = parseMarkdownOutline('# Plan\n## A\n- One\n- Two');
		const fresh = layoutMindmap(tree, { layout: 'horizontal' });
		const existing: CanvasDocument = {
			nodes: [
				...fresh.nodes,
				{
					id: 'user-overlap',
					type: 'text',
					text: 'Overlapping note',
					x: fresh.nodes[0]!.x,
					y: fresh.nodes[0]!.y,
					width: 200,
					height: 80,
				},
			],
			edges: [...fresh.edges],
		};
		const merged = mergeMindmapUpdate(existing, fresh, { preserveCustomPositions: false });
		expect(validateCanvasDocument(merged.document).valid).toBe(true);
		expect(detectOverlaps(merged.document.nodes)).toEqual([]);
	});

	it('builds a collision-free folder atlas canvas and deduplicates duplicate file paths', () => {
		const atlas = layoutAtlasCanvas([
			{ filePath: 'Notes/A Mindmap.canvas', title: 'A' },
			{ filePath: 'Notes/B Mindmap.canvas', title: 'B' },
			{ filePath: 'Notes/B Mindmap.canvas', title: 'B duplicate' },
			{ filePath: 'Notes/C Mindmap.canvas', title: 'C' },
			{ filePath: 'Notes/D Mindmap.canvas', title: 'D' },
		]);
		expect(validateCanvasDocument(atlas).valid).toBe(true);
		expect(atlas.nodes.length).toBe(4);
		expect(detectOverlaps(atlas.nodes)).toEqual([]);
		expect(validateCanvasDocument({}).valid).toBe(true);
	});

	it('exports mindmap canvas back to Markdown and handles cycles and orphan notes safely', () => {
		const tree = parseMarkdownOutline(
			'# Architecture\n## API\n- Gateway\n  - Rate limiter\n## Storage\n- Postgres',
		);
		const doc = layoutMindmap(tree, { layout: 'horizontal' });
		// Add a cycle edge and an orphan annotation node.
		doc.edges.push({
			id: 'cycle-edge',
			fromNode: doc.nodes[2]!.id,
			toNode: doc.nodes[0]!.id,
		});
		doc.nodes.push({
			id: 'orphan-note',
			type: 'text',
			text: 'Standalone parking lot idea',
			x: 0,
			y: 900,
			width: 200,
			height: 60,
		});

		const exported = exportCanvasToMarkdown(doc);
		expect(exported).toContain('# Architecture');
		expect(exported).toContain('## API');
		expect(exported).toContain('### Gateway');
		expect(exported).toContain('- Rate limiter');
		expect(exported).toContain('## Storage');
		expect(exported).toContain('## Notes');
		expect(exported).toContain('- Standalone parking lot idea');
	});
});

describe('Settings normalization and Pro wiring', () => {
	it('repairs invalid saved settings', () => {
		expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
		expect(
			normalizeSettings({
				defaultLayout: 'unknown',
				colorMode: 'rainbow',
				maxDepth: 99,
				outputFolder: ' /Mindmaps/Sub/ ',
			}),
		).toEqual({
			...DEFAULT_SETTINGS,
			outputFolder: 'Mindmaps/Sub',
		});
	});

	it('verifies every What Pro feature gate exists in source and upgrade URLs use /pro/go', () => {
		const rootDir = resolve(__dirname, '..');
		const missing = missingGates(PRO_FEATURES, (file) => {
			try {
				return readFileSync(resolve(rootDir, file), 'utf8');
			} catch {
				return null;
			}
		});
		expect(missing).toEqual([]);
		expect(proUpgradeUrl('settings')).toBe(
			'https://notemods.com/pro/go?p=canvas-mindmap-outline&s=settings',
		);
		expect(proUpgradeUrl('modal')).toBe(
			'https://notemods.com/pro/go?p=canvas-mindmap-outline&s=modal',
		);
	});

	it('exposes dual $29 lifetime and $9/mo monthly checkout URLs with TIER2_CUTOFF_MS and 278+ copy', () => {
		expect(TIER2_CUTOFF_MS).toBe(Date.parse('2026-12-04T00:00:00Z'));
		expect(PRO_SPONSOR_CHECKOUT_URL_V2).toContain('tier_id=690565&frequency=one-time');
		expect(PRO_MONTHLY_CHECKOUT_URL_V2).toContain('tier_id=690564&frequency=recurring');
		expect(sponsorUrl({ ...SPONSORS, source: 'canvas-mindmap-outline' }, COPY_TAG)).toContain(
			'tier_id=690565&frequency=one-time',
		);
		expect(monthlySponsorUrl({ ...SPONSORS, source: 'canvas-mindmap-outline' }, COPY_TAG)).toContain(
			'tier_id=690564&frequency=recurring',
		);
		expect(PRO_VALUE_HEADLINE).toContain('278+');
		expect(PRO_VALUE_HEADLINE).toContain('NoteMods');

		const model = whatProModel(
			null,
			{
				pluginId: 'canvas-mindmap-outline',
				features: PRO_FEATURES.map((f) => ({ ...f, demo: () => undefined })),
				priceText: PRO_UI.priceText,
			},
			SPONSORS,
		);
		expect(model.sponsorUrl).toContain('tier_id=690565&frequency=one-time');
		expect(model.monthlySponsorUrl).toContain('tier_id=690564&frequency=recurring');
		expect(model.monthlySponsorText).toContain('$9/mo');
		expect(model.monthlySponsorText).toContain('cancel anytime');
	});
});
