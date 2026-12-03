import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import * as pdfjs from "../vendor/pdf.min.mjs";
import { lerFatura } from "./parser.js";
import { projetar, rotuloMes, CARTOES } from "./projecao.js";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.mjs", import.meta.url).href;
// Sessão própria do painel: não reaproveita o login anônimo do app lista-de-compras,
// que fica no mesmo endereço (tiagoxadao.github.io) e no mesmo projeto Supabase.
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { storageKey: "painel-faturas-auth" } });

const $ = (id) => document.getElementById(id);
const fmt = (v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtCurto = (v) => (v >= 1000 ? (v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " mil" : Math.round(v).toString());
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cor = (cartao) => `var(${CARTOES[cartao].cor})`;
const selo = (c, extra = "") => `<span class="selo ${extra}" style="background:${cor(c)}" title="${CARTOES[c].nome}">${CARTOES[c].sigla}</span>`;

// ---------- filtro por cartão ----------
let filtro = "todos";
try { filtro = localStorage.getItem("painel-filtro") || "todos"; } catch {}
if (!["todos", ...Object.keys(CARTOES)].includes(filtro)) filtro = "todos";
const visiveis = () => (filtro === "todos" ? Object.keys(CARTOES) : [filtro]);
function marcarFiltro() {
  document.querySelectorAll("#filtro button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.filtro === filtro)));
}
document.querySelectorAll("#filtro button").forEach((b) =>
  b.addEventListener("click", () => {
    filtro = b.dataset.filtro;
    try { localStorage.setItem("painel-filtro", filtro); } catch {}
    marcarFiltro();
    desenhar();
  })
);
marcarFiltro();

function aviso(txt, ms = 3500) {
  const el = $("aviso");
  el.textContent = txt;
  el.hidden = false;
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => (el.hidden = true), ms);
}

// ---------- autenticação ----------
async function iniciar() {
  const { data } = await sb.auth.getSession();
  mostrar(data.session);
  sb.auth.onAuthStateChange((_e, sessao) => mostrar(sessao));
}

let carregado = false;
function mostrar(sessao) {
  if (sessao?.user?.is_anonymous) { sb.auth.signOut(); sessao = null; }
  $("tela-login").hidden = !!sessao;
  $("painel").hidden = !sessao;
  $("acoes").hidden = !sessao;
  if (sessao && !carregado) {
    carregado = true;
    sb.rpc("assumir_faturas_iniciais").then(carregar);
  }
  if (!sessao) carregado = false;
}

$("form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("msg-login");
  msg.className = "msg";
  msg.textContent = "Entrando…";
  const { error } = await sb.auth.signInWithPassword({ email: $("email").value, password: $("senha").value });
  if (error) {
    msg.className = "msg erro";
    msg.textContent = /confirm/i.test(error.message) ? "Confirme seu e-mail pelo link que enviamos e tente de novo." : "E-mail ou senha incorretos.";
  } else msg.textContent = "";
});

$("criar-conta").addEventListener("click", async () => {
  const msg = $("msg-login");
  const email = $("email").value, senha = $("senha").value;
  if (!email || senha.length < 6) {
    msg.className = "msg erro";
    msg.textContent = "Preencha e-mail e uma senha de pelo menos 6 caracteres.";
    return;
  }
  const { data, error } = await sb.auth.signUp({ email, password: senha, options: { emailRedirectTo: location.origin + location.pathname } });
  if (error) { msg.className = "msg erro"; msg.textContent = error.message; return; }
  msg.className = "msg ok";
  msg.textContent = data.session ? "Conta criada!" : "Conta criada. Abra o e-mail de confirmação e depois entre aqui.";
});

$("sair").addEventListener("click", () => sb.auth.signOut());

// ---------- dados ----------
let estado = { faturas: [], lancamentos: [] };

async function carregar() {
  const [f, l] = await Promise.all([
    sb.from("faturas").select("*").order("mes_ref"),
    sb.from("lancamentos").select("*").range(0, 9999),
  ]);
  if (f.error || l.error) { aviso("Erro ao carregar dados: " + (f.error || l.error).message); return; }
  estado = { faturas: f.data, lancamentos: l.data };
  desenhar();
}

function desenhar() {
  const cs = visiveis();
  const faturas = estado.faturas.filter((f) => cs.includes(f.cartao));
  const ids = new Set(faturas.map((f) => f.id));
  const { meses, parcelasAtivas } = projetar(faturas, estado.lancamentos.filter((l) => ids.has(l.fatura_id)));
  desenharKpis(meses, parcelasAtivas);
  desenharLegenda();
  desenharGrafico(meses);
  desenharTabela(meses);
  desenharParcelas(parcelasAtivas);
  desenharFaturas(faturas);
}

function desenharKpis(meses, ativas) {
  const reais = meses.filter((m) => Object.values(m.cartoes).some((c) => c.tipo === "real"));
  const atual = reais[reais.length - 1];
  const futuros = meses.filter((m) => atual && m.mes > atual.mes);
  const prox = futuros[0];
  const comprometido = futuros.reduce((s, m) => s + m.total, 0);
  const fim = futuros.length ? futuros[futuros.length - 1].mes : null;
  const k = (rot, val, det) => `<div class="kpi"><div class="rot">${rot}</div><div class="val">${val}</div><div class="det">${det}</div></div>`;
  $("kpis").innerHTML = !atual
    ? k("Nenhuma fatura ainda", "—", "Use “Importar faturas” para começar")
    : k(`Faturas de ${rotuloMes(atual.mes, true)}`, fmt(atual.total), Object.entries(atual.cartoes).map(([c, v]) => `${CARTOES[c].nome} ${fmt(v.valor)}`).join(" · ")) +
      k(prox ? `Já previsto para ${rotuloMes(prox.mes, true)}` : "Próximo mês", prox ? fmt(prox.total) : fmt(0), "só parcelas já contratadas; compras novas somam a isso") +
      k("Total já comprometido", fmt(comprometido), fim ? `de ${rotuloMes(futuros[0].mes)} até ${rotuloMes(fim)}` : "sem parcelas futuras") +
      k("Parcelamentos ativos", String(ativas.length), ativas.length ? `maior: ${esc(ativas[0].descricao)} (${fmt(ativas[0].restante)})` : "");
}

function desenharLegenda() {
  $("legenda").innerHTML =
    visiveis().map((c) => `<span>${selo(c)}${CARTOES[c].nome}</span>`).join("") +
    `<span><svg width="12" height="12" aria-hidden="true"><rect width="12" height="12" rx="3" fill="url(#hach-leg)"/><defs><pattern id="hach-leg" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="var(--surface-2)"/><rect width="2" height="4" fill="var(--text-secondary)"/></pattern></defs></svg>Previsto</span>`;
}

function desenharGrafico(meses) {
  const box = $("grafico");
  if (!meses.length) { box.innerHTML = `<p class="vazio">Importe uma fatura para ver o gráfico.</p>`; return; }
  const largura = Math.max(box.clientWidth || 800, meses.length * 46 + 60);
  const altura = 300, m = { t: 24, r: 8, b: 28, l: 52 };
  const iw = largura - m.l - m.r, ih = altura - m.t - m.b;
  const max = Math.max(...meses.map((x) => x.total)) || 1;
  const bruto = max / 4, mag = Math.pow(10, Math.floor(Math.log10(bruto)));
  const passo = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((v) => v >= bruto);
  const topo = passo * 4;
  const y = (v) => m.t + ih - (v / topo) * ih;
  const col = iw / meses.length;
  const bw = Math.min(40, col * 0.62);
  const ticks = 4;

  let s = `<svg width="${largura}" height="${altura}" role="img" aria-label="Valor das faturas por mês">`;
  s += `<defs>${Object.keys(CARTOES).map((c) => `<pattern id="hach-${c}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="${cor(c)}" opacity=".28"/><rect width="2.5" height="6" fill="${cor(c)}"/></pattern>`).join("")}</defs>`;
  for (let i = 0; i <= ticks; i++) {
    const v = (topo / ticks) * i;
    s += `<line x1="${m.l}" x2="${largura - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)" />`;
    s += `<text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${fmtCurto(v)}</text>`;
  }
  meses.forEach((mes, i) => {
    const cx = m.l + col * i + col / 2;
    s += `<g class="coluna" data-i="${i}"><rect class="alvo" x="${m.l + col * i}" y="${m.t}" width="${col}" height="${ih}" rx="6"/>`;
    let acum = 0;
    const segs = visiveis().filter((c) => mes.cartoes[c]?.valor > 0);
    segs.forEach((c, j) => {
      const v = mes.cartoes[c];
      const y0 = y(acum), y1 = y(acum + v.valor);
      const gap = j > 0 ? 2 : 0;
      const h = Math.max(0, y0 - y1 - gap);
      const fill = v.tipo === "real" ? cor(c) : `url(#hach-${c})`;
      const ultimo = j === segs.length - 1;
      // topo arredondado só no último segmento
      s += ultimo
        ? `<path d="M${cx - bw / 2},${y0 - gap} V${y1 + 4} Q${cx - bw / 2},${y1} ${cx - bw / 2 + 4},${y1} H${cx + bw / 2 - 4} Q${cx + bw / 2},${y1} ${cx + bw / 2},${y1 + 4} V${y0 - gap} Z" fill="${fill}" pointer-events="none"/>`
        : `<rect x="${cx - bw / 2}" y="${y1}" width="${bw}" height="${h}" fill="${fill}" pointer-events="none"/>`;
      acum += v.valor;
    });
    s += `<text class="valor-topo" x="${cx}" y="${y(mes.total) - 6}" text-anchor="middle" pointer-events="none">${fmtCurto(mes.total)}</text>`;
    s += `<text x="${cx}" y="${altura - 8}" text-anchor="middle" pointer-events="none">${rotuloMes(mes.mes)}</text></g>`;
  });
  s += `<line x1="${m.l}" x2="${largura - m.r}" y1="${y(0)}" y2="${y(0)}" stroke="var(--border)"/></svg>`;
  box.innerHTML = s;

  const tip = $("tooltip");
  box.querySelectorAll(".coluna").forEach((g) => {
    const mostrarTip = (ev) => {
      box.querySelectorAll(".coluna.ativa").forEach((x) => x.classList.remove("ativa"));
      g.classList.add("ativa");
      const mes = meses[+g.dataset.i];
      const linhas = visiveis().filter((c) => mes.cartoes[c]).map((c) => {
        const v = mes.cartoes[c];
        return `<div class="t-linha"><span>${selo(c)} ${CARTOES[c].nome} <span class="tag">${v.tipo === "real" ? "fatura" : "previsto"}</span></span><b>${fmt(v.valor)}</b></div>`;
      }).join("");
      const n = mes.parcelas.length;
      tip.innerHTML = `<div class="t-mes">${rotuloMes(mes.mes, true)}</div>${linhas}<div class="t-linha t-total"><span>Total</span><span>${fmt(mes.total)}</span></div>${n ? `<div class="sub" style="margin-top:6px">${n} parcela${n > 1 ? "s" : ""} prevista${n > 1 ? "s" : ""}</div>` : ""}`;
      tip.hidden = false;
      const r = tip.getBoundingClientRect();
      let x = ev.clientX + 14, yy = ev.clientY + 14;
      if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14;
      if (yy + r.height > innerHeight - 8) yy = ev.clientY - r.height - 14;
      tip.style.left = x + "px";
      tip.style.top = yy + "px";
    };
    g.addEventListener("mousemove", mostrarTip);
    g.addEventListener("click", mostrarTip);
    g.addEventListener("mouseleave", () => { tip.hidden = true; g.classList.remove("ativa"); });
  });
}

function desenharTabela(meses) {
  const cs = visiveis();
  $("tabela-meses").innerHTML = `<div class="tabela-rolagem"><table><thead><tr><th>Mês</th>${cs.map((c) => `<th class="num">${CARTOES[c].nome}</th>`).join("")}<th class="num">Total</th><th>Situação</th></tr></thead><tbody>${meses
    .map((m) => {
      const real = Object.values(m.cartoes).some((c) => c.tipo === "real");
      return `<tr><td>${rotuloMes(m.mes, true)}</td>${cs.map((c) => `<td class="num">${m.cartoes[c] ? fmt(m.cartoes[c].valor) : "—"}</td>`).join("")}<td class="num"><b>${fmt(m.total)}</b></td><td><span class="tag">${real ? "fatura fechada" : "previsto"}</span></td></tr>`;
    })
    .join("")}</tbody></table></div>`;
}

function desenharParcelas(ativas) {
  if (!ativas.length) { $("parcelas").innerHTML = `<p class="vazio">Nenhum parcelamento em andamento.</p>`; return; }
  $("parcelas").innerHTML = `<div class="tabela-rolagem"><table><thead><tr><th>Compra</th><th>Parcela</th><th class="num">Valor</th><th class="num">Falta</th><th>Última</th></tr></thead><tbody>${ativas
    .map((p) => `<tr><td class="desc">${selo(p.cartao)} ${esc(p.descricao)}</td><td>${p.parcela}/${p.total_parcelas}<div class="barra-prog"><i style="width:${(p.parcela / p.total_parcelas) * 100}%;background:${cor(p.cartao)}"></i></div></td><td class="num">${fmt(p.valor)}</td><td class="num"><b>${fmt(p.restante)}</b></td><td>${rotuloMes(p.ultima_parcela)}</td></tr>`)
    .join("")}</tbody></table></div>`;
}

function desenharFaturas(lista) {
  const fs = [...lista].sort((a, b) => b.mes_ref.localeCompare(a.mes_ref) || a.cartao.localeCompare(b.cartao));
  if (!fs.length) { $("faturas").innerHTML = `<p class="vazio">Nenhuma fatura importada.</p>`; return; }
  $("faturas").innerHTML = fs.map((f) => {
    const confere = Math.abs(Number(f.total) - Number(f.soma_lancamentos)) < 0.05;
    return `<div class="fatura-item"><div><div>${selo(f.cartao, "grande")} <b>${CARTOES[f.cartao].nome}</b> · ${rotuloMes(f.mes_ref, true)}</div>
      <div class="det">Vence ${f.vencimento.split("-").reverse().join("/")} · ${fmt(Number(f.total))} · <span class="${confere ? "ok" : "alerta"}">${confere ? "✓ lançamentos conferem" : "⚠ soma " + fmt(Number(f.soma_lancamentos))}</span></div></div>
      <button class="btn mini fantasma" data-apagar="${f.id}">Remover</button></div>`;
  }).join("");
  $("faturas").querySelectorAll("[data-apagar]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!confirm("Remover esta fatura e seus lançamentos?")) return;
      const { error } = await sb.from("faturas").delete().eq("id", b.dataset.apagar);
      if (error) aviso("Erro: " + error.message); else { aviso("Fatura removida."); carregar(); }
    })
  );
}

