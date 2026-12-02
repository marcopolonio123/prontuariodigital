import assert from 'node:assert/strict';
import {createServer} from 'node:net';
// Local SMTP fixture and intercepted HTTPS fetch: no message leaves this process.
const messages=[],resend=[];const sockets=new Set();
const server=createServer(socket=>{
 sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.setEncoding('utf8');
 socket.write('220 fixture ESMTP\r\n');let buffer='',data=false;
 socket.on('data',chunk=>{buffer+=chunk;for(;;){
  if(data){const end=buffer.indexOf('\r\n.\r\n');if(end<0)return;messages.push(buffer.slice(0,end));buffer=buffer.slice(end+5);data=false;socket.write('250 queued\r\n');continue;}
  const end=buffer.indexOf('\r\n');if(end<0)return;const command=buffer.slice(0,end);buffer=buffer.slice(end+2);
  if(/^EHLO|^HELO/.test(command))socket.write('250-fixture\r\n250 AUTH PLAIN\r\n');
  else if(/^AUTH PLAIN/.test(command))socket.write('235 authenticated\r\n');
  else if(/^DATA/.test(command)){data=true;socket.write('354 message\r\n');}
  else if(/^QUIT/.test(command)){socket.end('221 bye\r\n');return;}
  else socket.write('250 ok\r\n');
 }});
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
Object.assign(process.env,{NODE_ENV:'production',RESEND_API_KEY:'',RESEND_FROM:'MyDoctor <sender@fixture.test>',SMTP_HOST:'127.0.0.1',SMTP_PORT:String(server.address().port),SMTP_USER:'sender@fixture.test',SMTP_PASSWORD:'fixture-password'});
const {sendLoginVerificationEmail,sendMedicationReminderEmail,sendPasswordRecoveryEmail}=await import('../dist/email.js');
const originalFetch=globalThis.fetch;
try{
 await sendLoginVerificationEmail({to:'owner@fixture.test',code:'123456',expiresInMinutes:10,purpose:'registration'});
 await sendLoginVerificationEmail({to:'owner@fixture.test',code:'654321',expiresInMinutes:10});
 await sendMedicationReminderEmail({to:'owner@fixture.test',patientName:'<b>Fixture</b>',name:'Fixture',dose:'1',date:'2026-12-01',time:'09:00',timezone:'America/Sao_Paulo'});
 await sendPasswordRecoveryEmail({to:'owner@fixture.test',code:'778899',expiresInMinutes:10});
 assert(messages[3].includes('778899'));
 assert.equal(messages.length,4);assert(messages[0].includes('123456'));assert(messages[1].includes('654321'));assert(messages[2].includes('&lt;b&gt;Fixture&lt;/b&gt;'));
 process.env.RESEND_API_KEY='fixture-only';
 globalThis.fetch=async(url,options)=>{assert.equal(url,'https://api.resend.com/emails');resend.push(JSON.parse(options.body));return new Response('',{status:200});};
 await sendLoginVerificationEmail({to:'owner@fixture.test',code:'112233',expiresInMinutes:10,purpose:'registration'});
 await sendPasswordRecoveryEmail({to:'owner@fixture.test',code:'991122',expiresInMinutes:10});
 assert.equal(resend.length,2);assert.equal(resend[1].tags[0].value,'password_reset');assert(resend[1].text.includes('991122'));assert.deepEqual(resend[0].to,['owner@fixture.test']);assert(resend[0].text.includes('112233'));assert.equal(messages.length,4);
 globalThis.fetch=async()=>new Response('fixture refusal',{status:403});
 await assert.rejects(sendLoginVerificationEmail({to:'owner@fixture.test',code:'112233',expiresInMinutes:10}),/Resend API 403/);
 console.log('Email smoke OK: registration/login/reminder via local SMTP, escaped HTML, Resend selection and provider refusal. No real delivery.');
}finally{globalThis.fetch=originalFetch;for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));}
