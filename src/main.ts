import {
	Notice,
	Plugin,
	TFile,
	TFolder,
	normalizePath,
	type Menu,
} from 'obsidian';
import type { SponsorsManager } from './license/index';
import { createGitHubSponsors } from './license/github-obsidian';
import { setupHello } from './hello/index';
import whatsNewContent from './whats-new.json';
import { exportCanvasToMarkdown } from './exporter';
import {
	DEFAULT_LAYOUT_OPTIONS,
	inferCanvasLayoutMode,
	layoutAtlasCanvas,
	layoutMindmap,
	mergeMindmapUpdate,
	rebuildOutlineFromManagedCanvas,
	relayoutCanvasPreservingAnnotations,
	validateCanvasDocument,
} from './layout';
import { BatchAtlasModal, MindmapPreviewModal } from './modals';
import { getOutlineStats, parseMarkdownOutline } from './parser';
import {
	SPONSORS,
	bindPro,
	bindWhatPro,
	isPro,
	proNotice,
	resetPro,
} from './pro';
import {
	CanvasMindmapSettingTab,
	DEFAULT_SETTINGS,
	normalizeSettings,
} from './settings';
import type {
	CanvasDocument,
	CanvasMindmapSettings,
	ColorMode,
	LayoutMode,
} from './types';
import { openWhatPro } from './what-pro';

export default class CanvasMindmapOutlinePlugin extends Plugin {
	settings: CanvasMindmapSettings = { ...DEFAULT_SETTINGS };
	pro: SponsorsManager | null = null;
	private settingTab: CanvasMindmapSettingTab | null = null;

	async onload(): Promise<void> {
		setupHello(this, whatsNewContent);

		this.settings = normalizeSettings(await this.loadData());

		this.pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		this.pro.init();
		bindPro(this.pro);
		bindWhatPro(() => this.openWhatPro());
		this.app.workspace.onLayoutReady(() => {
			void this.pro?.refresh();
		});

		this.settingTab = new CanvasMindmapSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.addRibbonIcon('git-fork', 'Canvas mindmap outline', () => {
			if (this.settings.openPreviewOnRibbon) {
				void this.openPreviewForActiveNote();
			} else {
				void this.generateMindmapForActiveNote();
			}
		});

		this.addCommand({
			id: 'generate-mindmap',
			name: 'Generate mindmap from current note',
			callback: () => {
				void this.generateMindmapForActiveNote();
			},
		});

		this.addCommand({
			id: 'open-preview-modal',
			name: 'Preview and generate mindmap from current note',
			callback: () => {
				void this.openPreviewForActiveNote();
			},
		});

		this.addCommand({
			id: 'update-mindmap-preserve',
			name: 'Update mindmap from current note (preserve annotations)',
			callback: () => {
				void this.updateMindmapForActiveNote();
			},
		});

		this.addCommand({
			id: 'relayout-mindmap',
			name: 'Re-layout current mindmap',
			callback: () => {
				void this.relayoutActiveMindmap();
			},
		});

		this.addCommand({
			id: 'batch-folder-atlas',
			name: 'Generate mindmap atlas for folder',
			callback: () => {
				this.openBatchAtlasModal();
			},
		});

		this.addCommand({
			id: 'export-markdown-outline',
			name: 'Export mindmap canvas to Markdown outline',
			callback: () => {
				void this.exportActiveCanvasToMarkdown();
			},
		});

		this.addCommand({
			id: 'what-pro-adds',
			name: 'See what Pro adds',
			callback: () => {
				this.openWhatPro();
			},
		});

		this.registerEvent(
			this.app.workspace.on('file-menu', (menu: Menu, file) => {
				if (file instanceof TFile && file.extension === 'md') {
					menu.addItem((item) => {
						item
							.setTitle('Generate mindmap canvas')
							.setIcon('git-fork')
							.onClick(() => {
								void this.openPreviewForFile(file);
							});
					});
				} else if (file instanceof TFile && file.extension === 'canvas') {
					menu.addItem((item) => {
						item
							.setTitle('Export mindmap to Markdown')
							.setIcon('file-text')
							.onClick(() => {
								void this.exportCanvasFileToMarkdown(file);
							});
					});
				}
			}),
		);
	}

