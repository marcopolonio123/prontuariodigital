import { sendOperationalNotice } from '../dist/email.js';
const environment = process.env.REFERENCE_ENVIRONMENT;
const recipient = process.env.REFERENCE_ALERT_TO;
if (!['homologacao','producao'].includes(environment) || !recipient) throw new Error('Configure ambiente e destinatário do alerta.');
const test = process.argv.includes('--test');
await sendOperationalNotice({ to: recipient,
  subject: `MyDoctor ${environment}: ${test ? 'teste de alerta dos cadastros' : 'falha na atualização dos cadastros'}`,
  text: test ? `Teste do canal de alertas de atualização de cadastros (${environment}). Nenhum cadastro foi alterado.` : `A rotina diária de atualização de medicamentos/CNES de ${environment} falhou ou excedeu seu tempo limite. Confira systemctl status mydoctor-references-${environment}.service e journalctl -u mydoctor-references-${environment}.service. Os catálogos de medicamentos só são substituídos após validação; referências CNES podem ter sido atualizadas parcialmente. Nenhum prontuário é alterado por essa rotina.`,
});
console.log('Aviso operacional enviado.');
