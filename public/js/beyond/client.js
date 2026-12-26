import {api} from '../api.js';
import {t} from './i18n.js';
export async function initBeyond({me,socket,addNavigation,openChat,openMessage,onSearch,getChats=()=>[],onNotice=()=>{},onRefresh=()=>{},restore=true}){
 const status=await api.get('/beyond/status');
 const enabled={hub:status.features.limo_hub_enabled&&status.modules.hub.interfaceAvailable,cloud:status.features.limo_cloud_enabled&&status.modules.cloud.available,dev:status.features.limo_dev_enabled&&status.modules.dev.available,translate:status.features.limo_translate_enabled&&status.modules.translate.available};
 if(!Object.values(enabled).some(Boolean))return null;
 let currentModal=null,rememberTimer,startTimer,disposed=false;
 let preferences=enabled.hub?await api.get('/beyond/hub/preferences'):null;
 const translation=enabled.translate?(await import('./translate.js')).createTranslationClient({me,onNotice,onRefresh,configured:status.modules.translate.configured}):null;
 const openCloud=async()=>{if(disposed)return;currentModal?.close();const {openCloud}=await import('./cloud.js');currentModal=await openCloud({me,getChats,onSourceMessage:openMessage});return currentModal;};
 const openDev=async()=>{if(disposed)return;currentModal?.close();const {openDev}=await import('./dev.js');currentModal=await openDev({me});return currentModal;};
 const openTranslation=async()=>{if(disposed)return;currentModal?.close();currentModal=await translation?.openSettings();return currentModal;};
 const open=async()=>{
  if(disposed)return;
  if(!enabled.hub){
   const actions=[enabled.cloud?['Limo Cloud',openCloud]:null,enabled.dev?['Limo Dev',openDev]:null,enabled.translate?[t('Перевод'),openTranslation]:null].filter(Boolean);
   if(actions.length===1)return actions[0][1]();
   const {h,openModal}=await import('../ui.js');const {loadBeyondStyles}=await import('./hub.js');loadBeyondStyles();currentModal?.close();currentModal=openModal({title:'Limochat Nova',className:'shell-screen beyond-screen',body:h('div',{class:'beyond-hub beyond-toolbar'},actions.map(([label,fn])=>h('button',{type:'button',class:'beyond-button',onclick:()=>fn().catch(()=>{})},label)))});currentModal.dialog.dataset.navigation='hub';return currentModal;
  }
  currentModal?.close();const {openHub}=await import('./hub.js');
  currentModal=await openHub({me,socket,onOpenChat:openChat,onOpenMessage:openMessage,onSearch,capabilities:status.modules.hub.widgets,onOpenCloud:enabled.cloud?openCloud:null,onOpenDev:enabled.dev?openDev:null,onOpenTranslate:enabled.translate?openTranslation:null});return currentModal;
 };
 addNavigation(open,enabled.hub?'Hub':Object.values(enabled).filter(Boolean).length>1?'Nova':enabled.cloud?'Cloud':enabled.dev?'Dev':t('Перевод'));
 function remember(id){
  if(!enabled.hub)return;clearTimeout(rememberTimer);rememberTimer=setTimeout(async()=>{
   try{const fresh=await api.get('/beyond/hub/preferences');if(!disposed)preferences=await api.put('/beyond/hub/preferences',{...fresh,lastChatId:id});}catch{/* A missing/revoked chat never blocks ordinary navigation. */}
  },500);
 }
 if(restore&&preferences)startTimer=setTimeout(()=>{if(disposed)return;if(preferences.startScreen==='hub')open().catch(()=>{});else if(preferences.startScreen==='last_chat'&&preferences.lastChatId)openChat(preferences.lastChatId);},0);
 function dispose(){disposed=true;clearTimeout(rememberTimer);clearTimeout(startTimer);currentModal?.close();translation?.dispose();window.removeEventListener('limochat:account-changed',dispose);window.removeEventListener('limochat:session-expired',dispose);}
 window.addEventListener('limochat:account-changed',dispose);window.addEventListener('limochat:session-expired',dispose);
 return {open,remember,attachComposer:(chat,input)=>translation?.attachComposer(chat,input),decorateMessage:(chat,message,node)=>translation?.decorateMessage(chat,message,node),closeChat:()=>translation?.closeChat(),
  messageActions(message){
   const items=translation?.messageActions(message)||[];
   if(enabled.cloud&&message.file)items.push({
    icon:'cloud',label:t('Сохранить в Limo Cloud'),
    onClick:async()=>{
     try{
      const {chooseFolder}=await import('./cloud.js');
      await chooseFolder(async parentId=>{
       await api.post('/beyond/cloud/import',{messageId:message.id,parentId});
       onNotice(t('Файл сохранён в Cloud'));
      });
     }
     catch{onNotice(t('Не удалось сохранить. Попробуйте ещё раз.'));}
    }
   });
   return items;
  },dispose};
}
