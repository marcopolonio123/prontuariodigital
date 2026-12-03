/** Provider-backed certificate verification is required before these actions can be enabled. */
export default function ProfessionalSignatureSetup() {
  return <section aria-label="Assinatura digital e certificado" className="rounded-2xl border border-line bg-card p-5 shadow-lift">
    <h3 className="font-display text-xl font-bold text-ink">Assinatura digital e certificado</h3>
    <p className="mt-2 text-sm text-mute">Conecte seu certificado pessoal para autorizar a assinatura das receitas em cada atendimento.</p>
    <dl className="mt-4 grid gap-3 rounded-xl border border-line bg-white p-4 text-sm sm:grid-cols-2">
      <div><dt className="text-xs font-bold text-mute">Conexão</dt><dd>Indisponível — assinatura em produção ainda não habilitada</dd></div>
      <div><dt className="text-xs font-bold text-mute">Titular e CPF</dt><dd>Não verificados</dd></div>
      <div><dt className="text-xs font-bold text-mute">Emissor e validade</dt><dd>Certificado não conectado</dd></div>
      <div><dt className="text-xs font-bold text-mute">Teste de assinatura</dt><dd>Não realizado</dd></div>
    </dl>
    <p id="signature-setup-pending" className="mt-3 text-sm text-mute">O provedor escolhido é a Memed. A conexão do certificado será feita no fluxo seguro do provedor após a habilitação de produção. O teste com dados fictícios fica na área de atendimento. A validação profissional é uma etapa independente.</p>
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" disabled aria-describedby="signature-setup-pending" className="rounded-xl bg-pine-900 px-4 py-3 text-sm font-bold text-white opacity-50">Conectar certificado ICP-Brasil</button>
      <button type="button" disabled aria-describedby="signature-setup-pending" className="rounded-xl border border-line px-4 py-3 text-sm font-bold opacity-50">Testar assinatura</button>
    </div>
    <p className="mt-3 text-xs text-mute">Não envie aqui arquivos de certificado, chave privada ou senhas. A configuração não autoriza assinaturas automáticas em seu nome.</p>
  </section>;
}
