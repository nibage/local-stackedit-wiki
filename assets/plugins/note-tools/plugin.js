/// <reference path="../plugin-api.d.ts" />
LocalWikiPlugins.register('note-tools',{
  apiVersion:1,
  activate(api){
    api.commands.register({id:'insert-timestamp',label:'Insert timestamp',when:context=>context.writable,
      run(){
        const snapshot=api.editor.snapshot(),date=new Date();
        const stamp=date.toLocaleString(undefined,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',
          ...(api.settings.get('seconds')?{second:'2-digit'}:{})});
        api.editor.replaceSelection(api.settings.get('prefix')+stamp,snapshot);
      }});
    api.commands.register({id:'uppercase-selection',label:'Uppercase selection',when:context=>context.writable&&context.hasSelection,
      run(){const snapshot=api.editor.snapshot();api.editor.replaceSelection(snapshot.selection.text.toLocaleUpperCase(),snapshot);}});
  }
});
