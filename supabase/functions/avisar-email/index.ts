// Envia por e-mail os valores do quadro "Fatura em aberto" do dashboard. É chamada:
// - pelo painel, depois de uma importação, com o login de quem importou;
// - pelo agendamento do banco (8h e 22h), com o código guardado no Vault (cabeçalho x-aviso-token).
// Os destinos são sempre os endereços de public.configuracoes, chave "avisos_email".
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import nodemailer from "npm:nodemailer@6.9.16";
import { CARTOES, resumoFaturaAberta, rotuloMes, totalComprometido } from "../../../js/projecao.js";
import { SUPABASE_KEY, SUPABASE_URL } from "../../../js/config.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const responder = (corpo: unknown, status = 200) => Response.json(corpo, { status, headers: CORS });
const fmt = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\s/g, " ");
const hojeBrasil = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const nome = (c: string) => CARTOES[c as keyof typeof CARTOES].nome;
const PAINEL = "https://tiagoxadao.github.io/painel-faturas/";

// deno-lint-ignore no-explicit-any
type Linha = Record<string, any>;
type Dados = { faturas: Linha[]; lancamentos: Linha[]; para: unknown };

// Agendamento: o banco só devolve os dados se o código estiver certo.
async function dadosPeloCodigo(codigo: string): Promise<Dados | null> {
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb.rpc("dados_aviso_email", { p_token: codigo });
  if (error) throw new Error(error.message);
  return data;
}

// Painel: usa o login de quem chamou, então as regras de segurança (RLS) valem aqui também.
async function dadosPeloLogin(autorizacao: string): Promise<Dados | null> {
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
    global: { headers: { Authorization: autorizacao } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: membro } = await sb.rpc("eh_membro");
  if (membro !== true) return null;
  const [f, l, c] = await Promise.all([
    sb.from("faturas").select("*").order("mes_ref"),
    sb.from("lancamentos").select("*").range(0, 9999),
    sb.from("configuracoes").select("valor").eq("chave", "avisos_email").maybeSingle(),
  ]);
  const erro = f.error || l.error || c.error;
  if (erro) throw new Error(erro.message);
  return { faturas: f.data!, lancamentos: l.data!, para: c.data?.valor };
}

function montarEmail({ faturas, lancamentos }: Dados, importadas: Linha[]) {
  const hoje = hojeBrasil();
  const q = resumoFaturaAberta(faturas, lancamentos, hoje);
  if (!q) return null;
  const { total, ate } = totalComprometido(faturas, lancamentos, hoje);
  const titulo = `Fatura em aberto · ${rotuloMes(q.mes, true)}`;
  const cartoes = q.cartoes.map((c) => `${nome(c.cartao)} ${fmt(c.valor)}${c.parcial ? " (parcial)" : ""}`).join(" · ");
  const fecha = q.fechamentos.map((x) => `${nome(x.cartao)} fecha ${x.data.slice(8)}/${x.data.slice(5, 7)}`).join(" · ");
  const novas = importadas.map((x) => `${nome(x.cartao)} ${rotuloMes(x.mes_ref, true)}`).join(", ");
  const importada = novas ? `Importada agora: ${novas}.` : "";
  const comprometido = `Total já comprometido em todos os cartões: ${fmt(total)}${ate ? `, com parcelas até ${rotuloMes(ate, true)}` : ""}.`;
  return {
    subject: `${titulo}: ${fmt(q.total)}`,
    text: [titulo, fmt(q.total), cartoes, fecha, "", importada, comprometido, "", `Abrir o painel: ${PAINEL}`]
      .filter((x, i, t) => x || t[i - 1]).join("\n"),
    html: `<div style="font-family:Arial,sans-serif;color:#1d1f2b;max-width:420px">
  <div style="background:#f6dd74;border-radius:16px;padding:20px">
    <div style="font-size:15px;font-weight:bold">${titulo}</div>
    <div style="font-size:30px;font-weight:bold;margin:10px 0">${fmt(q.total)}</div>
    <div style="font-size:14px;line-height:1.5">${cartoes}${fecha ? `<br>${fecha}` : ""}</div>
  </div>
  <p style="font-size:14px;line-height:1.5">${importada ? `${importada}<br>` : ""}${comprometido}</p>
  <p style="font-size:14px"><a href="${PAINEL}">Abrir o painel</a></p>
</div>`,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const codigo = req.headers.get("x-aviso-token");
    const dados = codigo ? await dadosPeloCodigo(codigo) : await dadosPeloLogin(req.headers.get("Authorization") ?? "");
    if (!dados) return responder({ enviado: false, motivo: "conta sem acesso" }, 403);

    const usuario = Deno.env.get("GMAIL_USUARIO")?.trim();
    const senha = Deno.env.get("GMAIL_SENHA_APP")?.replace(/\s/g, ""); // o Google mostra a senha com espaços
    const para: string[] = Array.isArray(dados.para) ? dados.para : [];
    const falta = [!usuario && "GMAIL_USUARIO", !senha && "GMAIL_SENHA_APP", !para.length && "avisos_email"].filter(Boolean);
    if (falta.length) {
      console.warn("Configuração incompleta. Falta:", falta.join(", "));
      return responder({ enviado: false, motivo: `falta configurar ${falta.join(" e ")}` });
    }

    const { faturas: ids, simular } = await req.json();
    const importadas = dados.faturas.filter((x) => Array.isArray(ids) && ids.includes(x.id));
    if (!codigo && !importadas.length) return responder({ enviado: false, motivo: "fatura não encontrada" }, 400);
    const email = montarEmail(dados, importadas);
    if (!email) return responder({ enviado: false, motivo: "nenhuma fatura cadastrada" });
    if (codigo && simular) return responder({ enviado: false, motivo: "simulação", destinatarios: para.length, assunto: email.subject, texto: email.text });

    try {
      // Porta 465: o Supabase bloqueia as portas 25 e 587.
      const gmail = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: usuario, pass: senha } });
      const envio = await gmail.sendMail({ from: { name: "Faturo", address: usuario! }, to: para, ...email });
      if (envio.rejected.length) {
        console.error("Destinatários recusados:", envio.rejected.length);
        return responder({ enviado: false, motivo: `recusado para ${envio.rejected.join(", ")}` }, 502);
      }
    } catch (err) {
      const { code, responseCode } = err as { code?: string; responseCode?: number };
      console.error("Gmail recusou o envio", code, responseCode);
      return responder({ enviado: false, motivo: code === "EAUTH" ? "o Gmail recusou o usuário ou a senha de app" : "o Gmail não aceitou o envio" }, 502);
    }
    console.log("Aviso enviado", codigo ? "(agendado)" : "(importação)", "para", para.length, "endereços");
    return responder({ enviado: true });
  } catch (err) {
    console.error(err);
    return responder({ enviado: false, motivo: "erro ao montar o aviso" }, 500);
  }
});
