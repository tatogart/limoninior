import {createDevStore} from './dev-store.js';import {beyondSchemaReady} from './migrations.js';
export function registerDevAdmin(admin,{db,config,platform,audit}){
 const store=createDevStore(db);
 admin.use('/beyond/dev',(req,res,next)=>{if(config.beyond.disabled||!config.beyond.schemaEnabled||platform().features.limo_dev_enabled!==true)return res.status(403).json({error:'feature_off'});if(!beyondSchemaReady(db,3))return res.status(503).json({error:'beyond_schema_required'});next();});
 admin.get('/beyond/dev/reviews',(_req,res)=>res.json({projects:store.reviewList()}));
 admin.post('/beyond/dev/projects/:id/review',(req,res,next)=>{try{store.moderate(req.user.id,req.params.id,req.body);audit(req.user.id,req.ip,'dev_review',{id:req.params.id,status:req.body.status});res.json({ok:true});}catch(e){if(!e.code?.startsWith('dev_'))return next(e);res.status(e.status||400).json({error:e.code});}});
}
