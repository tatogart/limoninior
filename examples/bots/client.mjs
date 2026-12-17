const origin=process.env.LIMO_URL,token=process.env.LIMO_PROJECT_KEY;
if(!origin||!token)throw Error('Set LIMO_URL and LIMO_PROJECT_KEY');
const base=new URL(origin);if(base.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(base.hostname))throw Error('Use HTTPS');
export async function call(method,body={}){const response=await fetch(new URL('/bot/'+method,base),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});const data=await response.json();if(!response.ok||!data.ok)throw Error('Bot API request failed: '+response.status);return data.result;}
export async function poll(handler){let offset=0;while(true){try{const updates=await call('getUpdates',{offset,timeout:30});for(const update of updates){await handler(update);offset=update.update_id+1;}}catch{await new Promise(resolve=>setTimeout(resolve,1500));}}}
