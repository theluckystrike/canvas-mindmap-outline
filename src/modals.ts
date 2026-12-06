import { Modal, Notice, Setting, type App, type TFile } from 'obsidian';
import { getOutlineStats, parseMarkdownOutline } from './parser';
import { proUpgradeUrl } from './pro';
import type { ColorMode, LayoutMode, OutlineNode } from './types';

export interface PreviewModalOptions {
	sourceFile: TFile;
	markdown: string;
	initialLayout: LayoutMode;
	initialColorMode: ColorMode;
	initialIncludeBullets: boolean;
	initialMaxDepth: number;
	initialOutputPath: string;
	isPro: boolean;
	onOpenWhatPro: () => void;
	onGenerate: (choice: {
		layout: LayoutMode;
		colorMode: ColorMode;
		includeBullets: boolean;
		maxDepth: number;
		outputPath: string;
		preserveAnnotations: boolean;
	}) => Promise<void>;
}

const BRANCH_COLOR_CLASSES = [
	'cmo-color-1',
	'cmo-color-2',
	'cmo-color-3',
	'cmo-color-4',
	'cmo-color-5',
	'cmo-color-6',
];

export class MindmapPreviewModal extends Modal {
	private layout: LayoutMode;
	private colorMode: ColorMode;
	private includeBullets: boolean;
	private maxDepth: number;
	private outputPath: string;
	private preserveAnnotations: boolean;
	private statsEl: HTMLElement | null = null;
	private treeEl: HTMLElement | null = null;
	private proHintEl: HTMLElement | null = null;

	constructor(
		app: App,
		private readonly opts: PreviewModalOptions,
	) {
		super(app);
		this.layout = opts.isPro ? opts.initialLayout : 'horizontal';
		this.colorMode = opts.initialColorMode;
		this.includeBullets = opts.initialIncludeBullets;
		this.maxDepth = opts.initialMaxDepth;
		this.outputPath = opts.initialOutputPath;
		this.preserveAnnotations = opts.isPro;
	}

	onOpen(): void {
		this.modalEl.addClass('cmo-preview-modal');
		this.setTitle(`Mindmap preview: ${this.opts.sourceFile.basename}`);
		const { contentEl } = this;
		contentEl.empty();

		this.statsEl = contentEl.createDiv({
			cls: 'cmo-stats-bar',
			attr: { role: 'status', 'aria-live': 'polite' },
		});

		new Setting(contentEl)
			.setName('Layout mode')
			.setDesc('Horizontal tree is free. Top-down tree and radial mindmap unlock with Pro.')
			.addDropdown((dd) => {
				dd.addOption('horizontal', 'Horizontal tree (free)');
				dd.addOption('top-down', 'Top-down tree (Pro)');
				dd.addOption('radial', 'Radial mindmap (Pro)');
				dd.setValue(this.layout);
				dd.onChange((val) => {
					const next = val as LayoutMode;
					if (next !== 'horizontal' && !this.opts.isPro) {
						dd.setValue('horizontal');
						this.layout = 'horizontal';
						this.renderProHint(
							'Radial and top-down mindmap layouts are Pro features.',
						);
						return;
					}
					this.layout = next;
					this.clearProHint();
					this.renderTreePreview();
				});
			});

		this.proHintEl = contentEl.createDiv({
			cls: 'cmo-pro-hint',
			attr: { role: 'alert' },
		});
		this.proHintEl.hide();

		new Setting(contentEl)
			.setName('Color coding')
			.setDesc('Apply JSON Canvas colors by branch, by depth, or none.')
			.addDropdown((dd) => {
				dd.addOption('branch', 'By top-level branch');
				dd.addOption('depth', 'By tree depth');
				dd.addOption('none', 'No automatic colors');
				dd.setValue(this.colorMode);
				dd.onChange((val) => {
					this.colorMode = val as ColorMode;
					this.renderTreePreview();
				});
			});

		new Setting(contentEl)
			.setName('Include nested bullets')
			.setDesc('Include bullet and numbered lists under headings as child cards.')
			.addToggle((t) => {
				t.setValue(this.includeBullets);
				t.onChange((val) => {
					this.includeBullets = val;
					this.renderTreePreview();
				});
			});

		new Setting(contentEl)
			.setName('Output canvas path')
			.setDesc('Destination .canvas file inside your vault.')
			.addText((text) => {
				text.setValue(this.outputPath);
				text.onChange((val) => {
					this.outputPath = val.trim();
				});
			});

		if (this.opts.isPro) {
			new Setting(contentEl)
				.setName('Preserve existing annotations')
				.setDesc('Keep user-added cards and custom positions when updating an existing canvas.')
				.addToggle((t) => {
					t.setValue(this.preserveAnnotations);
					t.onChange((val) => {
						this.preserveAnnotations = val;
					});
				});
		}

		contentEl.createEl('h4', { text: 'Parsed outline tree', cls: 'cmo-preview-heading' });
		this.treeEl = contentEl.createDiv({ cls: 'cmo-tree-preview' });

		const footer = contentEl.createDiv({ cls: 'cmo-modal-footer' });
		const cancelBtn = footer.createEl('button', {
			type: 'button',
			text: 'Cancel',
			attr: { 'aria-label': 'Cancel mindmap preview' },
		});
		cancelBtn.addEventListener('click', () => this.close());

		const generateBtn = footer.createEl('button', {
			type: 'button',
			text: 'Generate mindmap',
			cls: 'mod-cta',
			attr: { 'data-action': 'generate-mindmap', 'aria-label': 'Generate mindmap canvas' },
		});
		const triggerGenerate = (): void => {
			if (generateBtn.disabled) return;
			if (!this.outputPath) {
				new Notice('Enter a destination .canvas path.');
				return;
			}
			generateBtn.disabled = true;
			void this.opts
				.onGenerate({
					layout: this.layout,
					colorMode: this.colorMode,
					includeBullets: this.includeBullets,
					maxDepth: this.maxDepth,
					outputPath: this.outputPath,
					preserveAnnotations: this.preserveAnnotations,
				})
				.then(() => {
					this.close();
				})
				.catch((err: unknown) => {
					generateBtn.disabled = false;
					new Notice(
						`Could not generate mindmap: ${err instanceof Error ? err.message : String(err)}`,
					);
				});
		};
		generateBtn.addEventListener('click', triggerGenerate);
		contentEl.addEventListener('keydown', (ev: KeyboardEvent) => {
			if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
				ev.preventDefault();
				triggerGenerate();
			}
		});

