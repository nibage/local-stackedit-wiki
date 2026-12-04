/// <reference path="../plugin-api.d.ts" />
LocalWikiPlugins.register('reading-info',{
  apiVersion:1,
  activate(api){
    api.preview.register({id:'reading-info',render({root,note}){
      const words=(note.text.match(/\S+/gu)||[]).length;
      const speed=Math.max(1,Number(api.settings.get('words-per-minute'))||200);
      const footer=root.ownerDocument.createElement('aside');footer.className='plugin-reading-info';
      footer.textContent=words+' words · '+Math.max(1,Math.ceil(words/speed))+' min read';root.append(footer);
    }});
    api.events.on('settings:changed',()=>api.preview.refresh());
  }
});
