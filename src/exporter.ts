import type { CanvasDocument, CanvasNode } from './types';

export interface ExportMarkdownOptions {
	/** Maximum depth (1-based) rendered as Markdown headings before switching to nested bullets. Default 3. */
	maxHeadingDepth?: number;
}

function stripLeadingHeadingHashes(text: string): string {
	return text.replace(/^#{1,6}[ \t]+/, '').trim();
}

function nodeDisplayText(node: CanvasNode): string {
	if (node.type === 'text') {
		const firstLine = node.text
			.replace(/\r\n?/g, '\n')
			.split('\n')
			.map((l) => l.trim())
			.filter((l) => l.length > 0)
			.join(' ');
		return stripLeadingHeadingHashes(firstLine) || 'Untitled';
	}
	if (node.type === 'file') {
		const clean = node.file.replace(/\.md$/i, '');
		return node.subpath ? `[[${clean}${node.subpath}]]` : `[[${clean}]]`;
	}
	if (node.type === 'link') {
		return `[${node.url}](${node.url})`;
	}
	return (node.label ?? '').trim() || 'Group';
}

function sortNodesReadingOrder(a: CanvasNode, b: CanvasNode): number {
	if (a.y !== b.y) return a.y - b.y;
	if (a.x !== b.x) return a.x - b.x;
	return a.id.localeCompare(b.id);
}

/**
 * Pro: Exports a JSON Canvas mindmap back into a clean Markdown heading and nested bullet outline.
 * Traverses directed edges from root nodes, breaks cycles safely, and appends disconnected annotation nodes under ## Notes.
 */
export function exportCanvasToMarkdown(
	doc: CanvasDocument,
	options: ExportMarkdownOptions = {},
): string {
	const maxHeadingDepth = Math.max(1, Math.min(6, options.maxHeadingDepth ?? 3));
	const contentNodes = doc.nodes.filter((n) => n.type !== 'group');
	if (contentNodes.length === 0) return '';

	const nodeMap = new Map<string, CanvasNode>();
	const childrenMap = new Map<string, CanvasNode[]>();
	const inDegree = new Map<string, number>();

	for (const node of contentNodes) {
		nodeMap.set(node.id, node);
		childrenMap.set(node.id, []);
		inDegree.set(node.id, 0);
	}

	for (const edge of doc.edges) {
		const from = nodeMap.get(edge.fromNode);
		const to = nodeMap.get(edge.toNode);
		if (!from || !to || from.id === to.id) continue;
		const list = childrenMap.get(from.id)!;
		if (!list.some((c) => c.id === to.id)) {
			list.push(to);
			inDegree.set(to.id, (inDegree.get(to.id) ?? 0) + 1);
		}
	}

	for (const list of childrenMap.values()) {
		list.sort(sortNodesReadingOrder);
	}

	// Roots are nodes with in-degree 0 that have outgoing edges, or if none have edges, all nodes sorted.
	const zeroInNodes = contentNodes
		.filter((n) => (inDegree.get(n.id) ?? 0) === 0)
		.sort(sortNodesReadingOrder);

	const connectedRoots = zeroInNodes.filter((n) => (childrenMap.get(n.id)?.length ?? 0) > 0);
	const isolatedZeroIn = zeroInNodes.filter((n) => (childrenMap.get(n.id)?.length ?? 0) === 0);
	const nodesWithChildren = contentNodes.filter((n) => (childrenMap.get(n.id)?.length ?? 0) > 0);

	let primaryRoots: CanvasNode[];
	let orphanNotes: CanvasNode[];
	if (connectedRoots.length > 0) {
		primaryRoots = connectedRoots;
		orphanNotes = isolatedZeroIn;
	} else if (nodesWithChildren.length > 0) {
		// Cycle contains the root: prefer H1 text node if present, otherwise topmost-leftmost connected node.
		const sortedConnected = [...nodesWithChildren].sort((a, b) => {
			const aIsH1 = a.type === 'text' && /^#[ \t]+/.test(a.text.trim()) ? 0 : 1;
			const bIsH1 = b.type === 'text' && /^#[ \t]+/.test(b.text.trim()) ? 0 : 1;
			if (aIsH1 !== bIsH1) return aIsH1 - bIsH1;
			return sortNodesReadingOrder(a, b);
		});
		primaryRoots = [sortedConnected[0]!];
		orphanNotes = isolatedZeroIn;
	} else if (zeroInNodes.length > 0) {
		primaryRoots = [zeroInNodes[0]!];
		orphanNotes = zeroInNodes.slice(1);
	} else {
		const sorted = [...contentNodes].sort(sortNodesReadingOrder);
		primaryRoots = [sorted[0]!];
		orphanNotes = [];
	}

	const visited = new Set<string>();
	const lines: string[] = [];

	function emitNode(node: CanvasNode, depth: number): void {
		if (visited.has(node.id)) return;
		visited.add(node.id);

		const text = nodeDisplayText(node);
		const level = depth + 1;
		if (level <= maxHeadingDepth) {
			if (lines.length > 0 && lines[lines.length - 1] !== '') {
				lines.push('');
			}
			lines.push(`${'#'.repeat(level)} ${text}`);
		} else {
			const bulletIndent = '  '.repeat(level - maxHeadingDepth - 1);
			lines.push(`${bulletIndent}- ${text}`);
		}

		const children = childrenMap.get(node.id) ?? [];
		for (const child of children) {
			emitNode(child, depth + 1);
		}
	}

	for (const root of primaryRoots) {
		emitNode(root, 0);
	}

	// Any remaining unvisited nodes (e.g., disconnected annotations or secondary cycles) go under ## Notes.
	const remaining: CanvasNode[] = [];
	for (const node of orphanNotes) {
		if (!visited.has(node.id)) remaining.push(node);
	}
	for (const node of [...contentNodes].sort(sortNodesReadingOrder)) {
		if (!visited.has(node.id) && !remaining.some((r) => r.id === node.id)) {
			remaining.push(node);
		}
	}

	if (remaining.length > 0) {
		if (lines.length > 0 && lines[lines.length - 1] !== '') {
			lines.push('');
		}
		lines.push('## Notes');
		for (const node of remaining) {
			if (visited.has(node.id)) continue;
			visited.add(node.id);
			lines.push(`- ${nodeDisplayText(node)}`);
			for (const child of childrenMap.get(node.id) ?? []) {
				emitNode(child, maxHeadingDepth + 1);
			}
		}
	}

	return `${lines.join('\n').trim()}\n`;
}
