import { registerTranslate } from './translate-routes.js';
import { registerDev } from './dev-routes.js';
import { quietNow } from '../family-schedule.js';
import { registerCloud } from './cloud-routes.js';
import { createHubData } from './hub-data.js';
import rateLimit from 'express-rate-limit';
import { BEYOND_FEATURES, beyondAccess } from './policy.js';
import { beyondSchemaReady } from './migrations.js';
import { createHubStore, HUB_LIMITS } from './layouts.js';

// Call only AFTER authentication, completed-profile and family middleware.
// No import of api.js/db.js: dependency injection keeps the migration/store testable.
export function registerBeyond(api, { db, policy, platform, betaGrant, cloudInvites, emitToUser, hubSources, cloudSources, devSources, translateSources }) {
  const store = createHubStore(db);
  const data = hubSources ? createHubData({db,...hubSources}) : null;
  const available = () => policy.schemaEnabled && beyondSchemaReady(db);
  function eligible(req, key) {
    return beyondAccess(key, {
      userId: req.user.id, betaAccess: !!betaGrant(req.session?.id, req.user.id),
      features: platform().features, policy,
    });
  }
  function access(req, key) {
    return eligible(req, key) && (key !== 'limo_cloud_enabled' || !!cloudInvites?.grant(req.user.id));
  }
  const canRedeemCloud = req => !!cloudStore && eligible(req, 'limo_cloud_enabled') && beyondSchemaReady(db, 2);
  if (cloudInvites) api.post('/beyond/cloud-invites/redeem', cloudInvites.limiter, (req, res) => {
    if (!canRedeemCloud(req)) return res.status(403).json({ error: 'feature_off' });
    const grant = cloudInvites.redeem(req.user.id, req.body?.code);
    if (!grant) return res.status(400).json({ error: 'cloud_bad_invite' });
    res.json(grant);
  });
  api.get('/beyond/status', (req, res) => {
    res.set('Cache-Control', 'no-store').json({
      schemaReady: available(),
      features: Object.fromEntries(Object.keys(BEYOND_FEATURES).map(key => [key, access(req, key) && available()])),
      modules: {
        hub: { status: 'partial', settingsAvailable: access(req, 'limo_hub_enabled') && available(), interfaceAvailable: !!data, widgets: {...data?.capabilities,cloud:!!cloudStore&&access(req,'limo_cloud_enabled')&&beyondSchemaReady(db,2)} },
        cloud: { status: 'partial', available:canRedeemCloud(req)&&access(req,'limo_cloud_enabled'), inviteRequired:canRedeemCloud(req)&&!cloudInvites?.grant(req.user.id) },
        dev: { status:'partial', available:!!dev&&access(req,'limo_dev_enabled')&&beyondSchemaReady(db,3), webhooksAvailable:!!dev?.hooks.available, sdkAvailable:!!dev?.apps.available },
        translate: { status:translate?.configured?'partial':'infrastructure_required', available:!!translate&&access(req,'limo_translate_enabled')&&beyondSchemaReady(db,4), configured:!!translate?.configured, provider:translate?.providerName||null,external:translate?.external??true },
      },
    });
  });
  const limiter = rateLimit({ windowMs: 60000, limit: 90, standardHeaders: 'draft-7', legacyHeaders: false,
    keyGenerator: req => `beyond:${req.user.id}`, message: { error: 'too_many_requests' } });
  api.use('/beyond/hub', limiter, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!access(req, 'limo_hub_enabled')) return res.status(403).json({ error: 'feature_off' });
    if (!available()) return res.status(503).json({ error: 'beyond_schema_required' });
    next();
  });
  const wrap = fn => (req, res, next) => {
    try { fn(req, res); }
    catch (error) {
      if (!error.code?.startsWith('hub_')) return next(error);
      res.status(error.status).json({ error: error.code, ...(error.current !== undefined ? { current: error.current } : {}) });
    }
  };
  const changed = uid => emitToUser(uid, 'hub:changed', { scope: 'settings' });
  api.get('/beyond/hub/widgets/:type', wrap((req,res) => {
    if(req.params.type==='cloud'){if(!cloudStore||!access(req,'limo_cloud_enabled')||!beyondSchemaReady(db,2))return res.status(503).json({error:'hub_widget_unavailable'});return res.json({quota:cloudStore.quota(req.user.id),...cloudStore.list(req.user.id,{section:'recent'})});}
    if(!data) return res.status(503).json({error:'hub_widget_unavailable'});
    res.json(data.load(req.params.type,req.user,req.query));
  }));
  api.get('/beyond/hub/layouts', wrap((req, res) => res.json({ layouts: store.list(req.user.id), defaults: store.defaults(), limits: HUB_LIMITS })));
  api.put('/beyond/hub/layouts/:id', wrap((req, res) => {
    const layout = store.save(req.user.id, req.params.id, req.body);
    changed(req.user.id); res.json(layout);
  }));
  api.delete('/beyond/hub/layouts/:id', wrap((req, res) => {
    store.remove(req.user.id, req.params.id, req.body?.version);
    changed(req.user.id); res.json({ ok: true });
  }));
  api.get('/beyond/hub/preferences', wrap((req, res) => res.json(store.preferences(req.user.id))));
  api.put('/beyond/hub/preferences', wrap((req, res) => {
    const preferences = store.savePreferences(req.user.id, req.body);
    changed(req.user.id); res.json(preferences);
  }));
  const gate=key=>(req,res,next)=>{res.set('Cache-Control','no-store');if(!access(req,key))return res.status(403).json({error:'feature_off'});if(!available())return res.status(503).json({error:'beyond_schema_required'});next();};
  api.use('/beyond/cloud',limiter);
  const cloudStore=cloudSources?registerCloud(api,{db,...cloudSources,gate,emitToUser}):null;

  api.use('/beyond/dev',limiter);
  const enabledFor=uid=>{const owner=db.prepare('SELECT banned FROM users WHERE id=?').get(uid);if(!owner||owner.banned)return false;const p=devSources?.familyPolicy(uid);return !p?.bots&&!p?.paused&&(!p||!quietNow(p))&&beyondAccess('limo_dev_enabled',{userId:uid,betaAccess:!!betaGrant(null,uid),features:platform().features,policy});};
  const dev=devSources?registerDev(api,{db,...devSources,gate,enabledFor,globalEnabled:()=>policy.schemaEnabled&&!policy.disabled&&platform().features.limo_dev_enabled===true}):null;

  const translate=translateSources?registerTranslate(api,{db,...translateSources,gate}):null;

}