	onunload(): void {
		resetPro();
		this.pro = null;
		this.settingTab = null;
	}

	isProActive(): boolean {
		return isPro();
	}

	openWhatPro(): void {
		openWhatPro(this.app, this.pro, this.manifest.id, this.manifest.name);
	}

	async updateSetting(key: string, value: unknown): Promise<boolean> {
		if (key === 'defaultLayout') {
			const next = value as LayoutMode;
			if (next !== 'horizontal' && !this.isProActive()) {
				proNotice('Radial and top-down mindmap layouts need Pro.');
				return false;
			}
			this.settings.defaultLayout = next;
		} else if (key === 'colorMode') {
			this.settings.colorMode = value as ColorMode;
		} else if (key === 'includeBullets') {
			this.settings.includeBullets = Boolean(value);
		} else if (key === 'maxDepth') {
			const parsed = Number(value);
			this.settings.maxDepth = Number.isFinite(parsed)
				? Math.max(0, Math.min(6, Math.round(parsed)))
				: 0;
		} else if (key === 'outputFolder') {
			this.settings.outputFolder = normalizeSettings({ outputFolder: value }).outputFolder;
		} else if (key === 'preserveCustomPositions') {
			if (!this.isProActive()) {
				proNotice('Non-destructive mindmap updates and live re-layout need Pro.');
				return false;
			}
			this.settings.preserveCustomPositions = Boolean(value);
		} else if (key === 'openPreviewOnRibbon') {
			this.settings.openPreviewOnRibbon = Boolean(value);
		} else {
			return false;
		}

		await this.saveData(this.settings);
		return true;
	}

	/** Resolves the default output .canvas path for a source Markdown note, always preserving its folder path under outputFolder. */
	resolveCanvasOutputPath(sourceFile: TFile): string {
		const fileName = `${sourceFile.basename} Mindmap.canvas`;
		const parentPath = sourceFile.parent?.path === '/' ? '' : (sourceFile.parent?.path ?? '');
		if (this.settings.outputFolder) {
			const joined = parentPath
				? `${this.settings.outputFolder}/${parentPath}/${fileName}`
				: `${this.settings.outputFolder}/${fileName}`;
			return normalizePath(joined);
		}
		if (!parentPath) {
			return normalizePath(fileName);
		}
		return normalizePath(`${parentPath}/${fileName}`);
	}

	private async ensureParentFolder(filePath: string): Promise<void> {
		const normalized = normalizePath(filePath);
		const lastSlash = normalized.lastIndexOf('/');
		if (lastSlash <= 0) return;
		const folderPath = normalized.slice(0, lastSlash);
		const segments = folderPath.split('/').filter(Boolean);
		let current = '';
		for (const seg of segments) {
			current = current ? `${current}/${seg}` : seg;
			const existing = this.app.vault.getAbstractFileByPath(current);
			if (!existing) {
				await this.app.vault.createFolder(current);
			} else if (!(existing instanceof TFolder)) {
				throw new Error(`Cannot create folder "${current}" because a file exists at that path.`);
			}
		}
	}

