# Preços dos planos de armazenamento

O cadastro do plano agora é independente de seus preços. Consulte
[storage-plan-catalog.md](storage-plan-catalog.md) para o modelo atualizado e
a instalação da migração que preserva os preços existentes. O procedimento
abaixo descreve a implantação inicial de preços, anterior a essa separação.

Administração → Planos de armazenamento permite ao administrador confirmado,
incluído em `MYDOCTOR_ADMIN_EMAILS`, cadastrar, consultar, editar, arquivar e
restaurar preços. Há filtros por capacidade, situação e data, com paginação.

Os planos pagos de 5, 10 e 20 GB recebem mensalidade em reais e início/fim de
vigência. Não são incluídos preços comerciais na instalação. O administrador
preenche os valores. O plano gratuito de 1 GB continua incluído na conta.

Datas são dias civis em America/Sao_Paulo; o fim está incluído. Sem data final,
o preço continua vigente. Para reajustar, encerrar a linha anterior e criar a
seguinte a partir do próximo dia. O PostgreSQL rejeita períodos sobrepostos
do mesmo plano, inclusive em gravações simultâneas, sem exigir extensões.

Arquivamento preserva o registro. Alterações guardam usuário administrador,
ação, versão e dados no histórico `StoragePlanPriceRevision`, na mesma transação.
Edições concorrentes exigem atualizar a lista antes de salvar novamente.

Seleção de planos e carrinho consultam os preços vigentes. Preços futuros,
encerrados ou arquivados não são oferecidos. O carrinho guarda a capacidade
escolhida e exibe o preço vigente, não representa contratação nem reserva de
preço. Uma seleção baseada numa versão antiga é rejeitada. Pagamentos continuam
desativados; cadastrar preço ou adicionar ao carrinho não aumenta a cota.

## Publicação na homologação primeiro

Código preparado não significa publicado no VPS. Não executar a migração no
banco de produção antes da validação na homologação. Fazer backup pelo processo
existente e preservar a revisão anterior do aplicativo. Não usar `db push`,
`migrate reset` ou repetir patches antigos na instalação existente.

1. Buscar esta revisão no clone `/opt/mydoctor-teste/app` como `mydoctor-teste`.
   Conferir `git status --short` e preservar qualquer alteração local.
2. Instalar dependências com os lockfiles e `--ignore-scripts`. Gerar o Prisma
   Client e compilar backend e frontend. Estes passos não aplicam schema:

   ```sh
   sudo -u mydoctor-teste -H npm --prefix /opt/mydoctor-teste/app/server ci --ignore-scripts
   sudo -u mydoctor-teste -H npm --prefix /opt/mydoctor-teste/app/server run prisma:generate
   sudo -u mydoctor-teste -H npm --prefix /opt/mydoctor-teste/app/server run build
   sudo -u mydoctor-teste -H npm --prefix /opt/mydoctor-teste/app ci --ignore-scripts
   sudo -u mydoctor-teste -H npm --prefix /opt/mydoctor-teste/app run build:web
   ```

3. Como root, aplicar somente a migração aditiva de preços, usando o arquivo de
   ambiente isolado. O script usa transação, lock, timeout e checksum; reaplicar
   a mesma versão é seguro. Não imprime credenciais:

   ```sh
   systemd-run --wait --pipe --collect \
     --property=User=mydoctor-teste \
     --property=Group=mydoctor-teste \
     --property=WorkingDirectory=/opt/mydoctor-teste/app \
     --property=EnvironmentFile=/etc/mydoctor/mydoctor-teste.env \
     /usr/bin/node /opt/mydoctor-teste/app/server/scripts/apply-storage-prices.cjs
   ```

4. Somente após sucesso, reiniciar `mydoctor-teste`, conferir `/api/health`,
   entrar como administrador e cadastrar preços de teste. Conferir catálogo,
   carrinho, vigência futura e acesso negado a usuário comum.
5. Após validar, repetir em produção com usuário `mydoctor`, diretório
   `/opt/mydoctor/app`, ambiente `/etc/mydoctor/mydoctor.env`, serviço
   `mydoctor` e porta 8788. Os preços de homologação não são copiados.

Rollback do aplicativo pode manter as duas tabelas novas, que são aditivas.
Não excluir histórico nem restaurar todo o banco apenas para reverter código.

## Validação automatizada

Backend TypeScript e frontend TypeScript/Vite. Em PostgreSQL 16 isolado,
com papel sem superusuário: aplicar migração duas vezes, testar permissões,
datas inclusivas e fuso, conflitos simultâneos, versões otimistas, histórico,
filtros e paginação, catálogo, carrinho e ausência de aumento de cota.

```sh
NODE_ENV=test DATABASE_URL=... JWT_SECRET=... node server/scripts/storage-plan-prices-smoke.mjs
```

O teste exige catálogo vazio e usa valores fictícios somente no banco isolado.