// ---------- importação ----------
let pendentes = [];
$("arquivo").addEventListener("change", async (e) => {
  const arquivos = [...e.target.files];
  e.target.value = "";
  if (!arquivos.length) return;
  aviso("Lendo " + arquivos.length + " arquivo(s)…");
  pendentes = [];
  const html = [];
  for (const arq of arquivos) {
    try {
      const pdf = await pdfjs.getDocument({ data: new Uint8Array(await arq.arrayBuffer()) }).promise;
      const r = await lerFatura(pdf);
      r.arquivo = arq.name;
      pendentes.push(r);
      const confere = r.total != null && Math.abs(r.total - r.soma_lancamentos) < 0.05;
      const parc = r.lancamentos.filter((l) => l.parcela && l.parcela < l.total_parcelas);
      const existe = estado.faturas.some((f) => f.cartao === r.cartao && f.mes_ref === r.mes_ref);
      html.push(`<div class="previa-item"><div>${selo(r.cartao, "grande")} <b>${CARTOES[r.cartao].nome}</b> · vence ${r.vencimento.split("-").reverse().join("/")} · ${esc(arq.name)}</div>
        <div class="sub">Total da fatura ${r.total != null ? fmt(r.total) : "?"} · ${r.lancamentos.length} lançamentos somando ${fmt(r.soma_lancamentos)} ·
        <span class="${confere ? "ok" : "alerta"}">${confere ? "✓ confere" : "⚠ não bate com o total — confira"}</span></div>
        <div class="sub">${parc.length} compras parceladas continuam nos próximos meses${existe ? ' · <b class="alerta">vai substituir a fatura já importada deste mês</b>' : ""}</div>
        <details><summary class="sub">Ver lançamentos</summary><div class="lista"><table><tbody>${r.lancamentos.map((l) => `<tr><td>${l.data_compra.split("-").reverse().join("/")}</td><td class="desc">${esc(l.descricao)}</td><td>${l.parcela ? l.parcela + "/" + l.total_parcelas : ""}</td><td class="num">${fmt(l.valor)}</td></tr>`).join("")}</tbody></table></div></details></div>`);
    } catch (err) {
      html.push(`<div class="previa-item"><b>${esc(arq.name)}</b><div class="erro">${esc(err.message || err)}</div></div>`);
    }
  }
  $("previa").innerHTML = html.join("");
  $("confirmar-import").disabled = !pendentes.length;
  $("dlg-import").showModal();
});