	private async writeCanvasAtomically(
		outputPath: string,
		doc: CanvasDocument,
		options?: { preserveAnnotations?: boolean; preserveCustomPositions?: boolean },
	): Promise<{ file: TFile; created: boolean; preservedUserNodes: number; aborted?: boolean }> {
		const safePath = normalizePath(
			outputPath.endsWith('.canvas') ? outputPath : `${outputPath}.canvas`,
		);
		await this.ensureParentFolder(safePath);

		const existing = this.app.vault.getAbstractFileByPath(safePath);
		if (existing instanceof TFolder) {
			throw new Error(`Cannot write canvas to "${safePath}" because a folder exists at that path.`);
		}
		if (existing instanceof TFile) {
			let preservedUserNodes = 0;
			let aborted = false;
			await this.app.vault.process(existing, (raw) => {
				if (options?.preserveAnnotations) {
					let parsed: unknown;
					try {
						parsed = JSON.parse(raw);
					} catch {
						aborted = true;
						return raw;
					}
					if (!validateCanvasDocument(parsed).valid) {
						aborted = true;
						return raw;
					}
					const normalizedExisting = parsed as Partial<CanvasDocument>;
					const existingDoc: CanvasDocument = {
						nodes: Array.isArray(normalizedExisting.nodes) ? normalizedExisting.nodes : [],
						edges: Array.isArray(normalizedExisting.edges) ? normalizedExisting.edges : [],
					};
					const merged = mergeMindmapUpdate(existingDoc, doc, {
						preserveCustomPositions: options.preserveCustomPositions ?? true,
					});
					preservedUserNodes = merged.summary.preservedUserNodes;
					return JSON.stringify(merged.document, null, '\t');
				}
				return JSON.stringify(doc, null, '\t');
			});
			return { file: existing, created: false, preservedUserNodes, aborted };
		}

		const createdFile = await this.app.vault.create(
			safePath,
			JSON.stringify(doc, null, '\t'),
		);
		return { file: createdFile, created: true, preservedUserNodes: 0 };
	}

	async openPreviewForActiveNote(): Promise<void> {
		const activeFile = this.app.workspace.getActiveFile();
		if (!activeFile || activeFile.extension !== 'md') {
			new Notice('Open a Markdown note first to preview and generate a mindmap.');
			return;
		}
		await this.openPreviewForFile(activeFile);
	}

	async openPreviewForFile(file: TFile): Promise<void> {
		let markdown: string;
		try {
			markdown = await this.app.vault.cachedRead(file);
		} catch {
			new Notice(`Could not read ${file.path}.`);
			return;
		}
		const outputPath = this.resolveCanvasOutputPath(file);
		const modal = new MindmapPreviewModal(this.app, {
			sourceFile: file,
			markdown,
			initialLayout: this.settings.defaultLayout,
			initialColorMode: this.settings.colorMode,
			initialIncludeBullets: this.settings.includeBullets,
			initialMaxDepth: this.settings.maxDepth,
			initialOutputPath: outputPath,
			isPro: this.isProActive(),
			onOpenWhatPro: () => this.openWhatPro(),
			onGenerate: async (choice) => {
				await this.generateMindmapFromFile(file, {
					layout: choice.layout,
					colorMode: choice.colorMode,
					includeBullets: choice.includeBullets,
					maxDepth: choice.maxDepth,
					outputPath: choice.outputPath,
					preserveAnnotations: choice.preserveAnnotations && this.isProActive(),
					openAfter: true,
				});
			},
		});
		modal.open();
	}

	private async detectExistingCanvasLayout(canvasPath: string): Promise<LayoutMode | null> {
		const existing = this.app.vault.getAbstractFileByPath(normalizePath(canvasPath));
		if (!(existing instanceof TFile)) return null;
		try {
			const raw = await this.app.vault.cachedRead(existing);
			const parsed = JSON.parse(raw) as unknown;
			if (!validateCanvasDocument(parsed).valid) return null;
			const rawDoc = parsed as Partial<CanvasDocument>;
			return inferCanvasLayoutMode({
				nodes: Array.isArray(rawDoc.nodes) ? rawDoc.nodes : [],
				edges: Array.isArray(rawDoc.edges) ? rawDoc.edges : [],
			});
		} catch {
			return null;
		}
	}

