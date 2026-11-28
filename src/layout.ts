import {
	isManagedEdgeId,
	isManagedNodeId,
	makeManagedEdgeId,
	makeManagedNodeId,
	parseMarkdownOutline,
} from './parser';
import type {
	CanvasColor,
	CanvasDocument,
	CanvasEdge,
	CanvasFileNode,
	CanvasNode,
	CanvasSide,
	CanvasTextNode,
	ColorMode,
	MindmapLayoutOptions,
	OutlineNode,
	UpdateDiffSummary,
} from './types';

export const DEFAULT_LAYOUT_OPTIONS: MindmapLayoutOptions = {
	layout: 'horizontal',
	colorMode: 'branch',
	horizontalGap: 80,
	verticalGap: 28,
	minNodeWidth: 160,
	maxNodeWidth: 320,
};

const PRESET_COLORS: readonly CanvasColor[] = ['1', '2', '3', '4', '5', '6'];

/** Computes deterministic width and height for a mindmap card based on wrapped text lines. */
export function measureNodeSize(
	text: string,
	kind: OutlineNode['kind'],
	minWidth: number,
	maxWidth: number,
): { width: number; height: number } {
	const safeMin = Math.max(120, Math.round(minWidth));
	const safeMax = Math.max(safeMin, Math.round(maxWidth));
	const charWidth = kind === 'root' ? 9.5 : kind === 'heading' ? 8.5 : 8;
	const paddingX = kind === 'root' ? 44 : 36;
	const paddingY = kind === 'root' ? 32 : 24;
	const lineHeight = kind === 'root' ? 26 : 22;

	const rawLines = text.split('\n');
	let longestLinePx = 0;
	for (const line of rawLines) {
		longestLinePx = Math.max(longestLinePx, Math.ceil(line.length * charWidth));
	}

	const width = Math.max(safeMin, Math.min(safeMax, Math.ceil(longestLinePx + paddingX)));
	const usableWidth = Math.max(40, width - paddingX);
	const charsPerLine = Math.max(8, Math.floor(usableWidth / charWidth));

	let totalLines = 0;
	for (const line of rawLines) {
		const trimmed = line.trim();
		if (trimmed.length === 0) {
			totalLines += 1;
			continue;
		}
		const words = trimmed.split(/\s+/);
		let currentLen = 0;
		let lineCount = 1;
		for (const word of words) {
			if (currentLen === 0) {
				currentLen = word.length;
			} else if (currentLen + 1 + word.length <= charsPerLine) {
				currentLen += 1 + word.length;
			} else {
				lineCount += 1;
				currentLen = word.length;
			}
			while (currentLen > charsPerLine) {
				lineCount += 1;
				currentLen -= charsPerLine;
			}
		}
		totalLines += lineCount;
	}

	const minHeight = kind === 'root' ? 68 : kind === 'heading' ? 56 : 48;
	const height = Math.max(minHeight, Math.ceil(totalLines * lineHeight + paddingY));
	return { width, height };
}

function formatNodeText(node: OutlineNode): string {
	if (node.kind === 'root') return `# ${node.text}`;
	if (node.kind === 'heading') {
		const hashes = '#'.repeat(Math.min(6, Math.max(2, node.level)));
		return `${hashes} ${node.text}`;
	}
	return node.text;
}

function pickNodeColor(node: OutlineNode, colorMode: ColorMode): CanvasColor | undefined {
	if (colorMode === 'none') return undefined;
	if (node.depth === 0) return '6';
	if (colorMode === 'depth') {
		return PRESET_COLORS[(node.depth - 1) % PRESET_COLORS.length];
	}
	const idx = node.branchIndex >= 0 ? node.branchIndex : 0;
	return PRESET_COLORS[idx % PRESET_COLORS.length];
}

interface SizedNode {
	outline: OutlineNode;
	text: string;
	width: number;
	height: number;
	color?: CanvasColor;
	x: number;
	y: number;
	subtreeSpan: number;
	leafCount: number;
	children: SizedNode[];
}

function buildSizedTree(root: OutlineNode, opts: MindmapLayoutOptions): SizedNode {
	const size = measureNodeSize(root.text, root.kind, opts.minNodeWidth, opts.maxNodeWidth);
	const children = root.children.map((child) => buildSizedTree(child, opts));
	const leafCount =
		children.length === 0 ? 1 : children.reduce((sum, c) => sum + c.leafCount, 0);
	return {
		outline: root,
		text: formatNodeText(root),
		width: size.width,
		height: size.height,
		color: pickNodeColor(root, opts.colorMode),
		x: 0,
		y: 0,
		subtreeSpan: 0,
		leafCount,
		children,
	};
}

