import {createMiniAppService,setMiniAppService} from './dev-sdk.js';
import {createDevStore,DEV_SCOPES,devError} from './dev-store.js';
import {createWebhookService} from './dev-webhooks.js';
import {beyondSchemaReady} from './migrations.js';
export function registerDev(api,{db,config,gate,enabledFor,setDevBotBridge,familyPolicy,blockedBetween,themeFor,globalEnabled}){
 const store=createDevStore(db,{enabledFor});
 const apps=createMiniAppService(db,{config:config.miniapps,parentOrigin:config.appOrigin,enabledFor,allowedUser:(uid,owner)=>!blockedBetween(uid,owner)&&!familyPolicy(uid)?.games,themeFor});
 setMiniAppService(apps);
 const hooks=createWebhookService(db,{key:process.env.BEYOND_DEV_ENCRYPTION_KEY,store,enabledFor,active:globalEnabled});
 api.use('/beyond/dev',gate('limo_dev_enabled'),(req,res,next)=>{if(familyPolicy(req.user.id)?.bots)return res.status(403).json({error:'family_restricted'});if(!beyondSchemaReady(db,3))return res.status(503).json({error:'beyond_schema_required'});next();});
 const wrap=fn=>async(req,res,next)=>{try{await fn(req,res);}catch(e){if(!e.code?.startsWith('dev_'))return next(e);res.status(e.status||400).json({error:e.code});}};
 api.get('/beyond/dev',wrap((req,res)=>res.json({projects:store.list(req.user.id),bots:store.bots(req.user.id),scopes:DEV_SCOPES,webhooksAvailable:hooks.available})));
 api.post('/beyond/dev/projects',wrap((req,res)=>res.json(store.create(req.user.id,req.body))));
 api.put('/beyond/dev/projects/:id',wrap((req,res)=>res.json(store.update(req.user.id,req.params.id,req.body))));
 api.get('/beyond/dev/projects/:id/keys',wrap((req,res)=>res.json({keys:store.keys(req.user.id,req.params.id)})));
 api.post('/beyond/dev/projects/:id/keys',wrap((req,res)=>res.json(store.createKey(req.user.id,req.params.id,req.body))));
 api.delete('/beyond/dev/projects/:id/keys/:key',wrap((req,res)=>{store.revoke(req.user.id,req.params.id,req.params.key);res.json({ok:true});}));
 api.post('/beyond/dev/projects/:id/keys/:key/rotate',wrap((req,res)=>res.json(store.rotate(req.user.id,req.params.id,req.params.key,req.body))));
 api.get('/beyond/dev/projects/:id/metrics',wrap((req,res)=>res.json({metrics:store.metrics(req.user.id,req.params.id)})));
 api.get('/beyond/dev/projects/:id/versions',wrap((req,res)=>res.json({versions:store.versions(req.user.id,req.params.id)})));
 api.post('/beyond/dev/projects/:id/versions',wrap((req,res)=>{store.addVersion(req.user.id,req.params.id,req.body);res.json({ok:true});}));
 api.get('/beyond/dev/projects/:id/webhook',wrap((req,res)=>res.json({webhook:hooks.config(req.user.id,req.params.id),deliveries:hooks.history(req.user.id,req.params.id),available:hooks.available})));
 api.put('/beyond/dev/projects/:id/webhook',wrap(async(req,res)=>res.json(await hooks.configure(req.user.id,req.params.id,req.body))));
 api.delete('/beyond/dev/projects/:id/webhook',wrap((req,res)=>{hooks.remove(req.user.id,req.params.id);res.json({ok:true});}));
 api.post('/beyond/dev/projects/:id/webhook/test',wrap((req,res)=>{const id=hooks.test(req.user.id,req.params.id);if(!id)throw devError('dev_webhook_unconfigured',409);res.json({eventId:id});}));
 api.get('/beyond/dev/catalog',wrap((req,res)=>res.json({apps:apps.catalog(req.user.id),available:apps.available})));
 api.post('/beyond/dev/apps/:id/launch',wrap((req,res)=>res.json(apps.launch(req.user.id,req.params.id,req.body,req.session.id))));
 api.delete('/beyond/dev/apps/:id/consent',wrap((req,res)=>{apps.revoke(req.user.id,req.params.id);res.json({ok:true});}));
 api.get('/beyond/dev/docs',wrap((_req,res)=>res.json({version:'1',botEndpoint:'/bot/:method',authorization:'Bearer project key',methods:{getMe:{scope:'bot:read',changesData:false},getUpdates:{scope:'bot:updates',changesData:true},sendMessage:{scope:'bot:send',changesData:true},editMessageText:{scope:'bot:edit',changesData:true},deleteMessage:{scope:'bot:delete',changesData:true},getMyCommands:{scope:'bot:read',changesData:false},setMyCommands:{scope:'bot:commands',changesData:true}},events:['message.received','test'],sdkAvailable:apps.available})));
 setDevBotBridge?.({authenticate:(raw,method)=>beyondSchemaReady(db,3)?store.authenticate(raw,method):null,metric:(pid,data)=>store.metric(pid,data),message:(botId,chatId,message)=>{if(beyondSchemaReady(db,3))hooks.message(botId,chatId,message);}});
 // Without a configured encryption key, no worker or private payload queue starts.
 if(hooks.available&&config.beyond.schemaEnabled&&beyondSchemaReady(db,3))hooks.start();
 return {store,hooks,apps};
}
