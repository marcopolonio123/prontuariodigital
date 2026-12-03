# Configurações de provedores de receitas

## Onde e quem pode usar

Configurações -> Provedores de receitas, somente para conta administradora. A entrada fica em Configurações, sem duplicar o item no menu Administração. A proteção também é aplicada no backend via requireAdmin: ocultar um botão não é autorização.

## Controles

- Controle global: habilita ou desabilita a abertura de novas sessões de prescrição por provedores.
- Controle por provedor: permite um só ligado, vários ligados ou todos desligados.
- Ordem: prioridades únicas de 1 a 3, alteradas com Subir/Descer.
- Alternativa automática: desligada usa somente o primeiro provedor ligado. Ligada considera os próximos provedores ligados e prontos antes de iniciar uma sessão nova.
- Preferência e capacidade são separadas: ligar Prescreve/Prescri salva a intenção, mas não implementa esses conectores nem libera receitas reais. O painel mostra integração pendente/configuração pendente. Apenas Memed possui conector sandbox nesta versão.

Cada ambiente usa a configuração no próprio banco; homologação não altera produção. A migração cria o controle global DESLIGADO, com a Memed ligada em primeiro na lista e as alternativas desligadas. Reaplicar a migração preserva a configuração existente.

## Roteamento e prevenção de duplicidade

O roteador é chamado somente durante a abertura de uma NOVA sessão. Quando a alternativa automática está ligada, pode pular um provedor sem conector/configuração. Pode tentar o próximo se o conector confirmar indisponibilidade antes de abrir a sessão (falha de conexão/timeout/HTTP 5xx nessa fase).

Erros de autorização, identidade, dados, assinatura, resultados ambíguos e sincronização não provocam tentativa em outro provedor. Uma falha no carregamento do módulo após retornar a sessão também não provoca troca automática. Não se reenvia uma receita a outro provedor por ausência de confirmação.

As receitas iniciadas permanecem vinculadas ao provedor original. O desligamento ou a troca de prioridade só afetam novas aberturas; emissão/exclusão de uma sessão já aberta continuam sincronizadas com o conector original. Isso não remove o requisito de autorização ativa do médico e do paciente.

Uma alteração administrativa ocorrida durante a criação de sessão é detectada pela versão: a sessão não é entregue ao navegador e precisa ser reaberta com a configuração vigente.

Nesta versão há um único conector real de teste (Memed). O mecanismo de alternativa entre adaptadores é testado com conectores simulados. Não há contingência operacional entre Memed e Prescreve/Prescri até contratar, implementar, configurar e homologar pelo menos o segundo conector. Configurado não significa online: o painel não executa monitoramento externo.

## Dados e API

PrescriptionProviderConfig: registro singleton prescriptions; enabled, automaticFailover, providers (IDs/situação/prioridade), version, updatedBy e updatedAt.
PrescriptionProviderRevision: autor, nome do autor, versão, data e snapshot somente da configuração. Sem pacientes, medicamentos, senhas, certificados, tokens ou chaves.

- GET /api/v1/admin/prescription-providers
- PUT /api/v1/admin/prescription-providers (inclui versão atual)
- GET /api/v1/admin/prescription-providers/history (30 alterações mais recentes)

Persistência e auditoria na mesma transação. Concorrência retorna HTTP 409, sem sobrescrever silenciosamente a alteração de outro administrador. Validação rejeita IDs desconhecidos, duplicados, prioridades duplicadas e controles inválidos. Campos extras não são persistidos.

A rota existente de sessão Memed também consulta esta política no servidor. Chamá-la diretamente não contorna o desligamento. Eventos de receitas existentes não passam pelo roteador de novos provedores.

## Credenciais

Chaves continuam em EnvironmentFile protegido no VPS, separadas por ambiente, nunca no painel, banco ou frontend. MEMED_ENABLED e demais variáveis continuam sendo pré-requisitos técnicos/limites de implantação; o administrador usa os novos controles no dia a dia sem reiniciar o serviço. Alterar credenciais no EnvironmentFile exige reinício controlado. Produção de receitas continua bloqueada pelo conector sandbox.

## Instalação

Depois do backup, atualizar homologação, instalar dependências pelo lockfile e gerar Prisma. Executar server/scripts/apply-prescription-provider-settings.cjs com usuário e EnvironmentFile de homologação. Em instalações que ainda não receberam a integração Memed, aplicar também server/scripts/apply-memed-sandbox.cjs. Não usar db push e não reaplicar patches legados para esta alteração.

Compilar servidor e web e reiniciar somente o serviço de homologação. Conferir saúde, acesso de administrador e usuário comum. Ativar o controle global, escolher os provedores/prioridade e salvar. Mudança na política é aplicada às próximas sessões sem novo deploy. Habilitar o controle global não habilita assinatura ou emissão de produção.

## Validação

- Backend TypeScript, frontend typecheck e build Vite.
- node server/scripts/prescription-provider-settings-smoke.mjs: API restrita, validação, versão concorrente, auditoria, prioridade, global/per-provider e alternativa somente pré-sessão.
- node server/scripts/memed-sandbox-smoke.mjs: bloqueio global de novas sessões, sincronização de sessão existente após desligamento, limites de homologação, autoria, escopo, vínculo e idempotência.
- PGLITE_MODULE=<módulo de teste externo> node server/scripts/prescription-provider-migration-smoke.mjs: padrão desligado, reaplicação, preservação, versão e integridade de auditoria.
- JSDOM_MODULE=<módulo de teste externo> node server/scripts/prescription-provider-ui-smoke.mjs: menu só para administrador em Configurações, controles, ordenação e gravação. As dependências extras são apenas de teste, fora do VPS de produção.

Ainda requer validação funcional após instalar no VPS; testes não comprovam disponibilidade real da Memed nem dos provedores futuros.
