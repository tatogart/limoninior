import {h,openModal,contextMenu} from '../ui.js';
import {api} from '../api.js';
import {t} from './i18n.js';
import {loadBeyondStyles} from './hub.js';
const endpoint='/beyond/cloud';
const size=bytes=>new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format((bytes||0)/1048576)+' MB';
const button=(label,action,attrs={})=>h('button',{type:'button',class:'beyond-button',onclick:action,...attrs},t(label));
export async function chooseFolder(save,{excludedFolderId=null}={}){
 loadBeyondStyles();
 const status=h('p',{role:'status'});
 const trail=h('nav',{class:'beyond-toolbar','aria-label':t('Выберите папку')});
 const folders=h('div',{class:'beyond-toolbar'});
 const body=h('div',{class:'beyond-hub'},trail,status,folders);
 let chosen=null,closed=false;
 const dialog=openModal({title:t('Выберите папку'),body,translate:t,onClose:()=>{closed=true;}});
 const root=button('Корень',()=>{chosen=null;draw();});
 const confirm=button('Сохранить здесь',async()=>{
  confirm.disabled=true;trail.inert=folders.inert=true;status.textContent=t('Сохраняем…');
  try{await save(chosen);dialog.close();}
  catch{if(!closed){status.textContent=t('Не удалось сохранить. Попробуйте ещё раз.');confirm.disabled=false;trail.inert=folders.inert=false;}}
 });
 trail.append(root);
 body.append(confirm);
 async function draw(cursor=null){
  trail.inert=folders.inert=true;confirm.disabled=true;status.textContent=t('Загрузка…');
  if(cursor===null)folders.replaceChildren();
  else folders.querySelector('[data-next]')?.remove();
  try{
   const query=new URLSearchParams({section:'files'});
   if(chosen)query.set('folder',chosen);
   if(cursor!==null)query.set('cursor',cursor);
   const result=await api.get(endpoint+'/files?'+query);
   if(closed)return;
   trail.replaceChildren(root,...result.breadcrumbs.map(folder=>
    button(folder.name,()=>{chosen=folder.id;draw();},{disabled:folder.id===chosen,'aria-current':folder.id===chosen?'location':null})));
   status.textContent='';
   folders.append(...result.items.filter(file=>file.kind==='folder'&&file.id!==excludedFolderId).map(file=>button(file.name,()=>{chosen=file.id;draw();})));
   if(result.next)folders.append(button('Ещё',()=>draw(result.next),{dataset:{next:'true'}}));
   confirm.disabled=false;
  }catch{
   if(closed)return;
   status.textContent=t('Не удалось сохранить. Попробуйте ещё раз.');
   folders.append(button('Повторить',event=>{event.currentTarget.remove();draw(cursor);}));
  }finally{if(!closed){trail.inert=folders.inert=false;}}
 }
 await draw();
 return dialog;
}

