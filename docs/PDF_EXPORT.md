# Offline PDF export

Choose **Preview → PDF**, then **Download PDF** in the new tab. No print dialog,
network service, installation, or source-file change is needed. The original
editor remains available while the PDF is assembled. Closing the preparing tab
cancels the export at the next page boundary.

## Appearance

The selected theme, Font and Text size are captured when export begins. StackEdit
uses the upstream Lato and Roboto Mono WOFF files and its base typography,
spacing, heading rules, table borders and colors. Fonts are bundled as data
URLs registered by a local script, so opaque file:// stylesheet origins cannot
prevent their inclusion in exports. Neither the live app nor standalone HTML requires installed fonts or a
network connection. Light and Dark retain their current preview palettes.
The Font selector offers Theme default, Lato, System, Serif and Roboto Mono.
Existing per-attachment text sizes and diagram geometry are captured too.
For Canvas and draw.io, PDF freezes the current visible preview viewport,
selected diagram page, zoom, pan, font family, font size, card layout, frame
and background. The viewport is scaled as a single unit only if necessary to
fit the printable area; the board is not refitted or reflowed. Content outside
the chosen viewport stays clipped. Editor-only export, where no visible camera
can be measured, uses the static fitted graph fallback. HTML export retains its
independent diagram size and font controls.

Note pages use A4 with 12 mm margins. Text reflows to the page width at its
selected CSS pixel size (18 px becomes 13.5 PDF points). Text baselines and ordinary table rows are kept intact. Each embedded medium
(images, Canvas, draw.io and other diagrams) stays intact with its caption and
any immediately preceding heading. It moves to the next page only if it does
not fit the remaining space; adjacent figures can share a page. Headings stay with the start of
the following block. Tables wrap and repeat their own header on continuation
pages. Display math follows the Center setting; tables and rich graphics use the export layout. Large diagrams are
reduced to fit the available width/height. Their full bounds are reserved before
PDF insertion points are measured, preventing a PDF from interrupting a medium.
Long prose and Bases tables flow across
pages. A single table row taller than a page may continue across pages.

Live and exported mathematics use KaTeX, the same typesetter used by upstream
StackEdit's [math extension](https://github.com/benweet/stackedit/blob/master/src/extensions/katexExtension.js).
Original TeX is rendered into static HTML/accessible MathML with 20 embedded
WOFF2 font faces. The HTML works without scripts, installed math fonts or a
network connection. PDF paints this same typesetting, including integral sizes,
fractions, limits and inline baselines. KaTeX provides selectable visual HTML and accessible MathML in the live preview; the MathJax-specific context menu is no longer present. KaTeX is bundled under MIT with version and
SHA-512 provenance in `vendor/katex/SOURCE.json`.

Ordinary exported tables discard captured viewport heights and vertical scroll
positions and expand to their complete content. Attachment path captions remain
visible in the live editor, including standalone images, and are omitted from
HTML/PDF exports. YAML frontmatter uses the same code font, size and line height
as fenced code in the StackEdit theme. YAML is expanded by default in both
standalone HTML and PDF exports. Quotes and callouts reflow to the exported
column, and display equations reserve vertical space above and below their
typeset contents. Generated PDF page images are clipped to their assigned
content intervals, so adjacent page text does not bleed into the margins.

## Original PDF attachments

Each local PDF appears at the attachment's position in the note. Its actual
pages are copied directly into the output: media/crop boxes, orientation,
rotation, blank pages, original text and vector graphics are retained. They are
not rendered as images or placed inside an additional A4 page. Prose resumes
on the following note page. Attached PDFs may therefore produce mixed page
sizes in one document.

TOC/chapter links in the note become explicit PDF destinations after pagination
and attachment insertion. External HTTP(S) and email links use PDF URI actions.
Direct and named destinations inside copied PDF pages are remapped to their
new page references. Links to other wiki notes are outside the exported
document and are not converted into chapter destinations. Attached PDF outlines
and document-level forms are not imported.

## Rendering and limits

The local compositor paints note pages through Chromium's SVG/foreignObject
renderer at **288 dpi**, then assembles them with bundled MIT-licensed
`pdf-lib` 1.17.1. This keeps browser typography, KaTeX math, SVG, Canvas cards and
theme colors consistent without relying on a remote PDF renderer. It does not
reproduce StackEdit's server-side wkhtmltopdf engine byte for byte.

The visual page is accompanied by an invisible Unicode text layer with browser
measured line positions and widths. Note text can be selected, copied and
searched without changing its appearance. The bundled Lato font is subset with
MIT-licensed `@pdf-lib/fontkit` 1.1.1; `/ActualText` retains the original strings.
Text hidden outside diagram viewports is excluded. Repeated table headers get
their own text layer. Clickable links are separate PDF annotations with explicit
numeric chapter destinations; slug and displayed-heading links resolve like the
live preview. Original inserted PDFs retain their own text and vectors.

The exporter limits the result to 400 pages and 192 MiB of generated page
images. Source attachments retain the existing 32 MiB per-resource and 64 MiB
aggregate input budgets. Encrypted or unreadable PDF attachments stop export
with an error instead of silently omitting pages. Runtime resources are local;
HTML export continues to use PDF.js page images for standalone compatibility.

## Verification

- `node --test tests/*.test.cjs`
- `python tests/pdf-writer-ui-smoke.py`
- `python tests/pdf-firefox-ui-smoke.py`
- `python tests/media-preview-state-ui-smoke.py`
- `python tests/preview-export-ui-smoke.py`
- `python tests/pdf-export-ui-smoke.py`
- `python tests/preview-export-visuals-ui-smoke.py`

The writer test parses actual PDF bytes, checks original mixed page sizes,
rotation and blank pages, verifies internal destinations (including copied
attachment links), tests three themes/font sizes, verifies native MathML
geometry, and renders output pages with PDF.js to reject blank note pages.
It also checks extracted Unicode text and colored link pixels inside annotation
rectangles. The Firefox test opens the PDF in Firefox's built-in viewer, selects
Czech text, checks the link/text overlay positions and clicks a chapter link.

Attachment readers provide independent font-family and size choices. In live
HTML export, **Graph size**, **Font size** and **Font** have separate roles: a
font-size change changes text without enlarging/refitting the whole Canvas.

Read-only Canvas font choices keep saved node positions and dimensions fixed.
Larger text may scroll inside a card; the viewer never grows/refits the entire
graph to cancel a font-size change. These settings only change browser
presentation/local preferences, never Markdown, Canvas JSON or draw.io XML.
