import rateLimit from 'express-rate-limit';
import {TranslationProvider} from './translate-provider.js';import {createTranslationService} from './translate-service.js';import {beyondSchemaReady} from './migrations.js';
export function registerTranslate(api,{db,config,gate,familyPolicy}){
 const provider=new TranslationProvider(config.translation),service=createTranslationService(db,{provider,familyPolicy});
 api.use('/beyond/translate',gate('limo_translate_enabled'),(req,res,next)=>{if(!beyondSchemaReady(db,4))return res.status(503).json({error:'beyond_schema_required'});next();});
 const limit=rateLimit({windowMs:60000,limit:30,standardHeaders:'draft-7',legacyHeaders:false,keyGenerator:req=>'translate:'+req.user.id,message:{error:'translation_rate_limited'}});
 const wrap=fn=>async(req,res,next)=>{const controller=new AbortController(),closed=()=>controller.abort();res.on('close',closed);try{await fn(req,res,controller.signal);}catch(e){if(!e.code?.startsWith('translation_'))return next(e);if(!res.destroyed)res.status(e.status||400).json({error:e.code});}finally{res.off('close',closed);}};
 api.get('/beyond/translate/capabilities',wrap(async(_req,res,signal)=>res.json(await service.capabilities(signal))));
 api.get('/beyond/translate/settings',wrap((req,res)=>res.json(service.settings(req.user.id))));
 api.put('/beyond/translate/settings',wrap(async(req,res)=>res.json(await service.saveSettings(req.user.id,req.body))));
 api.post('/beyond/translate/consent',wrap((req,res)=>res.json(service.consent(req.user.id,req.body?.allow))));
 api.get('/beyond/translate/chats/:id',wrap((req,res)=>res.json(service.chatPrefs(req.user.id,Number(req.params.id)))));
 api.put('/beyond/translate/chats/:id',wrap(async(req,res)=>res.json(await service.saveChatPrefs(req.user.id,Number(req.params.id),req.body))));
 api.post('/beyond/translate/messages/:id',limit,wrap(async(req,res,signal)=>res.json(await service.message(req.user.id,Number(req.params.id),{target:req.body?.target,auto:req.body?.auto??false,signal}))));
 api.post('/beyond/translate/text',limit,wrap(async(req,res,signal)=>res.json(await service.text(req.user.id,req.body?.text,req.body?.target,signal))));
 return service;
}
