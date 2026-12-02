# Planos separados de preços

## Modelo e operação

`StoragePlan` é o cadastro de planos: ID estável, nome, capacidade em GB,
ativo/inativo e versão. `StoragePlanPrice` contém `planId`, valor em centavos,
moeda, início/fim de vigência e arquivamento. A relação é um plano para vários
preços. Cada capacidade corresponde a um plano, inclusive quando inativo.

Administração → Planos de armazenamento abre o cadastro de planos, com nome,
capacidade, filtros e paginação. **Preços do plano** abre suas vigências. Um
reajuste não cria outro plano: encerrar o preço anterior e cadastrar outro
preço com o mesmo plano a partir do dia seguinte. Para uma correção de digitação,
editar o preço com registro no histórico.

O administrador pode criar capacidades adicionais, sem mudar o código. O
catálogo, o carrinho e os filtros administrativos usam os planos do banco.
Usuários só veem planos ativos com preço vigente. Inativar preserva históricos
e cotas já concedidas. Pagamento continua desabilitado e editar preços/planos
não aumenta cota nem gera cobrança. 1 GB gratuito continua como regra incluída
na conta e não recebe preço comercial inicial.

A capacidade de um plano com histórico de preços ou em uso fica preservada.
Para outra capacidade, criar outro plano. Nome e situação têm histórico próprio
em `StoragePlanRevision`; valores e vigências têm histórico independente em
`StoragePlanPriceRevision`. Gravações usam versões otimistas, controle de
concorrência e autenticação de administrador confirmado.

## Migração de registros existentes

`20261202-storage-plans-catalog.sql` cria os planos de 5, 10 e 20 GB apenas como
cadastro inicial, sem preços. Vincula cada preço existente ao plano da mesma
capacidade e mantém IDs dos preços, valores, datas, versões e revisões. Reaplicar
não reativa planos inativos nem redefine nomes ou preços.

A coluna `gb` antiga de preços permanece como snapshot de compatibilidade,
protegida por chave estrangeira composta (`planId`, `gb`). A capacidade canônica
fica no plano. A relação e a unicidade de capacidade garantem que a restrição
existente de vigências sobrepostas continue protegendo cada plano. Não apagar
colunas/históricos para concluir esta migração.

O carrinho existente preserva a capacidade escolhida. A migração não muda banco,
bucket, documentos pessoais, cotas nem configurações de produção/homologação.

## Instalação em homologação

1. Confirmar backup completo e clone limpo em `/opt/mydoctor-teste/app`.
2. Atualizar para o SHA aprovado da branch `homologacao`.
3. Gerar Prisma Client e compilar backend. Não há nova dependência.
4. Parar `mydoctor-teste` para evitar escrita pela versão anterior durante a
   migração. Aplicar o comando abaixo como root. Ele executa somente as duas
   migrações de preços/planos, com checksum, lock e transação, sem repetir patches
   antigos que alteravam cotas.

   ```sh
   systemd-run --wait --pipe --collect \
     --property=User=mydoctor-teste \
     --property=Group=mydoctor-teste \
     --property=WorkingDirectory=/opt/mydoctor-teste/app \
     --property=EnvironmentFile=/etc/mydoctor/mydoctor-teste.env \
     /usr/bin/node /opt/mydoctor-teste/app/server/scripts/apply-storage-plan-catalog.cjs
   ```

5. Compilar a interface e iniciar `mydoctor-teste`. Conferir saúde e cadastrar
   dois preços com vigências diferentes no mesmo plano, verificando que o plano
   continua único. Conferir registros anteriores, nomes, filtros e carrinho.
6. Promover a revisão validada para produção em uma etapa posterior. Não copiar
   os valores cadastrados em homologação para produção automaticamente.

Sem novas variáveis. Não usar `db push` nem `migrate reset` na instalação real.
Após a migração, não voltar ao backend antigo para gravar preços: ele não envia
`planId`. Se houver falha, manter homologação parada e corrigir ou usar o backup
isolado conforme o plano de recuperação, preservando produção.

## Verificação

PostgreSQL 16 isolado com papel sem superusuário: migração a partir do schema
anterior com preço, revisão e carrinho existentes; preservação de IDs/valores/
datas/histórico e reaplicação. `storage-plan-catalog-smoke.mjs` cobre cadastro,
edição, inativação, restauração, filtros, paginação, plano com dois preços e
vínculo estável. Testes existentes de preços, consultas administrativas e
armazenamento continuam cobrindo permissões, concorrência e cotas.