	async generateMindmapForActiveNote(): Promise<TFile | null> {
		const activeFile = this.app.workspace.getActiveFile();
		if (!activeFile || activeFile.extension !== 'md') {
			new Notice('Open a Markdown note first to generate a mindmap.');
			return null;
		}
		const outputPath = this.resolveCanvasOutputPath(activeFile);
		const layout: LayoutMode = this.isProActive()
			? this.settings.defaultLayout
			: 'horizontal';
		return this.generateMindmapFromFile(activeFile, {
			layout,
			colorMode: this.settings.colorMode,
			includeBullets: this.settings.includeBullets,
			maxDepth: this.settings.maxDepth,
			outputPath,
			preserveAnnotations: this.isProActive(),
			openAfter: true,
		});
	}

	async generateMindmapFromFile(
		file: TFile,
		opts: {
			layout: LayoutMode;
			colorMode: ColorMode;
			includeBullets: boolean;
			maxDepth: number;
			outputPath: string;
			preserveAnnotations: boolean;
			openAfter: boolean;
			silent?: boolean;
		},
	): Promise<TFile> {
		if (opts.layout !== 'horizontal' && !this.isProActive()) {
			proNotice('Radial and top-down mindmap layouts need Pro.');
			opts = { ...opts, layout: 'horizontal' };
		}

		const markdown = await this.app.vault.cachedRead(file);
		const root = parseMarkdownOutline(markdown, {
			rootTitle: file.basename,
			includeBullets: opts.includeBullets,
			maxDepth: opts.maxDepth,
		});
		const stats = getOutlineStats(root);
		const doc = layoutMindmap(root, {
			...DEFAULT_LAYOUT_OPTIONS,
			layout: opts.layout,
			colorMode: opts.colorMode,
		});

		const result = await this.writeCanvasAtomically(opts.outputPath, doc, {
			preserveAnnotations: opts.preserveAnnotations,
			preserveCustomPositions: this.settings.preserveCustomPositions,
		});

		if (result.aborted) {
			if (!opts.silent) {
				new Notice(
					`Skipped ${result.file.name} because the existing canvas JSON is invalid. Fix the file or regenerate without preserving annotations.`,
				);
			}
			return result.file;
		}

		if (opts.openAfter) {
			const leaf = this.app.workspace.getLeaf(false);
			await leaf.openFile(result.file);
		}

		if (!opts.silent) {
			const verb = result.created ? 'Created' : 'Updated';
			const noun = result.preservedUserNodes === 1 ? 'user annotation' : 'user annotations';
			const extra =
				result.preservedUserNodes > 0
					? ` (preserved ${result.preservedUserNodes} ${noun})`
					: '';
			new Notice(
				`${verb} ${result.file.name} with ${stats.nodeCount} cards${extra}.`,
			);
		}
		return result.file;
	}

	async updateMindmapForActiveNote(): Promise<TFile | null> {
		if (!this.isProActive()) {
			proNotice('Non-destructive mindmap updates and live re-layout need Pro.');
			return null;
		}
		const activeFile = this.app.workspace.getActiveFile();
		if (!activeFile || activeFile.extension !== 'md') {
			new Notice('Open a Markdown note first to update its mindmap.');
			return null;
		}
		const outputPath = this.resolveCanvasOutputPath(activeFile);
		const existingLayout = await this.detectExistingCanvasLayout(outputPath);
		return this.generateMindmapFromFile(activeFile, {
			layout: existingLayout ?? this.settings.defaultLayout,
			colorMode: this.settings.colorMode,
			includeBullets: this.settings.includeBullets,
			maxDepth: this.settings.maxDepth,
			outputPath,
			preserveAnnotations: true,
			openAfter: true,
		});
	}

