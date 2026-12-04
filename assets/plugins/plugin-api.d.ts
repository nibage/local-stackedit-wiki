/** Local StackEdit Wiki Plugin API v1. Trusted, local classic-script plugins. */
declare namespace LocalWikiPluginAPI {
  type Permission = 'notes:read' | 'editor:write' | 'preview:extend';
  type Event = 'wiki:opened' | 'note:opened' | 'note:changed' | 'note:saved' | 'theme:changed' | 'view:changed' | 'settings:changed';
  type Dispose = () => void;
  interface Context {
    readonly wikiName: string; readonly mode: 'none' | 'readonly' | 'readwrite';
    readonly path: string | null; readonly dirty: boolean; readonly writable: boolean;
    readonly busy: boolean; readonly hasSelection: boolean;
    readonly theme: 'light' | 'dark' | 'stackedit'; readonly view: 'edit' | 'split' | 'preview';
  }
  interface Note { readonly path: string; readonly text: string; readonly revision: number | null; readonly dirty: boolean; }
  interface Snapshot extends Note {
    readonly revision: number;
    readonly selection: { readonly from: number; readonly to: number; readonly text: string; };
  }
  interface API {
    readonly apiVersion: 1; readonly id: string; readonly signal: AbortSignal;
    app: { getContext(): Readonly<Context>; };
    assets: { url(relativePath: string): string; };
    notes: {
      getActive(): Readonly<Note> | null;
      list(): readonly string[];
      read(path: string): Promise<Readonly<Note>>;
      listAttachments(): readonly string[];
      readAttachment(path: string): Promise<File>;
    };
    editor: {
      snapshot(): Readonly<Snapshot> | null;
      replaceSelection(text: string, expected: Readonly<Snapshot>): void;
      replaceText(text: string, expected: Readonly<Snapshot>): void;
    };
    commands: { register(command: {
      id: string; label: string; when?(context: Readonly<Context>): boolean;
      run(context: Readonly<Context>): unknown | Promise<unknown>;
    }): Dispose; };
    preview: {
      register(renderer: { id: string; render(options: {
        root: HTMLElement; note: Readonly<Note> | Readonly<{path: string}>;
        context: Readonly<Context & {format: 'preview' | 'html'}>; signal: AbortSignal;
      }): void | Dispose | Promise<void | Dispose>; }): Dispose;
      refresh(): void;
    };
    settings: { get<T = unknown>(key: string, fallback?: T): T | null; set(key: string, value: unknown): void; };
    events: { on(event: Event, callback: (payload: Readonly<Record<string, unknown>>) => unknown | Promise<unknown>): Dispose; };
    ui: { notify(message: string, kind?: 'info' | 'success' | 'error'): void; };
    lifecycle: { onDispose(dispose: Dispose): Dispose; setTimeout(callback: () => unknown, milliseconds: number): number; setInterval(callback: () => unknown, milliseconds: number): number; };
  }
  interface Definition { apiVersion: 1; activate(api: Readonly<API>): void | Dispose | Promise<void | Dispose>; }
}
declare const LocalWikiPlugins: {
  readonly apiVersion: 1;
  register(id: string, definition: LocalWikiPluginAPI.Definition): void;
};
