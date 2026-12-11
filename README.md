# Barbearia — React + Vite + Supabase

Projeto React conectado ao Supabase para catálogo, agendamentos online e painel administrativo.

## Requisitos
- Node.js 20 ou superior
- Projeto Supabase configurado

## Instalação
1. Extraia o ZIP.
2. Abra a pasta no VS Code.
3. Abra o terminal nessa pasta e execute:

```bash
npm install
npm run dev
```

O arquivo `.env` já contém a URL do projeto e a chave pública fornecidas para esta integração. Ele é ignorado pelo Git por segurança organizacional. A chave `publishable` é destinada ao frontend; nunca coloque uma chave `service_role` ou `secret` no React.

## Configuração pendente no Supabase
1. Execute o arquivo `sql/02_horarios_ocupados.sql` no SQL Editor, caso ainda não tenha executado. Ele cria a função usada para exibir horários ocupados sem expor nome ou telefone de clientes.
2. Execute `sql/03_expediente_barbeiros.sql` no SQL Editor. Ele cria as tabelas de expediente e ausências, preenche uma grade inicial de segunda a sábado das 10h às 20h (domingo fechado) para os barbeiros existentes e atualiza a função de agendamento para validar essas regras no banco.
3. Confirme que o usuário administrador já foi criado em Authentication → Users e vinculado à tabela `public.perfis` com `papel = 'admin'`.
4. Em Authentication → URL Configuration, configure a URL local `http://localhost:5173` como Site URL ou adicione-a às Redirect URLs, se necessário.
5. Em Authentication → Providers → Email, mantenha habilitado o login por e-mail e senha.

## Como funciona
- O catálogo de serviços e barbeiros é carregado das tabelas `servicos` e `barbeiros`.
- O formulário público consulta `horarios_ocupados` e cria reservas chamando a função `criar_agendamento` no banco.
- A função do banco calcula a duração a partir do serviço, valida o expediente (10h às 20h) e verifica conflito de horário de forma transacional.
- O painel usa Supabase Auth e exige um registro correspondente em `public.perfis` com papel `admin`.
- Serviços e barbeiros são desativados em vez de excluídos para preservar o histórico dos agendamentos.
- Os dados dos agendamentos só são consultados diretamente pelo administrador autenticado, conforme as políticas RLS.

## Observações importantes
- O cliente recebe uma solicitação com status `pendente`; o administrador pode confirmar, concluir ou cancelar.
- O horário de funcionamento codificado na função SQL é 10h–20h, de segunda a sábado conforme a apresentação do site. A função valida o intervalo diário; o bloqueio de domingos deve ser acrescentado se a barbearia não atender nesse dia.
- Antes de publicar, configure a URL real do domínio em Authentication → URL Configuration e teste o fluxo de cadastro, login, reserva, cancelamento e acesso administrativo.

## Dashboard administrativo
A aba inicial do painel agora apresenta indicadores calculados a partir dos agendamentos disponíveis:
- agendamentos de hoje;
- reservas pendentes e confirmadas;
- faturamento realizado (somente reservas com status `concluido`);
- gráfico de movimento dos últimos sete dias;
- serviços mais procurados;
- próximos cinco atendimentos.

Os indicadores são calculados no frontend com os registros que o administrador consegue consultar no Supabase. Para relatórios financeiros oficiais, recomenda-se futuramente criar consultas agregadas no banco e definir regras para descontos, pagamentos e estornos.

## Expediente e folgas
- Na aba `Expediente e folgas`, o administrador configura expediente semanal por barbeiro, com horário de início/fim e intervalo.
- Também é possível cadastrar ausências por período, como folgas, férias e compromissos.
- A tela pública usa essas configurações para apresentar horários, e a função `criar_agendamento` repete a validação no banco para evitar reservas fora do expediente, durante intervalos ou em períodos de ausência.
- O expediente inicial criado pela migração é segunda a sábado, das 10h às 20h, com domingo fechado. Ajuste-o conforme a operação real da barbearia.

## Remarcar agendamentos

Para habilitar a remarcação pelo painel administrativo, execute `sql/04_remarcar_agendamento.sql` no SQL Editor do Supabase. A função valida o administrador, expediente, ausências, intervalo e conflitos de horário antes de atualizar o agendamento. Depois, no painel, use o botão **Remarcar** em um agendamento pendente ou confirmado.


## Cancelamento de agendamentos
- Na aba `Agendamentos`, o botão `Cancelar` solicita confirmação antes de alterar o registro.
- O cancelamento atualiza somente o status para `cancelado`; o histórico e os dados do cliente são preservados.
- A consulta de horários ocupados ignora registros cancelados, liberando o horário para uma nova reserva.
- O botão `Excluir` permanece separado e remove o registro permanentemente; use-o somente quando realmente necessário.
- Não é necessário executar um novo SQL para habilitar esse recurso.

## Gerenciamento de serviços

Na área administrativa, a aba **Serviços** permite cadastrar serviços com nome, descrição, preço e duração, editar os dados existentes e ativar/desativar itens. A vitrine pública e o formulário de agendamento exibem somente serviços ativos. Serviços desativados permanecem cadastrados no banco e podem ser reativados pelo painel.

## Gerenciamento da equipe

Na aba **Equipe**, o administrador pode cadastrar profissionais, editar seus nomes, ativar e desativar barbeiros e reativar profissionais anteriormente desativados. Profissionais inativos deixam de aparecer para os clientes no fluxo de agendamento. O expediente semanal e as ausências continuam sendo gerenciados nas abas correspondentes.

Novos barbeiros recebem o expediente padrão automaticamente pelo gatilho criado em `sql/03_expediente_barbeiros.sql`. Caso esse SQL ainda não tenha sido executado no projeto Supabase, execute-o antes de testar o expediente de novos profissionais.

## Controle financeiro (etapa 1)

Execute `sql/05_financeiro_pagamentos.sql` no SQL Editor do Supabase para criar a estrutura de pagamentos. A tabela registra valor, situação (pendente/pago), forma e data do pagamento, vinculada a um agendamento. O acesso é restrito a usuários autenticados cujo perfil tenha `papel = 'admin'`.

Esta etapa prepara a estrutura do banco; a tela administrativa para registrar pagamentos e consultar relatórios será integrada na próxima etapa. Não marque serviços como pagos apenas por estarem confirmados.

## Etapa 3 — Relatórios financeiros

A aba Financeiro agora inclui relatórios por intervalo de datas e por barbeiro, com total recebido, valores pendentes vinculados à data do agendamento, divisão por forma de pagamento, faturamento por profissional e recebimentos por dia. O faturamento recebido considera somente pagamentos com status `pago` e data de pagamento preenchida. Não é necessário executar um novo SQL para esta etapa.


## Central de notificações
A aba **Notificações** reúne solicitações pendentes, atendimentos do dia e reservas dos próximos sete dias. Os botões abrem o WhatsApp com mensagens pré-preenchidas para o telefone informado pelo cliente. O envio é manual: o administrador deve revisar a mensagem e tocar em Enviar no WhatsApp. Não há disparo automático nem integração com a API do WhatsApp nesta versão; isso exigiria configurar um provedor oficial e credenciais próprias. Não é necessário executar SQL para esta etapa.
