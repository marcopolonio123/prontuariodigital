# Memed no MyDoctor — homologação

## Escopo entregue

Integração de teste, desabilitada por padrão, exclusivamente para ambiente MYDOCTOR_ENV=homologacao + MEMED_ENV=sandbox. Produção é recusada no servidor mesmo que existam chaves. Esta versão não emite receitas juridicamente válidas e não conecta certificados reais.

O médico precisa ter conta profissional, perfil verificado, CRM ativo, atendimento salvo e editável de sua autoria e autorização ativa para medicamentos/atendimento. Administrador ou atendente não contornam esses requisitos. O cadastro fictício configurado é o enviado à Memed: nome, CRM, CPF, telefone, conteúdo e dados reais do MyDoctor não são enviados. O paciente de teste também é fictício; o texto do campo Prescrições não é copiado.

A Memed entra no atendimento por Abrir Memed (teste). Uma confirmação explícita precede a sessão. O módulo fica em documento separado para isolar o ciclo de vida e o token entre atendimentos; não é uma fronteira de segurança contra scripts do fornecedor (mesma origem). O script remoto Memed é código confiado pelo integrador. Credenciais API permanecem exclusivamente no backend; o frontend recebe somente o token do prescritor fictício necessário ao módulo. Ele não é colocado em URL, storage do navegador ou banco MyDoctor.

O script é inserido uma vez no documento da sessão; listeners de emissão/exclusão são registrados uma vez em core:moduleInit; setPaciente precede show. Reabrir dentro da sessão não injeta outro script. Fechar remove o iframe e encerra a sessão no MyDoctor. Sessões expiram em 30 minutos, são limitadas em memória e exigem reabertura após reinício do processo. Não há assinatura automática.

## Persistência e limites

- prescricaoImpressa informa somente o ID ao backend. O backend consulta a API Memed com token do prescritor e verifica a associação com o paciente fictício e prescritor. Formatos inesperados falham sem gravar receita.
- MemedSandboxRecord guarda IDs locais e externos, timestamps e estado provider_reported/deleted. Não guarda payload clínico, links, códigos de desbloqueio, PDFs ou segredos.
- Idempotência por usuário + ID de prescrição; documento já vinculado a outro atendimento não pode ser reassociado nem ressuscitado após exclusão. O FK composto impede troca de paciente no banco.
- prescricaoExcluida é sinal de sincronização: consulta ao provedor precisa confirmar 404 antes do soft-delete local. Respostas de erro não são tratadas como exclusão. Não é cancelamento sanitário oficial nem registro de dispensação.
- signatureStatus permanece unverified, mesmo se a API retornar signed=1. Emissão no provedor, assinatura criptográfica, validade sanitária e dispensação são conceitos separados.
- Autorização é conferida em cada endpoint e após I/O externo. Uma emissão cujo vínculo não foi confirmado falha sem registrar sucesso.
- Registros de teste não se tornam HealthEvent/ClinicalDocument clínicos, não aparecem para farmácias e não geram cota de armazenamento.
- Impressão/exportação e conexão de certificado de produção continuam bloqueadas no MyDoctor. A saída do próprio sandbox Memed é para teste; não é receita válida. Integração mobile/webview e responsividade do módulo precisam de teste operacional.

## Controle administrativo

A abertura de novas sessões também depende de Configurações -> Provedores de receitas. Aplicar a migração e configurar conforme [prescription-provider-settings.md](./prescription-provider-settings.md). O controle global começa desligado e não pode ser contornado chamando a rota Memed diretamente.

## Instalação apenas na homologação

1. Backup antes de migrar. Instalar as dependências do servidor pelo lockfile, gerar Prisma e compilar.
2. Aplicar somente server/scripts/apply-memed-sandbox.cjs usando o usuário e EnvironmentFile de homologação; não usar db push nem replay de patches antigos. Runner transacional, com checksum e advisory lock. Não há migração automática ao iniciar o serviço.
3. Configurar /etc/mydoctor/mydoctor-teste.env (protegido), nunca o arquivo da produção:

```
MYDOCTOR_ENV=homologacao
MEMED_ENABLED=true
MEMED_ENV=sandbox
MEMED_PARTNER_PREFIX=mydoctor-homologacao-<identificador-exclusivo>
MEMED_API_KEY=<chave-de-homologacao-da-documentacao-Memed>
MEMED_SECRET_KEY=<segredo-de-homologacao-da-documentacao-Memed>
MEMED_SANDBOX_PRESCRIBER_JSON='{"cpf":"<CPF-ficticio-autorizado-para-testes>","registration":"<CRM-ficticio-de-testes>","region":"SP","birthDate":"<DD/MM/AAAA>"}'
```

JWT_SECRET existente precisa ter ao menos 32 caracteres; NÃO trocar um segredo existente silenciosamente. O prefixo deve ter 8 a 60 caracteres, apenas a-z, 0-9 e hífen, e ser exclusivo desta instalação. Chaves públicas de teste da Memed não são chaves de produção, mas ainda ficam fora do bundle/Git. Obter os dados fictícios de prescritor junto à Memed ou conforme exemplos autorizados da documentação. O sandbox pode rejeitar colisões de CPF/CRM de outros testes: não usar dados reais para contornar.

4. Fazer build:web, reiniciar somente mydoctor-teste e verificar saúde/fluxo funcional. Se qualquer etapa falhar, não seguir automaticamente para o restart. Nada é publicado em produção por este roteiro.

## Testes antes de pedir produção

- npm --prefix server run build; npm run typecheck; npm run build:web.
- node server/scripts/memed-frame-smoke.mjs (ciclo de vida e eventos do documento de integração, sem navegador real).
- node server/scripts/memed-sandbox-smoke.mjs (HTTP local e provedor simulado; nenhuma emissão externa).
- node server/scripts/memed-migration-smoke.mjs com @electric-sql/pglite instalado em ambiente de teste (PGLITE_MODULE aceita caminho file: externo). Não instalar dependência de teste no VPS de produção. Migração validada com PostgreSQL/PGlite: repetição, FKs, duplicidade, estados restritos, preservação e cascade.
- Teste operacional com a Memed real ainda necessário: token/identidades de teste, core:moduleInit, setWorkplace, duas emissões, troca de paciente/prescritor sem vazamento, captura/exclusão, falhas de rede, expiração e impressão. As APIs não são presumidas validadas só porque os mocks passaram.
- A documentação informa indisponibilidade do sandbox de segunda a sexta entre 0h e 6h e durante todo o fim de semana.

## Ainda necessário para produção

Parceria e credenciais específicas, validação da integração pela Memed, fluxo de médico real e certificados, correspondência CPF/CRM, revisão do compartilhamento de dados e termos, modelos/SNCR por classe, conferência independente da assinatura, download do original imutável no R2 com integridade e autorização, ciclo de exclusão/cancelamento e consulta por farmácias. Só então criar outra alteração para habilitar produção. Não basta trocar MEMED_ENV.

## Documentação consultada em 03/12/2026

- https://doc.memed.com.br/docs/primeiros-passos/
- https://doc.memed.com.br/docs/boas-praticas-integracao/
- https://doc.memed.com.br/docs/como-fazer/cadastrar-prescritor/
- https://doc.memed.com.br/docs/como-fazer/obter-dados-usuario/
- https://doc.memed.com.br/docs/backend/prescricao/
- https://doc.memed.com.br/docs/frontend/eventos-mdhub/prescricao-impressa/
- https://doc.memed.com.br/docs/frontend/eventos-mdhub/prescricao-excluida/
- https://doc.memed.com.br/docs/obter-credenciais/
