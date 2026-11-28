export type CanvasColor = '1' | '2' | '3' | '4' | '5' | '6';

export type CanvasSide = 'top' | 'right' | 'bottom' | 'left';

export interface CanvasNodeBase {
	id: string;
	type: 'text' | 'file' | 'link' | 'group';
	x: number;
	y: number;
	width: number;
	height: number;
	color?: string;
}

export interface CanvasTextNode extends CanvasNodeBase {
	type: 'text';
	text: string;
}

export interface CanvasFileNode extends CanvasNodeBase {
	type: 'file';
	file: string;
	subpath?: string;
}

export interface CanvasLinkNode extends CanvasNodeBase {
	type: 'link';
	url: string;
}

export interface CanvasGroupNode extends CanvasNodeBase {
	type: 'group';
	label?: string;
	background?: string;
	backgroundStyle?: 'cover' | 'ratio' | 'repeat';
}

export type CanvasNode = CanvasTextNode | CanvasFileNode | CanvasLinkNode | CanvasGroupNode;

export interface CanvasEdge {
	id: string;
	fromNode: string;
	fromSide?: CanvasSide;
	fromEnd?: 'none' | 'arrow';
	toNode: string;
	toSide?: CanvasSide;
	toEnd?: 'none' | 'arrow';
	color?: string;
	label?: string;
}

export interface CanvasDocument {
	nodes: CanvasNode[];
	edges: CanvasEdge[];
}

export type OutlineNodeKind = 'root' | 'heading' | 'bullet';

export interface OutlineNode {
	id: string;
	text: string;
	kind: OutlineNodeKind;
	/** Heading level 1..6 for headings, 0 for root, 7+ for bullets. */
	level: number;
	/** Tree depth from root (root = 0). */
	depth: number;
	/** Top-level branch index (0-based for children of root, -1 for root). */
	branchIndex: number;
	sourceLine: number;
	children: OutlineNode[];
}

export type LayoutMode = 'horizontal' | 'top-down' | 'radial';

export type ColorMode = 'branch' | 'depth' | 'none';

export interface ParseOutlineOptions {
	/** Title for the root node when the note has multiple top-level headings or no H1. */
	rootTitle?: string;
	/** Include nested bullet and numbered lists under headings. Default true. */
	includeBullets?: boolean;
	/** Maximum tree depth from root (0 = unlimited). Default 0. */
	maxDepth?: number;
}

export interface MindmapLayoutOptions {
	layout: LayoutMode;
	colorMode: ColorMode;
	horizontalGap: number;
	verticalGap: number;
	minNodeWidth: number;
	maxNodeWidth: number;
}

export interface UpdateDiffSummary {
	addedNodes: number;
	updatedNodes: number;
	removedManagedNodes: number;
	preservedUserNodes: number;
	preservedCustomPositions: number;
}

export interface CanvasMindmapSettings {
	defaultLayout: LayoutMode;
	colorMode: ColorMode;
	includeBullets: boolean;
	maxDepth: number;
	outputFolder: string;
	preserveCustomPositions: boolean;
	openPreviewOnRibbon: boolean;
}

export type ProUpgradeSurface = 'settings' | 'modal' | 'what-pro' | 'notice';
