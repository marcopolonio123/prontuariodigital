# Recuperação de senha

Na tela de entrada, **Esqueci minha senha** abre o fluxo por código enviado ao
e-mail do cadastro. Não exige conhecer a senha anterior. O mesmo fluxo serve
para usuários comuns e administradores; não muda a lista de administradores.

1. Informar o e-mail e solicitar o código.
2. Informar o código e a nova senha duas vezes.
3. Voltar ao login, informar a nova senha e concluir o segundo fator de acesso.

O código tem seis dígitos aleatórios, validade de 10 minutos e no máximo cinco
tentativas. É armazenado com bcrypt, não é retornado pela API nem incluído em
logs. Reenvios respeitam intervalo de um minuto e limite por conta/origem.
Solicitações têm resposta genérica para endereços existentes e inexistentes.
Falha de entrega não muda a senha e inutiliza o código recém-criado.

A redefinição usa lock transacional da conta, impede reutilização simultânea,
confirma o endereço que recebeu o código e consome os desafios pendentes da
conta. Nenhum token de login é emitido. JWTs de sessões já iniciadas continuam
seguindo a validade atual do aplicativo; esta alteração não adiciona uma lista
de revogação de sessões. As contas de produção e homologação são independentes.

## Instalação

Não exige nova variável nem migração de banco: usa `VerificationChallenge`,
já existente. Usa Resend quando configurado, senão o SMTP existente. Para
enviar e-mails no VPS, manter `NODE_ENV=production` também na homologação,
conforme a configuração atual. Código pronto e merge no Git não comprovam
entrega de e-mail nem instalação no VPS.

Atualizar primeiro `/opt/mydoctor-teste/app` na branch `homologacao`, gerar
backend e frontend, reiniciar apenas `mydoctor-teste` e conferir a API. No
domínio de teste, solicitar uma recuperação para uma conta existente, conferir
a caixa de entrada/spam e realizar o login com nova senha e segundo fator.
Não preencher senhas ou códigos no terminal nem enviá-los ao suporte.

O Nginx local deve encaminhar o endereço real do cliente. Express confia
somente em proxies de loopback para a limitação de solicitações; conexões
diretas externas não podem escolher a origem por cabeçalhos encaminhados.

## Verificações

`server/scripts/password-recovery-smoke.mjs`: PostgreSQL isolado, envio
substituído por fixture, respostas genéricas, código com hash, expiração,
tentativas, cooldown, reenvio, concorrência, falha de entrega, senha nova e
segundo fator obrigatório. `server/scripts/email-provider-smoke.mjs` verifica
SMTP local e Resend interceptado sem entregar mensagens reais.

`scripts/password-recovery-ui-smoke.mjs`: navegador em 390 e 1440 pixels,
incluindo Enter, erros, reenvio, retorno ao login e exigência de MFA. Executar
após `build:web`, com Playwright/Chromium disponíveis apenas no ambiente de
teste. Não instalar ferramentas de teste no VPS para publicar o aplicativo.
