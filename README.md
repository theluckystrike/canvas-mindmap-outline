# Canvas Mindmap Outline

Convert any Markdown heading and nested bullet hierarchy into a clean, collision-free JSON Canvas mindmap in one click.

When you plan projects or study topics in structured Markdown notes, dragging cards onto a `.canvas` board by hand takes time. Canvas Mindmap Outline reads your headings and nested bullet lists, sizes every card to fit its text, applies branch-depth color coding, and writes a valid JSON Canvas 1.0 file with zero overlapping boxes.

<img src="https://raw.githubusercontent.com/theluckystrike/canvas-mindmap-outline/HEAD/docs/canvas-mindmap-outline.gif" alt="Converting a Markdown outline note into a horizontal tree mindmap and a radial mindmap canvas" width="720">

## Features

### One-click horizontal tree mindmap

<img src="https://raw.githubusercontent.com/theluckystrike/canvas-mindmap-outline/HEAD/docs/horizontal-mindmap.png" alt="A horizontal tree JSON Canvas mindmap generated from Product Roadmap.md with branch color coding" width="720">

Turn any active Markdown note into a left-to-right `.canvas` tree without manual arrangement.

- Parses ATX headings (`#` through `######`) and nested bullet or numbered lists while skipping YAML frontmatter and fenced code blocks.
- Measures wrapped line length to size each card automatically so long headings and bullets stay readable.
- Assigns deterministic `cmo-` card IDs and JSON Canvas preset colors (`1` through `6`) by top-level branch or tree depth.
- Guarantees zero overlapping bounding boxes and connects every parent and child card cleanly.

### Interactive preview and generate modal

<img src="https://raw.githubusercontent.com/theluckystrike/canvas-mindmap-outline/HEAD/docs/preview-modal.png" alt="The Preview and Generate modal displaying card counts, branch colors, layout choices, and the parsed outline tree" width="720">

Inspect the parsed tree before writing a file. Select the ribbon icon or run "Preview and generate mindmap from current note" to check card counts, edge counts, tree depth, color coding, and the output `.canvas` path. Toggle nested bullets on or off and confirm to create and open the mindmap immediately.

### Radial and top-down layouts, non-destructive updates, batch atlas, and export (Pro)

<img src="https://raw.githubusercontent.com/theluckystrike/canvas-mindmap-outline/HEAD/docs/radial-mindmap.png" alt="A radial mindmap canvas generated from Product Roadmap.md with collision-free concentric rings" width="720">

Pro adds four tools for larger visual workflows.

- Radial and top-down layouts arrange the same Markdown outline into concentric rings or a top-down tree with zero card overlaps.
- Non-destructive updates and live re-layout use `vault.process` to refresh managed cards from edited notes while keeping user-added annotation cards, manual edges, and custom card positions intact.
- Batch folder mindmap atlas converts every Markdown note in a folder into a mindmap and builds a master `<Folder> Atlas.canvas` linking all generated boards in a clean grid.
- Markdown outline export converts any edited mindmap `.canvas` back into a structured Markdown note with headings, nested bullets, cycle safety, and a `## Notes` section for disconnected cards.

### Settings and interactive Pro demos

<img src="https://raw.githubusercontent.com/theluckystrike/canvas-mindmap-outline/HEAD/docs/settings-pro.png" alt="The Canvas Mindmap Outline settings tab showing layout options, color coding, and the What Pro adds button" width="720">

Open Settings to choose your default layout, branch color mode, maximum depth, and output folder, or select "What Pro adds" to run sample demos inside the window without touching your vault.

## Install

Use Obsidian 1.13.4 or later on desktop or mobile. In Settings, open Community plugins, select Browse, search for "Canvas Mindmap Outline", and select Install and Enable. For a manual install, copy `main.js`, `manifest.json`, and `styles.css` from the latest release into `<vault>/.obsidian/plugins/canvas-mindmap-outline/`, reload Obsidian, and enable Canvas Mindmap Outline.

