'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const recovery=require('../preview/v1.3.0/formal/t12/recovery.js');
const sha256=raw=>createHash('sha256').update(raw).digest('hex');

function compile(read,sequence,revoked=[]) {
  const manifest=recovery.checkManifest(JSON.parse(read('manifest.json')));
  const documents=Object.fromEntries(Object.entries(manifest.files).map(([kind,name])=>[kind,JSON.parse(read(name))]));
  recovery.validateContent(manifest,documents);
  const raw=JSON.stringify({manifest,documents})+'\n';
  const descriptor=recovery.checkChannel({protocolVersion:1,schemaVersion:manifest.schemaVersion,
    releaseStatus:manifest.releaseStatus,contentVersion:manifest.contentVersion,sequence,sha256:sha256(raw),revoked});
  return {descriptor,raw};
}

function filesFor({descriptor,raw},{bundled=false}={}) {
  recovery.checkChannel(descriptor);
  assert.equal(sha256(raw),descriptor.sha256);
  const files=new Map([
    ['channel.json',JSON.stringify(descriptor,null,2)+'\n'],
    ['packages/'+descriptor.sha256+'.json',raw]
  ]);
  if(bundled) files.set('bundled.json',JSON.stringify({descriptor,raw})+'\n');
  return files;
}

if(require.main===module) {
  const [source,out,seq,...revoked]=process.argv.slice(2);
  assert.ok(source&&out&&/^\d+$/.test(seq||'')&&path.isAbsolute(out),
    'Usage: node scripts/build-t12-content.cjs <source content directory> <new absolute output directory> <publish sequence> [revoked hash ...]');
  const root=path.resolve(__dirname,'..');
  assert.ok(path.relative(root,out).startsWith('..'+path.sep), 'Output must be outside the checkout');
  const target=path.resolve(out);
  assert.ok(!fs.existsSync(target),'Output must be a new directory; publish versioned payload before channel');
  const release=compile(name=>fs.readFileSync(path.join(source,name),'utf8'),Number(seq),revoked);
  for (const [name,raw] of filesFor(release)) {
    const file=path.join(target,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,raw,{flag:'wx'});
  }
  console.log(JSON.stringify(release.descriptor));
}
module.exports={compile,filesFor,sha256};
