import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';
import { pluginId, reloadPlugin } from './load';

async function setPro(on: boolean): Promise<void> {
	await browser.executeObsidian(
		async ({ app }, id, value) => {
			interface Pro {
				opts: { http: unknown };
				refreshNow(): Promise<void>;
				signOut(): void;
			}
			const p = (app as unknown as { plugins: { plugins: Record<string, { pro: Pro }> } }).plugins
				.plugins[id]!;
			if (!value) {
				p.pro.signOut();
				return;
			}
			const reply = {
				status: 200,
				json: {
					data: {
						viewer: { login: 'demo-reader' },
						user: {
							sponsorshipForViewerAsSponsor: {
								isActive: true,
								isOneTimePayment: false,
								tier: { name: '$5 a month', monthlyPriceInCents: 500 },
							},
						},
					},
				},
			};
			p.pro.opts.http = () => Promise.resolve(reply);
			app.secretStorage.setSecret(`${id}-github-token`, `gho_${'0'.repeat(36)}`);
			await p.pro.refreshNow();
		},
		pluginId,
		on,
	);
}

describe(`${pluginId} end-to-end tests`, function () {
	it('is enabled and reloads with no console errors', async function () {
		const state = await reloadPlugin(pluginId);
		expect(state).toEqual({ enabled: true, reloaded: true, errors: [] });
	});

	it('converts a Markdown outline into a valid horizontal mindmap canvas in one click', async function () {
		await setPro(false);
		const noteContent = [
			'# Product Launch',
			'## Research',
			'- User interviews',
			'  - Pain points',
			'## Build',
			'- Core engine',
			'- Unit tests',
		].join('\n');

		await obsidianPage.write('E2E/Launch.md', noteContent);
		await obsidianPage.openFile('E2E/Launch.md');

		await browser.executeObsidianCommand(`${pluginId}:generate-mindmap`);
		await browser.waitUntil(
			async () => {
				try {
					const raw = await obsidianPage.read('E2E/Launch Mindmap.canvas');
					return raw.includes('# Product Launch') && raw.includes('Pain points');
				} catch {
					return false;
				}
			},
			{ timeout: 6000, timeoutMsg: 'expected E2E/Launch Mindmap.canvas to be created' },
		);

		const canvasJson = JSON.parse(await obsidianPage.read('E2E/Launch Mindmap.canvas')) as {
			nodes: Array<{ id: string; x: number; y: number; width: number; height: number; color?: string }>;
			edges: Array<{ fromSide?: string; toSide?: string }>;
		};
		expect(canvasJson.nodes.length).toBe(7);
		expect(canvasJson.edges.length).toBe(6);
		expect(canvasJson.edges.every((e) => e.fromSide === 'right' && e.toSide === 'left')).toBe(
			true,
		);
	});

	it('opens the interactive preview modal and generates a canvas on confirm', async function () {
		await setPro(false);
		await obsidianPage.write(
			'E2E/PreviewNote.md',
			'# System Design\n## Ingestion\n- Queue\n## Storage\n- Index',
		);
		await obsidianPage.openFile('E2E/PreviewNote.md');

		await browser.executeObsidianCommand(`${pluginId}:open-preview-modal`);
		await browser.$('.modal.cmo-preview-modal').waitForExist({ timeout: 5000 });

		const previewText = await browser.$('.modal.cmo-preview-modal .cmo-tree-preview').getText();
		expect(previewText).toContain('System Design');
		expect(previewText).toContain('Ingestion');

		await browser.execute(() => {
			document
				.querySelector<HTMLButtonElement>(
					'.modal.cmo-preview-modal button[data-action="generate-mindmap"]',
				)
				?.click();
		});
		await browser.$('.modal.cmo-preview-modal').waitForExist({ timeout: 5000, reverse: true });

		await browser.waitUntil(
			async () => {
				try {
					return (await obsidianPage.read('E2E/PreviewNote Mindmap.canvas')).includes(
						'System Design',
					);
				} catch {
					return false;
				}
			},
			{ timeout: 6000, timeoutMsg: 'expected PreviewNote Mindmap.canvas from modal' },
		);
	});

	it('runs Pro non-destructive update preserving user annotations and exports back to Markdown', async function () {
		await setPro(true);
		await obsidianPage.write('E2E/ProPlan.md', '# Pro Plan\n## Alpha\n- Step 1');
		await obsidianPage.openFile('E2E/ProPlan.md');
		await browser.executeObsidianCommand(`${pluginId}:generate-mindmap`);

		await browser.waitUntil(
			async () => {
				try {
					return (await obsidianPage.read('E2E/ProPlan Mindmap.canvas')).includes('Step 1');
				} catch {
					return false;
				}
			},
			{ timeout: 6000, timeoutMsg: 'expected ProPlan Mindmap.canvas to be created' },
		);

		// Add a user annotation card directly into the canvas file.
		const initialCanvas = JSON.parse(await obsidianPage.read('E2E/ProPlan Mindmap.canvas')) as {
			nodes: Array<Record<string, unknown>>;
			edges: Array<Record<string, unknown>>;
		};
		initialCanvas.nodes.push({
			id: 'user-sticky-1',
			type: 'text',
			text: 'User annotation stays safe',
			x: 120,
			y: 420,
			width: 240,
			height: 90,
		});
		await obsidianPage.write(
			'E2E/ProPlan Mindmap.canvas',
			JSON.stringify(initialCanvas, null, '\t'),
		);

		// Edit source Markdown note and run non-destructive Pro update.
		await obsidianPage.write('E2E/ProPlan.md', '# Pro Plan\n## Alpha\n- Step 1\n- Step 2');
		await obsidianPage.openFile('E2E/ProPlan.md');
		await browser.executeObsidianCommand(`${pluginId}:update-mindmap-preserve`);

		await browser.waitUntil(
			async () => {
				const raw = await obsidianPage.read('E2E/ProPlan Mindmap.canvas');
				return raw.includes('Step 2') && raw.includes('User annotation stays safe');
			},
			{
				timeout: 6000,
				timeoutMsg: 'expected Pro update to add Step 2 while keeping user-sticky-1',
			},
		);

		// Re-layout the mindmap and verify user annotation is NOT duplicated and bullet stays a bullet.
		await obsidianPage.openFile('E2E/ProPlan Mindmap.canvas');
		await browser.executeObsidianCommand(`${pluginId}:relayout-mindmap`);
		await browser.pause(400);

		const relaidCanvas = JSON.parse(await obsidianPage.read('E2E/ProPlan Mindmap.canvas')) as {
			nodes: Array<{ id: string; type: string; text?: string }>;
		};
		const stickyNodes = relaidCanvas.nodes.filter(
			(n) => typeof n.text === 'string' && n.text.includes('User annotation stays safe'),
		);
		expect(stickyNodes.length).toBe(1);
		const step2Node = relaidCanvas.nodes.find(
			(n) => typeof n.text === 'string' && n.text.includes('Step 2'),
		);
		expect(step2Node?.text).toBe('Step 2');

		// Export edited mindmap canvas back to Markdown.
		await browser.executeObsidianCommand(`${pluginId}:export-markdown-outline`);
		await browser.waitUntil(
			async () => {
				try {
					const exported = await obsidianPage.read('E2E/ProPlan Outline.md');
					return (
						exported.includes('# Pro Plan') &&
						exported.includes('Step 2') &&
						exported.includes('User annotation stays safe')
					);
				} catch {
					return false;
				}
			},
			{ timeout: 6000, timeoutMsg: 'expected ProPlan Outline.md to be exported from canvas' },
		);

		await setPro(false);
	});

	it('opens the settings tab via app.setting.openTabById and renders controls, ProValueCard, and What Pro adds cleanly', async function () {
		await setPro(false);
		const settingsCheck = await browser.executeObsidian(async ({ app }, id) => {
			interface SettingApi {
				open(): void;
				openTabById(tabId: string): void;
				close(): void;
			}
			const setting = (app as unknown as { setting: SettingApi }).setting;
			const errors: string[] = [];
			const originalError = console.error;
			console.error = (...args: unknown[]) => {
				errors.push(args.map(String).join(' '));
				originalError(...args);
			};
			try {
				setting.open();
				setting.openTabById(id);
				await new Promise((r) => setTimeout(r, 350));
				const content = activeDocument.querySelector<HTMLElement>(
					'.modal.mod-settings .vertical-tab-content, .vertical-tab-content',
				);
				const text = content?.textContent ?? '';
				const controls =
					content?.querySelectorAll('input, select, button, .checkbox-container').length ?? 0;
				const proGoLinks = Array.from(content?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])
					.map((a) => a.getAttribute('href') ?? '')
					.filter((href) => href.includes('/pro/go?p=canvas-mindmap-outline'));
				return {
					hasContent: Boolean(content),
					hasLayoutSetting: text.includes('Default layout mode'),
					hasColorSetting: text.includes('Branch color coding'),
					hasOutputFolderSetting: text.includes('Output folder'),
					hasProSection: text.includes('Pro') && text.includes('What Pro adds'),
					hasProValueCard: proGoLinks.length > 0,
					controlsCount: controls,
					errors,
				};
			} finally {
				console.error = originalError;
				setting.close();
			}
		}, pluginId);

		expect(settingsCheck.hasContent).toBe(true);
		expect(settingsCheck.hasLayoutSetting).toBe(true);
		expect(settingsCheck.hasColorSetting).toBe(true);
		expect(settingsCheck.hasOutputFolderSetting).toBe(true);
		expect(settingsCheck.hasProSection).toBe(true);
		expect(settingsCheck.hasProValueCard).toBe(true);
		expect(settingsCheck.controlsCount).toBeGreaterThanOrEqual(5);
		expect(settingsCheck.errors).toEqual([]);
	});
});