## Usage

1. Open any Markdown note that uses headings and nested bullets.
2. Select the branch ribbon icon or run "Preview and generate mindmap from current note" from the command palette.
3. Review the tree preview and select "Generate mindmap" to create and open the `.canvas` file, or run "Generate mindmap from current note" for instant one-click generation.

Seven palette commands are available with no default hotkeys: Generate mindmap from current note, Preview and generate mindmap from current note, Update mindmap from current note (preserve annotations), Re-layout current mindmap, Generate mindmap atlas for folder, Export mindmap canvas to Markdown outline, and See what Pro adds.

## Settings

| Setting | Description | Default |
|---|---|---|
| Default layout mode | Horizontal tree (free), top-down tree (Pro), or radial mindmap (Pro). | Horizontal tree |
| Branch color coding | Colors cards by top-level branch, by tree depth, or leaves cards uncolored. | Top-level branch |
| Include nested bullets | Turns bullet and numbered lists under headings into child cards. | On |
| Maximum outline depth | Limits how many levels below the root card are generated. | Unlimited |
| Output folder | Destination folder for generated `.canvas` files. Empty puts files beside the source note. | Empty |
| Open preview modal from ribbon | Shows the preview modal when clicking the ribbon icon. Turn off for instant generation. | On |
| Preserve custom positions on update | Keeps manually moved cards in place during Pro non-destructive updates. | On |

## FAQ

### Does generating a mindmap modify my Markdown note?

No. Generating or updating a mindmap only reads the Markdown note and writes a `.canvas` file.

### What happens to cards I add manually on a mindmap canvas?

The Pro update and re-layout commands track generated cards by their deterministic `cmo-` IDs. Any card or edge you add manually on the board stays untouched, and re-layout moves colliding annotations cleanly below the tree.

### Does it work on mobile?

Yes. Canvas Mindmap Outline uses cross-platform Obsidian vault and workspace APIs with no Node or Electron modules, so it runs on phones, tablets, and desktop.

## Payment, account and network

The core features are free. Pro features need a GitHub Sponsors sponsorship of theluckystrike: $5 a month or more, or $15 once. A total payment of $15 meets the payment requirement for Pro without further payment. Sign-in and the checks below still apply. Your notes stay readable and editable with or without Pro.

[One payment turns on Pro in every NoteMods plugin](https://notemods.com/pro/).

GitHub handles the payment. Sponsor at https://notemods.com/pro/go?p=canvas-mindmap-outline&s=readme. You need no account for the free features. Pro needs the GitHub account that sponsors.

Until you select "Sign in with GitHub" in the settings, Canvas Mindmap Outline makes no network requests. Sign in uses the GitHub device flow. Canvas Mindmap Outline sends its public client ID and the scope `read:user` to `https://github.com/login/device/code` and shows you a code. While you enter the code at https://github.com/login/device, it asks `https://github.com/login/oauth/access_token` every few seconds to check the sign-in status. The scope permits profile reads only. GitHub needs this access to show the sponsorship tier. It grants no repository scope and no write access.

After sign in, Canvas Mindmap Outline sends one query to `https://api.github.com/graphql`. It checks if the signed-in account sponsors theluckystrike. It asks for the tier and the total payment to theluckystrike. The plugin reuses a successful check for 7 days. Failed checks can retry after 6 hours. Select Refresh to request an earlier check. It sends no note content, file names or other vault data, and it has no telemetry.

After a successful check, Pro can work offline for up to 14 days. Sign out or a negative sponsorship answer turns Pro off. The plugin stores the GitHub token through the secret storage API of Obsidian. It does not put the token in its saved settings or its local sponsorship data. The local storage of this device keeps your GitHub login, the tier and the time of the last check. Sign out clears the token. You can also revoke the access in your GitHub settings, under Applications.

## Support

Visit the [GitHub repository](https://github.com/theluckystrike/canvas-mindmap-outline) for source code, release downloads, and bug reports. Released under the MIT license.
