// Limo Mini Apps SDK v1. No messenger session token is exposed to the application.
const pending=new Map();let counter=0;
let context;try{context=JSON.parse(decodeURIComponent(location.hash.slice(1)));}catch{throw Error('Open this mini app from Limochat');}
if(context?.version!=='1'||typeof context.nonce!=='string'||!/^https?:\/\//.test(context.parentOrigin))throw Error('Unsupported Limo SDK handshake');
window.addEventListener('message',event=>{
 if(event.source!==parent||event.origin!==context.parentOrigin||event.data?.nonce!==context.nonce||event.data?.version!=='1')return;
 const item=pending.get(event.data.id);if(!item)return;pending.delete(event.data.id);clearTimeout(item.timeout);
 event.data.error?item.reject(Object.assign(Error(event.data.error),{code:event.data.error})):item.resolve(event.data.result);
});
function request(method,input={}){return new Promise((resolve,reject)=>{const id=String(++counter);const timeout=setTimeout(()=>{pending.delete(id);reject(Error('SDK timeout'));},method==='permissions'?60000:10000);pending.set(id,{resolve,reject,timeout});parent.postMessage({version:'1',nonce:context.nonce,id,method,input:JSON.stringify(input)},context.parentOrigin);});}
export const LimoSDK=Object.freeze({version:'1',ready:()=>request('hello'),getUser:()=>request('user'),getTheme:()=>request('theme'),getSetting:key=>request('settings.get',{key}),setSetting:(key,value,version)=>request('settings.set',{key,value,version}),notify:text=>request('notify',{text}),requestPermission:scopes=>request('permissions',{scopes})});
