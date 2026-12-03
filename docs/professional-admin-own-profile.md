# Administrador com perfil profissional

A conta pode acumular os papéis de administrador, paciente e profissional. O cadastro profissional ainda exige dados e conferência; ser administrador não aprova o perfil automaticamente.

Correções:
- GET /admin/professionals inclui o próprio perfil, identificado por isOwnProfile calculado no servidor. Ele é colocado primeiro e incluído mesmo se estiver fora do limite dos 200 registros mais recentes.
- A tela abre em Todos, para não esconder o cadastro por diferença de status.
- O administrador pode registrar análise manual do próprio perfil, com confirmedSelfReview=true explícito. Identidade/conselho, fonte, motivo, registro selecionado e versão continuam obrigatórios conforme a decisão. A opção não é uma permissão para um usuário comum: requireAdmin permanece obrigatório.
- O histórico identifica decisões no próprio cadastro e o snapshot registra selfReview. A origem do registro aprovado é mydoctor_admin_manual_self_review, distinta de conferência por outro administrador. Não representa validação automática do CFM ou certificado.
- Suspensão, rejeição, invalidação por alteração e revogação dos grants existentes continuam aplicáveis. Aprovar não reativa autorizações antigas de pacientes.
- Após uma decisão, o menu recarrega o estado profissional. O usuário ainda precisa marcar a opção de profissional em Meus dados/cadastro e ter autorização do paciente para atender.

A alteração da política de autoanálise é uma decisão funcional solicitada para acumulação de papéis na mesma conta. Não modifica nem habilita assinatura de receitas, emissão de produção, certificados ou permissões de acesso ao prontuário. Não há migração de banco nem aprovação automática por e-mail.

Validação: build backend, typecheck e build web; professional-own-profile-smoke.mjs (HTTP real com banco simulado, incluindo administrador e usuário comum, confirmação explícita, campos obrigatórios, concorrência, auditoria e revogação); professional-own-profile-ui-smoke.mjs com JSDOM_MODULE externo (Todos, identificação do próprio cadastro, confirmação, campos e atualização do menu). O smoke completo professional-admin-smoke.mjs foi atualizado para a nova política; sua execução com PostgreSQL de integração é separada e não foi feita nesta alteração.

Instalação: atualizar somente homologacao, compilar backend e web e reiniciar mydoctor-teste. Conferir o cadastro e o papel da conta no banco de homologação se continuar ausente. A instalação não promove nada para produção.
