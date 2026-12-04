# Atualização diária dos cadastros oficiais

O timer é instalado separadamente em cada ambiente. Não é criado na inicialização do site nem executa migração de banco.

| Ambiente | Horário em São Paulo | Timer | Serviço |
| --- | --- | --- | --- |
| Homologação | 04h | `mydoctor-references-homologacao.timer` | `mydoctor-references-homologacao.service` |
| Produção, após promoção do código | 04h30 | `mydoctor-references-producao.timer` | `mydoctor-references-producao.service` |

`Persistent=true` executa uma verificação pendente quando o servidor volta. O timer diário confere as fontes; não altera a data da edição oficial quando não há publicação nova.

## Medicamentos

Fontes: [CSV Anvisa](https://dados.anvisa.gov.br/dados/DADOS_ABERTOS_MEDICAMENTOS.csv), [códigos de barras PFPB](https://www.gov.br/saude/pt-br/composicao/sectics/farmacia-popular/codigos-de-barras), [PMC/CMED](https://www.gov.br/anvisa/pt-br/assuntos/medicamentos/cmed/precos/precos).

O atualizador descobre o PDF de medicamentos mais recente e a planilha PMC, registra hashes, confere as datas impressas, valida os importadores existentes e o cruzamento por EAN/registro. As outras listas de insumos (fraldas/absorventes) não são incluídas neste catálogo de medicamentos. Mudanças no formato, redução de mais de 15% ou aumento de mais de 50% da contagem, data regressiva e download incompleto bloqueiam publicação e exigem revisão. Um único symlink publica o par de catálogos validado. Não sobrescreve arquivos do Git.

Dados por ambiente: `/var/lib/mydoctor-references-homologacao` ou `/var/lib/mydoctor-references-producao`. `current` aponta para uma edição imutável em `releases/`. Mantém a edição atual e duas anteriores; são referências públicas, não backups clínicos. Se ainda não há edição externa, a aplicação usa os dados distribuídos no código. Uma edição externa existente prevalece e não é descartada silenciosamente em erro. A API detecta mudança de geração sem reiniciar o site a cada atualização.

`last-success.json` documenta a conferência bem-sucedida dos medicamentos. `last-run.json` informa o resultado combinado de medicamentos e CNES. A data de conferência não é a data de publicação da fonte.

## Locais

A busca de estabelecimentos continua consultando DEMAS/CNES on-line por código ou município. Não baixa uma réplica completa nacional. A rotina diária revalida somente `OrganizationIdentifier` com `system=CNES` e `source=DEMAS_CNES`, atualizando o nome oficial/razão social da organização e a conferência do identificador. Os locais particulares do profissional, horários e endereços registrados em atendimentos permanecem intactos; são snapshots com regras próprias de edição. CNES inexistente/desabilitado remove a indicação de conferência atual, preserva os dados anteriores e sinaliza falha para revisão. Cinco falhas seguidas interrompem a consulta para evitar insistência em uma fonte indisponível. Alterações bem-sucedidas anteriores não são revertidas.

## Alertas

`mydoctor-references-<ambiente>-alert.service` é acionado por `OnFailure`, inclusive quando o serviço excede 1 hora. Usa Resend/SMTP já configurado no ambiente, sem credenciais no Git. Destinatário aprovado: `noreply@meetsolutions.com.br`. O e-mail não contém dados de pacientes. Falha no próprio envio fica no journal do serviço de alerta; o canal precisa ser testado na instalação. `...-test-alert.service` envia mensagem de teste sem atualizar dados. Queda completa do VPS ou indisponibilidade do provedor de e-mail exigem monitoramento externo, não coberto por este timer.

## Instalação no VPS

1. Atualize o código e compile `server`. Instale `poppler-utils` e `python3-openpyxl` por apt.
2. Como root, execute `bash /opt/mydoctor-teste/app/ops/install-reference-refresh.sh homologacao`.
3. Execute `systemctl start mydoctor-references-homologacao.service`; confira `Result`, `ExecMainStatus` e o journal. Se uma fonte falhar, preserve a edição antiga e resolva antes de ativar o timer.
4. Execute `systemctl start mydoctor-references-homologacao-test-alert.service` e confirme recebimento.
5. Reinicie `mydoctor-teste` para carregar a variável do drop-in.
6. Execute `systemctl enable --now mydoctor-references-homologacao.timer` e confira `systemctl list-timers --all --no-pager -l`.

Repita para produção somente após promover este código e compilar `/opt/mydoctor/app/server`. O instalador não atualiza automaticamente o Git nem transfere mudanças de homologação à produção.

Para desativar: `systemctl disable --now mydoctor-references-homologacao.timer`. A edição pública mais recente continua disponível para o site. Não exclua releases apontadas por `current` durante o uso.
