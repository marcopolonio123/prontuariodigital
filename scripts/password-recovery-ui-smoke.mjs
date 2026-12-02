import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
const server=spawn('node',['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4194'],{stdio:'ignore'});
let browser;
try{
  for(let i=0;i<40;i++){try{await fetch('http://127.0.0.1:4194/');break}catch{await new Promise(r=>setTimeout(r,150))}}
  browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  for(const width of [390,1440]){
    const page=await browser.newPage({viewport:{width,height:1000}});let requests=0,resets=0,logins=0;
    await page.route('**/api/v1/**',route=>{
      const path=new URL(route.request().url()).pathname.replace('/api/v1','');
      let status=200,body={};
      if(path==='/auth/password/request'){requests++;status=202;assert.equal(route.request().postDataJSON().email,'owner@example.test');body={message:'Se houver uma conta com esse e-mail, enviaremos um código.'};}
      if(path==='/auth/password/reset'){resets++;const data=route.request().postDataJSON();assert.equal(data.password,data.passwordConfirmation);if(data.code!=='654321'){status=400;body={error:'Código inválido ou expirado. Solicite um novo código.'};}else body={message:'Senha redefinida.'};}
      if(path==='/auth/login/start'){logins++;body={challengeId:'mfa-new-password',channel:'email',destinationMasked:'o***@example.test',expiresAt:new Date(Date.now()+600000).toISOString()};}
      return route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    });
    await page.goto('http://127.0.0.1:4194/');await page.locator('input[type=email]').fill('owner@example.test');
    await page.getByRole('button',{name:'Esqueci minha senha',exact:true}).click();await page.getByRole('heading',{name:'Recuperar senha',exact:true}).waitFor();
    const email=page.getByLabel('E-mail',{exact:true});assert.equal(await email.inputValue(),'owner@example.test');await email.press('Enter');await page.getByLabel('Código recebido por e-mail',{exact:true}).waitFor();assert.equal(requests,1);assert.equal(logins,0);
    await page.getByRole('button',{name:'Reenviar código',exact:true}).click();await page.getByText('Aguarde um minuto entre solicitações de código.',{exact:true}).waitFor();assert.equal(requests,1);
    await page.getByLabel('Código recebido por e-mail',{exact:true}).fill('123456');await page.getByLabel('Nova senha',{exact:true}).fill('new-password-fixture');await page.getByLabel('Repita a nova senha',{exact:true}).fill('different-fixture');
    await page.getByRole('button',{name:'Salvar nova senha',exact:true}).click();await page.getByText('As senhas não coincidem.',{exact:true}).waitFor();assert.equal(resets,0);
    await page.getByLabel('Repita a nova senha',{exact:true}).fill('new-password-fixture');await page.getByRole('button',{name:'Salvar nova senha',exact:true}).click();await page.getByText('Código inválido ou expirado. Solicite um novo código.',{exact:true}).waitFor();assert.equal(resets,1);
    await page.evaluate(()=>{const original=Date.now;Date.now=()=>original()+61000;});
    await page.getByRole('button',{name:'Reenviar código',exact:true}).click();await page.waitForFunction(()=>document.querySelector('input[autocomplete="one-time-code"]')?.value==='');assert.equal(requests,2);
    await page.getByLabel('Código recebido por e-mail',{exact:true}).fill('654321');await page.getByLabel('Repita a nova senha',{exact:true}).press('Enter');await page.getByRole('heading',{name:'Entrar no MyDoctor',exact:true}).waitFor();assert.equal(resets,2);assert.equal(logins,0);assert.equal(await page.locator('input[autocomplete="current-password"]').inputValue(),'');
    assert.equal(await page.evaluate(()=>localStorage.getItem('mydoctor.v1.token')),null);
    await page.locator('input[autocomplete="current-password"]').fill('new-password-fixture');await page.getByRole('button',{name:'Entrar',exact:true}).click();await page.getByRole('heading',{name:'Confirme seu acesso',exact:true}).waitFor();assert.equal(logins,1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.close();console.log('Recuperação UI: envio, reenvio, validação, Enter, retorno ao login e MFA OK',width);
  }
}finally{await browser?.close();server.kill();}
