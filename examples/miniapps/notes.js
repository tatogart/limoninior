import {LimoSDK} from './limo-sdk.js';
const input=document.querySelector('textarea'),notice=document.querySelector('[role=status]');let version=0;
try{await LimoSDK.ready();const result=await LimoSDK.getSetting('notes');input.value=result.value||'';version=result.version;}catch(e){notice.textContent=e.message;}
document.querySelector('button').onclick=async()=>{try{const saved=await LimoSDK.setSetting('notes',input.value,version);version=saved.version;notice.textContent='Saved';}catch(e){notice.textContent=e.message;}};
