import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
const {JSDOM}=await import(process.env.JSDOM_MODULE??'jsdom');
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://mydoctor.test'});
global.window=dom.window;global.document=dom.window.document;global.HTMLElement=dom.window.HTMLElement;Object.defineProperty(global,'navigator',{value:dom.window.navigator,configurable:true});global.IS_REACT_ACT_ENVIRONMENT=true;
const require=createRequire(new URL('../../package.json',import.meta.url));const React=require('react'),{createRoot}=require('react-dom/client');const act=React.act??require('react-dom/test-utils').act;
const bundled=await build({stdin:{contents:"export {default as Panel} from './src/ProfessionalAdminPanel';",resolveDir:fileURLToPath(new URL('../../',import.meta.url)),loader:'tsx'},bundle:true,platform:'node',format:'cjs',write:false,external:['react','react-dom','react-dom/*','react/jsx-runtime']});
const module={exports:{}};new Function('require','module','exports',bundled.outputFiles[0].text)(require,module,module.exports);const{Panel}=module.exports;
const row={id:'own',name:'Administrador medico',email:'admin@test.invalid',profession:'Medico',specialty:'Clinica',isOwnProfile:true,verificationStatus:'unverified',registrations:[{id:'reg',council:'CRM',registration:'00000',region:'SP'}],documents:[],history:[],updatedAt:'2026-12-03T12:00:00Z'};
const writes=[];let refreshed=0;
const api={listAdminProfessionals:async()=>[row],decideProfessional:async(id,input)=>{writes.push({id,input});row.verificationStatus='verified';return{status:'verified'}}};
const root=createRoot(document.getElementById('root'));const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
async function click(text){await act(async()=>{[...document.querySelectorAll('button')].find(b=>b.textContent===text).click();await tick()})}
async function fill(element,value){await act(async()=>{Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set.call(element,value);element.dispatchEvent(new window.Event('input',{bubbles:true}));await tick()})}
try{
 await act(async()=>{root.render(React.createElement(Panel,{api,onDecision:()=>refreshed++}));await tick()});
 assert.equal(document.querySelector('select').value,'all');assert.ok(document.body.textContent.includes('Seu cadastro profissional'));
 await click('Analisar');await click('Aprovar');assert.equal(writes.length,0);assert.ok(document.body.textContent.includes('Confirme que esta análise'));
 await fill(document.querySelectorAll('textarea')[0],'Conselho oficial conferido hoje');await fill(document.querySelectorAll('textarea')[1],'Revisao manual registrada');
 const labels=[...document.querySelectorAll('label')];
 await act(async()=>{labels.find(l=>l.textContent.includes('Conferi a identidade')).querySelector('input').click();labels.find(l=>l.textContent.includes('Estou analisando meu próprio')).querySelector('input').click();await tick()});
 await click('Aprovar');assert.equal(writes.length,1);assert.equal(writes[0].input.confirmedSelfReview,true);assert.equal(writes[0].input.checkedIdentityAndCouncil,true);assert.equal(writes[0].input.evidence,'Conselho oficial conferido hoje');assert.equal(refreshed,1);assert.ok(document.body.textContent.includes('Profissional aprovado.'));
 console.log('Own professional UI: all-status default, own badge, explicit confirmation, normal review fields and role refresh passed.');
}finally{await act(async()=>root.unmount());dom.window.close()}
