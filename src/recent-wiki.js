/* An optional directory-handle bookmark, stored ONLY in this browser's IndexedDB.
 * Never stores wiki contents, filenames, or any remote data.
 * File System Access permissions remain under browser/user control.
 */
(function (global) {
  'use strict';
  // Separate IndexedDB for each location of index.html, even with shared file:// origin.
  // Deliberately do not migrate legacy global bookmark data from another installation.
  const DB_NAME = global.LocalWikiScope.databaseName('local-stackedit-wiki-local-folders');
  const STORE_NAME = 'bookmarks';
  // One browser tab may browse an entirely different wiki than another,
  // even if both use the same index.html. Give each tab its own bookmark key.
  // sessionStorage survives refresh / tab restoration, but is not shared
  // between independently opened tabs. The DB holds handles, not note text.
  let freshTab=false;
  function tabBookmarkKey(){
    const key=global.LocalWikiScope.storageKey('tab-bookmark-identity');
    try {
      if(!global.sessionStorage)return 'last-directory'; // Old test/browser fallback
      let id=global.sessionStorage.getItem(key);
      if(!id){
        freshTab=true;
        id=typeof global.crypto?.randomUUID==='function'?
          global.crypto.randomUUID():
          String(Date.now())+'-'+String(Math.random()).slice(2);
        global.sessionStorage.setItem(key,id);
      }
      return 'last-directory@'+id;
    }catch(_){return 'last-directory';}
  }
  const ENTRY = tabBookmarkKey();
  const LAST_KEY=global.LocalWikiScope.storageKey('last-wiki-bookmark');
  let restoredEntry=ENTRY;
  function localGet(key){try{return global.localStorage?.getItem(key)||null;}catch(_){return null;}}
  function localSet(key,value){try{global.localStorage?.setItem(key,value);}catch(_){}}
  function workspaceKey(entry){return global.LocalWikiScope.storageKey('workspace@'+entry);}
  function readWorkspace(){
    try{return JSON.parse(localGet(workspaceKey(restoredEntry))||'null');}
    catch(_){return null;}
  }
  function saveWorkspace(state){localSet(workspaceKey(ENTRY),JSON.stringify(state));}


  function openDb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) { reject(new Error('IndexedDB is unavailable.')); return; }
      let req;
      try { req = global.indexedDB.open(DB_NAME, 1); }
      catch (err) { reject(err); return; }
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) req.result.createObjectStore(STORE_NAME);
      };
      req.onerror = () => reject(req.error || new Error('Cannot open IndexedDB.'));
      req.onsuccess = () => resolve(req.result);
      req.onblocked = () => reject(new Error('Storage is blocked by another open tab.'));
    });
  }
  async function transaction(mode, operation) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      let settled = false;
      let tx;
      try {
        tx = db.transaction(STORE_NAME, mode);
        const request = operation(tx.objectStore(STORE_NAME));
        let value;
        request.onsuccess = () => { value = request.result; };
        request.onerror = () => {
          if (!settled) { settled = true; reject(request.error || new Error('Saved folder operation failed.')); }
        };
        tx.oncomplete = () => { if (!settled) { settled = true; resolve(value); } db.close(); };
        tx.onabort = tx.onerror = () => {
          if (!settled) { settled = true; reject(tx.error || new Error('Could not update the saved folder selection.')); }
          db.close();
        };
      } catch (err) { db.close(); reject(err); }
    });
  }
  function isDirectory(handle) {
    return !!handle && handle.kind === 'directory' && typeof handle.values === 'function';
  }
  const RECENT_KEY='recent-folders';
  const MAX_RECENT=8;
  async function recentFolders() {
    const stored=await transaction('readonly',store=>store.get(RECENT_KEY));
    if(!Array.isArray(stored))return [];
    return stored.filter(item=>item && isDirectory(item.handle) &&
      typeof item.name==='string').slice(0,MAX_RECENT);
  }
  async function remember(handle) {
    if (!isDirectory(handle)) throw new Error('Only a selected directory can be remembered.');
    // Keep each tab's automatic reopening independent, while sharing an
    // explicit, local list for the dropdown. No note data leaves the browser.
    await transaction('readwrite',store=>store.put(handle,ENTRY));
    localSet(LAST_KEY,ENTRY);
    restoredEntry=ENTRY;
    // The primary bookmark remains usable even if an old history handle
    // cannot be serialized by Chromium.
    let saved;
    try{saved=await recentFolders();}catch(error){return {historyError:error};}
    const distinct=[];
    for(const item of saved) {
      let same=false;
      try {same=typeof handle.isSameEntry==='function'?
        await handle.isSameEntry(item.handle):handle.name===item.name;}
      catch(_) {same=handle.name===item.name;}
      if(!same)distinct.push(item);
    }
    const entries=[{name:String(handle.name||'Wiki').slice(0,150),handle},
      ...distinct].slice(0,MAX_RECENT);
    try{await transaction('readwrite',store=>store.put(entries,RECENT_KEY));}
    catch(error){return {historyError:error};}
    return {};
  }
  async function restoreHandle() {
    restoredEntry=ENTRY;
    let h = await transaction('readonly', store => store.get(ENTRY));
    // A genuinely new tab inherits the last successfully opened wiki.
    // Already established tabs keep their independent bookmarks.
    if(!h && freshTab && global.localStorage){
      const last=localGet(LAST_KEY);
      if(last && last!==ENTRY && /^last-directory(?:@.+)?$/.test(last)){
        h=await transaction('readonly',store=>store.get(last));
        if(isDirectory(h))restoredEntry=last;
      }
      if(!h){
        const list=await recentFolders();
        if(list.length)h=list[0].handle;
      }
    }
    if(!h && ENTRY!=='last-directory'){
      h=await transaction('readonly',store=>store.get('last-directory'));
      if(h)restoredEntry='last-directory';
    }
    if (!h) return null;
    if (!isDirectory(h)) throw new Error('Saved folder is invalid. Choose it again.');
    return h;
  }
  async function forget() {
    await transaction('readwrite',store=>store.delete(ENTRY));
    freshTab=false;
    try{
      global.localStorage?.removeItem(workspaceKey(ENTRY));
      if(localGet(LAST_KEY)===ENTRY)global.localStorage?.removeItem(LAST_KEY);
    }catch(_){}
  }
  async function ensurePermission(handle, prompt = false, readOnly = false) {
    if (!isDirectory(handle)) return false;
    if (typeof handle.queryPermission !== 'function') return false;
    const options = { mode: readOnly ? 'read' : 'readwrite' };
    if (await handle.queryPermission(options) === 'granted') return true;
    if (prompt && typeof handle.requestPermission === 'function') {
      return await handle.requestPermission(options) === 'granted';
    }
    return false;
  }
  global.LocalWikiRecent = { remember, restoreHandle, recentFolders, forget, ensurePermission, readWorkspace, saveWorkspace };
})(typeof window !== 'undefined' ? window : globalThis);
