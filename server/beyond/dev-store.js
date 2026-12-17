import crypto from 'node:crypto';
export const DEV_SCOPES=Object.freeze(['bot:read','bot:updates','bot:send','bot:edit','bot:delete','bot:commands','user:read','theme:read','settings:write','notifications']);
export const METHOD_SCOPE=Object.freeze({getMe:'bot:read',getUpdates:'bot:updates',sendMessage:'bot:send',editMessageText:'bot:edit',deleteMessage:'bot:delete',answerCallbackQuery:'bot:send',setMyCommands:'bot:commands',getMyCommands:'bot:read'});
export const devError=(code,status=400)=>Object.assign(new Error(code),{code,status});
export const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const uuid=()=>crypto.randomUUID();
const scopes=value=>{if(!Array.isArray(value)||value.length>DEV_SCOPES.length||value.some(s=>!DEV_SCOPES.includes(s)))throw devError('dev_bad_scopes');return [...new Set(value)];};
function text(v,max){if(typeof v!=='string'||v.length>max||/[\x00-\x08]/.test(v))throw devError('dev_bad_project');return v.trim();}
export function publicAppUrl(value){if(!value)return '';let url;try{url=new URL(value);}catch{throw devError('dev_bad_url');}if(url.protocol!=='https:'||url.username||url.password||url.hash||!url.hostname.includes('.')||/^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname)||url.hostname.startsWith('[')||/\.(localhost|local|internal)$/.test(url.hostname))throw devError('dev_bad_url');return url.href;}
export function createDevStore(db,{clock=Date.now,enabledFor=()=>false}={}){
 const q=sql=>db.prepare(sql);
 const decode=p=>p?{id:p.id,ownerId:p.owner_id,botId:p.bot_id,kind:p.kind,name:p.name,description:p.description,url:p.url,origins:JSON.parse(p.origins),scopes:JSON.parse(p.scopes),status:p.status,rejection:p.rejection,revision:p.revision,createdAt:p.created_at,updatedAt:p.updated_at}:null;
 function project(uid,id){const p=q('SELECT * FROM beyond_dev_projects WHERE owner_id=? AND id=?').get(uid,id);if(!p)throw devError('dev_not_found',404);return decode(p);}
 function writeVersion(p,actor,status,reason=''){q('INSERT INTO beyond_dev_reviews(project_id,actor_id,status,reason,created_at) VALUES(?,?,?,?,?)').run(p.id,actor,status,reason,clock());}
 function validate(input){const name=text(input.name,80);if(!name)throw devError('dev_bad_project');const url=publicAppUrl(input.url||''),origins=input.origins||[];if(!Array.isArray(origins)||origins.length>20)throw devError('dev_bad_url');for(const origin of origins){try{if(typeof origin!=='string'||new URL(publicAppUrl(origin)).origin!==origin)throw Error();}catch{throw devError('dev_bad_url');}}if(url&&!origins.includes(new URL(url).origin))throw devError('dev_bad_url');return {name,description:text(input.description||'',1000),url,origins,scopes:scopes(input.scopes||[])};}
 return {
  project,
  list(uid){return q('SELECT * FROM beyond_dev_projects WHERE owner_id=? ORDER BY updated_at DESC LIMIT 100').all(uid).map(decode);},
  bots(uid){return q('SELECT b.user_id id,u.username,u.name,u.bio description FROM bots b JOIN users u ON u.id=b.user_id WHERE b.owner_id=? LIMIT 100').all(uid);},
  create(uid,input){const v=validate(input);if(!['bot','miniapp','integration'].includes(input.kind))throw devError('dev_bad_project');if(q('SELECT count(*) n FROM beyond_dev_projects WHERE owner_id=?').get(uid).n>=100)throw devError('dev_project_limit',409);
   const botId=input.kind==='bot'?input.botId:null;if(input.kind==='bot'&&(!Number.isSafeInteger(botId)||!q('SELECT 1 FROM bots WHERE user_id=? AND owner_id=?').get(botId,uid)))throw devError('dev_not_found',404);
   if(botId&&q('SELECT 1 FROM beyond_dev_projects WHERE bot_id=?').get(botId))throw devError('dev_bot_linked',409);
   const id=uuid(),time=clock();q('INSERT INTO beyond_dev_projects(id,owner_id,bot_id,kind,name,description,url,origins,scopes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,uid,botId,input.kind,v.name,v.description,v.url,JSON.stringify(v.origins),JSON.stringify(v.scopes),time,time);return project(uid,id);
  },
  update(uid,id,input){const p=project(uid,id);if(p.revision!==input.revision)throw devError('dev_conflict',409);const v=validate(input);const next=input.status||'draft';const transitions={draft:['draft','testing','archived'],testing:['draft','testing','review','archived'],review:['draft','review','archived'],approved:['draft','approved','published','archived'],published:['draft','published','archived'],rejected:['draft','testing','rejected','archived'],suspended:['suspended','archived'],archived:['archived','draft']};
   if(!transitions[p.status]?.includes(next))throw devError('dev_bad_status',403);
   if(['review','published'].includes(next)&&p.kind==='miniapp'&&!v.url)throw devError('dev_bad_url');
   if(['approved','published'].includes(next)&&JSON.stringify([v.name,v.description,v.url,v.origins,v.scopes])!==JSON.stringify([p.name,p.description,p.url,p.origins,p.scopes]))throw devError('dev_review_required',409);
   q('UPDATE beyond_dev_projects SET name=?,description=?,url=?,origins=?,scopes=?,status=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').run(v.name,v.description,v.url,JSON.stringify(v.origins),JSON.stringify(v.scopes),next,clock(),id,input.revision);writeVersion(p,uid,next);return project(uid,id);
  },
  keys(uid,id){project(uid,id);return q('SELECT id,label,scopes,created_at createdAt,expires_at expiresAt,last_used lastUsed,revoked_at revokedAt FROM beyond_dev_keys WHERE project_id=? ORDER BY created_at DESC LIMIT 100').all(id).map(k=>({...k,scopes:JSON.parse(k.scopes)}));},
  createKey(uid,id,input){const p=project(uid,id),permissions=scopes(input.scopes);if(permissions.some(s=>!p.scopes.includes(s)))throw devError('dev_bad_scopes',403);if(!Number.isSafeInteger(input.expiresAt)||input.expiresAt<=clock()||input.expiresAt>clock()+366*86400000)throw devError('dev_bad_expiry');if(q('SELECT count(*) n FROM beyond_dev_keys WHERE project_id=? AND revoked_at IS NULL').get(id).n>=20)throw devError('dev_key_limit',409);
   const keyId=uuid(),secret='ldev_'+crypto.randomBytes(32).toString('base64url');q('INSERT INTO beyond_dev_keys(id,project_id,hash,label,scopes,created_at,expires_at) VALUES(?,?,?,?,?,?,?)').run(keyId,id,digest(secret),text(input.label||'API key',80),JSON.stringify(permissions),clock(),input.expiresAt);return {id:keyId,key:secret,scopes:permissions,expiresAt:input.expiresAt};
  },
  revoke(uid,id,keyId){project(uid,id);q('UPDATE beyond_dev_keys SET revoked_at=? WHERE id=? AND project_id=?').run(clock(),keyId,id);},
  rotate(uid,id,keyId,input){project(uid,id);const old=q('SELECT 1 FROM beyond_dev_keys WHERE id=? AND project_id=? AND revoked_at IS NULL').get(keyId,id);if(!old)throw devError('dev_not_found',404);db.exec('BEGIN IMMEDIATE');try{this.revoke(uid,id,keyId);const key=this.createKey(uid,id,input);db.exec('COMMIT');return key;}catch(e){db.exec('ROLLBACK');throw e;}},
  authenticate(raw,method){if(typeof raw!=='string'||!/^ldev_[A-Za-z0-9_-]{43}$/.test(raw)||!Object.hasOwn(METHOD_SCOPE,method))return null;
   const k=q('SELECT k.*,p.owner_id,p.bot_id,p.status,p.scopes project_scopes FROM beyond_dev_keys k JOIN beyond_dev_projects p ON p.id=k.project_id WHERE k.hash=? AND k.revoked_at IS NULL AND k.expires_at>?').get(digest(raw),clock());
   if(!k||!k.bot_id||!['testing','published'].includes(k.status)||!enabledFor(k.owner_id)||!JSON.parse(k.scopes).includes(METHOD_SCOPE[method])||!JSON.parse(k.project_scopes).includes(METHOD_SCOPE[method]))return null;
   const bot=q('SELECT b.*,u.* FROM bots b JOIN users u ON u.id=b.user_id WHERE b.user_id=? AND b.owner_id=? AND u.banned=0').get(k.bot_id,k.owner_id);if(!bot)return null;
   q('UPDATE beyond_dev_keys SET last_used=? WHERE id=?').run(clock(),k.id);return {bot,keyId:k.id,projectId:k.project_id};
  },
  metric(projectId,{status=200,ms=0}={}){const day=new Date(clock()).toISOString().slice(0,10);q(`INSERT INTO beyond_dev_metrics(project_id,day,requests,errors,limited,total_ms) VALUES(?,?,1,?,?,?) ON CONFLICT(project_id,day) DO UPDATE SET requests=requests+1,errors=errors+excluded.errors,limited=limited+excluded.limited,total_ms=total_ms+excluded.total_ms`).run(projectId,day,Number(status>=400),Number(status===429),ms);},
  metrics(uid,id){project(uid,id);return q('SELECT day,requests,errors,limited,total_ms totalMs FROM beyond_dev_metrics WHERE project_id=? ORDER BY day DESC LIMIT 30').all(id);},
  versions(uid,id){project(uid,id);return q('SELECT id,version,url,notes,created_at createdAt FROM beyond_dev_versions WHERE project_id=? ORDER BY created_at DESC LIMIT 50').all(id);},
  addVersion(uid,id,input){const p=project(uid,id);if(q('SELECT count(*) n FROM beyond_dev_versions WHERE project_id=?').get(id).n>=50)throw devError('dev_version_limit',409);const version=text(input.version,40),url=publicAppUrl(input.url||p.url);if(!/^[a-zA-Z0-9._-]{1,40}$/.test(version))throw devError('dev_bad_version');if(q('SELECT 1 FROM beyond_dev_versions WHERE project_id=? AND version=?').get(id,version))throw devError('dev_version_exists',409);q('INSERT INTO beyond_dev_versions VALUES(?,?,?,?,?,?)').run(uuid(),id,version,url,text(input.notes||'',2000),clock());},
  reviewList(){return q("SELECT p.*,u.username FROM beyond_dev_projects p JOIN users u ON u.id=p.owner_id WHERE p.status='review' ORDER BY p.updated_at LIMIT 100").all().map(p=>({...decode(p),username:p.username}));},
  moderate(actor,id,input){const p=q('SELECT * FROM beyond_dev_projects WHERE id=?').get(id);if(!p)throw devError('dev_not_found',404);if(!['approved','rejected','suspended'].includes(input.status)||input.status!=='suspended'&&p.status!=='review')throw devError('dev_bad_status');const reason=text(input.reason||'',1000);if(input.status!=='approved'&&!reason)throw devError('dev_reason_required');q('UPDATE beyond_dev_projects SET status=?,rejection=?,revision=revision+1,updated_at=? WHERE id=?').run(input.status,reason,clock(),id);writeVersion(p,actor,input.status,reason);},
 };
}