$("cancelar-import").addEventListener("click", () => $("dlg-import").close());

$("confirmar-import").addEventListener("click", async () => {
  const btn = $("confirmar-import");
  btn.disabled = true;
  try {
    for (const r of pendentes) {
      await sb.from("faturas").delete().eq("cartao", r.cartao).eq("mes_ref", r.mes_ref);
      const { data: f, error } = await sb.from("faturas").insert({
        cartao: r.cartao, vencimento: r.vencimento, mes_ref: r.mes_ref, total: r.total,
        soma_lancamentos: r.soma_lancamentos, banco_proxima: r.banco_proxima, banco_demais: r.banco_demais, arquivo: r.arquivo,
      }).select().single();
      if (error) throw error;
      const { error: e2 } = await sb.from("lancamentos").insert(r.lancamentos.map((l) => ({ ...l, fatura_id: f.id })));
      if (e2) throw e2;
    }
    $("dlg-import").close();
    aviso(pendentes.length + " fatura(s) importada(s).");
    await carregar();
  } catch (err) {
    aviso("Erro ao salvar: " + err.message, 6000);
  } finally {
    btn.disabled = false;
  }
});

let redim;
addEventListener("resize", () => { clearTimeout(redim); redim = setTimeout(() => estado.faturas.length && desenhar(), 150); });

iniciar();
