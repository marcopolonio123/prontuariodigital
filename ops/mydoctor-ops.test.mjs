import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mailConfig,envValue,reportIssues,dailyReport} from './mydoctor-ops.mjs';
const env={ALERT_TO:'noreply@meetsolutions.com.br',SMTP_USER:'ops@example.com',SMTP_PASSWORD:'not-real'};
test('SMTP defaults to Hostinger with TLS and no Resend fallback',()=>{
  const c=mailConfig({...env,RESEND_API_KEY:'ignored'});assert.equal(c.host,'smtp.hostinger.com');
  assert.equal(c.port,465);assert.equal(c.secure,true);assert.deepEqual(c.to,[env.ALERT_TO]);
});
test('port 587 requires STARTTLS and plain SMTP is rejected',()=>{
  assert.equal(mailConfig({...env,SMTP_PORT:'587'}).requireTLS,true);
  assert.throws(()=>mailConfig({...env,SMTP_PORT:'25'}));
});
test('missing credentials or header injection rejected',()=>{
  assert.throws(()=>mailConfig({...env,SMTP_PASSWORD:''}));
  assert.throws(()=>mailConfig({...env,ALERT_TO:'a@example.com\r\nBcc:b@example.com'}));
  assert.throws(()=>mailConfig({...env,MAIL_FROM:'a@example.com\r\nBcc:b@example.com'}));
});
test('quoted systemd URL is read without execution or hash truncation',()=>{
  assert.equal(envValue('DATABASE_URL="postgresql://user:p%23x@127.0.0.1/db"','DATABASE_URL'),
    'postgresql://user:p%23x@127.0.0.1/db');
  assert.throws(()=>envValue('OTHER=value','DATABASE_URL'));
});
test('failure sends once and repeats after six hours',async()=>{
  const messages=[],state={};const send=async(...m)=>messages.push(m);
  await reportIssues({issues:{disk:'Disk near full'},state,send,now:1_000});
  await reportIssues({issues:{disk:'Disk near full'},state,send,now:2_000});assert.equal(messages.length,1);
  await reportIssues({issues:{disk:'Disk near full'},state,send,now:6*3600_000+1_000});assert.equal(messages.length,2);
});
test('recovery is sent once and clears the issue',async()=>{
  const messages=[],state={issues:{disk:{sentAt:100}}};const send=async(...m)=>messages.push(m);
  await reportIssues({issues:{},state,send,now:2_000});
  await reportIssues({issues:{},state,send,now:3_000});
  assert.equal(messages.length,1);assert.match(messages[0][0],/RECUPERADO/);assert.deepEqual(state.issues,{});
});
test('partial OnFailure notification cannot falsely recover unrelated issues',async()=>{
  const state={issues:{disk:{sentAt:100}}};const messages=[];
  await reportIssues({issues:{unit:'Service failed'},state,send:async(...m)=>messages.push(m),now:200,partial:true});
  assert.ok(state.issues.disk);assert.equal(messages.length,1);
});
test('SMTP failure remains retryable instead of silently marking sent',async()=>{
  const state={};await assert.rejects(reportIssues({issues:{disk:'Disk'},state,send:async()=>{throw Error('SMTP failed');}}));
  assert.deepEqual(state.issues,{});
});
test('daily success deduplicates by Sao Paulo date',async()=>{
  const state={},messages=[],send=async(...m)=>messages.push(m);
  await dailyReport({state,send,now:Date.parse('2026-12-02T01:00:00Z')});
  await dailyReport({state,send,now:Date.parse('2026-12-02T02:00:00Z')});assert.equal(messages.length,1);
  await dailyReport({state,send,now:Date.parse('2026-12-02T04:00:00Z')});assert.equal(messages.length,2);
});
