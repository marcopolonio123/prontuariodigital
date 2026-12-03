# Receita médica: assinatura, entrega e conferência

Estado em 03/12/2026: preparação de interface, não emissão de receituário.

## Entregue nesta alteração

- Complemento profissional: seção Assinatura digital e certificado, com situação explicitamente não conectada, titular não verificado, emissor/validade ausentes e teste não realizado.
- Ações de conectar/testar permanecem desabilitadas. Nenhum certificado ou CPF é coletado e nenhuma verificação é simulada.
- No rascunho do atendimento, ações previstas para baixar original, imprimir e consultar permanecem desabilitadas, com motivo visível.
- O texto continua salvo pelo atendimento existente. Não há nova tabela nem migração nesta alteração.

## Dependências para emissão real

Escolher e contratar/configurar serviço de assinatura ou prescrição; obter documentação e credenciais de homologação. Integrar SNCR segundo cadastro, acesso e requisitos vigentes. Não colocar credenciais, certificado .pfx/.p12, senha, chave privada ou conteúdo clínico em Git, logs ou variáveis VITE públicas.

O serviço deve confirmar o titular/CPF do certificado pessoal em relação ao profissional, cadeia ICP-Brasil, validade, revogação e prova de assinatura. Metadados vindos do navegador não habilitam emissão. Login no MyDoctor ou vínculo com o provedor não substituem autorização do médico para cada assinatura. Perfil profissional e registro habilitados são verificados no backend, inclusive para administradores.

## Contrato proposto de emissão (a implementar)

Entidades específicas: Prescription, PrescriptionItem, PrescriptionSignature, PrescriptionArtifact, PrescriptionAudit e vínculo de certificado do profissional. Separar do texto narrativo do atendimento e dos anexos genéricos. Não utilizar um HealthEvent final/confirmado pelo paciente como prova de assinatura.

Estados: draft -> awaiting_signature -> verifying -> issued. Falhas não avançam para issued. Guardar o estado sanitário externo e sua data/fonte separadamente do estado local; nunca confundir assinatura válida com validade sanitária, não utilização ou elegibilidade para dispensação.

- Antes da assinatura, validar paciente, prescritor, campos, classe e regras do medicamento, modelo e numeração aplicáveis.
- Gerar o PDF final com QR Code regulamentar antes de assinar. Não inserir marca, QR Code ou metadados que alterem os bytes depois da assinatura.
- Processar retorno/webhook autenticado, conferir documento e certificado, correlacionar profissional e prescrição, aplicar idempotência e controle de concorrência. Um callback ou flag enviados pelo cliente não bastam.
- Somente após todas as verificações, promover para issued. Guardar original assinado imutável no R2 privado e hash SHA-256/identificador/versão/metadados no PostgreSQL.
- Alterações posteriores exigem novo fluxo/documento. Cancelamentos e dispensações devem respeitar operações e autoridade do SNCR/provedor, sem inventar um cancelamento oficial local.

## Download e impressão (a implementar)

Paciente titular ou representante devidamente autorizado e prescritor autorizado podem obter o documento específico, com conferência de autorização no backend em toda requisição. Administrador não ganha download clínico indiscriminado por ser administrador.

Baixar original transmite os mesmos bytes do objeto assinado, nunca reconstrução via pdf-lib, captura de tela ou Imprimir em PDF. Verificar hash e controlar Content-Disposition/Content-Type, Cache-Control private/no-store e auditoria sem payload clínico.

Imprimir abre uma visualização do original autorizado. O papel é representação do eletrônico; a conferência depende de acesso ao original e aos meios oficiais de validação. A impressão não recebe automaticamente status de receita física válida. Modelos, termos e regras específicos devem ser respeitados para cada receituário.

## Consulta por farmácias e drogarias (a implementar)

- O QR Code regulamentar de NR/RCE/RET segue o endereço oficial definido pela Anvisa: https://sncr.anvisa.gov.br/receita/consultar?numero={numero}. Não substituí-lo por página própria do MyDoctor.
- Uma eventual consulta complementar MyDoctor deve ser claramente distinta da consulta oficial. Não colocar CPF, diagnóstico ou medicação na URL e não permitir busca pública por CPF, CRM, nome ou identificadores sequenciais.
- Acesso específico à receita mediante compartilhamento controlado pelo paciente/prescritor e autenticação apropriada. Um link não deve liberar prontuário, lista de outros documentos ou o bucket. Tokens aleatórios fortes, hash em repouso, prazo, revogação e limites de tentativas são requisitos, não capacidades entregues nesta PR.
- Mostrar somente dados necessários à conferência e separar integridade/assinatura, validade da receita e utilização registrada. Estados desconhecidos ou consulta externa indisponível devem aparecer como não confirmados, nunca como disponível para dispensação.
- Consulta, download, exportação e impressão não registram uso. Registro de utilização compete ao estabelecimento e profissional habilitados no fluxo SNCR, com autenticação e auditoria próprias. Leitura não é baixa automática.

## Critérios de homologação antes de liberar emissão

1. Titular do certificado diferente do médico, expirado/revogado, assinatura adulterada, webhook inválido e retorno duplicado não emitem receita.
2. Médico sem habilitação e administrador sem habilitação não assinam. Autorização da consulta e permissão clínica são conferidas no servidor.
3. Download é byte a byte idêntico ao original assinado; impressão não modifica o objeto.
4. Outro paciente/farmácia sem autorização não consulta nem baixa o arquivo; links expirados/revogados não funcionam; não há enumeração.
5. Consulta oficial identifica numeração e utilização com data/fonte; falha externa não libera dispensação; consultas repetidas não consomem receita.
6. Testar cenários por classe de medicamento e modelo oficial. Realizar validação de assinatura e teste operacional com estabelecimento farmacêutico antes de publicar como emissão válida.

## Fontes verificadas em 03/12/2026

- Anvisa, modelos eletrônicos e QR Code: https://www.gov.br/anvisa/pt-br/assuntos/medicamentos/controlados/sncr/receituario-eletronico
- Anvisa, orientações às farmácias: https://www.gov.br/anvisa/pt-br/assuntos/medicamentos/controlados/sncr/farmacias
- Anvisa, integração dos sistemas: https://www.gov.br/anvisa/pt-br/assuntos/medicamentos/controlados/sncr/documentos-do-sncr
- ITI, validação: https://validar.iti.gov.br/
- ITI, preservação do original e impressão: https://h-validar.iti.gov.br/guia.html

A documentação descreve requisitos para implementação e não declara certificação ou conformidade concluída do MyDoctor.
