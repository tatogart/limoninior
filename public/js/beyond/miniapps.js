import {h,openModal} from '../ui.js';import {api} from '../api.js';import {t} from './i18n.js';
const button=(label,fn)=>h('button',{class:'beyond-button',type:'button',onclick:fn},t(label));
export async function miniAppsCatalog({onNotice=()=>{}}={}){
 const body=h('div',{class:'limo-feature-page'});const dialog=openModal({title:t('Мини-приложения'),body,translate:t});
 try{const result=await api.get('/beyond/dev/catalog');if(!result.available){body.append(h('p',{},t('Origin мини-приложений ещё не настроен владельцем.')));return dialog;}
 body.append(...result.apps.map(app=>h('article',{class:'beyond-widget'},h('h3',{},app.name),h('p',{},app.description),button('Открыть',()=>consent(app)),button('Отозвать',async()=>{try{await api.del('/beyond/dev/apps/'+app.id+'/consent');onNotice(t('Доступ отозван'));}catch{onNotice(t('Не удалось сохранить. Попробуйте ещё раз.'));}}))));if(!result.apps.length)body.append(h('p',{},t('Здесь пока пусто')));
 }catch{body.append(h('p',{},t('Не удалось сохранить. Попробуйте ещё раз.')));}return dialog;
 function consent(app){const selected=new Set(),container=h('div',{class:'limo-feature-page'},h('p',{},t('Приложение работает на внешнем сайте. Выберите разрешения.')),h('p',{},new URL(app.url).origin),app.scopes.map(scope=>h('label',{class:'beyond-field'},h('input',{type:'checkbox',onchange:e=>e.target.checked?selected.add(scope):selected.delete(scope)}),scope)));const modal=openModal({title:app.name,body:container,translate:t});container.append(button('Разрешить и открыть',async()=>{try{const session=await api.post('/beyond/dev/apps/'+app.id+'/launch',{confirm:true,scopes:[...selected]});modal.close();launchMiniApp(app,session,onNotice);}catch{onNotice(t('Не удалось сохранить. Попробуйте ещё раз.'));}}));}
}
export function launchMiniApp(app,session,onNotice){
 const nonce=crypto.randomUUID(),frame=h('iframe',{title:app.name,sandbox:'allow-scripts allow-same-origin',allow:"camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'",referrerpolicy:'no-referrer',class:'beyond-miniapp'}),body=h('div',{class:'limo-feature-page'},frame);
 let disposed=false,requests=0,start=Date.now();const pending=new Set(),permissionDialogs=new Set();
 const modal=openModal({title:app.name,body,translate:t,onClose:()=>{disposed=true;session.token='';window.removeEventListener('message',message);window.removeEventListener('storage',accountStorage);window.removeEventListener('limochat:account-changed',close);window.removeEventListener('limochat:session-expired',close);permissionDialogs.forEach(dialog=>dialog.close());pending.forEach(c=>c.abort());}});
 const close=()=>modal.close();const accountStorage=event=>{if(event.key==='limoninior.account-change')close();};window.addEventListener('storage',accountStorage);window.addEventListener('limochat:account-changed',close);window.addEventListener('limochat:session-expired',close);
 async function message(event){
  const value=event.data;if(disposed||event.source!==frame.contentWindow||event.origin!==session.origin||value?.nonce!==nonce||value.version!=='1'||typeof value.id!=='string'||value.id.length>64)return;
  if(Date.now()-start>60000){requests=0;start=Date.now();}if(++requests>100)return;
  let result,error;try{
   if(!['hello','user','theme','notify','settings.get','settings.set','permissions'].includes(value.method)||typeof value.input!=='string'||value.input.length>7000)throw Error('dev_bad_request');const input=JSON.parse(value.input);
   if(value.method==='hello')result={version:'1',scopes:session.scopes,expiresAt:session.expiresAt};
   else if(value.method==='permissions'){
    if(!Array.isArray(input?.scopes)||input.scopes.some(scope=>!app.scopes.includes(scope)))throw Error('dev_scope_denied');
    result=await new Promise(resolve=>{const scopes=new Set(session.scopes),container=h('div',{class:'limo-feature-page'},h('p',{},app.name),input.scopes.map(scope=>h('label',{class:'beyond-field'},h('input',{type:'checkbox',checked:scopes.has(scope),onchange:e=>e.target.checked?scopes.add(scope):scopes.delete(scope)}),scope)));let approved=false;const permission=openModal({title:t('Права доступа'),body:container,translate:t,onClose:()=>{if(!approved)resolve({granted:session.scopes});}});permissionDialogs.add(permission);container.append(button('Разрешить и открыть',async()=>{if(disposed)return;try{const fresh=await api.post('/beyond/dev/apps/'+app.id+'/launch',{confirm:true,scopes:[...scopes]});if(disposed)return;session.token=fresh.token;session.scopes=fresh.scopes;session.expiresAt=fresh.expiresAt;approved=true;permission.close();resolve({granted:session.scopes});}catch{permission.close();}}));});
   }
   else {const controller=new AbortController();pending.add(controller);try{const response=await fetch('/miniapps/sdk/'+value.method,{method:'POST',credentials:'omit',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},signal:controller.signal,body:JSON.stringify(input||{})});result=await response.json();if(!response.ok)throw Error(result.error||'dev_request_failed');if(value.method==='notify')onNotice(result.text);}finally{pending.delete(controller);}}
  }catch(e){error=e.message;}
  if(!disposed)frame.contentWindow.postMessage({version:'1',nonce,id:value.id,result,error},session.origin);
 }
 window.addEventListener('message',message);frame.src=session.url+'#'+encodeURIComponent(JSON.stringify({version:'1',nonce,parentOrigin:location.origin}));return modal;
}
