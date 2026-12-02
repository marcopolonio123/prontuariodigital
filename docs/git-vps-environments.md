# Git e ambientes VPS

## Mapeamento

| Branch | Finalidade | Clone VPS | Serviço | Porta | Banco |
| --- | --- | --- | --- | --- | --- |
| `feat/*`, `fix/*`, `ops/*` | Alterações em preparação | Workspace de desenvolvimento | — | — | Isolado para testes |
| `homologacao` | Código candidato à validação | `/opt/mydoctor-teste/app` | `mydoctor-teste` | 8787 | `mydoctor_teste` |
| `producao` | Código aprovado para publicação | `/opt/mydoctor/app` | `mydoctor` | 8788 | `mydoctor` |

URLs: `https://teste.mydoctor.med.br` e `https://mydoctor.med.br`.
Branches de ambientes foram inicialmente criadas no commit
`0235c1142c85750aae97feafc47936040c407bc3`, última versão confirmada pelo
operador no VPS. Conferir os dois clones antes de vinculá-los a essas branches.
Criar/mover uma branch ou aprovar uma PR não publica automaticamente no servidor.

## Fluxo de alterações

1. Criar a branch de trabalho a partir de `homologacao` atualizada.
2. Abrir PR para `homologacao`, validar CI, revisar migrações e incorporar.
3. Publicar um SHA identificado em homologação. Registrar SHA, data, resultado
   do backup/migrações e validação funcional, sem segredos ou dados de pacientes.
4. Após validação, promover **o mesmo SHA** para `producao` por fast-forward,
   com conferência da versão anterior. Não aplicar squash ou gerar outro código
   para a promoção. Uma PR `homologacao` → `producao` pode registrar a revisão,
   mas criar/fechar essa PR não é evidência de deploy.
5. Publicar o SHA aprovado em produção; conferir serviço, API e funções afetadas.

Se `homologacao` já tiver novas alterações não testadas, promover somente o SHA
validado, nunca a ponta mais recente por conveniência. Hotfix parte de `producao`
e deve ser incorporado também em `homologacao` para evitar divergência.
Não usar `reset --hard`, `clean -fd`, force-push nem aceitar sobrescrita de
alterações locais como parte da rotina. Em caso de divergência, parar e revisar.

## Vinculação inicial dos clones

Primeiro conferir, em cada diretório, `status --short`, `branch --show-current`,
`rev-parse HEAD` e `systemctl show` do serviço (`WorkingDirectory`, `ExecStart`).
Só trocar a branch se o clone estiver limpo e HEAD for exatamente igual à branch
remota esperada. A troca inicial é de nome de branch; não exige reinício quando
o código é o mesmo.

Depois da vinculação, configurar `pull.ff only` e `branch.<nome>.remote/merge`
para a branch correspondente. Publicações futuras continuam exigindo build,
migrações específicas, restart e verificação; `git pull` sozinho não basta.

## Configurações e isolamento

- Homologação lê `/etc/mydoctor/mydoctor-teste.env`, usa o usuário Linux
  `mydoctor-teste`, papel PostgreSQL `mydoctor_teste_app` e bucket
  `mydoctor-homologacao`.
- Produção lê `/etc/mydoctor/mydoctor.env`, usa `mydoctor`, papel
  `mydoctor_app` e bucket `mydoctor-documentos`.
- Credenciais, certificados, arquivos de pacientes e dumps não entram no Git.
  Permanecem nos locais privados e nos backups configurados.
- App iOS/Android e site consomem a mesma API do respectivo ambiente. Os
  binários móveis são publicados nas lojas; API e banco ficam no VPS.

## CI e publicação legada

`ci-vps.yml` verifica TypeScript e builds dos dois componentes nas PRs/pushes
para `homologacao` e `producao`. Não usa SSH, não acessa bancos reais e não
publica no VPS. O teste de preços, quando presente na revisão, roda somente
em PostgreSQL 16 descartável do GitHub Actions.

O fluxo anterior `deploy.yml` ainda aponta para `develop` e FTP. A integração
anterior do hPanel também precisa ser conferida/desativada na hospedagem antiga.
Não usar `develop` para publicar nos ambientes VPS. Criar estas branches não
desativou workflows ou integrações externas preexistentes. Não alterar a branch
padrão do repositório nem excluir branches históricas sem revisar suas PRs.

Proteções de branch/aprovação obrigatória não foram configuradas por esta
mudança. Até isso ser configurado, o fluxo acima é operacional, não um bloqueio
automático de pushes no GitHub.
