# Whole-wiki HTML export

Choose **Preview → All wiki to HTML** to download `<wiki-name>-html.zip`.
Extract the ZIP and open `index.html`, or any exported note if the wiki has no
index. No server or network connection is required.

The exporter recursively converts `.md` and `.markdown` files to `.html`,
preserves relative directories (including empty directories available through
the folder picker), and copies all other files byte for byte. The same protected
configuration/dependency directories excluded by the wiki scanner are omitted:
`.git`, `.obsidian`, `.github`, `.vscode`, `.venv`, `node_modules`, `_viewer`,
and `.stackedit-data`. A browser's fallback folder input cannot report empty
directories.

Markdown and Obsidian note links are rewritten to relative HTML paths. Links
to headings use stable slug aliases, including duplicate-heading suffixes.
Basename wiki links resolve only when unambiguous. Attachment links stay
relative. External HTTP(S)/email links are retained. Bases file links also point
to the exported notes. Fonts are shared through a local `_wiki-export/fonts.css`
file (a unique folder is chosen if that name exists in the wiki).

Each note uses the application's existing renderer and HTML exporter, with the
current theme and typography. Rendered media are self-contained; the original
attachments are also available in the copied directory structure. The currently
open note includes its unsaved editor content. Export does not save, switch or
modify the source notes or attachments. Editing/navigation operations are
temporarily guarded while the snapshot is built.

ZIP compression uses locally bundled MIT-licensed `fflate` 0.8.2. The operation
stops on unreadable files, invalid UTF-8 Markdown, colliding HTML output paths,
more than 10,000 entries, or more than 512 MiB of input/generated archive data.
No incomplete download is offered after an error.

Validation: `node --test tests/wiki-html-export.test.cjs` and
`python tests/wiki-html-export-ui-smoke.py`. The browser test exercises the menu,
extracts the ZIP, checks binary identity and source preservation, then follows
cross-file Unicode links and heading fragments through `file://` URLs.
