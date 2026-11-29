import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
test('Independent feature screens have complete local imports after dashboard removal',()=>{
 const directory=fileURLToPath(new URL('../public/js/beyond/',import.meta.url));
 assert.equal(fs.existsSync(path.join(directory,'hub.js')),false);
 assert.equal(fs.existsSync(path.join(directory,'widget-registry.js')),false);
 for(const name of fs.readdirSync(directory).filter(name=>name.endsWith('.js'))){
  const source=fs.readFileSync(path.join(directory,name),'utf8');
  for(const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)){
   assert.ok(fs.statSync(path.resolve(directory,match[1]),{throwIfNoEntry:false})?.isFile(),name+' imports a missing local module');
  }
 }
});
