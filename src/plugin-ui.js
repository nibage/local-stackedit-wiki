/* Small, keyboard-accessible manager and command menu for the local plugin API. */
(function(global){
  'use strict';
  function mount({host,button,menu,dialog,list,notice}){
    // Keep the menu outside the horizontally scrollable application header.
    document.body.append(menu);menu.style.position='fixed';
    let focusKey=null;
    const labels={'notes:read':'Read wiki notes and attachments','editor:write':'Edit the active note','preview:extend':'Add preview content'};
    function node(tag,text,className){const el=document.createElement(tag);if(text)el.textContent=text;if(className)el.className=className;return el;}
    function closeMenu(){menu.hidden=true;button.setAttribute('aria-expanded','false');}
    function openManager(){closeMenu();renderManager();dialog.showModal();}
    function action(label,callback){const el=node('button',label);el.type='button';el.addEventListener('click',callback);return el;}
    function renderMenu(){
      const focused=document.activeElement?.dataset.pluginCommand;
      menu.replaceChildren();
      for(const command of host.getCommands()){
        const item=action(command.label,()=>{
          closeMenu();void host.runCommand(command.id).catch(error=>notice(error.message,'error'));
        });item.role='menuitem';item.disabled=!command.enabled;item.title=command.plugin;
        item.dataset.pluginCommand=command.id;menu.append(item);
      }
      if(!host.getCommands().length)menu.append(node('span','No enabled plugin commands.','plugins-menu-empty'));
      const manage=action('Manage plugins…',openManager);manage.role='menuitem';menu.append(manage);
      if(focused&&!menu.hidden)Array.from(menu.querySelectorAll('button')).find(el=>el.dataset.pluginCommand===focused)?.focus();
    }
    function renderManager(){
      if(dialog.contains(document.activeElement))focusKey=document.activeElement?.dataset.pluginField;
      list.replaceChildren();
      const plugins=host.list();
      if(!plugins.length)list.append(node('p','No plugins installed. Add a plugin folder and rebuild assets/plugins/registry.js.'));
      for(const plugin of plugins){
        const card=node('section',null,'plugin-card');card.dataset.pluginId=plugin.id;
        const heading=node('div',null,'plugin-card-heading');
        const label=node('label',null,'plugin-enable');const toggle=document.createElement('input');
        toggle.type='checkbox';toggle.checked=plugin.enabled;toggle.disabled=plugin.invalid;
        toggle.dataset.pluginField=plugin.id+':enabled';toggle.setAttribute('aria-label','Enable '+plugin.name);
        toggle.addEventListener('change',()=>void host.setEnabled(plugin.id,toggle.checked).catch(error=>{notice(error.message,'error');renderManager();}));
        label.append(toggle,node('strong',plugin.name));heading.append(label,node('span',plugin.version,'plugin-version'));
        card.append(heading,node('p',plugin.description),node('p',plugin.status==='loading'?'Loading…':plugin.status==='enabled'?'Enabled':plugin.status==='error'?'Could not start':'Disabled','plugin-status'));
        if(plugin.permissions.length)card.append(node('p',plugin.permissions.map(p=>labels[p]).join(' · '),'plugin-permissions'));
        if(plugin.error){const error=node('p',plugin.error,'plugin-error');error.role='status';card.append(error);}
        if(plugin.settings.length){
          const settings=node('div',null,'plugin-settings');
          for(const setting of plugin.settings){
            const field=node('label');field.append(node('span',setting.label));
            const input=document.createElement('input');input.type=setting.type==='boolean'?'checkbox':setting.type==='number'?'number':'text';
            input.dataset.pluginField=plugin.id+':'+setting.key;
            if(setting.type==='boolean')input.checked=setting.value;else input.value=String(setting.value);
            input.addEventListener('change',()=>{
              const value=setting.type==='boolean'?input.checked:setting.type==='number'?Number(input.value):input.value;
              try{host.setSetting(plugin.id,setting.key,value);}catch(error){notice(error.message,'error');renderManager();}
            });field.append(input);settings.append(field);
          }card.append(settings);
        }
        list.append(card);
      }
      if(focusKey)Array.from(list.querySelectorAll('input')).find(el=>el.dataset.pluginField===focusKey)?.focus();
    }
    function refresh(){renderMenu();if(dialog.open)renderManager();}
    button.addEventListener('click',()=>{
      const opening=menu.hidden;refresh();menu.hidden=!opening;button.setAttribute('aria-expanded',String(opening));
      if(opening){const rect=button.getBoundingClientRect();menu.style.right='auto';menu.style.left=Math.max(8,Math.min(rect.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=(rect.bottom+5)+'px';menu.querySelector('button:not(:disabled)')?.focus();}
    });
    function outside(event){if(!menu.contains(event.target)&&!button.contains(event.target))closeMenu();}
    document.addEventListener('pointerdown',outside);
    global.addEventListener('resize',closeMenu);
    menu.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();closeMenu();button.focus();}
      if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
        event.preventDefault();const items=[...menu.querySelectorAll('button:not(:disabled)')],i=items.indexOf(document.activeElement);
        const next=event.key==='Home'?0:event.key==='End'?items.length-1:(i+(event.key==='ArrowDown'?1:items.length-1))%items.length;
        items[next]?.focus();
      }
      if(event.key==='Tab')closeMenu();
    });
    dialog.querySelector('[data-plugins-close]').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>button.focus());
    const unsubscribe=host.subscribe(refresh);refresh();
    return {open:openManager,refresh,dispose(){unsubscribe();document.removeEventListener('pointerdown',outside);global.removeEventListener('resize',closeMenu);closeMenu();menu.remove();if(dialog.open)dialog.close();}};
  }
  global.LocalWikiPluginUI={mount};
})(window);