	async relayoutActiveMindmap(layoutOverride?: LayoutMode): Promise<boolean> {
		if (!this.isProActive()) {
			proNotice('Non-destructive mindmap updates and live re-layout need Pro.');
			return false;
		}
		const activeFile = this.app.workspace.getActiveFile();
		if (!activeFile || activeFile.extension !== 'canvas') {
			new Notice('Open a .canvas mindmap file first to re-layout.');
			return false;
		}
		const targetLayout = layoutOverride ?? this.settings.defaultLayout;
		let relaid = false;

		await this.app.vault.process(activeFile, (raw) => {
			let parsed: unknown;
			try {
				parsed = JSON.parse(raw);
			} catch {
				return raw;
			}
			if (!validateCanvasDocument(parsed).valid) return raw;
			const rawDoc = parsed as Partial<CanvasDocument>;
			const existing: CanvasDocument = {
				nodes: Array.isArray(rawDoc.nodes) ? rawDoc.nodes : [],
				edges: Array.isArray(rawDoc.edges) ? rawDoc.edges : [],
			};
			// Rebuild the hierarchy strictly from managed cmo- nodes and cmo-e- edges so user annotations are never duplicated or mutated.
			const managedTree = rebuildOutlineFromManagedCanvas(existing);
			if (!managedTree) return raw;
			const fresh = layoutMindmap(managedTree, {
				...DEFAULT_LAYOUT_OPTIONS,
				layout: targetLayout,
				colorMode: this.settings.colorMode,
			});
			const updated = relayoutCanvasPreservingAnnotations(existing, fresh);
			relaid = true;
			return JSON.stringify(updated, null, '\t');
		});

		if (relaid) {
			new Notice(`Re-laid out ${activeFile.name} using ${targetLayout} layout.`);
		} else {
			new Notice('Could not re-layout this canvas file. No managed mindmap cards were found.');
		}
		return relaid;
	}

	openBatchAtlasModal(): void {
		if (!this.isProActive()) {
			proNotice('Batch folder mindmap atlas generation needs Pro.');
			return;
		}
		const folders = new Set<string>(['']);
		for (const item of this.app.vault.getAllLoadedFiles()) {
			if (item instanceof TFolder) {
				folders.add(item.path === '/' ? '' : item.path);
			}
		}
		const sortedFolders = [...folders].sort((a, b) => a.localeCompare(b));
		const activeParent = this.app.workspace.getActiveFile()?.parent?.path ?? '';
		const defaultFolder = activeParent === '/' ? '' : activeParent;

		const modal = new BatchAtlasModal(this.app, {
			folders: sortedFolders,
			defaultFolder: sortedFolders.includes(defaultFolder) ? defaultFolder : '',
			defaultLayout: this.settings.defaultLayout,
			onRun: async (choice) => {
				await this.runBatchFolderAtlas(choice);
			},
		});
		modal.open();
	}

	async runBatchFolderAtlas(opts: {
		folderPath: string;
		layout: LayoutMode;
		includeSubfolders: boolean;
	}): Promise<TFile | null> {
		if (!this.isProActive()) {
			proNotice('Batch folder mindmap atlas generation needs Pro.');
			return null;
		}
		const normalizedFolder = opts.folderPath.replace(/^\/+|\/+$/g, '');
		const mdFiles = this.app.vault
			.getMarkdownFiles()
			.filter((file) => {
				const parentPath = file.parent?.path === '/' ? '' : (file.parent?.path ?? '');
				if (opts.includeSubfolders) {
					if (!normalizedFolder) return true;
					return (
						parentPath === normalizedFolder ||
						parentPath.startsWith(`${normalizedFolder}/`)
					);
				}
				return parentPath === normalizedFolder;
			})
			.sort((a, b) => a.path.localeCompare(b.path));

		if (mdFiles.length === 0) {
			new Notice('No Markdown notes found in the selected folder.');
			return null;
		}

		const atlasEntries: Array<{ filePath: string; title: string }> = [];
		for (const file of mdFiles) {
			const outPath = this.resolveCanvasOutputPath(file);
			const created = await this.generateMindmapFromFile(file, {
				layout: opts.layout,
				colorMode: this.settings.colorMode,
				includeBullets: this.settings.includeBullets,
				maxDepth: this.settings.maxDepth,
				outputPath: outPath,
				preserveAnnotations: true,
				openAfter: false,
				silent: true,
			});
			atlasEntries.push({ filePath: created.path, title: file.basename });
		}

		const folderLabel = normalizedFolder
			? normalizedFolder.split('/').pop() || 'Vault'
			: 'Vault';
		const atlasBaseDir = this.settings.outputFolder || normalizedFolder;
		const atlasPath = normalizePath(
			atlasBaseDir
				? `${atlasBaseDir}/${folderLabel} Atlas.canvas`
				: `${folderLabel} Atlas.canvas`,
		);
		const atlasDoc = layoutAtlasCanvas(atlasEntries);
		const atlasResult = await this.writeCanvasAtomically(atlasPath, atlasDoc);

		const leaf = this.app.workspace.getLeaf(false);
		await leaf.openFile(atlasResult.file);
		new Notice(
			`Generated ${atlasEntries.length} mindmaps and ${atlasResult.file.name}.`,
		);
		return atlasResult.file;
	}