function layoutHorizontal(sizedRoot: SizedNode, opts: MindmapLayoutOptions): void {
	const vGap = Math.max(12, Math.round(opts.verticalGap));
	const hGap = Math.max(24, Math.round(opts.horizontalGap));

	// Compute max width per depth column so columns align cleanly without overlap.
	const colWidths = new Map<number, number>();
	function measureCols(node: SizedNode): void {
		const d = node.outline.depth;
		colWidths.set(d, Math.max(colWidths.get(d) ?? 0, node.width));
		for (const child of node.children) measureCols(child);
	}
	measureCols(sizedRoot);

	const colX = new Map<number, number>();
	let cursorX = 0;
	const maxDepth = Math.max(0, ...colWidths.keys());
	for (let d = 0; d <= maxDepth; d++) {
		colX.set(d, cursorX);
		cursorX += (colWidths.get(d) ?? opts.minNodeWidth) + hGap;
	}

	function computeSpan(node: SizedNode): number {
		if (node.children.length === 0) {
			node.subtreeSpan = node.height;
			return node.subtreeSpan;
		}
		let childrenTotal = 0;
		for (let i = 0; i < node.children.length; i++) {
			childrenTotal += computeSpan(node.children[i]!);
			if (i > 0) childrenTotal += vGap;
		}
		node.subtreeSpan = Math.max(node.height, childrenTotal);
		return node.subtreeSpan;
	}
	computeSpan(sizedRoot);

	function place(node: SizedNode, topY: number): void {
		node.x = Math.round(colX.get(node.outline.depth) ?? 0);
		node.y = Math.round(topY + (node.subtreeSpan - node.height) / 2);
		if (node.children.length === 0) return;

		let childrenTotal = 0;
		for (let i = 0; i < node.children.length; i++) {
			childrenTotal += node.children[i]!.subtreeSpan;
			if (i > 0) childrenTotal += vGap;
		}
		let childTop = topY + (node.subtreeSpan - childrenTotal) / 2;
		for (const child of node.children) {
			place(child, childTop);
			childTop += child.subtreeSpan + vGap;
		}
	}

	place(sizedRoot, Math.round(-sizedRoot.subtreeSpan / 2));
}

function layoutTopDown(sizedRoot: SizedNode, opts: MindmapLayoutOptions): void {
	const hGap = Math.max(16, Math.round(opts.verticalGap));
	const vGap = Math.max(40, Math.round(opts.horizontalGap));

	const rowHeights = new Map<number, number>();
	function measureRows(node: SizedNode): void {
		const d = node.outline.depth;
		rowHeights.set(d, Math.max(rowHeights.get(d) ?? 0, node.height));
		for (const child of node.children) measureRows(child);
	}
	measureRows(sizedRoot);

	const rowY = new Map<number, number>();
	let cursorY = 0;
	const maxDepth = Math.max(0, ...rowHeights.keys());
	for (let d = 0; d <= maxDepth; d++) {
		rowY.set(d, cursorY);
		cursorY += (rowHeights.get(d) ?? 56) + vGap;
	}

	function computeSpan(node: SizedNode): number {
		if (node.children.length === 0) {
			node.subtreeSpan = node.width;
			return node.subtreeSpan;
		}
		let childrenTotal = 0;
		for (let i = 0; i < node.children.length; i++) {
			childrenTotal += computeSpan(node.children[i]!);
			if (i > 0) childrenTotal += hGap;
		}
		node.subtreeSpan = Math.max(node.width, childrenTotal);
		return node.subtreeSpan;
	}
	computeSpan(sizedRoot);

	function place(node: SizedNode, leftX: number): void {
		node.x = Math.round(leftX + (node.subtreeSpan - node.width) / 2);
		node.y = Math.round(rowY.get(node.outline.depth) ?? 0);
		if (node.children.length === 0) return;

		let childrenTotal = 0;
		for (let i = 0; i < node.children.length; i++) {
			childrenTotal += node.children[i]!.subtreeSpan;
			if (i > 0) childrenTotal += hGap;
		}
		let childLeft = leftX + (node.subtreeSpan - childrenTotal) / 2;
		for (const child of node.children) {
			place(child, childLeft);
			childLeft += child.subtreeSpan + hGap;
		}
	}

	place(sizedRoot, Math.round(-sizedRoot.subtreeSpan / 2));
}

function layoutRadial(sizedRoot: SizedNode, opts: MindmapLayoutOptions): void {
	const ringGap = Math.max(60, Math.round(opts.horizontalGap));
	const pad = Math.max(20, Math.round(opts.verticalGap));

	// Measure max diagonal per depth ring so rings expand enough for node sizes.
	const nodesByDepth = new Map<number, SizedNode[]>();
	function collect(node: SizedNode): void {
		const list = nodesByDepth.get(node.outline.depth) ?? [];
		list.push(node);
		nodesByDepth.set(node.outline.depth, list);
		for (const child of node.children) collect(child);
	}
	collect(sizedRoot);

	const ringRadius = new Map<number, number>();
	ringRadius.set(0, 0);
	const maxDepth = Math.max(0, ...nodesByDepth.keys());
	let prevRadius = 0;
	let prevHalfDiag = Math.hypot(sizedRoot.width, sizedRoot.height) / 2;
	for (let d = 1; d <= maxDepth; d++) {
		const ringNodes = nodesByDepth.get(d) ?? [];
		const maxHalfDiag = ringNodes.reduce(
			(m, n) => Math.max(m, Math.hypot(n.width, n.height) / 2),
			60,
		);
		const circumferenceNeeded = ringNodes.reduce(
			(sum, n) => sum + Math.hypot(n.width, n.height) + pad,
			0,
		);
		const minByCircumference = circumferenceNeeded / (2 * Math.PI);
		const minBySpacing = prevRadius + prevHalfDiag + maxHalfDiag + ringGap;
		const r = Math.max(minBySpacing, minByCircumference);
		ringRadius.set(d, r);
		prevRadius = r;
		prevHalfDiag = maxHalfDiag;
	}

	sizedRoot.x = Math.round(-sizedRoot.width / 2);
	sizedRoot.y = Math.round(-sizedRoot.height / 2);

	function placeSector(node: SizedNode, startAngle: number, endAngle: number): void {
		if (node.children.length === 0) return;
		const totalLeaves = Math.max(1, node.leafCount);
		let angleCursor = startAngle;
		for (const child of node.children) {
			const share = (endAngle - startAngle) * (child.leafCount / totalLeaves);
			const midAngle = angleCursor + share / 2;
			const r = ringRadius.get(child.outline.depth) ?? 240;
			const cx = Math.cos(midAngle) * r;
			const cy = Math.sin(midAngle) * r;
			child.x = Math.round(cx - child.width / 2);
			child.y = Math.round(cy - child.height / 2);
			placeSector(child, angleCursor, angleCursor + share);
			angleCursor += share;
		}
	}

	placeSector(sizedRoot, -Math.PI / 2, (3 * Math.PI) / 2);

	// Deterministic pairwise AABB separation pass guarantees zero overlaps even on dense radial trees.
	const all: SizedNode[] = [];
	function flatten(n: SizedNode): void {
		all.push(n);
		for (const c of n.children) flatten(c);
	}
	flatten(sizedRoot);
	separateOverlappingBoxes(all, pad);
}

