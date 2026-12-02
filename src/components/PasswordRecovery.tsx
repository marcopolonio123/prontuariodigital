import {useState} from 'react';
import type {MyDoctorV1Api} from '../lib/api-v1';
const input='mt-1 block w-full min-w-0 rounded-xl border border-line bg-white px-3 py-3 text-sm';
const button='min-h-11 w-full rounded-xl px-4 py-3 text-sm font-bold disabled:opacity-50';
export default function PasswordRecovery({api,initialEmail,onBack,onComplete}:{api:MyDoctorV1Api;initialEmail:string;onBack:()=>void;onComplete:(email:string)=>void}){
  const [email,setEmail]=useState(initialEmail),[sent,setSent]=useState(false),[code,setCode]=useState('');
  const [password,setPassword]=useState(''),[confirmation,setConfirmation]=useState(''),[visible,setVisible]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[resendAt,setResendAt]=useState(0);
  const request=async()=>{
    if(busy)return;
    if(Date.now()<resendAt){setError('Aguarde um minuto entre solicitações de código.');return;}
    setBusy(true);setError('');
    try{const result=await api.requestPasswordRecovery(email);setSent(true);setCode('');setMessage(result.message);setResendAt(Date.now()+60000)}catch(e){setError(e instanceof Error?e.message:'Não foi possível solicitar o código.')}finally{setBusy(false)}
  };
  const reset=async()=>{
    if(busy)return;setError('');
    if(password!==confirmation){setError('As senhas não coincidem.');return;}
    if(password.length<8){setError('Use pelo menos 8 caracteres na senha.');return;}
    if(new TextEncoder().encode(password).length>72){setError('A senha é muito longa. Use uma senha mais curta.');return;}
    setBusy(true);
    try{await api.resetPassword({email,code,password,passwordConfirmation:confirmation});setPassword('');setConfirmation('');setCode('');onComplete(email.trim().toLowerCase())}catch(e){setError(e instanceof Error?e.message:'Não foi possível redefinir a senha.')}finally{setBusy(false)}
  };
  return <section className="min-w-0 rounded-2xl border border-line bg-card p-4 shadow-lift sm:p-5" aria-labelledby="password-recovery-title">
    <h2 id="password-recovery-title" className="font-display text-2xl font-bold text-ink">Recuperar senha</h2>
    <p className="mt-2 text-sm text-mute">Informe o e-mail do cadastro. Você receberá um código para criar uma nova senha.</p>
    {error&&<p role="alert" className="mt-3 rounded-xl border border-line p-3 text-sm">{error}</p>}
    {message&&<p role="status" className="mt-3 text-sm">{message}</p>}
    <form className="mt-4 space-y-3" onSubmit={e=>{e.preventDefault();void (sent?reset():request())}}>
      <label className="block text-xs font-bold text-mute">E-mail<input required type="email" autoComplete="email" maxLength={254} className={input} disabled={busy||sent} value={email} onChange={e=>setEmail(e.target.value)}/></label>
      {sent&&<>
        <label className="block text-xs font-bold text-mute">Código recebido por e-mail<input required autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} className={input} disabled={busy} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))}/></label>
        <p className="text-xs text-mute">Válido por 10 minutos. Se solicitar outro, use o código mais recente.</p>
        <label className="block text-xs font-bold text-mute">Nova senha<input required minLength={8} type={visible?'text':'password'} autoComplete="new-password" className={input} disabled={busy} value={password} onChange={e=>setPassword(e.target.value)}/></label>
        <label className="block text-xs font-bold text-mute">Repita a nova senha<input required minLength={8} type={visible?'text':'password'} autoComplete="new-password" className={input} disabled={busy} value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></label>
        <button type="button" className="min-h-11 text-sm font-semibold text-moss-800 underline" disabled={busy} onClick={()=>setVisible(v=>!v)}>{visible?'Ocultar senhas':'Mostrar senhas'}</button>
      </>}
      <button type="submit" disabled={busy} className={button+' bg-pine-900 text-white'}>{busy?'Aguarde…':sent?'Salvar nova senha':'Enviar código de recuperação'}</button>
    </form>
    {sent&&<div className="mt-3 space-y-2"><button type="button" className={button+' border border-moss-500 text-moss-800'} disabled={busy} onClick={()=>void request()}>Reenviar código</button><button type="button" className={button+' text-mute'} disabled={busy} onClick={()=>{setSent(false);setCode('');setPassword('');setConfirmation('');setMessage('');setError('')}}>Alterar e-mail</button></div>}
    <button type="button" className={button+' mt-3 text-moss-800 underline'} disabled={busy} onClick={onBack}>Voltar ao login</button>
  </section>;
}
