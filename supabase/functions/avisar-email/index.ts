// Envia por e-mail o "Total de todos os cartões" atualizado depois de uma importação.
// Chamada pelo painel com o login de quem importou; os destinos são sempre os
// endereços guardados em public.configuracoes, chave "avisos_email".
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import nodemailer from "npm:nodemailer@6.9.16";
import { CARTOES, rotuloMes, totalComprometido } from "../../../js/projecao.js";
import { SUPABASE_KEY, SUPABASE_URL } from "../../../js/config.js";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const responder = (corpo: unknown, status = 200) => Response.json(corpo, { status, headers: CORS });
const fmt = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\s/g, " ");
const hojeBrasil = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    // Usa o login de quem chamou: as regras de segurança (RLS) valem aqui também.
    const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: membro } = await sb.rpc("eh_membro");
    if (membro !== true) return responder({ enviado: false, motivo: "conta sem acesso" }, 403);

    const usuario = Deno.env.get("GMAIL_USUARIO")?.trim();
    const senha = Deno.env.get("GMAIL_SENHA_APP")?.replace(/\s/g, ""); // o Google mostra a senha com espaços
    const { data: cfg, error: erroCfg } = await sb.from("configuracoes").select("valor").eq("chave", "avisos_email").maybeSingle();
    if (erroCfg) throw new Error(erroCfg.message);
    const para: string[] = Array.isArray(cfg?.valor) ? cfg.valor : [];
    const falta = [!usuario && "GMAIL_USUARIO", !senha && "GMAIL_SENHA_APP", !para.length && "avisos_email"].filter(Boolean);
    if (falta.length) {
      // Só os NOMES parecidos, nunca valores: mostra se o secret foi salvo com o nome errado.
      const parecidos = Object.keys(Deno.env.toObject()).filter((n) => /^\w+$/.test(n) && /gmail|senha|usuario|email/i.test(n));
      console.warn("Configuração incompleta. Falta:", falta.join(", "), "| nomes parecidos:", parecidos.join(", ") || "nenhum");
      return responder({ enviado: false, motivo: `falta configurar ${falta.join(" e ")}` });
    }

    const { faturas: ids } = await req.json();
    const [f, l] = await Promise.all([
      sb.from("faturas").select("*").order("mes_ref"),
      sb.from("lancamentos").select("*").range(0, 9999),
    ]);
    if (f.error || l.error) throw new Error((f.error || l.error)!.message);
    const importadas = f.data.filter((x) => Array.isArray(ids) && ids.includes(x.id));
    if (!importadas.length) return responder({ enviado: false, motivo: "fatura não encontrada" }, 400);

    const { total, ate, aberta } = totalComprometido(f.data, l.data, hojeBrasil());
    const emAberto = (Object.keys(CARTOES) as (keyof typeof CARTOES)[])
      .filter((c) => aberta?.cartoes[c])
      .map((c) => `${CARTOES[c].nome} ${fmt(aberta.cartoes[c].valor)}`);
    const assunto = emAberto.length ? `Faturas em aberto (${rotuloMes(aberta.mes, true)}): ${emAberto.join(" e ")}` : "Fatura importada no painel";
    const linhas = importadas.map((x) =>
      `- ${CARTOES[x.cartao as keyof typeof CARTOES].nome} ${rotuloMes(x.mes_ref, true)}: ${fmt(Number(x.total ?? x.soma_lancamentos))}`
    );

    try {
      // Porta 465: o Supabase bloqueia as portas 25 e 587.
      const gmail = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: usuario, pass: senha } });
      const envio = await gmail.sendMail({
        from: { name: "Faturo", address: usuario },
        to: para,
        subject: assunto,
        text: [
          importadas.length > 1 ? "Faturas importadas no painel:" : "Fatura importada no painel:",
          ...linhas,
          "",
          `Total já comprometido em todos os cartões: ${fmt(total)}${ate ? `, com parcelas até ${rotuloMes(ate, true)}` : ""}.`,
          "",
          "Abrir o painel: https://tiagoxadao.github.io/painel-faturas/",
        ].join("\n"),
      });
      if (envio.rejected.length) return responder({ enviado: false, motivo: `recusado para ${envio.rejected.join(", ")}` }, 502);
    } catch (err) {
      const { code, responseCode } = err as { code?: string; responseCode?: number };
      console.error("Gmail recusou o envio", code, responseCode);
      return responder({ enviado: false, motivo: code === "EAUTH" ? "o Gmail recusou o usuário ou a senha de app" : "o Gmail não aceitou o envio" }, 502);
    }
    return responder({ enviado: true });
  } catch (err) {
    console.error(err);
    return responder({ enviado: false, motivo: "erro ao montar o aviso" }, 500);
  }
});
