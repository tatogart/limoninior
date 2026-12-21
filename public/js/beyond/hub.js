import {avatar,confirmDialog,h,icon,openModal} from '../ui.js';
import {CLIENT_BUILD} from '../client-build.js';
import {api} from '../api.js';
import {t,getLanguage,setLanguage} from './i18n.js';
import {WIDGETS} from './widget-registry.js';
const labels={messages:'Переписки',pulse:'Активность',cloud:'Облако',rooms:'Комнаты',spaces:'Пространства',miniapps:'Мини-приложения',account:'Аккаунт',notes:'Заметки',updates:'Обновления'};
const sizeText=n=>new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(n/1048576)+' MB';
const clone = value => JSON.parse(JSON.stringify(value));
const storageKey = uid => `limo.beyond.hub.layout.${uid}`;
function cached(uid){try{return JSON.parse(localStorage.getItem(storageKey(uid))||'null');}catch{return null;}}
function cache(uid,value){try{localStorage.setItem(storageKey(uid),JSON.stringify(value));}catch{/* in-memory editing remains available */}}
export function loadBeyondStyles(){if(!document.querySelector('#beyond-style'))document.head.append(h('link',{id:'beyond-style',rel:'stylesheet',href:'/css/beyond.css?v='+encodeURIComponent(CLIENT_BUILD)}));}

