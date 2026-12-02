#!/usr/bin/env node
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
const DIR='/var/lib/mydoctor-monitor';
const APP_UNITS=['mydoctor.service','mydoctor-teste.service','nginx.service','postgresql@16-main.service'];
const ALLOWED=new Set([...APP_UNITS,'mydoctor-backup.service','certbot.service']);
const insist=(condition,message)=>{if(!condition)throw Error(message);};
const localDay=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
export function mailConfig(env){
  const to=(env.ALERT_TO||'').split(/[,;]/).map(s=>s.trim()).filter(Boolean);
  insist(to.length>0 && to.length<=10 && to.every(s=>/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(s)),'Destinatário de alerta inválido.');
  const host=env.SMTP_HOST?.trim() || 'smtp.hostinger.com';
  const port=Number(env.SMTP_PORT||465);
  insist(/^[a-zA-Z0-9.-]+$/.test(host) && [465,587].includes(port),'Host ou porta SMTP inválidos.');
  insist(env.SMTP_USER && env.SMTP_PASSWORD,'SMTP não configurado.');
  const from=env.ALERT_FROM?.trim() || env.MAIL_FROM?.trim() || env.SMTP_USER;
  insist(from && !/[\r\n]/.test(from),'Remetente inválido.');
  return {host,port,secure:port===465,requireTLS:port===587,
    auth:{user:env.SMTP_USER,pass:env.SMTP_PASSWORD},to,from};
}
export function envValue(text,name){
  const line=text.split(/\r?\n/).find(s=>s.trimStart().startsWith(name+'='));
  insist(line,'Variável obrigatória ausente.');
  let value=line.trimStart().slice(name.length+1).trim();
  if((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))value=value.slice(1,-1);
  return value;
}
export async function reportIssues({issues,state,send,now=Date.now(),partial=false}){
  state.issues ||= {};
  for(const [id,description] of Object.entries(issues)){
    const prior=state.issues[id];
    if(!prior || now-prior.sentAt>=6*3600_000){
      await send('[MyDoctor] FALHA operacional',`${description}\nHorário: ${new Date(now).toISOString()}\nVerifique o serviço no VPS. A mensagem não contém dados de pacientes.`);
      state.issues[id]={sentAt:now};
    }
  }
  if(!partial)for(const id of Object.keys(state.issues)){
    if(!(id in issues)){
      await send('[MyDoctor] RECUPERADO',`Verificação normalizada: ${id}\nHorário: ${new Date(now).toISOString()}`);
      delete state.issues[id];
    }
  }
  return state;
}
export async function dailyReport({state,send,now=Date.now()}){
  const day=localDay(now);
  if(state.lastDaily===day)return false;
  await send('[MyDoctor] Backup diário concluído',
    `A rotina completa de backup terminou com sucesso.\nBancos locais e externos, catálogo de documentos e etapas do cofre mensal concluíram sem erro.\nHorário: ${new Date(now).toISOString()}\nAs conferências de integridade fazem parte da rotina de backup.`);
  state.lastDaily=day;return true;
}
async function main(){
  process.umask(0o077);
  const [mode,unit]=process.argv.slice(2);
  insist(['test','notify','check','backup-ok'].includes(mode) &&
    (mode==='notify' ? ALLOWED.has(unit) && process.argv.length===4 : process.argv.length===3),'Comando de monitor inválido.');
  const config=mailConfig(process.env);
  const require=createRequire('/opt/mydoctor/app/server/package.json');
  const nodemailer=require('nodemailer');
  const {to,from,...smtp}=config;
  const transport=nodemailer.createTransport({...smtp,connectionTimeout:10_000,greetingTimeout:10_000,socketTimeout:20_000,
    disableFileAccess:true,disableUrlAccess:true});
  const send=async(subject,text)=>{
    const result=await transport.sendMail({from,to,subject,text,disableFileAccess:true,disableUrlAccess:true});
    insist(!result.rejected?.length && result.accepted?.length===to.length,'Destinatário recusado pelo SMTP.');
  };
  const store=async(file,document)=>{
    const temporary=path.join(DIR,`${file}.${process.pid}.partial`);
    await fs.writeFile(temporary,JSON.stringify(document),{mode:0o600});await fs.rename(temporary,path.join(DIR,file));
  };
  await fs.mkdir(DIR,{recursive:true,mode:0o700});await fs.chmod(DIR,0o700);
  let state={issues:{}};
  try{state=JSON.parse(await fs.readFile(path.join(DIR,'state.json'),'utf8'));}
  catch(error){if(error.code!=='ENOENT')throw error;}
  try{
    if(mode==='test'){
      await send('[MyDoctor] Teste de alerta operacional','Teste do monitor MyDoctor via SMTP. Confirme o recebimento antes de considerar os alertas ativos.');
      console.log('SMTP aceitou o e-mail de teste. Confirme o recebimento na caixa de destino.');return;
    }
    if(mode==='backup-ok'){
      await store('backup-success.json',{at:new Date().toISOString()});
      await dailyReport({state,send});await store('state.json',state);
      console.log('Conclusão do backup registrada. Relatório diário enviado ou já registrado hoje.');return;
    }
    if(mode==='notify'){
      await reportIssues({issues:{['unit:'+unit]:`O systemd registrou falha em ${unit}.`},state,send,partial:true});
      await store('state.json',state);console.log('Falha de serviço tratada pelo monitor.');return;
    }
    const issues={};
    const probe=async(id,description,action)=>{
      try{await action();}catch{issues[id]=description;}
    };
    await Promise.all(APP_UNITS.map(unit=>probe('unit:'+unit,`Serviço fora de operação: ${unit}.`,
      ()=>exec('systemctl',['is-active','--quiet',unit],{timeout:8000}))));
    await Promise.all([8788,8787].map(port=>probe('http:'+port,`API interna sem resposta válida na porta ${port}.`,async()=>{
      const response=await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(8000)});
      insist(response.ok && (await response.json()).ok===true,'API indisponível.');
    })));
    const {Client}=require('pg');
    await Promise.all([
      ['mydoctor','mydoctor_app','/etc/mydoctor/mydoctor.env'],
      ['mydoctor_teste','mydoctor_teste_app','/etc/mydoctor/mydoctor-teste.env'],
    ].map(([database,user,file])=>probe('db:'+database,`Consulta de verificação falhou no banco ${database}.`,async()=>{
      const url=envValue(await fs.readFile(file,'utf8'),'DATABASE_URL');
      insist(['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname),'O banco deve estar no VPS local.');
      const client=new Client({connectionString:url,connectionTimeoutMillis:5000,statement_timeout:5000,query_timeout:6000});
      try{await client.connect();const result=await client.query('SELECT current_database() AS banco, current_user AS usuario');
        insist(result.rows[0]?.banco===database && result.rows[0]?.usuario===user,'Identidade de banco divergente.');
      }finally{await client.end().catch(()=>{});}
    })));
    await probe('disk','O volume do PostgreSQL atingiu 85% de ocupação ou não pôde ser consultado.',async()=>{
      const s=await fs.statfs('/var/lib/postgresql');insist(s.bavail/s.blocks>0.15,'Pouco espaço.');
    });
    await Promise.all(['mydoctor.med.br','teste.mydoctor.med.br','db.mydoctor.med.br'].map(domain=>probe('tls:'+domain,
      `Certificado ${domain} vence em até 21 dias ou não pôde ser verificado.`,async()=>{
        await exec('openssl',['x509','-checkend',String(21*86400),'-noout','-in',`/etc/letsencrypt/live/${domain}/fullchain.pem`],{timeout:8000});
      })));
    await probe('backup:timer','Agendador de backup parado ou desabilitado.',async()=>{
      await exec('systemctl',['is-active','--quiet','mydoctor-backup.timer'],{timeout:8000});
      await exec('systemctl',['is-enabled','--quiet','mydoctor-backup.timer'],{timeout:8000});
    });
    await probe('unit:mydoctor-backup.service','A última execução do backup terminou com falha.',async()=>{
      const {stdout}=await exec('systemctl',['show','mydoctor-backup.service','-p','Result','--value'],{timeout:8000});
      insist(stdout.trim()==='success','Falha no backup.');
    });
    await probe('unit:certbot.service','A última execução do Certbot terminou com falha.',async()=>{
      const {stdout}=await exec('systemctl',['show','certbot.service','-p','Result','--value'],{timeout:8000});
      insist(stdout.trim()==='success','Falha na renovação.');
    });
    await probe('backup:age','Nenhum backup completo confirmado nas últimas 26 horas.',async()=>{
      const receipt=JSON.parse(await fs.readFile(path.join(DIR,'backup-success.json'),'utf8'));
      const at=Date.parse(receipt.at);insist(Number.isFinite(at) && at>=Date.now()-26*3600_000 && at<=Date.now()+300_000,'Backup atrasado.');
    });
    await Promise.all([
      ['/etc/mydoctor/backup-documentos-rclone.conf','r2documentos:mydoctor-documentos','r2:producao'],
      ['/etc/mydoctor/backup-documentos-rclone.conf','r2documentos:mydoctor-homologacao','r2:homologacao'],
      ['/etc/mydoctor/backup-rclone.conf',null,'r2:backups'],
    ].map(([config,remote,id])=>probe(id,'Falha no acesso de leitura ao armazenamento '+id+'.',async()=>{
      if(!remote){const {bucket}=JSON.parse(await fs.readFile('/etc/mydoctor/backup-r2.json','utf8'));
        insist(/^[a-z0-9][a-z0-9.-]*$/.test(bucket),'Bucket inválido.');remote='r2backup:'+bucket;}
      await exec('rclone',['--config',config,'lsf',remote,'--max-depth','1','--retries','1','--contimeout','10s','--timeout','15s'],{timeout:25_000,maxBuffer:4*1024*1024});
    })));
    await reportIssues({issues,state,send});await store('state.json',state);
    console.log(`Monitor concluído: ${Object.keys(issues).length} verificações em alerta.`);
    if(Object.keys(issues).length)process.exitCode=1;
  }finally{transport.close();}
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(error=>{console.error('Monitor falhou. Categoria:',error.code||error.name||'Error');process.exitCode=1;});
}