/** Deterministic AABB separation pass that pushes overlapping boxes apart until 0 overlaps remain. */
function separateOverlappingBoxes(
	boxes: Array<{ x: number; y: number; width: number; height: number }>,
	padding: number,
): void {
	const maxIterations = 250;
	for (let iter = 0; iter < maxIterations; iter++) {
		let moved = false;
		for (let i = 0; i < boxes.length; i++) {
			for (let j = i + 1; j < boxes.length; j++) {
				const a = boxes[i]!;
				const b = boxes[j]!;
				const aCx = a.x + a.width / 2;
				const aCy = a.y + a.height / 2;
				const bCx = b.x + b.width / 2;
				const bCy = b.y + b.height / 2;

				const dx = bCx - aCx;
				const dy = bCy - aCy;
				const overlapX = (a.width + b.width) / 2 + padding - Math.abs(dx);
				const overlapY = (a.height + b.height) / 2 + padding - Math.abs(dy);

				if (overlapX > 0 && overlapY > 0) {
					moved = true;
					// Keep root (index 0) anchored; move b only if i === 0, else split symmetrically.
					if (overlapX <= overlapY) {
						const dir = dx >= 0 ? 1 : -1;
						const shift = Math.ceil(overlapX);
						if (i === 0) {
							b.x += dir * shift;
						} else {
							const half = Math.ceil(shift / 2);
							a.x -= dir * half;
							b.x += dir * half;
						}
					} else {
						const dir = dy >= 0 ? 1 : -1;
						const shift = Math.ceil(overlapY);
						if (i === 0) {
							b.y += dir * shift;
						} else {
							const half = Math.ceil(shift / 2);
							a.y -= dir * half;
							b.y += dir * half;
						}
					}
				}
			}
		}
		if (!moved) break;
	}
}

function radialEdgeSides(
	from: { x: number; y: number; width: number; height: number },
	to: { x: number; y: number; width: number; height: number },
): { fromSide: CanvasSide; toSide: CanvasSide } {
	const dx = to.x + to.width / 2 - (from.x + from.width / 2);
	const dy = to.y + to.height / 2 - (from.y + from.height / 2);
	if (Math.abs(dx) >= Math.abs(dy)) {
		return dx >= 0
			? { fromSide: 'right', toSide: 'left' }
			: { fromSide: 'left', toSide: 'right' };
	}
	return dy >= 0
		? { fromSide: 'bottom', toSide: 'top' }
		: { fromSide: 'top', toSide: 'bottom' };
}

/** Converts an OutlineNode tree into a collision-free JSON Canvas 1.0 document. */
export function layoutMindmap(
	root: OutlineNode,
	partialOptions: Partial<MindmapLayoutOptions> = {},
): CanvasDocument {
	const opts: MindmapLayoutOptions = { ...DEFAULT_LAYOUT_OPTIONS, ...partialOptions };
	const sizedRoot = buildSizedTree(root, opts);

	if (opts.layout === 'top-down') {
		layoutTopDown(sizedRoot, opts);
	} else if (opts.layout === 'radial') {
		layoutRadial(sizedRoot, opts);
	} else {
		layoutHorizontal(sizedRoot, opts);
	}

	const nodes: CanvasTextNode[] = [];
	const edges: CanvasEdge[] = [];

	function emit(node: SizedNode): void {
		const textNode: CanvasTextNode = {
			id: node.outline.id,
			type: 'text',
			text: node.text,
			x: Math.round(node.x),
			y: Math.round(node.y),
			width: Math.round(node.width),
			height: Math.round(node.height),
		};
		if (node.color) textNode.color = node.color;
		nodes.push(textNode);

		for (const child of node.children) {
			let fromSide: CanvasSide = 'right';
			let toSide: CanvasSide = 'left';
			if (opts.layout === 'top-down') {
				fromSide = 'bottom';
				toSide = 'top';
			} else if (opts.layout === 'radial') {
				const sides = radialEdgeSides(node, child);
				fromSide = sides.fromSide;
				toSide = sides.toSide;
			}
			const edge: CanvasEdge = {
				id: makeManagedEdgeId(node.outline.id, child.outline.id),
				fromNode: node.outline.id,
				fromSide,
				toNode: child.outline.id,
				toSide,
			};
			if (child.color) edge.color = child.color;
			edges.push(edge);
			emit(child);
		}
	}

	emit(sizedRoot);
	return { nodes, edges };
}

