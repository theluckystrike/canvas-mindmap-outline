import type { OutlineNode, ParseOutlineOptions } from './types';

export const MANAGED_NODE_PREFIX = 'cmo-';
export const MANAGED_EDGE_PREFIX = 'cmo-e-';

/** Deterministic 32-bit FNV-1a hash formatted as 8 lowercase hex characters. */
export function fnv1aHex(input: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Deterministic managed node ID from its normalized structural path. */
export function makeManagedNodeId(structuralPath: string): string {
	return `${MANAGED_NODE_PREFIX}${fnv1aHex(structuralPath)}`;
}

/** Deterministic managed edge ID from parent and child node IDs. */
export function makeManagedEdgeId(fromId: string, toId: string): string {
	return `${MANAGED_EDGE_PREFIX}${fnv1aHex(`${fromId}->${toId}`)}`;
}

export function isManagedNodeId(id: string): boolean {
	return id.startsWith(MANAGED_NODE_PREFIX);
}

export function isManagedEdgeId(id: string): boolean {
	return id.startsWith(MANAGED_EDGE_PREFIX);
}

interface RawItem {
	kind: 'heading' | 'bullet';
	level: number;
	indent: number;
	text: string;
	sourceLine: number;
}

const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/;
const BULLET_RE = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+(.+)$/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

function measureIndent(prefix: string): number {
	let cols = 0;
	for (let i = 0; i < prefix.length; i++) {
		cols += prefix[i] === '\t' ? 2 : 1;
	}
	return cols;
}

function normalizeText(text: string): string {
	return text.trim().replace(/\s+/g, ' ');
}

function skipFrontmatter(lines: readonly string[]): number {
	if (lines.length === 0 || lines[0]?.trim() !== '---') return 0;
	for (let i = 1; i < lines.length; i++) {
		const trimmed = lines[i]?.trim();
		if (trimmed === '---' || trimmed === '...') {
			return i + 1;
		}
	}
	return 0;
}

function stripObsidianCommentsFromLine(
	line: string,
	inComment: boolean,
): { cleaned: string; inComment: boolean } {
	if (!inComment && !line.includes('%%')) {
		return { cleaned: line, inComment: false };
	}
	let cursor = 0;
	let active = inComment;
	let out = '';
	while (cursor < line.length) {
		const idx = line.indexOf('%%', cursor);
		if (idx === -1) {
			if (!active) out += line.slice(cursor);
			break;
		}
		if (!active) {
			out += line.slice(cursor, idx);
			active = true;
		} else {
			active = false;
		}
		cursor = idx + 2;
	}
	return { cleaned: out, inComment: active };
}

/**
 * Parses a Markdown note into a deterministic OutlineNode tree.
 * Skips UTF-8 BOM, YAML frontmatter, Obsidian %% comments, and fenced code blocks (backticks and tildes).
 */
export function parseMarkdownOutline(
	markdown: string,
	options: ParseOutlineOptions = {},
): OutlineNode {
	const includeBullets = options.includeBullets ?? true;
	const maxDepth = options.maxDepth ?? 0;
	const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
	const lines = normalized.split('\n');
	const startLine = skipFrontmatter(lines);

	const items: RawItem[] = [];
	let fenceChar: '`' | '~' | null = null;
	let fenceLen = 0;
	let inObsidianComment = false;

	for (let i = startLine; i < lines.length; i++) {
		const rawLine = lines[i] ?? '';
		if (fenceChar === null) {
			const commentPass = stripObsidianCommentsFromLine(rawLine, inObsidianComment);
			inObsidianComment = commentPass.inComment;
			if (commentPass.cleaned.trim().length === 0) continue;
			const line = commentPass.cleaned;
			const fenceMatch = FENCE_RE.exec(line);
			if (fenceMatch) {
				const marker = fenceMatch[1] ?? '';
				const ch = marker[0] as '`' | '~';
				const rest = line.slice(fenceMatch.index + fenceMatch[0].length);
				// Backtick info strings cannot contain backticks (CommonMark spec); avoids treating inline ```code``` as a fence.
				if (!(ch === '`' && rest.includes('`'))) {
					fenceChar = ch;
					fenceLen = marker.length;
					continue;
				}
			}

			const headingMatch = HEADING_RE.exec(line);
			if (headingMatch) {
				const hashes = headingMatch[1] ?? '#';
				const text = normalizeText(headingMatch[2] ?? '');
				if (text.length > 0) {
					items.push({
						kind: 'heading',
						level: hashes.length,
						indent: 0,
						text,
						sourceLine: i + 1,
					});
				}
				continue;
			}

			if (includeBullets) {
				const bulletMatch = BULLET_RE.exec(line);
				if (bulletMatch) {
					const indent = measureIndent(bulletMatch[1] ?? '');
					const text = normalizeText(bulletMatch[2] ?? '');
					if (text.length > 0) {
						items.push({
							kind: 'bullet',
							level: 7,
							indent,
							text,
							sourceLine: i + 1,
						});
					}
				}
			}
			continue;
		}

		const fenceMatch = FENCE_RE.exec(rawLine);
		if (fenceMatch) {
			const marker = fenceMatch[1] ?? '';
			const ch = marker[0] as '`' | '~';
			const rest = rawLine.slice(fenceMatch.index + fenceMatch[0].length);
			if (ch === fenceChar && marker.length >= fenceLen && rest.trim() === '') {
				fenceChar = null;
				fenceLen = 0;
			}
		}
	}

	const fallbackTitle = normalizeText(options.rootTitle ?? '') || 'Mindmap';

	// If the note starts with a single H1 and has no other H1s, promote that H1 to be the root.
	const h1Count = items.filter((item) => item.kind === 'heading' && item.level === 1).length;
	let rootText = fallbackTitle;
	let rootSourceLine = 1;
	let bodyItems = items;
	if (h1Count === 1 && items[0]?.kind === 'heading' && items[0].level === 1) {
		rootText = items[0].text;
		rootSourceLine = items[0].sourceLine;
		bodyItems = items.slice(1);
	}

	const root: OutlineNode = {
		id: '',
		text: rootText,
		kind: 'root',
		level: 0,
		depth: 0,
		branchIndex: -1,
		sourceLine: rootSourceLine,
		children: [],
	};

	interface StackEntry {
		node: OutlineNode;
		kind: 'root' | 'heading' | 'bullet';
		level: number;
		indent: number;
	}

	const stack: StackEntry[] = [{ node: root, kind: 'root', level: 0, indent: -1 }];

	for (const item of bodyItems) {
		if (item.kind === 'heading') {
			while (stack.length > 1) {
				const top = stack[stack.length - 1]!;
				if (top.kind === 'bullet' || top.level >= item.level) {
					stack.pop();
				} else {
					break;
				}
			}
		} else {
			while (stack.length > 1) {
				const top = stack[stack.length - 1]!;
				if (top.kind === 'bullet' && top.indent >= item.indent) {
					stack.pop();
				} else {
					break;
				}
			}
		}

		const parent = stack[stack.length - 1]!.node;
		const depth = parent.depth + 1;
		const node: OutlineNode = {
			id: '',
			text: item.text,
			kind: item.kind,
			level: item.level,
			depth,
			branchIndex: -1,
			sourceLine: item.sourceLine,
			children: [],
		};
		parent.children.push(node);
		stack.push({
			node,
			kind: item.kind,
			level: item.level,
			indent: item.indent,
		});
	}

	// Enforce maxDepth if > 0 and assign deterministic IDs + branchIndex.
	function finalize(node: OutlineNode, parentPath: string, branchIndex: number): void {
		node.branchIndex = branchIndex;
		if (maxDepth > 0 && node.depth >= maxDepth) {
			node.children = [];
		}
		const seenSiblingLabels = new Map<string, number>();
		for (let i = 0; i < node.children.length; i++) {
			const child = node.children[i]!;
			const key = child.text.toLowerCase();
			const count = (seenSiblingLabels.get(key) ?? 0) + 1;
			seenSiblingLabels.set(key, count);
			const suffix = count > 1 ? `#${count}` : '';
			const childPath = `${parentPath}/${key}${suffix}`;
			child.id = makeManagedNodeId(childPath);
			const childBranch = node.depth === 0 ? i : branchIndex;
			finalize(child, childPath, childBranch);
		}
	}

	const rootPath = `root/${root.text.toLowerCase()}`;
	root.id = makeManagedNodeId(rootPath);
	finalize(root, rootPath, -1);

	return root;
}

/** Counts total nodes and max depth in an OutlineNode tree. */
export function getOutlineStats(root: OutlineNode): {
	nodeCount: number;
	edgeCount: number;
	maxDepth: number;
} {
	let nodeCount = 0;
	let maxDepth = 0;
	function walk(node: OutlineNode): void {
		nodeCount += 1;
		if (node.depth > maxDepth) maxDepth = node.depth;
		for (const child of node.children) walk(child);
	}
	walk(root);
	return {
		nodeCount,
		edgeCount: Math.max(0, nodeCount - 1),
		maxDepth,
	};
}
