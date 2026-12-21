import assert from 'node:assert/strict';
const [origin,revision]=process.argv.slice(2);
assert.equal(origin,'https://81-90-31-167.sslip.io/');
assert.match(revision,/^[a-f0-9]{40}$/);
let observed='unavailable';
for(let attempt=0;attempt<36;attempt++){
 try{
  const response=await fetch(origin+'api/config',{signal:AbortSignal.timeout(5000),cache:'no-store'});
  if(response.ok){
   const config=await response.json();observed=String(config.version||'');
   const short=observed.split(' ')[0];
   if(/^[a-f0-9]{7,40}$/.test(short)&&revision.startsWith(short)){
    assert.match(config.clientBuild,/^[a-f0-9]{16}$/);
    assert.equal(config.novaPaused,true,'NOVA pause must be active in production');
    assert.equal(config.novaPublic,false,'NOVA must be unavailable during the pause');
    const catalog=await fetch(origin+'js/catalog.js?v='+config.clientBuild,{signal:AbortSignal.timeout(5000)});
    assert.equal(catalog.status,200);
    assert.ok(!(await catalog.text()).includes('israel-flag'),'Retired gift must be absent from the catalog');
    const redeem=await fetch(origin+'api/beyond/cloud-invites/redeem',{method:'POST',headers:{origin:origin.slice(0,-1),'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(5000)});
    assert.equal(redeem.status,401,'Cloud invite redemption must require authentication');
    const gated=await fetch(origin+'api/beyond/status',{signal:AbortSignal.timeout(5000)});
    assert.equal(gated.status,401,'Beyond API must require authentication');
    console.log(JSON.stringify({healthy:true,novaPaused:config.novaPaused,novaPublic:config.novaPublic,version:observed,clientBuild:config.clientBuild,unauthenticatedStatus:gated.status,novaFlags:Object.fromEntries(['limo_hub_enabled','limo_cloud_enabled','limo_dev_enabled','limo_translate_enabled'].map(key=>[key,config.platform?.features?.[key]]))}));
    process.exit(0);
   }
  }
 }catch{/* Retry temporary network/startup failures without logging responses. */}
 if(attempt%6===0)console.log(JSON.stringify({waiting:true,observedVersion:observed,attempt}));
 await new Promise(resolve=>setTimeout(resolve,10000));
}
console.error(JSON.stringify({healthy:false,observedVersion:observed,expectedRevision:revision}));
process.exit(1);
