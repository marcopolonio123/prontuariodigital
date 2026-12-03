import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const html=await readFile(new URL('../../public/memed-sandbox.html',import.meta.url),'utf8');
const script=html.match(/<script>([\s\S]*)<\/script>/)[1];
const nonce='01234567-89ab-4def-8123-456789abcdef';
const origin='https://mydoctor.test';
const sent=[],scripts=[],buttons=[],events={},commands=[];
const status={textContent:''};
const parent={postMessage:(data,target)=>sent.push({data,target})};
let messageListener;
const context={
  location:{origin,hash:'#'+nonce},parent,
  document:{getElementById:()=>status,createElement:tag=>({tag,dataset:{}}),head:{appendChild:s=>scripts.push(s)},body:{appendChild:b=>buttons.push(b)}},
  setTimeout:()=>1,clearTimeout:()=>{},
  MdSinapsePrescricao:{event:{add:(name,callback)=>events[name]=callback}},
  MdHub:{event:{add:(name,callback)=>{assert.equal(events[name],undefined,'Duplicate listener');events[name]=callback}},command:{send:async(module,name,payload)=>commands.push({module,name,payload})},module:{show:async module=>commands.push({show:module})}},
};context.window=context;context.window.parent=parent;context.window.addEventListener=(_,callback)=>messageListener=callback;
vm.runInNewContext(script,context);
assert.equal(sent[0].data.kind,'loaded');
const session={token:'fixture-token',scriptUrl:'https://integrations.memed.com.br/modulos/plataforma.sinapse-prescricao/build/sinapse-prescricao.min.js',patient:{idExterno:'fixture',nome:'Paciente Ficticio'}};
const initialize={source:parent,origin,data:{nonce,kind:'initialize',session}};
messageListener({...initialize,origin:'https://attacker.test'});assert.equal(scripts.length,0);
messageListener({...initialize,source:{}});assert.equal(scripts.length,0);
messageListener(initialize);messageListener(initialize);assert.equal(scripts.length,1);
assert.equal(scripts[0].dataset.token,'fixture-token');
scripts[0].onload();
await events['core:moduleInit']({name:'plataforma.prescricao'});
await events['core:moduleInit']({name:'plataforma.prescricao'});
assert.equal(buttons.length,1);
await buttons[0].onclick();await buttons[0].onclick();
assert.equal(scripts.length,1);assert.equal(commands.filter(c=>c.show).length,2);
assert.ok(commands.find(c=>c.name==='setPaciente').payload===session.patient);
events.prescricaoImpressa({prescricao:{id:123,paciente:{cpf:'do-not-forward'},signed:1,medicamentos:['do-not-forward']}});
const emitted=sent.find(m=>m.data.kind==='emitted').data;
assert.equal(emitted.prescriptionId,'123');assert.ok(!JSON.stringify(emitted).includes('do-not-forward'));assert.equal(emitted.signed,undefined);
events.prescricaoExcluida(123);assert.equal(sent.at(-1).data.kind,'deleted');
events.prescricaoExcluida({id:123});assert.equal(sent.at(-1).data.prescriptionId,'123');
events.prescricaoImpressa({prescricao:{id:'../../secret'}});assert.equal(sent.at(-1).data.kind,'error');
assert.ok(sent.every(m=>m.target===origin));
console.log('Memed frame: origin/source binding, single script/listeners, repeated opening, patient setup and minimal emission/deletion messages passed.');