export async function openHub({me,socket,onOpenChat,onOpenMessage,onSearch,capabilities={},onOpenCloud,onOpenDev,onOpenTranslate}){
 loadBeyondStyles();
 const actions=h('div',{class:'nova-actions'});
 const controls=h('div',{class:'beyond-toolbar nova-layout-controls',hidden:true});
 const shortcuts=h('nav',{class:'nova-shortcuts','aria-label':t('Разделы NOVA')});
 const grid=h('div',{class:'beyond-grid'});
 const notice=h('div',{class:'beyond-notice',role:'status','aria-live':'polite'});
 const identity=h('div',{class:'nova-identity'},
   avatar({id:me.id,name:me.name,src:me.avatar},56),
   h('div',{},h('h1',{class:'nova-greeting'},t('Добро пожаловать, {name}',{name:me.name})),h('p',{},'@'+me.username)));
 const root=h('div',{class:'beyond-hub nova-home'},
   h('header',{class:'nova-hero'},identity,actions),shortcuts,controls,notice,grid);
 let disposed=false,edit=false,dirty=false,timer,refreshTimer,layouts=[],current=null,prefs=null,defaults=null,conflict=null,saving=false,again=false;
 const controllers=new Set(),noteTimers=new Set(),key=storageKey(me.id);
 const subscriptions=[];
 let refreshGeneration=0, preferenceWrites=0;
 function activeLayout(){
   return clone(layouts.find(layout=>layout.id===prefs.activeLayout)||layouts[0]||{id:'default',name:'Limo Hub',layout:defaults,version:0});
 }
 const button=(label,fn,props={})=>h('button',{type:'button',class:'beyond-button',onclick:fn,...props},t(label));
 const action=(glyph,label,onclick,primary=false)=>h('button',{
   type:'button',class:'beyond-button nova-action'+(primary?' nova-primary':''),onclick,
 },icon(glyph),h('span',{},t(label)));
 const modal=openModal({title:'Limochat NOVA',body:root,className:'shell-screen beyond-screen',translate:t,onClose:()=>{
   disposed=true;clearTimeout(timer);clearTimeout(refreshTimer);noteTimers.forEach(clearTimeout);controllers.forEach(c=>c.abort());
   for(const [event,fn] of subscriptions)socket?.off(event,fn);
   window.removeEventListener('online',online);window.removeEventListener('offline',offline);window.removeEventListener('storage',external);
   window.removeEventListener('limochat:account-changed',exit);window.removeEventListener('limochat:session-expired',exit);
 }});
 modal.dialog.dataset.navigation='hub';
 function exit(){modal.close();}
 async function get(url){const controller=new AbortController();controllers.add(controller);try{return await api.get(url,{signal:controller.signal});}finally{controllers.delete(controller);}}
 function remember(){if(current)cache(me.id,{current,dirty});}
 function announce(text){if(!disposed)notice.replaceChildren(t(text));}
 function error(e){if(e?.name==='AbortError'||disposed)return;if(e.status===403||e.status===401){announce('Настройка недоступна');controllers.forEach(c=>c.abort());return;}announce(e.status===0?'Нет соединения. Раскладка сохранена на устройстве.':'Не удалось сохранить. Попробуйте ещё раз.');}
 function update(next){current={...current,layout:next};dirty=true;conflict=null;remember();announce('Сохраняем…');clearTimeout(timer);timer=setTimeout(save,650);}
 async function save(){
   if(!current||!dirty||disposed)return;
   if(saving){again=true;return;}
   saving=true;const snapshot=clone(current);
   try{
     const saved=await api.put('/beyond/hub/layouts/'+snapshot.id,{name:snapshot.name,layout:snapshot.layout,version:snapshot.version});
     if(current.id===snapshot.id){current.version=saved.version;if(JSON.stringify(current.layout)===JSON.stringify(snapshot.layout)&&current.name===snapshot.name){dirty=false;current=saved;}else again=true;}
     const at=layouts.findIndex(l=>l.id===saved.id);if(at<0)layouts.push(saved);else layouts[at]=saved;
     remember();if(!dirty)announce('Сохранено');
   }catch(e){if(e.status===409&&e.data?.current){conflict=e.data.current;showConflict();}else error(e);}
   finally{saving=false;if(again){again=false;if(!conflict)save();}}
 }
 function showConflict(){
   if(disposed)return;
   notice.replaceChildren(h('p',{},t('Раскладка изменилась на другом устройстве. Ваши правки сохранены локально.')),
     button('Использовать серверную',()=>{current=conflict;conflict=null;dirty=false;remember();draw();announce('Сохранено');}),
     button('Сохранить мои правки',()=>{current.version=conflict.version;conflict=null;dirty=true;save();}));
 }
 function offline(){announce('Нет соединения. Раскладка сохранена на устройстве.');}
 async function online(){if(dirty)await save();else refresh();}
 function external(event){if(event.key==='limoninior.account-change')exit();else if(event.key===key&&!dirty&&!saving)refresh();}
 async function refresh(){
   if(disposed||dirty||saving||preferenceWrites)return;
   const generation=++refreshGeneration;
   try{
     const [result,remotePrefs]=await Promise.all([get('/beyond/hub/layouts'),get('/beyond/hub/preferences')]);
     if(disposed||generation!==refreshGeneration||dirty||saving||preferenceWrites)return;
     prefs=remotePrefs;layouts=result.layouts;defaults=result.defaults;
     current=activeLayout();
     remember();draw();
   }catch(e){if(generation===refreshGeneration)error(e);}
 }
 function queueRefresh(){clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>{if(!document.activeElement?.closest('.beyond-note'))refresh();},1000);}
 async function preferences(patch){
   ++refreshGeneration;
   preferenceWrites++;
   try{prefs=await api.put('/beyond/hub/preferences',{...prefs,...patch});announce('Сохранено');}
   catch(e){error(e);prefs=await get('/beyond/hub/preferences').catch(()=>prefs);}
   finally{
     preferenceWrites--;
     if(!preferenceWrites)queueRefresh();
   }
 }
 function drawControls(){
   const selector=h('select',{'aria-label':t('Название раскладки'),onchange:async event=>{if(dirty||saving){event.target.value=current.id;announce('Сохраняем…');await save();return;}current=clone(layouts.find(l=>l.id===event.target.value));remember();await preferences({activeLayout:current.id});draw();}},layouts.map(l=>h('option',{value:l.id,selected:l.id===current.id},l.name)));
   const start=h('select',{'aria-label':t('Стартовый экран'),onchange:e=>preferences({startScreen:e.target.value})},[['chats','Чаты'],['hub','Главная'],['last_chat','Последний чат']].map(([id,label])=>h('option',{value:id,selected:prefs?.startScreen===id},t(label))));
   actions.replaceChildren(
     action('search','Найти чат',()=>{modal.close();onSearch?.();}),
     action(edit?'check':'settings',edit?'Готово':'Настроить',()=>{edit=!edit;draw();actions.lastElementChild?.focus();},true));
   const modules=[['cloud','Облако',onOpenCloud],['bot','Разработчикам',onOpenDev],['globe','Перевод',onOpenTranslate]];
   shortcuts.replaceChildren(...modules.filter(([, , open])=>open).map(([glyph,label,open])=>
     action(glyph,label,async()=>{modal.close();try{await open();}catch(e){console.warn('NOVA module failed to open:',e);}})));
   shortcuts.hidden=!shortcuts.childElementCount;
   controls.hidden=!edit;
   if(!edit){controls.replaceChildren();return;}
   controls.replaceChildren(
     h('label',{},t('Раскладка'),selector),h('label',{},t('Стартовый экран'),start),
     button(getLanguage()==='ru'?'English':'Русский',()=>{setLanguage(getLanguage()==='ru'?'en':'ru');draw();},{'aria-label':t('Сменить язык')}));
   const rename=h('input',{class:'input',value:current.name,maxLength:80,'aria-label':t('Название раскладки'),onchange:e=>{if(e.target.value.trim()){current.name=e.target.value.trim();update(current.layout);}}});controls.append(rename);
   const title=h('input',{class:'input',placeholder:t('Название раскладки'),maxLength:80});
   controls.append(title,button('Создать',async()=>{
     if(!title.value.trim()||dirty||saving)return;
     const next={id:crypto.randomUUID(),name:title.value.trim(),layout:clone(defaults),version:0};
     try{const saved=await api.put('/beyond/hub/layouts/'+next.id,nextPayload(next));layouts.push(saved);current=saved;dirty=false;remember();await preferences({activeLayout:saved.id});draw();}catch(e){error(e);}
   }),button('Восстановить раскладку',()=>{update(clone(defaults));draw();}),button('Удалить раскладку',async()=>{
     if(current.version===0||dirty||saving||!await confirmDialog(t('Удалить эту раскладку?'),{ok:t('Удалить'),danger:true}))return;
     if(disposed||dirty||saving)return;
     try{if(prefs.activeLayout===current.id)await preferences({activeLayout:null});await api.del('/beyond/hub/layouts/'+current.id,{version:current.version});layouts=layouts.filter(l=>l.id!==current.id);current=clone(layouts[0]||{id:'default',name:'Limo Hub',layout:defaults,version:0});dirty=false;remember();draw();}catch(e){error(e);}
   }));
   const add=h('select',{'aria-label':t('Добавить виджет')},Object.keys(WIDGETS).map(type=>h('option',{value:type},t(labels[type]))));
   controls.append(add,button('Добавить виджет',()=>{if(current.layout.widgets.length>=24)return;update({widgets:[...current.layout.widgets,{id:crypto.randomUUID(),type:add.value,width:1,height:1,settings:{}}]});draw();}));
 }
 function nextPayload(layout){return {name:layout.name,layout:layout.layout,version:layout.version};}
 function move(index,direction){
   const widgets=clone(current.layout.widgets),to=index+direction;
   if(to<0||to>=widgets.length)return;
   [widgets[index],widgets[to]]=[widgets[to],widgets[index]];
   update({widgets});draw();
   const card=grid.children[to];
   const preferred=direction<0?'up':'down';
   const control=card.querySelector('[data-move="'+preferred+'"]:not(:disabled)')
     ||card.querySelector('[data-move]:not(:disabled)');
   control?.focus();
 }
 function resize(index,field,value){const next=clone(current.layout);next.widgets[index][field]=Number(value);update(next);draw();}
 function draw(){
   if(disposed||!current)return;controllers.forEach(c=>c.abort());drawControls();grid.replaceChildren();
   if(!current.layout.widgets.length){grid.append(h('div',{class:'nova-empty'},icon('community'),h('p',{},t('Добавьте виджеты на главный экран')),button('Добавить виджет',()=>{edit=true;draw();controls.querySelector('select[aria-label="'+t('Добавить виджет')+'"]')?.focus();})));}
   current.layout.widgets.forEach((w,index)=>{
     const body=h('div',{class:'beyond-widget-body',role:'status'},t('Загрузка…'));
     const card=h('section',{class:'beyond-widget',style:{'--widget-width':w.width,'--widget-height':w.height},dataset:{widgetId:w.id,widgetType:w.type}},h('header',{},h('span',{class:'nova-widget-icon'},icon(WIDGETS[w.type].icon)),h('h2',{},t(labels[w.type]))),body);
     if(edit){const editBar=h('div',{class:'beyond-widget-edit'},button('Вверх',()=>move(index,-1),{disabled:index===0,dataset:{move:'up'}}),button('Вниз',()=>move(index,1),{disabled:index===current.layout.widgets.length-1,dataset:{move:'down'}}),button('Удалить',()=>{update({widgets:current.layout.widgets.filter(x=>x.id!==w.id)});draw();}));
       for(const [field,label] of [['width','Ширина'],['height','Высота']])editBar.append(h('label',{},t(label),h('select',{onchange:e=>resize(index,field,e.target.value)},[1,2,3].map(n=>h('option',{value:n,selected:n===w[field]},String(n))))));
       if(w.type==='messages')editBar.append(h('select',{'aria-label':t('Режим'),onchange:e=>{const next=clone(current.layout);next.widgets[index].settings.mode=e.target.value;update(next);draw();}},[['recent','Последние'],['unread','Непрочитанные'],['pinned','Важные']].map(([id,label])=>h('option',{value:id,selected:(w.settings.mode||'recent')===id},t(label)))));
       card.append(editBar);const header=card.querySelector('header');header.draggable=true;header.addEventListener('dragstart',e=>e.dataTransfer.setData('application/x-limo-widget',w.id));
       card.addEventListener('dragover',e=>{if([...e.dataTransfer.types].includes('application/x-limo-widget'))e.preventDefault();});card.addEventListener('drop',e=>{e.preventDefault();const from=current.layout.widgets.findIndex(x=>x.id===e.dataTransfer.getData('application/x-limo-widget'));if(from<0)return;const widgets=clone(current.layout.widgets);widgets.splice(index,0,...widgets.splice(from,1));update({widgets});draw();});
     }
     grid.append(card);loadWidget(w,body);
   });
 }
 async function loadWidget(w,body){
   if(!capabilities[w.type]){body.replaceChildren(h('p',{},t('Пока недоступно')),h('small',{},t('Этот модуль ещё не подключён.')));return;}
   try{
     const result=await get('/beyond/hub/widgets/'+w.type+'?'+new URLSearchParams(w.settings));if(disposed||!body.isConnected)return;
     body.replaceChildren();
     if(w.type==='cloud'){body.append(h('p',{},sizeText(result.quota.used)+' / '+(result.quota.limit?sizeText(result.quota.limit):'—')),button('Облако',()=>{modal.close();onOpenCloud?.();}));return;}
     if(w.type==='account'){
       body.append(h('dl',{class:'nova-account-stats'},
         h('div',{},h('dt',{},icon('coin'),t('Лимоны')),h('dd',{},new Intl.NumberFormat().format(result.coins))),
         h('div',{},h('dt',{},icon('crown'),t('Подписка')),h('dd',{},result.subscription||t('Без подписки')))));
       return;
     }
     if(w.type==='notes'){
       if(!result.chatId){body.append(button('Создать личную заметку',async()=>{try{await api.post('/chats/private',{userId:me.id});loadWidget(w,body);}catch(e){error(e);}}));return;}
       let noteTimer;const area=h('textarea',{class:'beyond-note',maxLength:4000,'aria-label':t('Заметки')},result.text);
       const saveNote=async()=>{try{await api.patch('/workspace/chats/'+result.chatId,{note:area.value});if(!disposed)announce('Заметка сохранена');}catch(e){error(e);}};
       area.addEventListener('input',()=>{clearTimeout(noteTimer);noteTimer=setTimeout(()=>{noteTimers.delete(noteTimer);if(!disposed&&area.isConnected)saveNote();},800);noteTimers.add(noteTimer);});
       body.append(area,button('Сохранить заметку',saveNote));return;
     }
     if(w.type==='pulse')body.append(h('p',{},t('Задач осталось: {count}',{count:result.tasks})));
     if(!result.items?.length){body.append(h('p',{class:'muted'},t('Здесь пока пусто')));return;}
     for(const item of result.items){
       if(w.type==='updates'){body.append(h('article',{class:'beyond-update'},h('p',{},item.text)));continue;}
       const chatId=item.chatId||item.id;
       const title=item.title||(item.type==='saved'?t('Избранное'):t('Открыть чат'));
       body.append(h('button',{type:'button',class:'beyond-entry',onclick:()=>{
         modal.close();
         if(item.messageId||w.type==='pulse')onOpenMessage?.(chatId,item.messageId||item.id);
         else onOpenChat?.(chatId);
       }},avatar({id:chatId,name:title,src:item.peerAvatar||item.avatar,saved:item.type==='saved'},42),
       h('span',{class:'nova-entry-text'},h('strong',{},title),h('small',{},String(item.text||item.kind||'').slice(0,140))),
       item.unread?h('b',{class:'nova-unread'},item.unread>99?'99+':String(item.unread)):icon('right','nova-chevron')));

     }
   }catch(e){if(e.name==='AbortError'||disposed||!body.isConnected)return;body.replaceChildren(h('p',{},t(e.status===503?'Пока недоступно':'Не удалось сохранить. Попробуйте ещё раз.')),button('Повторить',()=>loadWidget(w,body)));}
 }
 notice.textContent=t('Загрузка…');
 try{
   const [result,preferencesResult]=await Promise.all([get('/beyond/hub/layouts'),get('/beyond/hub/preferences')]);
   if(disposed)return modal;layouts=result.layouts;defaults=result.defaults;prefs=preferencesResult;
   const local=cached(me.id);current=activeLayout();
   if(local?.dirty&&local.current){current=local.current;dirty=true;}
   draw();if(dirty){announce('Сохраняем…');save();}else notice.replaceChildren();
 }catch(e){const local=cached(me.id);if(local?.current&&e.status===0){current=local.current;dirty=!!local.dirty;defaults={widgets:[]};prefs={startScreen:'chats',activeLayout:null,lastChatId:null,version:0};draw();offline();}else error(e);}
 if(disposed)return modal;
 for(const event of ['hub:changed','message','message:edited','message:deleted','workspace:changed','gc:chat','chat','me']){socket?.on(event,queueRefresh);subscriptions.push([event,queueRefresh]);}
 window.addEventListener('online',online);window.addEventListener('offline',offline);window.addEventListener('storage',external);window.addEventListener('limochat:account-changed',exit);window.addEventListener('limochat:session-expired',exit);
 return modal;
}