export async function openCloud({me,getChats=()=>[],onSourceMessage}){
 loadBeyondStyles();
 let folder=null,section='files',items=[],next=null,epoch=0,disposed=false,gridMode=false,status,searchTimer,refreshTimer,activeUpload=null;
 const selected=new Set(),jobs=[];
 const toolbar=h('div',{class:'beyond-toolbar'}),breadcrumbs=h('div',{class:'beyond-toolbar'}),list=h('div',{class:'beyond-files'}),uploads=h('div',{class:'beyond-uploads'}),notice=h('p',{class:'beyond-notice',role:'status'});
 const root=h('div',{class:'beyond-hub'},toolbar,breadcrumbs,notice,uploads,list);
 const modal=openModal({title:'Limo Cloud',body:root,className:'shell-screen beyond-screen',translate:t,onClose:()=>{disposed=true;epoch++;clearTimeout(searchTimer);clearTimeout(refreshTimer);activeUpload?.abort();window.removeEventListener('limochat:account-changed',close);window.removeEventListener('limochat:session-expired',close);window.removeEventListener('online',online);window.removeEventListener('offline',drawJobs);}});
 modal.dialog.dataset.navigation='hub';const close=()=>modal.close();
 window.addEventListener('limochat:account-changed',close);window.addEventListener('limochat:session-expired',close);
 const search=h('input',{class:'input',type:'search',placeholder:t('Найти файл'),oninput:()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>load(),300);}});
 const sort=h('select',{'aria-label':t('Сортировка'),onchange:()=>load()},[['updated','Дата изменения'],['name','Название'],['size','Размер']].map(([value,label])=>h('option',{value},t(label))));
 const type=h('select',{'aria-label':t('Тип файла'),onchange:()=>load()},[['','Все типы'],['image/','Изображения'],['video/','Видео'],['audio/','Аудио'],['application/','Документы']].map(([value,label])=>h('option',{value},t(label))));
 const input=h('input',{type:'file',multiple:true,hidden:true,onchange:e=>enqueue([...e.target.files])});
 const folderName=h('input',{class:'input',placeholder:t('Название'),maxLength:180});
 const sections=h('select',{'aria-label':'Cloud',onchange:e=>{section=e.target.value;folder=null;load();}},[['files','Мои файлы'],['recent','Недавние'],['favorite','Избранное'],['shared','Общие файлы'],['received','Полученные файлы'],['trash','Корзина']].map(([value,label])=>h('option',{value},t(label))));
 function message(text){if(!disposed)notice.textContent=t(text);}
 function error(e){message(e.code==='cloud_quota_unconfigured'?'Квота Cloud ещё не настроена владельцем.':e.status===413?'Файл слишком большой':'Не удалось сохранить. Попробуйте ещё раз.');}
 function drawToolbar(){toolbar.replaceChildren(sections,search,sort,type,button(gridMode?'Список':'Сетка',()=>{gridMode=!gridMode;draw();}),button('Загрузить файлы',()=>input.click(),{disabled:!status?.configured}),input,button('Журнал доступа',showHistory),folderName,button('Создать папку',async()=>{if(!folderName.value.trim())return;try{await api.post(endpoint+'/folders',{name:folderName.value,parentId:folder});folderName.value='';await load();}catch(e){error(e);}}),button('Отправить в чат',()=>send([...selected]),{disabled:!selected.size}));
  if(selected.size){
   toolbar.append(h('span',{role:'status'},t('Выбрано: {count}',{count:selected.size})),button('Снять выделение',()=>{
    selected.clear();
    draw();
   }));
  }
 }
 let lastListQuery=null;
 async function load(append=false){
   const turn=++epoch;message('Загрузка…');
   try{const query=new URLSearchParams({section,search:search.value,sort:sort.value,type:type.value,cursor:0});if(folder)query.set('folder',folder);
     const listQuery=query.toString();
     if(append&&listQuery===lastListQuery&&next!==null)query.set('cursor',next);
     else append=false;
     const [result,quota]=await Promise.all([api.get(endpoint+'/files?'+query),api.get(endpoint+'/status')]);if(disposed||turn!==epoch)return;
     status=quota;items=append?[...items,...result.items]:result.items;next=result.next;
     if(listQuery!==lastListQuery)selected.clear();
     else if(!append){
      const available=new Set(items.map(file=>file.id));
      for(const id of selected)if(!available.has(id))selected.delete(id);
     }
     lastListQuery=listQuery;
     breadcrumbs.replaceChildren(button('Корень',()=>{folder=null;section='files';sections.value=section;load();}),...result.breadcrumbs.map(f=>button(f.name,()=>{folder=f.id;section='files';sections.value=section;load();})));
     message(status.configured?size(status.used)+' / '+size(status.limit):'Квота Cloud ещё не настроена владельцем.');draw();
   }catch(e){if(!disposed&&turn===epoch)error(e);}
 }
 function draw(){if(disposed)return;drawToolbar();list.classList.toggle('grid',gridMode);list.replaceChildren();
  for(const file of items){
   const check=file.kind==='file'&&section!=='trash'?h('input',{type:'checkbox',checked:selected.has(file.id),'aria-label':file.name,onchange:e=>{e.target.checked?selected.add(file.id):selected.delete(file.id);drawToolbar();}}):null;
   const title=button(file.name,()=>file.kind==='folder'?enter(file):preview(file));
   if(file.favorite)title.append(' ',h('span',{role:'img','aria-label':t('В избранном'),title:t('В избранном')},'★'));
   const row=h('article',{class:'beyond-file',oncontextmenu:e=>{e.preventDefault();contextMenu(e.clientX,e.clientY,actions(file));}},check,title,h('small',{},file.kind==='folder'?'📁':size(file.size)),button('Ещё',e=>{const r=e.currentTarget.getBoundingClientRect();contextMenu(r.left,r.bottom,actions(file));}));
   list.append(row);
  }
  if(!items.length)list.append(h('p',{},t('Здесь пока пусто')));
  if(next!==null)list.append(button('Ещё',()=>load(true)));
 }
 function enter(file){folder=file.id;section='files';sections.value=section;load();}
 function actions(file){const own=file.ownerId===me.id;
   const action=(icon,label,fn)=>({icon,label:t(label),onClick:async()=>{try{await fn();await load();}catch(e){error(e);}}});
   if(section==='trash')return [action('back','Восстановить',()=>api.post(endpoint+'/files/'+file.id+'/restore')),action('trash','Удалить навсегда',()=>confirm(t('Удалить навсегда?'))?api.post(endpoint+'/files/'+file.id+'/purge',{confirm:true}):null)];
   return [file.kind==='file'?action('download','Скачать',()=>download(file)):null,file.kind==='file'?action('eye','Предпросмотр',()=>preview(file)):null,
    action('edit','Переименовать',async()=>{const name=prompt(t('Название'),file.name);if(name)await api.patch(endpoint+'/files/'+file.id,{name,revision:file.revision});}),
    own?action('folder','Переместить',()=>chooseFolder(async parentId=>{await api.patch(endpoint+'/files/'+file.id,{parentId,revision:file.revision});load();},{excludedFolderId:file.kind==='folder'?file.id:null})):null,
    file.kind==='file'?action('copy','Копировать',()=>chooseFolder(async parentId=>{await api.post(endpoint+'/files/'+file.id+'/copy',{parentId});load();})):null,
    own?action('star',file.favorite?'Убрать из избранного':'В избранное',()=>api.patch(endpoint+'/files/'+file.id,{favorite:!file.favorite,revision:file.revision})):null,
    own?action('user','Доступ',()=>grants(file)):null,
    file.kind==='file'?action('clock','Версии',()=>versions(file)):null,
    file.kind==='file'?action('forward','Отправить в чат',()=>send([file.id])):null,
    file.sourceMessageId&&onSourceMessage?action('chat','Открыть исходное сообщение',async()=>{const {chatId,messageId}=await api.get(endpoint+'/files/'+file.id+'/source');onSourceMessage(chatId,messageId);}):null,
    own?action('trash','Удалить',()=>api.post(endpoint+'/files/'+file.id+'/trash')):null];
 }
 function download(file,version){const url='/api'+endpoint+'/files/'+file.id+'/content'+(version?'?version='+version:'');const a=h('a',{href:url,download:file.name});a.click();}
 function preview(file){
  const url='/api'+endpoint+'/files/'+file.id+'/content?preview=1';let content;
  if(/^image\/(png|jpeg|gif|webp)$/.test(file.mime))content=h('img',{src:url,alt:file.name,class:'beyond-preview'});
  else if(['audio/ogg','audio/mpeg'].includes(file.mime))content=h('audio',{src:url,controls:true,preload:'metadata'});
  else if(file.mime==='video/mp4')content=h('video',{src:url,controls:true,class:'beyond-preview'});
  else if(['application/pdf','text/plain'].includes(file.mime))content=h('iframe',{src:url,title:file.name,sandbox:'',referrerpolicy:'no-referrer',class:'beyond-preview'});
  else content=h('p',{},file.name+' · '+size(file.size));
  const area=h('div',{},content);
  if(['IMG','AUDIO','VIDEO'].includes(content.tagName)){
   content.addEventListener('error',()=>{
    area.replaceChildren(h('p',{role:'status'},t('Пока недоступно')),h('small',{},file.name+' · '+size(file.size)));
   },{once:true});
  }
  openModal({title:file.name,body:h('div',{class:'beyond-hub'},area,h('small',{},t('Не проверено антивирусом')),button('Скачать',()=>download(file))),translate:t});
 }
 async function showHistory(){
  const body=h('div',{class:'beyond-hub','aria-live':'polite'});
  let closed=false;
  openModal({title:t('Журнал доступа'),body,translate:t,onClose:()=>{closed=true;}});
  const actions={create:'Создать',update:'Сохранить',trash:'В корзину',restore:'Восстановить',purge:'Удалить навсегда',grant:'Предоставить доступ',revoke:'Отозвать',version:'Новая версия',restore_version:'Восстановить версию'};
  const names=new Map(items.map(file=>[file.id,file.name]));
  const dates=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
  async function loadHistory(){
   body.replaceChildren(h('p',{},t('Загрузка…')));
   try{
    const {items:entries}=await api.get(endpoint+'/audit');
    if(closed)return;
    const rows=entries.map(entry=>h('article',{class:'beyond-file'},
     h('strong',{},t(actions[entry.action]||entry.action)),
     h('span',{},names.get(entry.fileId)||entry.fileId),
     h('small',{},dates.format(entry.createdAt)+' · '+t('Пользователь')+' #'+entry.actorId)));
    body.replaceChildren(...(rows.length?rows:[h('p',{},t('Здесь пока пусто'))]));
   }catch{
    if(!closed)body.replaceChildren(button('Повторить',loadHistory));
   }
  }
  await loadHistory();
 }
 async function grants(file){const body=h('div',{class:'beyond-hub'});openModal({title:t('Доступ')+' · '+file.name,body,translate:t});
  const user=h('input',{class:'input',type:'text',placeholder:'@username','aria-label':t('Пользователь')}),chat=h('select',{'aria-label':t('Чат')},h('option',{value:''},t('Чат')),getChats().map(c=>h('option',{value:c.id},c.title||c.peer?.name||String(c.id))));
  const role=h('select',{'aria-label':t('Доступ')},h('option',{value:'read'},t('Просмотр')),h('option',{value:'write'},t('Редактирование'))),expires=h('input',{type:'datetime-local','aria-label':t('До')});
  async function show(){try{const result=await api.get(endpoint+'/files/'+file.id+'/grants');body.replaceChildren(user,chat,role,expires,button('Предоставить доступ',async()=>{try{let userId=null;if(user.value.trim()){const resolved=await api.get('/resolve/'+encodeURIComponent(user.value.trim().replace(/^@/,'')));if(resolved.type!=='user')throw Error('not_found');userId=resolved.user.id;}await api.post(endpoint+'/files/'+file.id+'/grants',{userId,chatId:chat.value?Number(chat.value):null,role:role.value,expiresAt:expires.value?new Date(expires.value).getTime():null});show();}catch(e){error(e);}}),...result.grants.map(g=>h('p',{},(g.userId?t('Пользователь')+' '+g.userId:t('Чат')+' '+g.chatId)+' · '+g.role,button('Отозвать',async()=>{try{await api.del(endpoint+'/files/'+file.id+'/grants/'+g.id);show();}catch(e){error(e);}}))));}catch(e){error(e);}}await show();
 }
 async function versions(file){const body=h('div',{class:'beyond-hub'});openModal({title:t('Версии')+' · '+file.name,body,translate:t});const fileInput=h('input',{type:'file','aria-label':t('Новая версия'),onchange:e=>{if(e.target.files[0])enqueue([e.target.files[0]],file);}});try{const result=await api.get(endpoint+'/files/'+file.id+'/versions');body.replaceChildren(fileInput,...result.versions.map(v=>h('p',{},String(v.version)+' · '+new Date(v.createdAt).toLocaleString(),button('Скачать',()=>download(file,v.version)),button('Восстановить',async()=>{try{await api.post(endpoint+'/files/'+file.id+'/versions/'+v.version+'/restore');load();}catch(e){error(e);}}))));}catch(e){error(e);}}
 async function send(ids){
  const files=items.filter(file=>ids.includes(file.id)&&file.kind==='file');
  if(!files.length)return;
  const chats=getChats().filter(chat=>chat.canPost!==false&&!chat.blocked);
  if(!chats.length){message('Пока недоступно');return;}
  const select=h('select',{'aria-label':t('Чат')},chats.map(chat=>h('option',{value:chat.id},chat.title||chat.peer?.name||t('Избранное'))));
  const status=h('p',{role:'status'});
  const progress=h('progress',{max:files.length,value:0,'aria-label':t('Отправить в чат')});
  const body=h('div',{class:'beyond-hub'},select,progress,status);
  let sent=0,closed=false;
  const dialog=openModal({title:t('Отправить в чат'),body,translate:t,onClose:()=>{closed=true;}});
  const submit=button('Отправить',async()=>{
   const chatId=select.value;
   submit.disabled=select.disabled=true;
   status.textContent='';
   try{
    while(sent<files.length&&!closed){
     await api.post('/chats/'+chatId+'/cloud-files',{fileId:files[sent].id});
     progress.value=++sent;
    }
    if(!closed)dialog.close();
   }catch{
    if(closed)return;
    status.textContent=t('Не удалось сохранить. Попробуйте ещё раз.');
    submit.textContent=t('Повторить');
    submit.disabled=false;
    select.disabled=sent>0;
   }
  });
  body.append(submit);
 }

 function enqueue(files,versionFile=null){for(const file of files){if(!status?.configured){message('Квота Cloud ещё не настроена владельцем.');break;}if(file.size>status.maxFileBytes){message('Файл слишком большой');continue;}jobs.push({file,folder,versionFile,state:'queued',percent:0});}drawJobs();pump();input.value='';}
 function drawJobs(){if(disposed)return;uploads.replaceChildren(...jobs.map(job=>h('div',{class:'beyond-upload'},h('span',{},job.file.name+' · '+(job.state==='done'?t('Загружено'):job.state==='error'?t('Ошибка загрузки'):job.state==='queued'&&!navigator.onLine?t('Ожидает подключения'):job.percent+'%')),h('progress',{max:100,value:job.percent}),job.state==='uploading'?button('Отмена',()=>activeUpload?.abort()):job.state==='queued'?button('Отмена',()=>{const index=jobs.indexOf(job);if(index>=0&&job.state==='queued'){jobs.splice(index,1);drawJobs();}}):job.state==='error'?button('Повторить',()=>{job.state='queued';job.percent=0;drawJobs();pump();}):null)));}
 function pump(){if(disposed||activeUpload||!navigator.onLine)return;const job=jobs.find(j=>j.state==='queued');if(!job)return;job.state='uploading';const xhr=activeUpload=new XMLHttpRequest();const suffix=job.versionFile?'/files/'+job.versionFile.id+'/versions?revision='+job.versionFile.revision:'/upload'+(job.folder?'?folder='+encodeURIComponent(job.folder):'');xhr.open('POST','/api'+endpoint+suffix);xhr.setRequestHeader('X-Limochat-Account',String(me.id));xhr.timeout=120000;xhr.upload.onprogress=e=>{if(e.lengthComputable){job.percent=Math.min(99,Math.round(e.loaded/e.total*100));drawJobs();}};const finish=success=>{if(activeUpload!==xhr)return;activeUpload=null;job.state=success?'done':'error';if(success)job.percent=100;drawJobs();if(!disposed){if(success)load();pump();}};xhr.onload=()=>finish(xhr.status>=200&&xhr.status<300);xhr.onerror=xhr.onabort=xhr.ontimeout=()=>finish(false);const form=new FormData();form.append('file',job.file);xhr.send(form);drawJobs();}
 function online(){if(!disposed){drawJobs();pump();load();}}
 window.addEventListener('online',online);
 window.addEventListener('offline',drawJobs);
 root.addEventListener('dragover',e=>{if([...e.dataTransfer.types].includes('Files'))e.preventDefault();});root.addEventListener('drop',e=>{if(e.dataTransfer.files.length){e.preventDefault();enqueue([...e.dataTransfer.files]);}});
 await load();return modal;
}
