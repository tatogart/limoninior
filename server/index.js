import { steamAvatarHosts } from './steam.js';
import {miniAppApi} from './beyond/dev-sdk.js';
import {betaRouter,betaGrant,requireBeta,setBetaNotifier,preferredClient,rememberClient} from './beta.js';
import { retireIsraelFlag } from './retire-israel-flag.js';
import {startHousekeeping} from './housekeeping.js';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { q, now } from './db.js';
import { checkOrigin, requireAuth, sessionFromCookie, isAdminUser } from './auth.js';
import { api, pushMe, officialNewsChannel, announceReleasedUpdates } from './api.js';
import { botApi } from './bots.js';
import { admin,consumeAdminEntry } from './admin.js';
import { serveMedia } from './media.js';
import { initRealtime } from './realtime.js';
import { ipBanGuard } from './ipban.js';

retireIsraelFlag();
setBetaNotifier(pushMe);
const app = express();
startHousekeeping();
const pub = path.join(config.root, 'public');
const wsOrigin = config.appOrigin.replace(/^http/, 'ws');

app.disable('x-powered-by');
app.set('trust proxy', /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://accounts.google.com/gsi/client'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://accounts.google.com/gsi/style'],
      frameSrc: ["'self'",'https://accounts.google.com/gsi/',...config.miniapps.origins],
      connectSrc: ["'self'", wsOrigin, 'https://accounts.google.com/gsi/'],
      imgSrc: ["'self'", 'data:', 'blob:', ...steamAvatarHosts.map(host => 'https://' + host)],
      mediaSrc: ["'self'", 'blob:', 'data:'],
      fontSrc: ["'self'"],
      workerSrc: ["'self'"],
      manifestSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      ...(config.isProd ? { upgradeInsecureRequests: [] } : {}),
    },
  },
  // Google sign-in popup needs to talk back to the opener window.
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  crossOriginEmbedderPolicy: false,
  strictTransportSecurity: config.isProd ? { maxAge: 63072000, includeSubDomains: true } : false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));
app.use((req, res, next) => {
  res.set('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=(self), payment=(), usb=()');
  next();
});

app.get('/healthz', (req, res) => res.json({ ok: true }));
app.use(ipBanGuard);

const globalLimiter = rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false });

app.use('/api', globalLimiter, checkOrigin, express.json({ limit: '64kb' }), (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api/admin', admin);
app.use('/api/beta',betaRouter(api));
app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

// Bot HTTP API (token auth, no cookies): /bot<token>/<method>
app.use(botApi);
app.use('/miniapps',miniAppApi);
app.get('/media/:name', requireAuth, serveMedia);

app.get('/vendor/socket.io.esm.min.js', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(config.root, 'node_modules/socket.io/client-dist/socket.io.esm.min.js'));
});

// The admin page is only served to the admin; everyone else gets the normal app.
app.get('/control/:token',(req,res)=>{const r=sessionFromCookie(req.headers.cookie);res.set('Cache-Control','no-store');if(!r||!isAdminUser(r.user)||!config.adminTotpSecret||!consumeAdminEntry(req.params.token,r.session.id))return res.status(404).end();res.sendFile(path.join(pub,'admin.html'));});
app.get(['/admin','/admin.html'],(req,res)=>res.status(404).end());
app.get('/privacy', (req, res) => res.sendFile(path.join(pub, 'privacy.html')));
app.get('/help', (req, res) => res.sendFile(path.join(pub, 'help.html')));
app.get('/partners', (req, res) => res.sendFile(path.join(pub, 'partners.html')));
app.get(['/download','/download.html'],(_req,res)=>res.redirect(302,'/'));
app.get('/news',(_req,res)=>{const channel=officialNewsChannel();res.redirect(302,'/@'+encodeURIComponent(channel.username));});
app.get('/about', (req, res) => res.sendFile(path.join(pub, 'about.html')));

app.get('/.well-known/assetlinks.json',(_req,res)=>{res.set('Cache-Control','public, max-age=300');res.type('application/json').sendFile(path.join(pub,'.well-known','assetlinks.json'),{dotfiles:'allow'});});

// Beta is a separate guarded client; no normal-app fallback may expose its files.
app.get(['/beta','/beta/'],(req,res)=>{const current=sessionFromCookie(req.headers.cookie);if(current?.user.password_change_required)return res.redirect(302,'/?server=main');const access=current&&betaGrant(current.session.id,current.user.id);if(access)rememberClient(current.user.id,'beta');res.set('Cache-Control','no-store');res.sendFile(path.join(config.root,'beta',access?'index.html':'gate.html'));});
app.get(['/','/index.html'],(req,res)=>{
 const current=sessionFromCookie(req.headers.cookie);res.set('Cache-Control','no-store');
 if(current){
  if(req.query.server==='main')rememberClient(current.user.id,'main');
  else if(!current.user.password_change_required&&!Object.keys(req.query).length&&preferredClient(current.user.id)==='beta'&&betaGrant(current.session.id,current.user.id))return res.redirect(302,'/beta');
 }
 res.sendFile(path.join(pub,'index.html'));
});
app.use('/beta/assets',requireAuth,requireBeta,express.static(path.join(config.root,'beta/assets'),{index:false,setHeaders:res=>res.set('Cache-Control','no-store')}));
app.use('/beta',(_req,res)=>res.status(404).end());

app.use(express.static(pub, {
  index: 'index.html',
  setHeaders(res, file) {
    // Icons rarely change; everything else revalidates via ETag so deploys apply instantly.
    res.set('Cache-Control', file.includes(`${path.sep}icons${path.sep}`) ? 'public, max-age=86400' : 'no-cache');
  },
}));

// SPA fallback (e.g. /@username links).
app.use((req, res, next) => {
  if (req.method !== 'GET' || !req.accepts('html')) return next();
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(pub, 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(err.status && err.status < 500 ? err.status : 500).json({ error: err.status && err.status < 500 ? 'bad_request' : 'server_error' });
});

// Housekeeping: drop expired sessions hourly.
setInterval(() => q('DELETE FROM sessions WHERE expires_at < ?').run(now()), 3600_000).unref();

const server = http.createServer(app);
initRealtime(server, app.get('trust proxy fn'));
server.listen(config.port, config.host, () => {
  try { announceReleasedUpdates(); } catch (error) { console.error('News announcement failed:',error.message); }
  console.log(`Limochat listening on http://${config.host}:${config.port} (origin ${config.appOrigin})`);
  if (config.devLogin) console.log('DEV LOGIN is enabled — do not use in production');
  if (!config.adminEmails.length || !config.adminTotpSecret) console.log('Admin panel disabled (set ADMIN_EMAILS and ADMIN_TOTP_SECRET)');
});