		this.renderTreePreview();
	}

	onClose(): void {
		this.statsEl = null;
		this.treeEl = null;
		this.proHintEl = null;
		this.contentEl.empty();
	}

	private renderProHint(message: string): void {
		if (!this.proHintEl) return;
		this.proHintEl.empty();
		this.proHintEl.show();
		this.proHintEl.createSpan({ text: `${message} ` });
		const whatProLink = this.proHintEl.createEl('a', {
			text: 'See what Pro adds',
			href: '#',
			cls: 'cmo-pro-hint-link',
		});
		whatProLink.addEventListener('click', (e) => {
			e.preventDefault();
			this.opts.onOpenWhatPro();
		});
		this.proHintEl.createSpan({ text: ' or ' });
		const upgradeLink = this.proHintEl.createEl('a', {
			text: 'Unlock Pro',
			href: proUpgradeUrl('modal'),
			cls: 'cmo-pro-hint-link',
		});
		upgradeLink.setAttr('target', '_blank');
		upgradeLink.setAttr('rel', 'noopener noreferrer');
	}

	private clearProHint(): void {
		if (!this.proHintEl) return;
		this.proHintEl.empty();
		this.proHintEl.hide();
	}

	private renderTreePreview(): void {
		const root = parseMarkdownOutline(this.opts.markdown, {
			rootTitle: this.opts.sourceFile.basename,
			includeBullets: this.includeBullets,
			maxDepth: this.maxDepth,
		});
		const stats = getOutlineStats(root);

		if (this.statsEl) {
			this.statsEl.empty();
			const layoutLabel =
				this.layout === 'top-down'
					? 'Top-down tree'
					: this.layout === 'radial'
						? 'Radial mindmap'
						: 'Horizontal tree';
			this.statsEl.createSpan({
				text: `${stats.nodeCount} cards`,
				cls: 'cmo-stat-pill',
			});
			this.statsEl.createSpan({
				text: `${stats.edgeCount} edges`,
				cls: 'cmo-stat-pill',
			});
			this.statsEl.createSpan({
				text: `Depth ${stats.maxDepth}`,
				cls: 'cmo-stat-pill',
			});
			this.statsEl.createSpan({
				text: layoutLabel,
				cls: 'cmo-stat-pill',
			});
		}

		if (this.treeEl) {
			this.treeEl.empty();
			const list = this.treeEl.createEl('ul', {
				cls: 'cmo-tree-list',
				attr: { role: 'tree', 'aria-label': 'Parsed outline tree' },
			});
			const state = { count: 0, truncated: false };
			this.renderTreeNode(list, root, state);
			if (state.truncated) {
				list.createEl('li', {
					text: '... more cards in generated canvas',
					cls: 'cmo-tree-truncated',
				});
			}
		}
	}

	private renderTreeNode(
		parentEl: HTMLElement,
		node: OutlineNode,
		state: { count: number; truncated: boolean },
	): void {
		const maxPreviewNodes = 80;
		if (state.count >= maxPreviewNodes) {
			state.truncated = true;
			return;
		}

		const li = parentEl.createEl('li', {
			cls: 'cmo-tree-item',
			attr: { role: 'treeitem' },
		});
		const row = li.createDiv({ cls: 'cmo-tree-row' });

		if (this.colorMode !== 'none') {
			const idx =
				node.depth === 0
					? 5
					: this.colorMode === 'depth'
						? (node.depth - 1) % BRANCH_COLOR_CLASSES.length
						: Math.max(0, node.branchIndex) % BRANCH_COLOR_CLASSES.length;
			row.createSpan({
				cls: `cmo-color-dot ${BRANCH_COLOR_CLASSES[idx]}`,
				attr: { 'aria-hidden': 'true' },
			});
		}

		row.createSpan({
			text: node.text,
			cls: node.kind === 'root' ? 'cmo-tree-root-label' : 'cmo-tree-label',
		});

		state.count += 1;
		if (node.children.length > 0) {
			const childUl = li.createEl('ul', {
				cls: 'cmo-tree-list',
				attr: { role: 'group' },
			});
			for (const child of node.children) {
				if (state.count >= maxPreviewNodes) {
					state.truncated = true;
					break;
				}
				this.renderTreeNode(childUl, child, state);
			}
		}
	}
}