	async exportActiveCanvasToMarkdown(): Promise<TFile | null> {
		if (!this.isProActive()) {
			proNotice('Exporting a mindmap canvas back to Markdown needs Pro.');
			return null;
		}
		const activeFile = this.app.workspace.getActiveFile();
		if (!activeFile || activeFile.extension !== 'canvas') {
			new Notice('Open a .canvas file first to export a Markdown outline.');
			return null;
		}
		return this.exportCanvasFileToMarkdown(activeFile);
	}

	async exportCanvasFileToMarkdown(canvasFile: TFile): Promise<TFile | null> {
		if (!this.isProActive()) {
			proNotice('Exporting a mindmap canvas back to Markdown needs Pro.');
			return null;
		}
		const raw = await this.app.vault.cachedRead(canvasFile);
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			new Notice('This canvas file does not contain valid JSON.');
			return null;
		}
		if (!validateCanvasDocument(parsed).valid) {
			new Notice('This canvas file does not match the JSON Canvas 1.0 schema.');
			return null;
		}
		const rawDoc = parsed as Partial<CanvasDocument>;
		const normalizedDoc: CanvasDocument = {
			nodes: Array.isArray(rawDoc.nodes) ? rawDoc.nodes : [],
			edges: Array.isArray(rawDoc.edges) ? rawDoc.edges : [],
		};
		const markdown = exportCanvasToMarkdown(normalizedDoc);
		if (!markdown.trim()) {
			new Notice('This canvas has no text, file, or link cards to export.');
			return null;
		}
		const base = canvasFile.basename.replace(/ Mindmap$/i, '');
		const parentPath = canvasFile.parent?.path === '/' ? '' : (canvasFile.parent?.path ?? '');
		const makeExportPath = (suffix: string): string => {
			const fileName = `${base} Outline${suffix}.md`;
			return normalizePath(parentPath ? `${parentPath}/${fileName}` : fileName);
		};

		// Pick a non-colliding filename so existing Markdown notes are never overwritten silently.
		let outPath = makeExportPath('');
		let counter = 2;
		while (this.app.vault.getAbstractFileByPath(outPath) !== null) {
			outPath = makeExportPath(` ${counter}`);
			counter += 1;
		}

		const targetFile = await this.app.vault.create(outPath, markdown);
		const leaf = this.app.workspace.getLeaf(false);
		await leaf.openFile(targetFile);
		new Notice(`Exported mindmap outline to ${targetFile.name}.`);
		return targetFile;
	}
}

export const NOTEMODS_TIER2_META = { cutoff: '2026-12-04T00:00:00Z', oneTimeTier: 690565, monthlyTier: 690564, oneTimeUsd: 29, monthlyUsd: 9 };
