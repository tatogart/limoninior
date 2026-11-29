import {api} from '../api.js';
import {t} from './i18n.js';
// Small entry point; widget code and styles load only when the enabled Hub opens.
export async function initBeyond({me,socket,addNavigation,openChat,openMessage,onSearch,getChats=()=>[],onNotice=()=>{},restore=true}){
 const result=await api.get('/beyond/status');
 const hubEnabled=result.features.limo_hub_enabled&&result.modules.hub.interfaceAvailable,cloudEnabled=result.features.limo_cloud_enabled&&result.modules.cloud.available,devEnabled=result.features.limo_dev_enabled&&result.modules.dev.available;
 if(!hubEnabled&&!cloudEnabled&&!devEnabled)return null;
 const capabilities=result.modules.hub.widgets;
 let currentModal=null,rememberTimer,preferences=hubEnabled?await api.get('/beyond/hub/preferences'):null;
 const openCloud=async()=>{currentModal?.close();const {openCloud}=await import('./cloud.js');currentModal=await openCloud({me,getChats});return currentModal;};
 const openDev=async()=>{currentModal?.close();const {openDev}=await import('./dev.js');currentModal=await openDev({me});return currentModal;};
 const open=async()=>{if(!hubEnabled)return cloudEnabled?openCloud():openDev();currentModal?.close();const {openHub}=await import('./hub.js');currentModal=await openHub({me,socket,onOpenChat:openChat,onOpenMessage:openMessage,onSearch,capabilities,onOpenCloud:cloudEnabled?openCloud:null,onOpenDev:devEnabled?openDev:null});return currentModal;};
 addNavigation(open,hubEnabled?'Hub':cloudEnabled?'Cloud':'Dev');
 async function remember(id){
   if(!hubEnabled)return;
   clearTimeout(rememberTimer);rememberTimer=setTimeout(async()=>{
     try{const fresh=await api.get('/beyond/hub/preferences');preferences=await api.put('/beyond/hub/preferences',{...fresh,lastChatId:id});}
     catch{/* Revoked chat or CAS conflict never blocks opening a normal chat. */}
   },500);
 }
 if(restore&&preferences){if(preferences.startScreen==='hub')open().catch(()=>{});else if(preferences.startScreen==='last_chat'&&preferences.lastChatId)openChat(preferences.lastChatId);}
 return {open,remember,messageActions(message){return cloudEnabled&&message.file?[{icon:'cloud',label:t('Сохранить в Limo Cloud'),onClick:async()=>{try{await api.post('/beyond/cloud/import',{messageId:message.id});onNotice(t('Файл сохранён в Cloud'));}catch{onNotice(t('Не удалось сохранить. Попробуйте ещё раз.'));}}}]:[];},dispose(){clearTimeout(rememberTimer);currentModal?.close();}};
}
