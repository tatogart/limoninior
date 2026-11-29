import {api} from '../api.js';
import {t} from './i18n.js';
// Draft only: individual features integrate into existing chat/settings screens.
// No Hub, widget dashboard, umbrella launcher or automatic opening.
export async function initBeyond({me,getChats=()=>[],onNotice=()=>{},onRefresh=()=>{}}){
 const status=await api.get('/beyond/status');
 const capabilities={
  cloud:!!status.features.limo_cloud_enabled&&!!status.modules.cloud.available,
  dev:!!status.features.limo_dev_enabled&&!!status.modules.dev.available,
  translate:!!status.features.limo_translate_enabled&&!!status.modules.translate.available
 };
 let disposed=false,current=null;
 const translator=capabilities.translate?(await import('./translate.js')).createTranslationClient({me,onNotice,onRefresh,configured:status.modules.translate.configured}):null;
 async function openCloud(){
  if(disposed||!capabilities.cloud)return;
  current?.close();const module=await import('./cloud.js');
  if(!disposed)current=await module.openCloud({me,getChats});return current;
 }
 async function openDev(){
  if(disposed||!capabilities.dev)return;
  current?.close();const module=await import('./dev.js');
  if(!disposed)current=await module.openDev({me});return current;
 }
 function dispose(){
  disposed=true;current?.close();translator?.dispose();
  window.removeEventListener('limochat:account-changed',dispose);
  window.removeEventListener('limochat:session-expired',dispose);
 }
 window.addEventListener('limochat:account-changed',dispose);
 window.addEventListener('limochat:session-expired',dispose);
 return {capabilities,openCloud,openDev,openTranslation:()=>translator?.openSettings(),
  attachComposer:(chat,input)=>translator?.attachComposer(chat,input),
  decorateMessage:(chat,message,node)=>translator?.decorateMessage(chat,message,node),
  closeChat:()=>translator?.closeChat(),messageActions:message=>translator?.messageActions(message)||[],dispose};
}
