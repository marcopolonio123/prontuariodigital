# Duplicidade no cadastro

E-mail e celular são únicos na tabela User. Celular é opcional e não substitui
o e-mail no login nem na recuperação de senha. Estar na lista administrativa
não cria a conta automaticamente.

O cadastro verifica os dois campos antes de criar a conta. Retorna HTTP 409
com `conflictingFields` indicando `email`, `phone` ou ambos. A interface exibe
o erro junto ao campo correspondente. Celular duplicado não orienta recuperar
um e-mail inexistente: permite corrigir ou deixar o campo opcional vazio.

As restrições únicas do PostgreSQL continuam protegendo gravações concorrentes.
Se outra criação vencer a corrida, o backend consulta novamente os conflitos
para produzir a mesma resposta específica. Um conflito interno em outra chave
única não é indevidamente descrito como duplicidade de e-mail/celular.

Não altera telefones existentes, não associa contas e não identifica o titular
do número na resposta. Mantém a comparação já usada pelo cadastro e banco
(e-mail em minúsculas, celular sem espaços nas extremidades); não migra nem
unifica formatos diferentes de números de telefone nesta mudança.

Sem migração nem novas variáveis. Aplicar primeiro na homologação, compilar
backend e frontend e reiniciar mydoctor-teste. Validar e-mail novo com celular
duplicado, e-mail duplicado com celular novo, ambos duplicados e celular vazio.
Teste automatizado: server/scripts/registration-smoke.mjs em PostgreSQL isolado,
incluindo duas solicitações simultâneas para o mesmo celular, confirmação e MFA.
