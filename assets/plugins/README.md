# Plugin API v1

Plugins live next to this application's `index.html`, under
`assets/plugins/<id>/`. They are local classic JavaScript scripts. No server,
package manager, directory fetch, network service or build system is required
to run them. The application includes **Plugins → Manage plugins** and two
disabled examples: **Note tools** and **Reading info**.

## Install a plugin

1. Copy its folder into `assets/plugins/` in the application, not into your wiki.
2. From the application directory, run `python tools/build-plugin-catalog.py`.
   Python 3 is needed only to update this index. The helper is included in the
   offline ZIP. Without Python, add the manifest object to the array in
   `assets/plugins/registry.js` by hand.
3. Reload the app and enable it in **Plugins → Manage plugins**.

A browser opened through `file://` cannot enumerate directories or fetch local
JSON reliably. `registry.js` is the explicit index of `plugin.json` files. The
release builder regenerates this index in its staging folder; it does not alter
your source installation. `python tools/build-plugin-catalog.py --check`
validates that a source checkout's catalog is current.

## Minimal plugin

`assets/plugins/hello/plugin.json`:

```json
{
  "id": "hello",
  "name": "Hello",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "plugin.js",
  "permissions": [],
  "description": "A simple local command."
}
```

`assets/plugins/hello/plugin.js`:

```js
/// <reference path="../plugin-api.d.ts" />
LocalWikiPlugins.register('hello', {
  apiVersion: 1,
  activate(api) {
    api.commands.register({
      id: 'greet',
      label: 'Say hello',
      run() { api.ui.notify('Hello from my plugin!', 'success'); }
    });
  }
});
```

The folder name, manifest id and registration id must match. Ids start with a
lowercase letter and contain lowercase letters, digits and hyphens, at most 48
characters. Command and renderer ids are automatically namespaced by plugin id.
Unsupported API versions, missing resources or failed activation show a per-plugin
error; other plugins and the wiki continue to work.

## Manifest fields

`id`, `name`, `version`, and `apiVersion: 1` are required. Optional fields are
`description`, `entry` (default `plugin.js`), `styles` (array of paths inside the
plugin folder), `permissions`, and `settings`. Examples show settings schemas:
each field has `key`, `label`, `type` (`string`, `boolean`, `number`), and a matching
`default`. These fields appear in the manager and remain editable when disabled.
Settings and enabled state are scoped to the exact application installation URL,
not shared with another copy of the app. They are not written to wiki files.

## API overview

| API | Purpose | Required permission |
| --- | --- | --- |
| `app.getContext()` | Current wiki name, path, mode, dirty/writable/busy state, selection presence, theme and view | none |
| `assets.url(path)` | URL under this plugin's own directory | none |
| `notes.getActive()` | Current buffer, including unsaved text | `notes:read` |
| `notes.list()`, `notes.read(path)` | Markdown notes in the opened wiki; active reads use the buffer | `notes:read` |
| `notes.listAttachments()`, `notes.readAttachment(path)` | Known attachment paths and read-only File data | `notes:read` |
| `editor.snapshot()` | Current buffer, revision and exact selection offsets | `editor:write` |
| `editor.replaceSelection(text, snapshot)` | Replace the captured selection as an undoable edit | `editor:write` |
| `editor.replaceText(text, snapshot)` | Replace the buffer as an undoable edit | `editor:write` |
| `commands.register({id,label,when,run})` | Add a command to the Plugins menu | none |
| `preview.register({id,render})` | Mount content in a host-owned preview block | `preview:extend` |
| `preview.refresh()` | Refresh plugin blocks against the last rendered note | `preview:extend` |
| `settings.get(key, fallback)`, `settings.set(key,value)` | Per-plugin JSON storage (up to 64 KiB per key) | none |
| `events.on(name, callback)` | Subscribe to a lifecycle event | none |
| `ui.notify(message, kind)` | Show app feedback | none |
| `lifecycle.onDispose(fn)`, `setTimeout`, `setInterval` | Own cleanup and timers; intervals must be at least 100 ms | none |

Editor writes require the snapshot returned by the API. A changed note, changed
buffer revision, read-only folder, read-only editor, or busy file operation
rejects the edit. Selection offsets refer to the captured selection, so a delayed
command cannot edit a different location just because the caret moved. The API
does not expose raw disk writers. Normal dirty tracking, Undo and guarded
autosave/Save apply to plugin edits. `editor:write` includes access to the active
buffer; it does not grant the host API access to other files.

For asynchronous transformations, take the snapshot **before** waiting and pass
that same snapshot to the write; do not take a new snapshot after processing old
content. Every API edit is its own undoable history entry.

`commands.when(context)` is a synchronous availability predicate; `run(context)`
can be asynchronous. Registration returns an unregister function. Plugin
activation may return a disposer, or register disposers through `onDispose`.
Disable removes commands, listeners, styles, preview blocks and owned timers.
`api.signal` aborts when activation is cancelled or the plugin is disabled;
preview callbacks receive a separate render-specific signal. Use these signals
when waiting on your own asynchronous operations. A failed/late activation is
cleaned up, including a disposer returned after cancellation.

## Preview and export

`preview.register` receives `{root, note, context, signal}`. Append DOM nodes to
`root`; use `root.ownerDocument` to create them. Return a cleanup function when
needed. `note.text` is available only with `notes:read`; otherwise `note` contains
only its path. The host runs renderers after the note's local media have loaded.
It recreates their blocks on render and clears them on navigation or disable.
Async renderers have a five-second deadline and mark their block as pending so
exports wait for them. Failures remove that block and report the plugin error.

The snapshot is the **rendered** note. When Auto re-render is off, editing the
buffer does not make plugin blocks disagree with the still-visible Markdown.
Current-note HTML/PDF include these blocks. Whole-wiki HTML runs them for each
note with `context.format === 'html'`, then disposes them. The live context uses
`'preview'`. Keep renderers deterministic and free of editor writes: whole-wiki
export is read-only and rejects edits. Scripts, form controls and unsafe resource
references are removed by the existing standalone exporter. Use embedded data
URLs for plugin-owned images that must survive self-contained export.

Namespace styles beneath `.wiki-plugin-block[data-wiki-plugin="your-id"]`.
Theme variables such as `--text`, `--muted`, `--panel`, `--panel-alt`, `--line`,
and `--accent` are available. The reading-info example demonstrates this.

## Events

`wiki:opened` carries `{name,mode}`; `note:opened` and `note:saved` carry `{path}`;
`note:changed` carries `{path,revision}`; `theme:changed` carries `{theme}`;
`view:changed` carries `{view}`; `settings:changed` carries `{key,value}` and is
delivered only to the plugin whose setting changed. Payloads and snapshots are
immutable copies. Read note content explicitly through the permitted API.

## Trust model and compatibility

This v1 API is for **trusted local JavaScript**, not sandboxed or untrusted
extensions. A script runs in the same page as the app and could bypass the API
through browser globals. Manifest permissions gate host API methods; they do not
isolate JavaScript, prevent networking or create a security boundary. Plugins
must register at file top level and put all activity inside `activate(api)`.
Both bundled examples start disabled. The host does not load disabled entries.

The public contract is `plugin-api.d.ts` and `apiVersion: 1`. Do not depend on
`LocalWikiDebug`, raw CodeMirror internals, internal DOM ids, or filesystem
handles. New backwards-compatible methods may be added to v1; incompatible
changes require a different API version. A server, npm and internet access are
not runtime dependencies of this plugin system.