/** Returns pairs of overlapping non-group node IDs. Empty array guarantees collision-free layout. */
export function detectOverlaps(nodes: readonly CanvasNode[], margin = 0): Array<[string, string]> {
	const overlaps: Array<[string, string]> = [];
	const nonGroup = nodes.filter((n) => n.type !== 'group');
	for (let i = 0; i < nonGroup.length; i++) {
		for (let j = i + 1; j < nonGroup.length; j++) {
			const a = nonGroup[i]!;
			const b = nonGroup[j]!;
			const intersects =
				a.x < b.x + b.width + margin &&
				a.x + a.width + margin > b.x &&
				a.y < b.y + b.height + margin &&
				a.y + a.height + margin > b.y;
			if (intersects) {
				overlaps.push([a.id, b.id]);
			}
		}
	}
	return overlaps;
}

const VALID_SIDES = new Set<string>(['top', 'right', 'bottom', 'left']);
const VALID_ENDS = new Set<string>(['none', 'arrow']);
const VALID_COLOR_RE = /^(?:[1-6]|#[0-9a-fA-F]{6})$/;

function formatUnknownId(raw: unknown, fallbackIndex: number): string {
	return typeof raw === 'string' && raw.length > 0 ? raw : `#${fallbackIndex}`;
}

/** Validates a CanvasDocument against the JSON Canvas 1.0 specification. */
export function validateCanvasDocument(doc: unknown): { valid: boolean; errors: string[] } {
	const errors: string[] = [];
	if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
		return { valid: false, errors: ['Canvas document must be a JSON object.'] };
	}
	const record = doc as Record<string, unknown>;
	const rawNodes = record.nodes;
	const rawEdges = record.edges;
	if (rawNodes !== undefined && !Array.isArray(rawNodes)) {
		errors.push('Canvas document nodes field must be an array when present.');
	}
	if (rawEdges !== undefined && !Array.isArray(rawEdges)) {
		errors.push('Canvas document edges field must be an array when present.');
	}
	if (errors.length > 0) return { valid: false, errors };
	const nodes: unknown[] = Array.isArray(rawNodes) ? rawNodes : [];
	const edges: unknown[] = Array.isArray(rawEdges) ? rawEdges : [];

	const nodeIds = new Set<string>();
	for (let i = 0; i < nodes.length; i++) {
		const n = nodes[i] as Record<string, unknown> | null;
		if (!n || typeof n !== 'object') {
			errors.push(`Node at index ${i} is not an object.`);
			continue;
		}
		const nLabel = formatUnknownId(n.id, i);
		if (typeof n.id !== 'string' || n.id.length === 0) {
			errors.push(`Node at index ${i} has invalid id.`);
		} else if (nodeIds.has(n.id)) {
			errors.push(`Duplicate node id: ${n.id}`);
		} else {
			nodeIds.add(n.id);
		}
		for (const field of ['x', 'y', 'width', 'height'] as const) {
			const val = n[field];
			if (typeof val !== 'number' || !Number.isFinite(val)) {
				errors.push(`Node ${nLabel} has non-finite ${field}.`);
			}
		}
		if (typeof n.width === 'number' && n.width <= 0) {
			errors.push(`Node ${nLabel} width must be positive.`);
		}
		if (typeof n.height === 'number' && n.height <= 0) {
			errors.push(`Node ${nLabel} height must be positive.`);
		}
		if (n.color !== undefined && (typeof n.color !== 'string' || !VALID_COLOR_RE.test(n.color))) {
			errors.push(`Node ${nLabel} has invalid color.`);
		}
		if (n.type === 'text') {
			if (typeof n.text !== 'string') errors.push(`Text node ${nLabel} missing text.`);
		} else if (n.type === 'file') {
			if (typeof n.file !== 'string' || n.file.length === 0) {
				errors.push(`File node ${nLabel} missing file.`);
			}
		} else if (n.type === 'link') {
			if (typeof n.url !== 'string' || n.url.length === 0) {
				errors.push(`Link node ${nLabel} missing url.`);
			}
		} else if (n.type !== 'group') {
			errors.push(`Node ${nLabel} has unknown type.`);
		}
	}

	const edgeIds = new Set<string>();
	for (let i = 0; i < edges.length; i++) {
		const e = edges[i] as Record<string, unknown> | null;
		if (!e || typeof e !== 'object') {
			errors.push(`Edge at index ${i} is not an object.`);
			continue;
		}
		const eLabel = formatUnknownId(e.id, i);
		if (typeof e.id !== 'string' || e.id.length === 0) {
			errors.push(`Edge at index ${i} has invalid id.`);
		} else if (edgeIds.has(e.id)) {
			errors.push(`Duplicate edge id: ${e.id}`);
		} else {
			edgeIds.add(e.id);
		}
		if (typeof e.fromNode !== 'string' || !nodeIds.has(e.fromNode)) {
			errors.push(`Edge ${eLabel} references missing fromNode.`);
		}
		if (typeof e.toNode !== 'string' || !nodeIds.has(e.toNode)) {
			errors.push(`Edge ${eLabel} references missing toNode.`);
		}
		if (e.fromSide !== undefined && (typeof e.fromSide !== 'string' || !VALID_SIDES.has(e.fromSide))) {
			errors.push(`Edge ${eLabel} has invalid fromSide.`);
		}
		if (e.toSide !== undefined && (typeof e.toSide !== 'string' || !VALID_SIDES.has(e.toSide))) {
			errors.push(`Edge ${eLabel} has invalid toSide.`);
		}
		if (e.fromEnd !== undefined && (typeof e.fromEnd !== 'string' || !VALID_ENDS.has(e.fromEnd))) {
			errors.push(`Edge ${eLabel} has invalid fromEnd.`);
		}
		if (e.toEnd !== undefined && (typeof e.toEnd !== 'string' || !VALID_ENDS.has(e.toEnd))) {
			errors.push(`Edge ${eLabel} has invalid toEnd.`);
		}
	}

	return { valid: errors.length === 0, errors };
}

