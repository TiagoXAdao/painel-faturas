# Faturo · Painel de Faturas

Painel mês a mês das faturas dos cartões **Bradesco (Amazon Mastercard)** e **Itaú**, com a projeção das compras parceladas nos meses seguintes.

**Acesso:** https://tiagoxadao.github.io/painel-faturas/

## Como funciona

- **Importar faturas (PDF):** o PDF é lido no próprio navegador (pdf.js). O leitor identifica o banco, o vencimento, o total e cada lançamento. Compras parceladas (`03/10`, `(03/10)`) são projetadas nos meses seguintes até a última parcela.
- **Conferência:** antes de salvar, a soma dos lançamentos é comparada com o total da fatura.
- **Itaú em planilha (.xlsx):** a fatura aberta do Itaú também pode ser importada em `.xlsx` (lida no navegador com JSZip).
- **Bradesco — extrato em aberto (PDF):** o banco envia a fatura em dois formatos. O PDF "Situação do extrato: EM ABERTO" traz só as compras do ciclo atual; ao importá-lo o painel cria a fatura do mês seguinte a partir da última fatura fechada, reconhece as parcelas que já estavam projetadas (sem duplicar, só atualiza o valor) e adiciona apenas as compras novas. A conferência compara o total do app com o ciclo aberto + a fatura fechada ainda não paga. O PDF da fatura fechada, quando chegar, substitui a fatura em aberto.
- **Tema claro/escuro:** no menu da conta (avatar) há o seletor de tema. A escolha fica guardada neste navegador.
- **Projeção:** meses com fatura importada mostram o total real. Os meses depois da última fatura de cada cartão mostram só as parcelas já contratadas (compras novas entram quando você importar a próxima fatura).
- Importar de novo o mesmo cartão e mês substitui a fatura anterior.

## Telas

- **Dashboard:** boas-vindas, indicadores (faturas cadastradas, pagas, pendentes, vencidas e despesas do mês), evolução das despesas, resumo do que já está comprometido, calendário com vencimentos (bolinha vermelha no dia de hoje), gastos por categoria, próximas a vencer, pagamentos e parcelamentos que estão terminando.
- **Minhas faturas:** lista com status (paga, pendente, vencida) e ações de visualizar, editar (valor, vencimento, data de pagamento) e excluir.
- **Despesas:** lançamentos de cada mês com busca e filtro por categoria, e todos os parcelamentos em andamento.
- **Relatórios:** resumo mês a mês por cartão.
- **Cartões:** visão por cartão, com atalho para filtrar o dashboard.

O filtro Todos / Bradesco / Itaú vale para todas as telas.

## Estrutura

| Arquivo | O que faz |
|---|---|
| `index.html`, `css/estilo.css` | Página |
| `js/app.js` | Login, gráfico, tabelas e importação |
| `js/parser.js` | Leitura das faturas Bradesco/Itaú |
| `js/projecao.js` | Cálculo mês a mês das parcelas |
| `js/categorias.js` | Categorias por palavra-chave da descrição |
| `img/` | Logos dos bancos |
| `js/config.js` | URL e chave pública do Supabase |
| `supabase/functions/avisar-email/` | Aviso por e-mail a cada importação |
| `supabase/schema.sql` | Tabelas `faturas` e `lancamentos` com RLS |
| `vendor/` | pdf.js (Apache-2.0), JSZip |

## Banco de dados (Supabase)

Tabelas `faturas`, `lancamentos` e `membros` no projeto Supabase, com Row Level Security: as faturas são compartilhadas só entre os e-mails autorizados em `membros` (menu da conta → Pessoas com acesso). Contas não autorizadas não veem nada. A chave em `js/config.js` é a chave pública (publishable) — pode ficar no código.

## Aviso por e-mail

A função `avisar-email` (Supabase Edge Function) envia, por uma conta do Gmail, os mesmos valores do quadro **Fatura em aberto** do dashboard e o total já comprometido. Ela roda:

- a cada importação confirmada no painel (só para contas em `membros`; várias faturas juntas geram um só e-mail);
- todo dia às 8h e às 22h, horário de Brasília, pelo agendamento `aviso-email-fatura` (pg_cron, em UTC: `0 1,11 * * *`). O agendamento se identifica com um código aleatório guardado no Vault (`aviso_email_token`).

Se o envio falhar numa importação, a fatura continua salva e o painel mostra o motivo.

1. Na conta Google que vai enviar, ative a verificação em duas etapas e crie uma [senha de app](https://myaccount.google.com/apppasswords).
2. No Supabase, em Edge Functions → Secrets, cadastre (nunca no código):

   | Secret | Valor |
   |---|---|
   | `GMAIL_USUARIO` | endereço do Gmail que envia |
   | `GMAIL_SENHA_APP` | senha de app (16 letras) |
3. Os destinatários ficam na tabela `configuracoes`, chave `avisos_email`, como lista: `["um@exemplo.com", "outro@exemplo.com"]`.

Se faltar alguma configuração, a importação continua normal e o painel mostra o que falta. A função importa `js/projecao.js`: mudou o cálculo do quadro, publique a função de novo. Ela é publicada sem a verificação automática de JWT, porque confere o acesso no próprio código.
