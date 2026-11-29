import {api} from '../api.js';
// Small entry point; widget code and styles load only when the enabled Hub opens.
export async function initBeyond({me,socket,addNavigation,openChat,openMessage,onSearch,restore=true}){
 const result=await api.get('/beyond/status');
 if(!result.features.limo_hub_enabled||!result.modules.hub.interfaceAvailable)return null;
 const capabilities=result.modules.hub.widgets;
 let currentModal=null,rememberTimer,preferences=await api.get('/beyond/hub/preferences');
 const open=async()=>{currentModal?.close();const {openHub}=await import('./hub.js');currentModal=await openHub({me,socket,onOpenChat:openChat,onOpenMessage:openMessage,onSearch,capabilities});return currentModal;};
 addNavigation(open);
 async function remember(id){
   clearTimeout(rememberTimer);rememberTimer=setTimeout(async()=>{
     try{const fresh=await api.get('/beyond/hub/preferences');preferences=await api.put('/beyond/hub/preferences',{...fresh,lastChatId:id});}
     catch{/* Revoked chat or CAS conflict never blocks opening a normal chat. */}
   },500);
 }
 if(restore){if(preferences.startScreen==='hub')open().catch(()=>{});else if(preferences.startScreen==='last_chat'&&preferences.lastChatId)openChat(preferences.lastChatId);}
 return {open,remember,dispose(){clearTimeout(rememberTimer);currentModal?.close();}};
}
