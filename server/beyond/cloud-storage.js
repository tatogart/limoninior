import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cloudError } from './cloud-store.js';
export function readCloudConfig(env=process.env){
 let raw={};try{raw=JSON.parse(env.BEYOND_CLOUD_QUOTAS||'{}');}catch{/* closed until valid configuration */}
 if(!raw||typeof raw!=='object'||Array.isArray(raw))raw={};
 const quotas=Object.fromEntries(['free','plus','premium','max'].filter(k=>Number.isSafeInteger(raw[k])&&raw[k]>0).map(k=>[k,raw[k]]));
 return Object.freeze({quotas:Object.freeze(quotas),publicLinks:false,resumable:false,antivirus:false,maxVersions:Math.max(1,Math.min(100,Number(env.BEYOND_CLOUD_MAX_VERSIONS)||20)),trashDays:Math.max(1,Math.min(365,Number(env.BEYOND_CLOUD_TRASH_DAYS)||30))});
}
export function sniffCloudMime(buffer){
 if(buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
 if(buffer[0]===255&&buffer[1]===216&&buffer[2]===255)return 'image/jpeg';
 if(/^GIF8[79]a/.test(buffer.subarray(0,6).toString('ascii')))return 'image/gif';
 if(buffer.subarray(0,4).toString()==='RIFF'&&buffer.subarray(8,12).toString()==='WEBP')return 'image/webp';
 if(buffer.subarray(0,5).toString()==='%PDF-')return 'application/pdf';
 if(buffer.subarray(0,4).toString()==='OggS')return 'audio/ogg';
 if(buffer.subarray(4,8).toString()==='ftyp')return 'video/mp4';
 if(buffer.subarray(0,3).toString()==='ID3')return 'audio/mpeg';
 if(buffer.length&&!buffer.includes(0)){try{new TextDecoder('utf-8',{fatal:true}).decode(buffer,{stream:true});return 'text/plain';}catch{}}
 return 'application/octet-stream';
}
export function createCloudStorage(dataDir){
 const root=path.resolve(dataDir);
 function resolve(backend,filename){if(!['cloud','media'].includes(backend)||!/^[a-f0-9]{32}\.[a-z0-9]{1,8}$/.test(filename))throw cloudError('cloud_bad_object');return path.join(root,backend,filename);}
 return {
  resolve,
  adopt(file,maxBytes){if(!file?.path)throw cloudError('no_file');const size=fs.statSync(file.path).size;if(size>maxBytes||size!==file.size)throw cloudError('file_too_large',413);
   const fd=fs.openSync(file.path,'r');const head=Buffer.alloc(Math.min(size,4096));try{fs.readSync(fd,head,0,head.length,0);}finally{fs.closeSync(fd);}
   fs.mkdirSync(path.join(root,'cloud'),{recursive:true});const filename=crypto.randomBytes(16).toString('hex')+'.bin';fs.renameSync(file.path,resolve('cloud',filename));return {backend:'cloud',filename,size,mime:sniffCloudMime(head)};
  },
  discard(blob){if(blob?.backend==='cloud')fs.rmSync(resolve(blob.backend,blob.filename),{force:true});},
 };
}