export interface BatchAtlasModalOptions {
	folders: string[];
	defaultFolder: string;
	defaultLayout: LayoutMode;
	onRun: (choice: {
		folderPath: string;
		layout: LayoutMode;
		includeSubfolders: boolean;
	}) => Promise<void>;
}

export class BatchAtlasModal extends Modal {
	private folderPath: string;
	private layout: LayoutMode;
	private includeSubfolders = false;

	constructor(
		app: App,
		private readonly opts: BatchAtlasModalOptions,
	) {
		super(app);
		this.folderPath = opts.defaultFolder;
		this.layout = opts.defaultLayout;
	}

	onOpen(): void {
		this.modalEl.addClass('cmo-atlas-modal');
		this.setTitle('Generate folder mindmap atlas');
		const { contentEl } = this;
		contentEl.empty();

		new Setting(contentEl)
			.setName('Source folder')
			.setDesc('Convert every Markdown note in this folder into a mindmap and build a master atlas canvas.')
			.addDropdown((dd) => {
				for (const f of this.opts.folders) {
					dd.addOption(f, f === '' ? '/ (vault root)' : f);
				}
				dd.setValue(this.folderPath);
				dd.onChange((val) => {
					this.folderPath = val;
				});
			});

		new Setting(contentEl)
			.setName('Layout mode')
			.setDesc('Layout applied to every generated mindmap canvas in the folder.')
			.addDropdown((dd) => {
				dd.addOption('horizontal', 'Horizontal tree');
				dd.addOption('top-down', 'Top-down tree');
				dd.addOption('radial', 'Radial mindmap');
				dd.setValue(this.layout);
				dd.onChange((val) => {
					this.layout = val as LayoutMode;
				});
			});

		new Setting(contentEl)
			.setName('Include subfolders')
			.setDesc('Also convert Markdown notes inside nested subfolders.')
			.addToggle((t) => {
				t.setValue(this.includeSubfolders);
				t.onChange((val) => {
					this.includeSubfolders = val;
				});
			});

		const footer = contentEl.createDiv({ cls: 'cmo-modal-footer' });
		const cancelBtn = footer.createEl('button', {
			type: 'button',
			text: 'Cancel',
			attr: { 'aria-label': 'Cancel folder atlas generation' },
		});
		cancelBtn.addEventListener('click', () => this.close());

		const runBtn = footer.createEl('button', {
			type: 'button',
			text: 'Generate atlas',
			cls: 'mod-cta',
			attr: { 'data-action': 'generate-atlas', 'aria-label': 'Generate folder mindmap atlas' },
		});
		const triggerRun = (): void => {
			if (runBtn.disabled) return;
			runBtn.disabled = true;
			void this.opts
				.onRun({
					folderPath: this.folderPath,
					layout: this.layout,
					includeSubfolders: this.includeSubfolders,
				})
				.then(() => {
					this.close();
				})
				.catch((err: unknown) => {
					runBtn.disabled = false;
					new Notice(
						`Could not generate atlas: ${err instanceof Error ? err.message : String(err)}`,
					);
				});
		};
		runBtn.addEventListener('click', triggerRun);
		contentEl.addEventListener('keydown', (ev: KeyboardEvent) => {
			if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
				ev.preventDefault();
				triggerRun();
			}
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
