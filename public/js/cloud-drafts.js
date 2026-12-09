import {api} from './api.js';
import {h,icon,openModal,toast} from './ui.js';
import {observeDrafts,persistDrafts} from './drafts.js';
import {createDraftSync} from './draft-sync.js';
let active;
export function initCloudDrafts({S,V,renderChatList,autosize,updateSendBtn}){
 active?.stop();let applying=false,status='syncing',warned=false;
 const names={syncing:'Синхронизация черновиков…',synced:'Черновики синхронизированы',offline:'Черновики сохранены на устройстве. Ожидание сети.',conflict:'Есть разные версии черновика'};
 const control=h('button',{class:'icon-btn draft-sync-button','aria-label':'Черновики 2.0',title:names.syncing,onclick:show},icon('cloud'));
 document.querySelector('.sidebar-header')?.append(control);
 const sync=createDraftSync({userId:S.me.id,api,initial:S.drafts,onApply:(id,text)=>{applying=true;try{if(text)S.drafts.set(id,text);else S.drafts.delete(id);persistDrafts(S.me.id,S.drafts);if(S.current===id&&V.input&&!S.editing){V.input.value=text;autosize();updateSendBtn();}renderChatList();}finally{applying=false;}},onStatus:value=>{status=value;control.title=names[value];control.dataset.status=value;control.setAttribute('aria-label','Черновики: '+names[value]);},onConflict:()=>{if(!warned){warned=true;toast('Есть две версии черновика. Нажмите на облако над чатами.');}}});
 active=sync;observeDrafts((uid,map)=>{if(!applying&&uid===S.me.id)sync.observe(map);});
 function show(){const body=h('div',{class:'upgrade-stack'},h('p',{role:'status'},names[status]),h('p',{class:'muted'},'Черновики доступны только вашему аккаунту. При отсутствии сети сохраняются на этом устройстве.'));
  let modal;for(const c of sync.conflicts.values())body.append(h('section',{class:'draft-conflict'},h('h3',{},S.chats.get(c.chatId)?.title||S.chats.get(c.chatId)?.peer?.name||'Чат'),h('b',{},'На этом устройстве'),h('pre',{},c.local||'Пустой черновик'),h('b',{},'На другом устройстве'),h('pre',{},c.remote.text||'Пустой черновик'),h('button',{class:'btn btn-primary',onclick:()=>{sync.resolve(c.chatId,'local');modal.close();}},'Оставить этот'),h('button',{class:'btn',onclick:()=>{sync.resolve(c.chatId,'remote');modal.close();}},'Взять с другого устройства')));
  body.append(h('button',{class:'btn',onclick:()=>{sync.start();modal.close();}},'Синхронизировать'));modal=openModal({title:'Черновики 2.0',className:'upgrade-modal',body});
 }
 sync.start();return sync;
}
export const receiveCloudDraft=payload=>active?.receive(payload);
export const resumeCloudDrafts=()=>active?.start();
export const flushCloudDrafts=()=>active?.flush({keepalive:true});
export const stopCloudDrafts=()=>{active?.stop();active=null;observeDrafts(null);};
