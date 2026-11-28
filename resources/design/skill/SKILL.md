---
name: design
description: Make prototypes of interfaces and slide decks on Diffra Desktop's Design canvas with design_write, design_edit, design_read and design_screenshot. Use when the user asks for a UI design, a mockup, a prototype, a landing page, slides, a pitch deck or a one-pager they want to see and iterate on.
---

# Design on the canvas

Designs live on the Design tab's canvas, not in files. Each design is one page of HTML with inline `<style>` and `<script>`:

- A **prototype** (`kind: "prototype"`) is drawn at desktop 1440, tablet 834 and phone 390 pixels wide, or at the `viewports` you name. Make it responsive. One design is one screen or one flow; make several designs for several screens.
- A **deck** (`kind: "deck"`) is a page with one `<section data-slide>` per slide, each drawn at 1920×1080. Keep the content of a slide inside its section, sized for 1920×1080.

## Working with the tools

1. Before the first design, read the bundled resources: `design_read` with `resource: ""` lists them. When the user has no style of their own, use `systems/default/DESIGN.md` (its tokens are in `systems/default/tokens.css`; inline them in a `<style>`). For a deck, `decks/simple-deck/` has a template, an example and layout and checklist references; its slides are `<section class="slide">`, so add `data-slide` to each section, and leave out its own navigation script: the canvas and Present show one slide at a time.
2. When the project has its own styles, link them instead of copying them: `files/<path>` loads a file of the session's folder (`<link rel="stylesheet" href="files/src/styles.css">`). Nothing loads from the network: no CDNs, web fonts or remote images. Use system fonts, inline SVG, or images from the project.
3. Write the design with `design_write`. Then change it with `design_edit`, which replaces text that occurs exactly once. Use `design_read` when you do not know the HTML exactly.
4. Check it with `design_screenshot` at the phone viewport and the desktop one, or a few slides, and fix what looks wrong before you say you are done.
5. The user comments on elements of the canvas. A comment names the design, the artboard, the element's CSS selector and its HTML, and may carry images. Change what they ask for with `design_edit`.

The CSS variables `--bg`, `--surface`, `--surface2`, `--text`, `--muted`, `--faint`, `--border`, `--accent`, `--accent-bg`, `--ok`, `--warn`, `--err`, `--info`, `--font` and `--mono` follow the canvas's light and dark switch, and `<html data-theme>` says which one is on. Use them, or your own tokens for both themes, so the design works in both.

## Taste

- Start from the content: real headings, real copy in the user's language, believable data. No lorem ipsum.
- One typographic scale, one spacing scale (multiples of 4 or 8), two or three colors plus neutrals. Contrast of at least 4.5:1 for text.
- Generous whitespace, aligned edges, a clear hierarchy: one main action per screen.
- Slides: one idea per slide, large type (at least 32px for body text), little text, strong visuals.
- Interactions are welcome (tabs, menus, hover states) with small inline scripts. Links do not navigate.
- To export, the user uses the toolbar (PDF, PNG, HTML) or Save to project. For PowerPoint, write a script that builds a .pptx when they ask.