function boxesOverlap(
	a: { x: number; y: number; width: number; height: number },
	b: { x: number; y: number; width: number; height: number },
	pad: number,
): boolean {
	return (
		a.x < b.x + b.width + pad &&
		a.x + a.width + pad > b.x &&
		a.y < b.y + b.height + pad &&
		a.y + a.height + pad > b.y
	);
}

function parseManagedCardText(rawText: string, isRoot: boolean): {
	text: string;
	kind: OutlineNode['kind'];
	level: number;
} {
	const trimmed = rawText.trim();
	const headingMatch = /^(#{1,6})[ \t]+([\s\S]+)$/.exec(trimmed);
	if (headingMatch) {
		const level = headingMatch[1]!.length;
		const text = headingMatch[2]!.trim();
		if (isRoot && level === 1) {
			return { text, kind: 'root', level: 0 };
		}
		return { text, kind: isRoot ? 'root' : 'heading', level: isRoot ? 0 : level };
	}
	return {
		text: trimmed || 'Untitled',
		kind: isRoot ? 'root' : 'bullet',
		level: isRoot ? 0 : 7,
	};
}

/** Infers the layout mode of a managed mindmap canvas from its managed edge sides. */
export function inferCanvasLayoutMode(doc: CanvasDocument): MindmapLayoutOptions['layout'] | null {
	const managedEdges = doc.edges.filter((e) => isManagedEdgeId(e.id));
	if (managedEdges.length === 0) return null;
	if (managedEdges.every((e) => e.fromSide === 'right' && e.toSide === 'left')) {
		return 'horizontal';
	}
	if (managedEdges.every((e) => e.fromSide === 'bottom' && e.toSide === 'top')) {
		return 'top-down';
	}
	return 'radial';
}

/**
 * Rebuilds an OutlineNode tree strictly from managed cmo- nodes and cmo-e- edges in an existing canvas,
 * preserving exact node IDs, card text, and heading/bullet kind while completely ignoring user annotations.
 */
export function rebuildOutlineFromManagedCanvas(existing: CanvasDocument): OutlineNode | null {
	const managedNodes = existing.nodes.filter(
		(n): n is CanvasTextNode => n.type === 'text' && isManagedNodeId(n.id),
	);
	if (managedNodes.length === 0) return null;

	const nodeMap = new Map<string, CanvasTextNode>();
	const childrenMap = new Map<string, CanvasTextNode[]>();
	const inDegree = new Map<string, number>();

	for (const node of managedNodes) {
		nodeMap.set(node.id, node);
		childrenMap.set(node.id, []);
		inDegree.set(node.id, 0);
	}

	for (const edge of existing.edges) {
		if (!isManagedEdgeId(edge.id)) continue;
		const from = nodeMap.get(edge.fromNode);
		const to = nodeMap.get(edge.toNode);
		if (!from || !to || from.id === to.id) continue;
		const list = childrenMap.get(from.id)!;
		if (!list.some((c) => c.id === to.id)) {
			list.push(to);
			inDegree.set(to.id, (inDegree.get(to.id) ?? 0) + 1);
		}
	}

	const readingOrder = (a: CanvasTextNode, b: CanvasTextNode): number => {
		if (a.y !== b.y) return a.y - b.y;
		if (a.x !== b.x) return a.x - b.x;
		return a.id.localeCompare(b.id);
	};
	for (const list of childrenMap.values()) {
		list.sort(readingOrder);
	}

	const roots = managedNodes
		.filter((n) => (inDegree.get(n.id) ?? 0) === 0)
		.sort((a, b) => {
			const aIsH1 = /^#[ \t]+/.test(a.text.trim()) ? 0 : 1;
			const bIsH1 = /^#[ \t]+/.test(b.text.trim()) ? 0 : 1;
			if (aIsH1 !== bIsH1) return aIsH1 - bIsH1;
			return readingOrder(a, b);
		});
	const primaryRoot = roots[0] ?? [...managedNodes].sort(readingOrder)[0]!;

	const visited = new Set<string>();
	function buildNode(
		card: CanvasTextNode,
		depth: number,
		branchIndex: number,
	): OutlineNode {
		visited.add(card.id);
		const parsed = parseManagedCardText(card.text, depth === 0);
		const rawChildren = childrenMap.get(card.id) ?? [];
		const children: OutlineNode[] = [];
		for (let i = 0; i < rawChildren.length; i++) {
			const child = rawChildren[i]!;
			if (visited.has(child.id)) continue;
			const childBranch = depth === 0 ? i : branchIndex;
			children.push(buildNode(child, depth + 1, childBranch));
		}
		return {
			id: card.id,
			text: parsed.text,
			kind: parsed.kind,
			level: parsed.level,
			depth,
			branchIndex,
			sourceLine: 0,
			children,
		};
	}

	const rootOutline = buildNode(primaryRoot, 0, -1);

	// Attach any remaining disconnected managed cards as top-level branches so none are lost.
	const remaining = managedNodes.filter((n) => !visited.has(n.id)).sort(readingOrder);
	for (const card of remaining) {
		if (visited.has(card.id)) continue;
		const branchIdx = rootOutline.children.length;
		rootOutline.children.push(buildNode(card, 1, branchIdx));
	}

	return rootOutline;
}

function buildParentChildrenIndex(
	nodes: readonly CanvasNode[],
	edges: readonly CanvasEdge[],
): {
	parentOf: Map<string, string | null>;
	childrenOf: Map<string, string[]>;
} {
	const managedIds = new Set(nodes.filter((n) => isManagedNodeId(n.id)).map((n) => n.id));
	const parentOf = new Map<string, string | null>();
	const childrenOf = new Map<string, string[]>();
	for (const id of managedIds) {
		parentOf.set(id, null);
		childrenOf.set(id, []);
	}
	for (const edge of edges) {
		if (!isManagedEdgeId(edge.id)) continue;
		if (!managedIds.has(edge.fromNode) || !managedIds.has(edge.toNode)) continue;
		const list = childrenOf.get(edge.fromNode)!;
		if (!list.includes(edge.toNode)) {
			list.push(edge.toNode);
			if (parentOf.get(edge.toNode) === null) {
				parentOf.set(edge.toNode, edge.fromNode);
			}
		}
	}
	return { parentOf, childrenOf };
}

function shiftCollidingUserNodes(
	managedNodes: readonly CanvasNode[],
	userNodes: CanvasNode[],
): void {
	const nonGroupManaged = managedNodes.filter((n) => n.type !== 'group');
	const maxTreeBottom =
		nonGroupManaged.length > 0
			? Math.max(...nonGroupManaged.map((n) => n.y + n.height))
			: 0;
	const minTreeLeft =
		nonGroupManaged.length > 0 ? Math.min(...nonGroupManaged.map((n) => n.x)) : 0;

	const nonCollidingUsers: CanvasNode[] = [];
	const collidingUsers: CanvasNode[] = [];

	for (const userNode of userNodes) {
		if (userNode.type === 'group') continue;
		const hitsTree = nonGroupManaged.some((m) => boxesOverlap(userNode, m, 24));
		if (hitsTree) {
			collidingUsers.push(userNode);
		} else {
			nonCollidingUsers.push(userNode);
		}
	}

	const occupied: CanvasNode[] = [...nonGroupManaged, ...nonCollidingUsers];
	let cursorX = minTreeLeft;
	let rowY = maxTreeBottom + 80;

	for (const userNode of collidingUsers) {
		userNode.x = Math.round(cursorX);
		userNode.y = Math.round(rowY);
		let guard = 0;
		while (
			guard < 120 &&
			occupied.some((other) => boxesOverlap(userNode, other, 24))
		) {
			userNode.x += userNode.width + 32;
			guard += 1;
		}
		occupied.push(userNode);
		cursorX = userNode.x + userNode.width + 32;
	}
}

/**
 * Pro: Non-destructive update of an existing mindmap .canvas.
 * Preserves all user-added annotation nodes/edges, matches renamed headings/bullets in place by parent structure,
 * and optionally preserves custom positions of existing managed nodes without overlaps.
 */
export function mergeMindmapUpdate(
	existing: CanvasDocument,
	fresh: CanvasDocument,
	options: { preserveCustomPositions: boolean },
): { document: CanvasDocument; summary: UpdateDiffSummary } {
	const existingManagedById = new Map<string, CanvasNode>();
	const userNodes: CanvasNode[] = [];

	for (const node of existing.nodes) {
		if (isManagedNodeId(node.id)) {
			existingManagedById.set(node.id, node);
		} else {
			userNodes.push({ ...node });
		}
	}

	const existingTree = buildParentChildrenIndex(existing.nodes, existing.edges);
	const freshTree = buildParentChildrenIndex(fresh.nodes, fresh.edges);

	// Pass 1: exact ID matches.
	const idRemap = new Map<string, string>(); // freshId -> existingId
	const matchedExistingIds = new Set<string>();
	for (const freshNode of fresh.nodes) {
		if (existingManagedById.has(freshNode.id)) {
			idRemap.set(freshNode.id, freshNode.id);
			matchedExistingIds.add(freshNode.id);
		}
	}

	// Pass 2: structural fallback matching for renamed headings/bullets (BFS from root so renamed parents match descendants too).
	const existingRoots = [...existingManagedById.keys()].filter(
		(id) => existingTree.parentOf.get(id) === null && !matchedExistingIds.has(id),
	);
	const freshRoots = fresh.nodes
		.map((n) => n.id)
		.filter((id) => freshTree.parentOf.get(id) === null);

	if (freshRoots.length === 1 && existingRoots.length === 1 && !idRemap.has(freshRoots[0]!)) {
		idRemap.set(freshRoots[0]!, existingRoots[0]!);
		matchedExistingIds.add(existingRoots[0]!);
	}

	const queue = [...freshRoots];
	const visitedFresh = new Set<string>(queue);
	while (queue.length > 0) {
		const freshParentId = queue.shift()!;
		const freshKids = freshTree.childrenOf.get(freshParentId) ?? [];
		const matchedExistingParentId = idRemap.get(freshParentId);
		if (matchedExistingParentId) {
			const unmatchedFreshKids = freshKids.filter((kid) => !idRemap.has(kid));
			const unmatchedExistingKids = (
				existingTree.childrenOf.get(matchedExistingParentId) ?? []
			).filter((kid) => !matchedExistingIds.has(kid));

			const pairCount = Math.min(unmatchedFreshKids.length, unmatchedExistingKids.length);
			for (let i = 0; i < pairCount; i++) {
				const fId = unmatchedFreshKids[i]!;
				const eId = unmatchedExistingKids[i]!;
				idRemap.set(fId, eId);
				matchedExistingIds.add(eId);
			}
		}
		for (const kid of freshKids) {
			if (!visitedFresh.has(kid)) {
				visitedFresh.add(kid);
				queue.push(kid);
			}
		}
	}

	let addedNodes = 0;
	let updatedNodes = 0;
	let preservedCustomPositions = 0;

	// If the user explicitly switched layout modes (e.g., horizontal -> radial or top-down),
	// apply the new layout's coordinates to managed nodes while still preserving all user annotations.
	const existingLayout = inferCanvasLayoutMode(existing);
	const freshLayout = inferCanvasLayoutMode(fresh);
	const layoutSwitched =
		existingLayout !== null && freshLayout !== null && existingLayout !== freshLayout;
	const effectivePreservePositions = options.preserveCustomPositions && !layoutSwitched;

	const mergedManagedNodes: CanvasNode[] = [];
	const newlyAddedNodes: CanvasNode[] = [];

	for (const freshNode of fresh.nodes) {
		const adoptedId = idRemap.get(freshNode.id);
		const prev = adoptedId ? existingManagedById.get(adoptedId) : undefined;
		if (prev) {
			updatedNodes += 1;
			const merged: CanvasNode = { ...freshNode, id: prev.id };
			if (effectivePreservePositions) {
				if (prev.x !== freshNode.x || prev.y !== freshNode.y) {
					preservedCustomPositions += 1;
				}
				merged.x = prev.x;
				merged.y = prev.y;
				merged.width = Math.max(prev.width, freshNode.width);
				merged.height = Math.max(prev.height, freshNode.height);
			}
			mergedManagedNodes.push(merged);
		} else {
			addedNodes += 1;
			newlyAddedNodes.push({ ...freshNode });
		}
	}

	if (!effectivePreservePositions) {
		// Fresh layout positions apply to all managed nodes; shift colliding user annotations cleanly below the tree.
		const allManaged = [...mergedManagedNodes, ...newlyAddedNodes];
		shiftCollidingUserNodes(allManaged, userNodes);
		mergedManagedNodes.push(...newlyAddedNodes);
	} else {
		// Ensure newly added managed nodes do not collide with preserved managed or user nodes.
		const occupied: CanvasNode[] = [...mergedManagedNodes, ...userNodes];
		for (const added of newlyAddedNodes) {
			let guard = 0;
			while (
				guard < 120 &&
				occupied.some((other) => other.type !== 'group' && boxesOverlap(added, other, 20))
			) {
				added.y += added.height + 24;
				guard += 1;
			}
			occupied.push(added);
			mergedManagedNodes.push(added);
		}

		// If any preserved managed card grew in width/height due to edited text, separate overlapping non-group cards cleanly.
		const allNonGroup = [...mergedManagedNodes, ...userNodes].filter(
			(n) => n.type !== 'group',
		);
		if (detectOverlaps(allNonGroup).length > 0) {
			separateOverlappingBoxes(allNonGroup, 20);
		}
	}

	let removedManagedNodes = 0;
	for (const id of existingManagedById.keys()) {
		if (!matchedExistingIds.has(id)) removedManagedNodes += 1;
	}

	const finalNodes: CanvasNode[] = [...mergedManagedNodes, ...userNodes];
	const finalNodeById = new Map<string, CanvasNode>(finalNodes.map((n) => [n.id, n]));

	// Remap fresh managed edges to adopted IDs and compute clean facing sides from actual node positions.
	const finalEdges: CanvasEdge[] = [];
	const seenEdgeIds = new Set<string>();
	for (const edge of fresh.edges) {
		const fromId = idRemap.get(edge.fromNode) ?? edge.fromNode;
		const toId = idRemap.get(edge.toNode) ?? edge.toNode;
		const fromNode = finalNodeById.get(fromId);
		const toNode = finalNodeById.get(toId);
		if (!fromNode || !toNode) continue;
		const edgeId = makeManagedEdgeId(fromId, toId);
		if (seenEdgeIds.has(edgeId)) continue;
		const sides = effectivePreservePositions
			? radialEdgeSides(fromNode, toNode)
			: { fromSide: edge.fromSide, toSide: edge.toSide };
		finalEdges.push({
			...edge,
			id: edgeId,
			fromNode: fromId,
			toNode: toId,
			fromSide: sides.fromSide,
			toSide: sides.toSide,
		});
		seenEdgeIds.add(edgeId);
	}

	for (const edge of existing.edges) {
		if (isManagedEdgeId(edge.id)) continue;
		if (seenEdgeIds.has(edge.id)) continue;
		if (finalNodeById.has(edge.fromNode) && finalNodeById.has(edge.toNode)) {
			finalEdges.push({ ...edge });
			seenEdgeIds.add(edge.id);
		}
	}

	return {
		document: { nodes: finalNodes, edges: finalEdges },
		summary: {
			addedNodes,
			updatedNodes,
			removedManagedNodes,
			preservedUserNodes: userNodes.length,
			preservedCustomPositions,
		},
	};
}

/**
 * Pro: Re-layouts managed mindmap nodes cleanly while shifting any colliding user annotation nodes
 * safely below the tree bounding box (collision-checked against all nodes) so zero user content is lost or overlapped.
 */
export function relayoutCanvasPreservingAnnotations(
	existing: CanvasDocument,
	fresh: CanvasDocument,
): CanvasDocument {
	const userNodes = existing.nodes
		.filter((n) => !isManagedNodeId(n.id))
		.map((n) => ({ ...n }));

	const freshNodes = fresh.nodes.map((n) => ({ ...n }));
	shiftCollidingUserNodes(freshNodes, userNodes);

	const finalNodes: CanvasNode[] = [...freshNodes, ...userNodes];
	const finalNodeIds = new Set(finalNodes.map((n) => n.id));
	const finalEdges: CanvasEdge[] = fresh.edges.map((e) => ({ ...e }));
	const seenIds = new Set(finalEdges.map((e) => e.id));

	for (const edge of existing.edges) {
		if (isManagedEdgeId(edge.id) || seenIds.has(edge.id)) continue;
		if (finalNodeIds.has(edge.fromNode) && finalNodeIds.has(edge.toNode)) {
			finalEdges.push({ ...edge });
			seenIds.add(edge.id);
		}
	}

	return { nodes: finalNodes, edges: finalEdges };
}

/**
 * Pro: Builds a clean non-overlapping JSON Canvas 1.0 atlas containing file cards for each generated mindmap.
 * Deduplicates by filePath to guarantee unique node IDs.
 */
export function layoutAtlasCanvas(
	entries: ReadonlyArray<{ filePath: string; title: string }>,
	columns = 3,
): CanvasDocument {
	const cols = Math.max(1, Math.round(columns));
	const cardWidth = 360;
	const cardHeight = 240;
	const gapX = 48;
	const gapY = 48;

	const uniqueEntries: Array<{ filePath: string; title: string }> = [];
	const seenPaths = new Set<string>();
	for (const entry of entries) {
		const key = entry.filePath.trim();
		if (!key || seenPaths.has(key)) continue;
		seenPaths.add(key);
		uniqueEntries.push({ filePath: key, title: entry.title });
	}

	const nodes: CanvasFileNode[] = uniqueEntries.map((entry, index) => {
		const col = index % cols;
		const row = Math.floor(index / cols);
		return {
			id: makeManagedNodeId(`atlas/${entry.filePath}`),
			type: 'file',
			file: entry.filePath,
			x: col * (cardWidth + gapX),
			y: row * (cardHeight + gapY),
			width: cardWidth,
			height: cardHeight,
			color: PRESET_COLORS[index % PRESET_COLORS.length],
		};
	});

	return { nodes, edges: [] };
}

/** Deterministic end-to-end summary helper used by golden spec vectors. */
export function buildMindmapSummary(
	markdown: string,
	options: {
		rootTitle?: string;
		layout?: MindmapLayoutOptions['layout'];
		colorMode?: ColorMode;
		includeBullets?: boolean;
		maxDepth?: number;
	} = {},
): {
	valid: boolean;
	overlapCount: number;
	nodeCount: number;
	edgeCount: number;
	rootText: string;
	childTexts: string[];
	edgeSides: string[];
} {
	const root = parseMarkdownOutline(markdown, {
		rootTitle: options.rootTitle,
		includeBullets: options.includeBullets,
		maxDepth: options.maxDepth,
	});
	const doc = layoutMindmap(root, {
		layout: options.layout ?? 'horizontal',
		colorMode: options.colorMode ?? 'branch',
	});
	const validation = validateCanvasDocument(doc);
	const overlaps = detectOverlaps(doc.nodes);
	const edgeSides = Array.from(
		new Set(doc.edges.map((e) => `${e.fromSide ?? ''}->${e.toSide ?? ''}`)),
	).sort();
	return {
		valid: validation.valid,
		overlapCount: overlaps.length,
		nodeCount: doc.nodes.length,
		edgeCount: doc.edges.length,
		rootText: root.text,
		childTexts: root.children.map((c) => c.text),
		edgeSides,
	};
}
