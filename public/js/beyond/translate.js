import {h,openModal,richText} from '../ui.js';import {api} from '../api.js';import {t} from './i18n.js';import {loadBeyondStyles} from './styles.js';
const root='/beyond/translate';
const button=(label,fn,attrs={})=>h('button',{class:'beyond-button',type:'button',onclick:fn,...attrs},t(label));
export function createTranslationClient({me,onNotice=()=>{},onRefresh=()=>{},configured=false}={}){
 let disposed=false,capabilities=null,currentChat=null,composerInput=null,toolbar=null,generation=0,active=0;
 const modals=new Set(),requests=new Set(),preferences=new Map(),queue=[];let records=new WeakMap();
 const observer=globalThis.IntersectionObserver?new IntersectionObserver(entries=>{for(const entry of entries){if(!entry.target.isConnected){observer.unobserve(entry.target);continue;}if(entry.isIntersecting){observer.unobserve(entry.target);const record=records.get(entry.target);if(record)queue.push(record);}}pump();}):null;
 function modal(options){let dialog;dialog=openModal({...options,translate:t,onClose:()=>{modals.delete(dialog);options.onClose?.();}});modals.add(dialog);return dialog;}
 async function caps(){if(capabilities?.available)return capabilities;capabilities=await api.get(root+'/capabilities');return capabilities;}
 function fail(){if(!disposed)onNotice(t('Провайдер недоступен'));}
 async function consent(){try{const c=await caps();if(!c.available){fail();return false;}let settings=await api.get(root+'/settings');if(c.external&&!settings.consent){if(!confirm(t('Текст будет отправлен внешнему провайдеру {name}. Разрешить?',{name:c.name})))return false;settings=await api.post(root+'/consent',{allow:true});}return settings.consent||!c.external;}catch{fail();return false;}}
 const languageSelect=(c,selected)=>h('select',{'aria-label':t('Целевой язык')},c.languages.map(l=>h('option',{value:l.code,selected:l.code===selected},l.name)));
 async function request(url,body){const controller=new AbortController();requests.add(controller);try{return await api.post(url,body,{signal:controller.signal});}finally{requests.delete(controller);}}
 async function openSettings(chatId=null){
  loadBeyondStyles();const body=h('div',{class:'limo-feature-page'},h('p',{},t('Загрузка…')));const dialog=modal({title:t('Настройки перевода'),body,className:'beyond-screen'});
  try{const c=await caps();if(disposed||!body.isConnected)return dialog;if(!c.available){body.replaceChildren(h('p',{},t('Нет подключённого провайдера перевода')));return dialog;}
   let settings=await api.get(root+'/settings'),chat=chatId?await api.get(root+'/chats/'+chatId):null;
   const target=languageSelect(c,chat?.target||settings.target),checks={};const rows=[];
   if(chat){checks.auto=h('input',{type:'checkbox',checked:chat.auto});rows.push(h('label',{class:'beyond-field'},checks.auto,t('Автоматически переводить входящие')));}
   else for(const [key,label] of [['autoDirect','Личные чаты'],['autoGroups','Группы'],['autoChannels','Каналы']]){checks[key]=h('input',{type:'checkbox',checked:settings[key]});rows.push(h('label',{class:'beyond-field'},checks[key],t(label)));}
   const exclusions=c.languages.map(lang=>({code:lang.code,node:h('input',{type:'checkbox',checked:settings.excluded.includes(lang.code)}),name:lang.name}));
   body.replaceChildren(h('p',{},c.name+' · '+t('Перевод не изменяет исходное сообщение.')),h('label',{class:'beyond-field'},t('Целевой язык'),target),...rows,h('h3',{},t('Исключённые языки')),h('div',{class:'beyond-permissions'},exclusions.map(l=>h('label',{},l.node,l.name))),button('Сохранить',async()=>{
    try{if(Object.values(checks).some(check=>check.checked)&&!await consent())return;
      settings=await api.get(root+'/settings');const excluded=exclusions.filter(l=>l.node.checked).map(l=>l.code);
      settings=await api.put(root+'/settings',{...settings,excluded,target:chat?settings.target:target.value,autoDirect:chat?settings.autoDirect:checks.autoDirect.checked,autoGroups:chat?settings.autoGroups:checks.autoGroups.checked,autoChannels:chat?settings.autoChannels:checks.autoChannels.checked});
      if(chat)chat=await api.put(root+'/chats/'+chatId,{revision:chat.revision,auto:checks.auto.checked,target:target.value});
      preferences.clear();dialog.close();onRefresh();
    }catch{fail();}}),button('Отозвать согласие',async()=>{try{await api.post(root+'/consent',{allow:false});preferences.clear();dialog.close();onRefresh();}catch{fail();}}));
  }catch{body.replaceChildren(h('p',{},t('Провайдер недоступен')));fail();}return dialog;
 }
 async function translateMessage(message){
  loadBeyondStyles();const body=h('div',{class:'limo-feature-page'},h('p',{},t('Загрузка…'))),dialog=modal({title:t('Перевод сообщения'),body,className:'beyond-screen'});
  try{const c=await caps();if(disposed||!body.isConnected)return;if(!c.available){body.replaceChildren(h('p',{},t('Нет подключённого провайдера перевода')));return;}const settings=await api.get(root+'/settings'),target=languageSelect(c,settings.target);let original=message.text,result=null,showOriginal=false;
   const output=h('div',{class:'beyond-translation'},richText(original));const status=h('p',{class:'beyond-notice',role:'status'});
   body.replaceChildren(target,button('Перевести',async e=>{if(!await consent())return;e.currentTarget.disabled=true;status.textContent=t('Загрузка…');try{result=await request(root+'/messages/'+message.id,{target:target.value});if(disposed||!body.isConnected)return;original=result.original||original;showOriginal=false;output.dir=result.dir||'auto';output.replaceChildren(richText(result.text));status.textContent=result.skipped?t('Перевод не требуется'):result.provider;}catch{status.textContent=t('Провайдер недоступен');}finally{e.currentTarget.disabled=false;}}),button('Оригинал',()=>{showOriginal=!showOriginal;output.dir=showOriginal?'auto':result?.dir||'auto';output.replaceChildren(richText(showOriginal||!result?original:result.text));}),button('Копировать перевод',async()=>{if(result)try{await navigator.clipboard.writeText(result.text);}catch{fail();}}),status,output);
  }catch{body.replaceChildren(h('p',{},t('Провайдер недоступен')));fail();}return dialog;
 }
 async function translateDraft(input=composerInput){
  if(!input||input.disabled)return;loadBeyondStyles();const body=h('div',{class:'limo-feature-page'}),dialog=modal({title:t('Перевести черновик'),body,className:'beyond-screen'});
  try{const c=await caps();if(!c.available){body.replaceChildren(h('p',{},t('Нет подключённого провайдера перевода')));return;}const settings=await api.get(root+'/settings'),target=languageSelect(c,settings.target),original=h('textarea',{class:'beyond-note',maxLength:4096,'aria-label':t('Оригинал')},input.value),translated=h('textarea',{class:'beyond-note','aria-label':t('Перевод'),oninput:()=>{const apply=body.querySelector('[data-apply-translation]');if(apply)apply.disabled=!translated.value.trim();}}),status=h('p',{class:'beyond-notice',role:'status'});
   body.append(original,target,button('Перевести',async e=>{if(!await consent())return;e.currentTarget.disabled=true;status.textContent=t('Загрузка…');try{const result=await request(root+'/text',{text:original.value,target:target.value});if(!disposed&&body.isConnected){translated.value=result.text;translated.dir=result.dir||'auto';body.querySelector('[data-apply-translation]').disabled=!result.text.trim();status.textContent=result.skipped?t('Перевод не требуется'):result.provider;}}catch{status.textContent=t('Провайдер недоступен');}finally{e.currentTarget.disabled=false;}}),translated,button('Вернуть оригинал',()=>{translated.value=original.value;translated.dispatchEvent(new Event('input'));}),button('Использовать этот текст',()=>{if(translated.value.length>4096){status.textContent=t('Перевод слишком длинный для сообщения. Отредактируйте текст.');return;}if(disposed||!input.isConnected||input.disabled)return;input.value=translated.value;input.dispatchEvent(new Event('input',{bubbles:true}));dialog.close();input.focus();},{disabled:true,dataset:{applyTranslation:'1'}}),status);
  }catch{body.replaceChildren(h('p',{},t('Провайдер недоступен')));fail();}return dialog;
 }
 async function pump(){while(!disposed&&active<2&&queue.length){const record=queue.shift();active++;(async()=>{try{if(record.generation!==generation||!record.element.isConnected)return;let pref=preferences.get(record.chatId);if(!pref){pref=api.get(root+'/chats/'+record.chatId);preferences.set(record.chatId,pref);}const settings=await pref;if(!settings.auto||!settings.consent||record.generation!==generation)return;const result=await request(root+'/messages/'+record.message.id,{auto:true,target:settings.target});if(disposed||record.generation!==generation||!record.element.isConnected||result.skipped||result.original!==record.message.text)return;
    const translation=h('div',{class:'beyond-auto-translation',dir:result.dir||'auto'},h('small',{},t('Переведено автоматически')+' · '+result.provider),h('div',{},richText(result.text)));const toggle=button('Скрыть перевод',()=>{translation.hidden=!translation.hidden;toggle.textContent=t(translation.hidden?'Показать перевод':'Скрыть перевод');});record.element.append(translation,toggle);
   }catch{/* Per-message failure never blocks ordinary chat rendering. */}finally{active--;pump();}})();}}
 return {openSettings,translateMessage,translateDraft,
  messageActions(message){return message.text&&['text','image','file'].includes(message.kind)&&Number.isSafeInteger(message.id)?[{icon:'globe',label:t('Перевести'),onClick:()=>translateMessage(message).catch(fail)}]:[];},
  attachComposer(chat,input){loadBeyondStyles();if(disposed||!chat||chat.preview)return;if(currentChat?.id!==chat.id){currentChat=chat;generation++;observer?.disconnect();queue.length=0;records=new WeakMap();requests.forEach(c=>c.abort());}
   if(composerInput!==input||!toolbar?.isConnected){toolbar?.remove();composerInput=input;toolbar=h('div',{class:'beyond-composer-tools'},button('Перевести черновик',()=>translateDraft().catch(fail)),button('Настройки перевода',()=>openSettings(currentChat.id).catch(fail)));const composer=input.closest('.composer');composer?.parentElement.insertBefore(toolbar,composer);}
  },
  decorateMessage(chat,message,element){if(disposed||!configured||!observer||!chat||chat.preview||message.senderId===me.id||!Number.isSafeInteger(message.id)||!message.text||!['text','image','file'].includes(message.kind))return;records.set(element,{chatId:chat.id,message,element,generation});observer.observe(element);},
  closeChat(){generation++;currentChat=null;observer?.disconnect();queue.length=0;requests.forEach(c=>c.abort());toolbar?.remove();toolbar=null;composerInput=null;preferences.clear();},
  dispose(){disposed=true;generation++;observer?.disconnect();queue.length=0;requests.forEach(c=>c.abort());modals.forEach(m=>m.close());toolbar?.remove();preferences.clear();},
 };
}
