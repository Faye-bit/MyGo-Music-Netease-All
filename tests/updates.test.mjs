import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setup, response, deferred, basic} from './helpers.mjs';

const manifest=JSON.parse(readFileSync('plugin/plugin.json'));
const repo='Faye-bit/MyGo-Music-Netease-All';
const release=(tag_name,extra={})=>response({tag_name,draft:false,prerelease:false,...extra});
const check=s=>s.plugin.browse({page:'updates'});
const links=page=>page.sections[0].links;

test('update check stays in account actions and out of both sidebars',async()=>{
  for(const config of [manifest,JSON.parse(readFileSync('plugin.json'))]){
    assert(!config.navigation.some(n=>n.page==='updates'||n.title==='插件更新'));
  }
  const s=await setup(call=>{
    if(call.path==='/api/user/playlist')return response({code:200,playlist:[],more:false});
    if(call.path==='/api/song/like/get')return response({code:200,ids:[]});
    if(call.path==='/repos/'+repo+'/releases/latest')return release('v'+manifest.version);
    return basic(call);
  });
  const account=await s.plugin.browse({page:'sync'});
  const actions=account.sections.find(section=>section.title==='常用操作').links;
  const entries=actions.filter(link=>link.title==='检查更新');
  assert.equal(entries.length,1);
  assert.match((await s.plugin.browse({page:entries[0].page})).title,/已是最新/);
});

test('update requests never include NetEase headers',async()=>{
  assert(manifest.permissions.network.includes('api.github.com'));
  for(const options of [{initial:null},{}]){
    const s=await setup(()=>release('v'+manifest.version),options);
    const result=await check(s);
    assert.match(result.title,/已是最新/);
    assert(result.subtitle.includes(manifest.version));
    const [call]=s.calls;
    assert.equal(call.address,'https://api.github.com/repos/'+repo+'/releases/latest');
    assert.deepEqual(Object.keys(call.init.headers).sort(),['Accept','User-Agent']);
    assert.equal(call.init.redirect,'error');
    assert.equal(s.prompts.length,0);
    await s.plugin.browse({page:links(result)[1].page});
    assert.deepEqual(s.prompts,['https://github.com/'+repo+'/releases/latest']);
  }
});

test('numeric comparison, explicit ZIP action and fixed repository',async()=>{
  const s=await setup(()=>release('v0.10.0',{assets:[{name:'netease-all-0.10.0.zip',size:42,state:'uploaded',browser_download_url:'https://example.invalid'}]}));
  const result=await check(s);
  assert.match(result.title,/发现新版本 0.10.0/);
  assert.equal(s.prompts.length,0);
  await s.plugin.browse({page:links(result).find(x=>x.title.includes('ZIP')).page});
  assert.deepEqual(s.prompts,['https://github.com/'+repo+'/releases/download/v0.10.0/netease-all-0.10.0.zip']);
});

test('no downgrade, prerelease, draft, malformed tag or missing asset download',async()=>{
  for(const [data,title] of [[release('v0.3.2'),/较新/],[release('v1.0.0'),/发现/],
    [release('v1.0.0',{draft:true}),/无法/],[release('v1.0.0',{prerelease:true}),/无法/],
    [release('v1.0.0/../'),/无法/],[response({},[],429),/失败/],[response({},[],500),/失败/]]){
    const page=await check(await setup(()=>data));
    assert.match(page.title,title);
    assert(!links(page).some(x=>x.title.includes('ZIP')));
  }
});

test('concurrent checks share a request, manual refresh recovers after failure',async()=>{
  const gate=deferred();
  const s=await setup((_,{calls})=>calls.length===1?gate.promise:release('v'+manifest.version));
  const pending=Promise.all([check(s),check(s)]);
  gate.reject(Error('private'));
  const [failed]=await pending;
  assert.equal(s.calls.length,1);
  assert(!failed.description.includes('private'));
  const retry=links(failed)[0].page;
  const result=await s.plugin.browse({page:retry});
  assert.match(result.title,/已是最新/);
  assert.notEqual(links(result)[0].page,retry);
  assert.equal(s.calls.length,2);
});
