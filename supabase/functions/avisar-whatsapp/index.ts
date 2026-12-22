// Envia no WhatsApp o "Total de todos os cartões" atualizado depois de uma importação.
// Chamada pelo painel com o login de quem importou; o destino é sempre o número do secret WHATSAPP_PARA.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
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

    const token = Deno.env.get("WHATSAPP_TOKEN");
    const remetente = Deno.env.get("WHATSAPP_PHONE_ID");
    const para = Deno.env.get("WHATSAPP_PARA");
    if (!token || !remetente || !para) return responder({ enviado: false, motivo: "nao_configurado" });

    const { faturas: ids } = await req.json();
    const [f, l] = await Promise.all([
      sb.from("faturas").select("*").order("mes_ref"),
      sb.from("lancamentos").select("*").range(0, 9999),
    ]);
    if (f.error || l.error) throw new Error((f.error || l.error)!.message);
    const importadas = f.data.filter((x) => Array.isArray(ids) && ids.includes(x.id));
    if (!importadas.length) return responder({ enviado: false, motivo: "fatura não encontrada" }, 400);

    const { total, ate } = totalComprometido(f.data, l.data, hojeBrasil());
    const nomes = importadas.map((x) =>
      `${CARTOES[x.cartao as keyof typeof CARTOES].nome} ${rotuloMes(x.mes_ref, true)} (${fmt(Number(x.total ?? x.soma_lancamentos))})`
    ).join(", ");

    const r = await fetch(`https://graph.facebook.com/v23.0/${remetente}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: para.replace(/\D/g, ""),
        type: "template",
        template: {
          name: "fatura_importada",
          language: { code: "pt_BR" },
          components: [{
            type: "body",
            parameters: [nomes, fmt(total), ate ? rotuloMes(ate, true) : "o mês atual"].map((text) => ({ type: "text", text })),
          }],
        },
      }),
    });
    if (!r.ok) {
      const erro = (await r.json().catch(() => null))?.error;
      console.error("WhatsApp recusou o envio", r.status, erro?.code, erro?.message);
      return responder({ enviado: false, motivo: erro?.message || `WhatsApp respondeu ${r.status}` }, 502);
    }
    return responder({ enviado: true });
  } catch (err) {
    console.error(err);
    return responder({ enviado: false, motivo: "erro ao montar o aviso" }, 500);
  }
});
