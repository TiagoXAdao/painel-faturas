import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import * as pdfjs from "../vendor/pdf.min.mjs";
import { lerFatura } from "./parser.js";
import { lerFaturaXlsx } from "./parser_xlsx.js";
import { projetar, rotuloMes, somaMes, CARTOES } from "./projecao.js";
import { categoria, CATEGORIAS, OUTROS } from "./categorias.js";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.mjs", import.meta.url).href;
// Sessão própria do painel: não reaproveita o login anônimo do app lista-de-compras,
// que fica no mesmo endereço (tiagoxadao.github.io) e no mesmo projeto Supabase.
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { storageKey: "painel-faturas-auth" } });

// ---------- utilidades ----------
const $ = (id) => document.getElementById(id);
const fmt = (v) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtCurto = (v) => (v >= 1000 ? (v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " mil" : Math.round(v).toString());
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cor = (c) => `var(--${c})`;
const dataBR = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");
const r2 = (v) => Math.round(v * 100) / 100;
const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const mesAtual = () => hojeISO().slice(0, 7);
const logo = (c, tam = "") => `<img class="logo ${tam} logo-${c}" src="img/${c}.png" alt="${CARTOES[c].nome}" title="${CARTOES[c].nome}">`;
const ICONE = {
  ver: '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  editar: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>',
  excluir: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  ant: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  prox: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h5"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  alerta: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  carteira: '<path d="M3 7h18v13H3z"/><path d="M16 13h2M3 7l3-4h12l3 4"/>',
  // carteira com o cifrão e a seta saindo dela: dinheiro que sai
  despesa: '<path d="M4.5 12.5H3.8A1.8 1.8 0 0 0 2 14.3v5.4a1.8 1.8 0 0 0 1.8 1.8h12.4a1.8 1.8 0 0 0 1.8-1.8v-5.4a1.8 1.8 0 0 0-1.8-1.8h-1.7"/><path d="M14 17h.6"/><path d="M12 4.2C11.5 3.3 10.6 2.9 9.5 2.9 8 2.9 7 3.6 7 4.8c0 2.7 5.2 1.3 5.2 4 0 1.2-1.1 1.9-2.7 1.9-1.3 0-2.3-.5-2.8-1.4M9.5 1.2v12.3"/><path d="M19.5 10V2.5M16.8 5.2l2.7-2.7 2.7 2.7"/>',
  meta: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
};

function aviso(txt, ms = 3500) {
  const el = $("aviso");
  el.textContent = txt;
  el.hidden = false;
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => (el.hidden = true), ms);
}

function statusFatura(f) {
  if (f.pago_em) return "paga";
  if (f.aberta) return "aberta"; // veio de planilha da fatura aberta (valor parcial, ainda não fechou)
  return f.vencimento < hojeISO() ? "vencida" : "pendente";
}
const ROT_STATUS = { paga: "Paga", aberta: "Em aberto", pendente: "Pendente", vencida: "Vencida" };
const pill = (s) => `<span class="status ${s}">${ROT_STATUS[s]}</span>`;
const nomeFatura = (f) => `Fatura ${CARTOES[f.cartao].nome} · ${MESES_LONGOS[+f.mes_ref.slice(5) - 1]}/${f.mes_ref.slice(0, 4)}`;

// ---------- autenticação ----------
let usuario = null;
let carregado = false;
let modoCadastro = false;

async function iniciar() {
  const { data } = await sb.auth.getSession();
  mostrar(data.session);
  sb.auth.onAuthStateChange((_e, sessao) => mostrar(sessao));
}

function mostrar(sessao) {
  if (sessao?.user?.is_anonymous) { sb.auth.signOut(); sessao = null; }
  usuario = sessao?.user || null;
  const logado = !!usuario;
  $("tela-login").hidden = logado;
  $("topo-dir").hidden = !logado;
  if (!logado) {
    carregado = false;
    $("app").hidden = $("menu").hidden = $("tela-pendente").hidden = true;
    return;
  }
  atualizarSaudacao();
  if (carregado) { const y = scrollY; rotear(); scrollTo({ top: y, behavior: "instant" }); return; } // renovar a sessão não pode jogar a tela para o topo
  carregado = true;
  // Só contas autorizadas (tabela "membros") veem e importam as faturas compartilhadas.
  sb.rpc("eh_membro").then(({ data: membro }) => {
    souMembro = !!membro;
    $("menu-financeiro").hidden = !souMembro; // aba Financeiro: cada membro vê só os próprios dados (RLS)
    $("app").hidden = $("menu").hidden = $("importar").hidden = !membro;
    $("acesso-pessoas").hidden = !membro;
    $("tela-pendente").hidden = !!membro;
    $("pendente-email").textContent = usuario?.email || "";
    if (membro) { rotear(); carregar(); }
  });
}

function nomeUsuario() {
  const n = usuario?.user_metadata?.nome;
  if (n) return n;
  const base = (usuario?.email || "").split("@")[0].split(/[._\-+\d]/)[0];
  return base ? base[0].toUpperCase() + base.slice(1) : "você";
}
function atualizarSaudacao() {
  const nome = nomeUsuario();
  const h = new Date().getHours();
  const per = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
  $("ola").textContent = `Bem-vindo, ${nome} 👋`;
  const d = new Date();
  $("hoje").textContent = `${per}! Hoje é ${d.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`;
  $("avatar").textContent = nome.slice(0, 1).toUpperCase();
  $("mc-nome").textContent = nome;
  $("mc-email").textContent = usuario?.email || "";
}

function alternarModo(cadastro) {
  modoCadastro = cadastro;
  $("campo-nome").hidden = !cadastro;
  $("login-titulo").textContent = cadastro ? "Criar conta" : "Entrar";
  $("login-sub").textContent = cadastro ? "Leva menos de um minuto." : "Use seu e-mail e senha.";
  $("btn-login").textContent = cadastro ? "Criar conta" : "Entrar";
  $("alternar-login").innerHTML = cadastro ? "Já tem conta? <b>Entrar</b>" : "Ainda não tem conta? <b>Criar conta</b>";
  $("senha").autocomplete = cadastro ? "new-password" : "current-password";
  $("msg-login").textContent = "";
}
$("alternar-login").addEventListener("click", () => alternarModo(!modoCadastro));

$("form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("msg-login");
  const email = $("email").value.trim(), senha = $("senha").value;
  msg.className = "msg";
  if (modoCadastro) {
    msg.textContent = "Criando conta…";
    const nome = $("nome").value.trim();
    const { data, error } = await sb.auth.signUp({ email, password: senha, options: { data: nome ? { nome } : {}, emailRedirectTo: location.origin + location.pathname } });
    if (error) { msg.className = "msg erro"; msg.textContent = error.message; return; }
    msg.className = "msg ok";
    msg.textContent = data.session ? "Conta criada!" : "Conta criada. Confirme pelo link no seu e-mail e depois entre aqui.";
    return;
  }
  msg.textContent = "Entrando…";
  const { error } = await sb.auth.signInWithPassword({ email, password: senha });
  if (error) {
    msg.className = "msg erro";
    msg.textContent = /confirm/i.test(error.message) ? "Confirme seu e-mail pelo link que enviamos e tente de novo." : "E-mail ou senha incorretos.";
  } else msg.textContent = "";
});

// tema claro/escuro (guardado neste navegador; o <head> já aplica antes de pintar a tela)
const CHAVE_TEMA = "faturo-tema";
function aplicarTema(t, guardar) {
  t = t === "dark" ? "dark" : "light";
  document.documentElement.dataset.tema = t;
  const meta = document.getElementById("meta-tema"); if (meta) meta.content = t === "dark" ? "#0d0c10" : "#e9e3d6";
  document.querySelectorAll("[data-opcao-tema]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.opcaoTema === t)));
  if (guardar) { try { localStorage.setItem(CHAVE_TEMA, t); } catch { /* sem armazenamento: vale só nesta visita */ } }
}
document.querySelectorAll("[data-opcao-tema]").forEach((b) => b.addEventListener("click", () => aplicarTema(b.dataset.opcaoTema, true)));
aplicarTema(document.documentElement.dataset.tema, false);

// menu da conta
$("avatar").addEventListener("click", (e) => {
  e.stopPropagation();
  const m = $("menu-conta");
  m.hidden = !m.hidden;
  $("avatar").setAttribute("aria-expanded", String(!m.hidden));
});
document.addEventListener("click", (e) => { if (!$("menu-conta").contains(e.target)) $("menu-conta").hidden = true; });
$("sair").addEventListener("click", () => { $("menu-conta").hidden = true; sb.auth.signOut(); });
// ---------- pessoas com acesso ----------
async function listarMembros() {
  const { data, error } = await sb.from("membros").select("email, created_at").order("created_at");
  if (error) { $("lista-membros").innerHTML = `<p class="erro">${esc(error.message)}</p>`; return; }
  const eu = (usuario?.email || "").toLowerCase();
  $("lista-membros").innerHTML = data.map((m) => `<div class="item"><span class="avatar mini">${esc(m.email[0].toUpperCase())}</span><div class="i-txt"><div class="i-tit">${esc(m.email)}${m.email === eu ? ' <span class="tag">você</span>' : ""}</div><div class="i-sub">desde ${new Date(m.created_at).toLocaleDateString("pt-BR")}</div></div>${m.email === eu ? "" : `<button class="icone-btn perigo" data-remover="${esc(m.email)}" title="Remover acesso" aria-label="Remover acesso">${ICONE.excluir}</button>`}</div>`).join("");
  $("lista-membros").querySelectorAll("[data-remover]").forEach((b) => (b.onclick = async () => {
    if (!confirm(`Remover o acesso de ${b.dataset.remover}?`)) return;
    const { error } = await sb.from("membros").delete().eq("email", b.dataset.remover);
    if (error) aviso("Erro: " + error.message); else listarMembros();
  }));
}
$("acesso-pessoas").addEventListener("click", () => { $("menu-conta").hidden = true; listarMembros(); $("dlg-membros").showModal(); });
$("form-membro").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("novo-membro").value.trim().toLowerCase();
  if (!email) return;
  const { error } = await sb.from("membros").insert({ email });
  if (error) return aviso(/duplicate/i.test(error.message) ? "Esse e-mail já tem acesso." : "Erro: " + error.message);
  $("novo-membro").value = "";
  aviso("Acesso liberado para " + email);
  listarMembros();
});
$("pendente-sair").addEventListener("click", () => sb.auth.signOut());

$("mudar-nome").addEventListener("click", async () => {
  $("menu-conta").hidden = true;
  const nome = prompt("Como você quer ser chamado?", nomeUsuario());
  if (!nome || !nome.trim()) return;
  const { data, error } = await sb.auth.updateUser({ data: { nome: nome.trim() } });
  if (error) return aviso("Erro: " + error.message);
  usuario = data.user;
  atualizarSaudacao();
});

// ---------- posição da rolagem: lembra onde você estava ao sair e voltar ----------
try { history.scrollRestoration = "manual"; } catch {} // quem restaura somos nós (os dados chegam depois da página)
let rolagens = {}, viewAtual = null, rolagemLiberada = false, tRolagem;
try { rolagens = JSON.parse(sessionStorage.getItem("painel-rolagem") || "{}"); } catch {}
function salvarRolagem() {
  if (!rolagemLiberada || !viewAtual) return;
  rolagens[viewAtual] = Math.round(scrollY);
  try { sessionStorage.setItem("painel-rolagem", JSON.stringify(rolagens)); } catch {}
}
function restaurarRolagem() { scrollTo({ top: rolagens[viewAtual] || 0, behavior: "instant" }); }
addEventListener("scroll", () => { clearTimeout(tRolagem); tRolagem = setTimeout(salvarRolagem, 100); }, { passive: true });
addEventListener("pagehide", salvarRolagem);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") salvarRolagem(); });

// ---------- navegação ----------
const VIEWS = ["dashboard", "faturas", "despesas", "relatorios", "cartoes", "contas", "investimentos", "financeiro"];
let souMembro = false; // aba Financeiro: qualquer membro, mas só vê e edita os próprios dados (RLS no banco)
function rotear() {
  const pedida = location.hash.slice(1);
  const v = VIEWS.includes(pedida) && (pedida !== "financeiro" || souMembro) ? pedida : "dashboard";
  document.querySelectorAll(".view").forEach((s) => (s.hidden = s.dataset.view !== v));
  document.querySelectorAll("#menu a").forEach((a) => (a.dataset.view === v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  viewAtual = v;
  $("tooltip").hidden = true;
  $("filtro").hidden = v === "investimentos" || v === "financeiro"; // filtro por cartão não faz sentido nessas abas
  document.querySelector('#menu a[aria-current="page"]')?.scrollIntoView({ inline: "center", block: "nearest" });
  if (usuario) desenhar();
}
addEventListener("hashchange", () => { salvarRolagem(); rotear(); restaurarRolagem(); }); // cada aba volta para onde você parou

// ---------- filtro por cartão ----------
let filtro = "todos";
try { filtro = localStorage.getItem("painel-filtro") || "todos"; } catch {}
if (!["todos", ...Object.keys(CARTOES)].includes(filtro)) filtro = "todos";
const visiveis = () => (filtro === "todos" ? Object.keys(CARTOES) : [filtro]);
function definirFiltro(f) {
  filtro = f;
  try { localStorage.setItem("painel-filtro", filtro); } catch {}
  document.querySelectorAll("#filtro button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.filtro === filtro)));
  desenhar();
}
document.querySelectorAll("#filtro button").forEach((b) => b.addEventListener("click", () => definirFiltro(b.dataset.filtro)));
document.querySelectorAll("#filtro button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.filtro === filtro)));

// ---------- dados ----------
let estado = { faturas: [], lancamentos: [] };
let calMes = mesAtual();
let statusLista = "todas";
let despMes = null, despBusca = "", despCat = null;

async function carregar() {
  const [f, l] = await Promise.all([
    sb.from("faturas").select("*").order("mes_ref"),
    sb.from("lancamentos").select("*").range(0, 9999),
  ]);
  if (f.error || l.error) { aviso("Erro ao carregar dados: " + (f.error || l.error).message); return; }
  estado = { faturas: f.data, lancamentos: l.data };
  const [c, si, inv] = await Promise.all([
    sb.from("configuracoes").select("*"),
    sb.from("simulacoes").select("*").order("created_at"),
    sb.from("investimentos").select("*").order("created_at"),
  ]);
  if (!c.error) config = Object.fromEntries(c.data.map((r) => [r.chave, r.valor]));
  if (!si.error) simulacoes = si.data;
  if (!inv.error) investimentos = inv.data;
  if (souMembro) {
    // RLS já restringe ao próprio usuário: cada conta só recebe as suas linhas.
    const fin = await sb.from("financeiro_itens").select("*").eq("ano", ANO_FIN).order("ordem");
    if (!fin.error) financeiro = fin.data;
  }
  if (await conciliarPagamentos()) return carregar();
  desenhar();
  if (!rolagemLiberada) { rolagemLiberada = true; restaurarRolagem(); } // 1ª carga: volta para onde estava
}

// Cada fatura traz o pagamento da anterior ("Pagamentos efetuados" no Itaú,
// "PAGAMENTO RECEBIDO - OBRIGADO" no Bradesco). Se o valor pago cobre a fatura
// do mês anterior do mesmo cartão, ela é marcada como paga com a data do pagamento.
async function conciliarPagamentos() {
  let mudou = false;
  for (const f of estado.faturas) {
    if (!f.pagamento_anterior_em) continue;
    const ant = estado.faturas.find((x) => x.cartao === f.cartao && x.mes_ref === somaMes(f.mes_ref, -1));
    if (!ant || ant.pago_em || ant.total == null) continue;
    if (Number(f.pagamento_anterior_valor) + 0.05 < Number(ant.total)) continue; // pagamento parcial: não dá baixa
    const { error } = await sb.from("faturas").update({ pago_em: f.pagamento_anterior_em }).eq("id", ant.id).is("pago_em", null);
    if (!error) mudou = true;
  }
  return mudou;
}

// PDFs que separam as letras ("MIDEA CO M BR IT"): reaproveita o nome já conhecido da mesma loja.
function limparDescricoes(lancs) {
  const conhecidas = new Map();
  for (const l of estado.lancamentos) {
    const k = l.descricao.replace(/\s+/g, "").toLowerCase();
    if (!conhecidas.has(k) || l.descricao.split(" ").length < conhecidas.get(k).split(" ").length) conhecidas.set(k, l.descricao);
  }
  for (const l of lancs) {
    const k = l.descricao.replace(/\s+/g, "").toLowerCase();
    if (conhecidas.has(k)) l.descricao = conhecidas.get(k);
  }
}

// ---------- fatura aberta x fechada ----------
// Toda fatura importada já está FECHADA (o PDF só sai depois do fechamento) e traz a previsão de
// fechamento da próxima. A fatura EM ABERTO de cada cartão é a seguinte à última importada,
// enquanto a data de fechamento prevista não chegar; passou dela, a aberta é a do mês seguinte.
function faturaEmAberto(cartao, faturas = estado.faturas) {
  const fs = faturas.filter((f) => f.cartao === cartao).sort((a, b) => a.mes_ref.localeCompare(b.mes_ref));
  const ult = fs[fs.length - 1];
  if (!ult) return null;
  // Se a última importada é a própria fatura aberta (planilha), é ela que está em aberto; o fechamento
  // dela vem da fatura anterior (que avisou "previsão de fechamento da próxima fatura").
  let mes = ult.aberta ? ult.mes_ref : somaMes(ult.mes_ref, 1);
  let fecha = (ult.aberta ? fs[fs.length - 2]?.proximo_fechamento : ult.proximo_fechamento) || null;
  while (fecha && fecha < hojeISO()) { // já fechou e ainda não foi importada
    mes = somaMes(mes, 1);
    const [a, m, d] = fecha.split("-").map(Number);
    const prox = new Date(a, m, Math.min(d, new Date(a, m + 1, 0).getDate()));
    fecha = `${prox.getFullYear()}-${String(prox.getMonth() + 1).padStart(2, "0")}-${String(prox.getDate()).padStart(2, "0")}`;
  }
  return { cartao, mes, fecha };
}
function mesEmAberto(cs, faturas = estado.faturas) {
  const abertas = cs.map((c) => faturaEmAberto(c, faturas)).filter(Boolean);
  return abertas.length ? abertas.map((a) => a.mes).sort()[0] : null;
}

function dadosFiltrados() {
  const cs = visiveis();
  const faturas = estado.faturas.filter((f) => cs.includes(f.cartao));
  const ids = new Set(faturas.map((f) => f.id));
  const lancamentos = estado.lancamentos.filter((l) => ids.has(l.fatura_id));
  const proj = projetar(faturas, lancamentos);
  const reais = [...new Set(faturas.map((f) => f.mes_ref))].sort();
  // mês de referência do painel: a fatura que está em aberto (a próxima depois das já fechadas)
  const abertas = cs.map((c) => faturaEmAberto(c, faturas)).filter(Boolean);
  const ref = mesEmAberto(cs, faturas) || reais[reais.length - 1] || null;
  const refMes = proj.meses.find((m) => m.mes === ref) || { mes: ref, cartoes: {}, parcelas: [], total: 0 };
  const futuros = proj.meses.filter((m) => ref && m.mes >= ref);
  return { cs, faturas, lancamentos, ...proj, ref, refMes, abertas, futuros };
}

// ---------- teto de gastos (fica na conta do usuário) ----------
// O teto fica na tabela compartilhada "configuracoes": vale igual para todas as pessoas com acesso.
let config = {}, simulacoes = [], investimentos = [];
const teto = () => { const v = Number(config.teto_gastos); return v > 0 ? v : null; };
function lerValor(txt) {
  txt = (txt || "").replace(/[R$\s]/g, "");
  if (!txt) return null;
  return Number(/,/.test(txt) ? txt.replace(/\./g, "").replace(",", ".") : txt);
}
function desenharAlertaTeto() {
  const t = teto();
  const el = $("alerta-teto");
  // o teto vale para a fatura em aberto, somando todos os cartões
  const cs = Object.keys(CARTOES);
  const ref = mesEmAberto(cs);
  const total = projetar(estado.faturas, estado.lancamentos).meses.find((m) => m.mes === ref)?.total || 0;
  if (!t || !ref) { el.hidden = true; return; }
  const acima = total > t;
  el.classList.toggle("ok", !acima);
  el.setAttribute("role", acima ? "alert" : "status");
  $("alerta-teto-ic").innerHTML = acima
    ? '<path d="M12 3.5 22 20.5H2z"/><path d="M12 10v4.5M12 17.4v.1"/>'
    : '<circle cx="12" cy="12" r="9"/><path d="M7.5 12.3l3 3 6-6.3"/>';
  $("alerta-teto-txt").textContent = acima ? "Limite de gastos excedido" : "Abaixo do limite de gastos";
  el.hidden = false;
}
$("config-teto").addEventListener("click", () => {
  $("menu-conta").hidden = true;
  const t = teto();
  $("teto-valor").value = t ? t.toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : "";
  $("dlg-teto").showModal();
});
$("form-teto").addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = lerValor($("teto-valor").value);
  if (v !== null && !(v > 0)) return aviso("Digite um valor válido, como 5.000,00.");
  const { error } = await sb.from("configuracoes").upsert({ chave: "teto_gastos", valor: v, atualizado_por: usuario.id, updated_at: new Date().toISOString() });
  if (error) return aviso("Erro: " + error.message);
  config.teto_gastos = v;
  $("dlg-teto").close();
  aviso(v ? `Teto de gastos definido em ${fmt(v)}.` : "Alerta de teto desligado.");
  desenhar();
});

// ---------- final dos cartões (4 últimos dígitos, só para identificar) ----------
$("config-finais").addEventListener("click", () => {
  $("menu-conta").hidden = true;
  for (const c of Object.keys(CARTOES)) $("final-" + c).value = finalCartao(c) || "";
  $("dlg-finais").showModal();
});
$("form-finais").addEventListener("submit", async (e) => {
  e.preventDefault();
  const valor = {};
  for (const c of Object.keys(CARTOES)) {
    const v = $("final-" + c).value.trim();
    if (v && !/^\d{4}$/.test(v)) return aviso(`Digite só os 4 últimos números do ${CARTOES[c].nome}.`);
    if (v) valor[c] = v;
  }
  const { error } = await sb.from("configuracoes").upsert({ chave: "finais_cartoes", valor, atualizado_por: usuario.id, updated_at: new Date().toISOString() });
  if (error) return aviso("Erro: " + error.message);
  config.finais_cartoes = valor;
  $("dlg-finais").close();
  aviso("Final dos cartões salvo.");
  desenhar();
});

function desenhar() {
  if (!usuario) return;
  desenharAlertaTeto();
  const d = dadosFiltrados();
  const v = document.querySelector(".view:not([hidden])")?.dataset.view;
  if (v === "dashboard") desenharDashboard(d);
  if (v === "faturas") desenharListaFaturas(d);
  if (v === "despesas") desenharDespesas(d);
  if (v === "relatorios") desenharRelatorios(d);
  if (v === "cartoes") desenharCartoes();
  if (v === "contas") desenharContas();
  if (v === "investimentos") desenharInvestimentos();
  if (v === "financeiro" && souMembro) desenharFinanceiro();
}

// ================= DASHBOARD =================
function desenharDashboard(d) {
  desenharKpis(d);
  desenharLegenda(d.cs);
  desenharGrafico(d.meses, $("grafico"));
  desenharResumo(d);
  desenharCalendario(d);
  desenharCategorias(d);
  desenharProximas(d);
  desenharParcelasResumo(d.parcelasAtivas);
}

function kpi(rot, val, det, icone, classeIcone, extra = "") {
  return `<div class="kpi ${extra}"><div class="k-topo"><span class="k-icone ${classeIcone}"><svg viewBox="0 0 24 24">${icone}</svg></span><span class="k-rot">${rot}</span></div><div class="k-val">${val}</div><div class="k-det">${det}</div></div>`;
}

function desenharKpis(d) {
  const st = d.faturas.map(statusFatura);
  const n = (s) => st.filter((x) => x === s).length;
  const parcial = (c) => d.faturas.some((f) => f.cartao === c && f.mes_ref === d.ref && f.aberta);
  const porCartao = d.cs.filter((c) => d.refMes.cartoes[c]).map((c) => `${CARTOES[c].nome} ${fmt(d.refMes.cartoes[c].valor)}${parcial(c) ? " (parcial)" : ""}`);
  const fechas = d.abertas.filter((a) => a.mes === d.ref && a.fecha).map((a) => `${d.cs.length > 1 ? CARTOES[a.cartao].nome + " " : ""}fecha ${dataBR(a.fecha).slice(0, 5)}`);
  const valorPend = d.faturas.filter((f) => !["paga", "aberta"].includes(statusFatura(f))).reduce((s, f) => s + Number(f.total), 0);
  $("kpis").innerHTML =
    kpi("Faturas pagas", n("paga"), n("paga") ? "em dia" : "marque em Minhas faturas", ICONE.check, "ic-ok") +
    kpi("Faturas pendentes", n("pendente"), n("pendente") ? `${fmt(valorPend)} em aberto` : "nada em aberto", ICONE.relogio, "ic-pend") +
    kpi("Faturas vencidas", n("vencida"), n("vencida") ? "atenção ao pagamento" : "nenhuma vencida", ICONE.alerta, "ic-venc") +
    kpi(d.ref ? `Fatura em aberto · ${rotuloMes(d.ref, true)}` : "Fatura em aberto", fmt(d.refMes.total),
      [porCartao.join(" · ") || "nenhuma parcela lançada ainda", fechas.join(" · ")].filter(Boolean).join("<br>"), ICONE.carteira, "", "destaque")
      // a imagem da nota fica sombreada por trás dos números (ver CSS .kpi-fundo)
      .replace(/^<div class="kpi destaque">/, '<div class="kpi destaque kpi-fundo"><img class="kpi-fundo-img" src="img/icone-fatura.png" alt="" aria-hidden="true">') +
    cardInvestido();
}

// Último cartão do dashboard: total investido. Por trás do valor, a linha de hoje até a meta,
// no estilo do gráfico de linha com grade e marcadores laranja, levemente transparente.
function cardInvestido() {
  const total = investimentos.reduce((s, i) => s + Number(i.valor), 0);
  const m = metaInvestimento();
  const meses = m ? mesesEntre(hojeISO(), m.dataAlvo) : 0;
  let grafico = "", det = "defina uma meta em Investimentos para ver o caminho";
  if (m) {
    const falta = Math.max(0, m.valor - total);
    det = falta > 0 ? `faltam ${fmt(falta)} até ${rotuloMes(m.dataAlvo.slice(0, 7), true)}` : "meta atingida 🎉";
    if (falta > 0 && meses > 0) {
      // viewBox 0-100: área do gráfico de 4 a 96 em x e de 6 a 94 em y (0 embaixo, meta em cima)
      const X = (k) => 4 + (k / meses) * 92;
      const Y = (v) => 94 - (Math.min(Math.max(v, 0) / m.valor, 1)) * 88;
      const pts = Array.from({ length: meses + 1 }, (_, k) => [X(k), Y(total + (m.valor - total) * (k / meses))]);
      const linha = pts.map(([x, y], k) => `${k ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
      const passo = Math.max(1, Math.round(meses / 6));
      const marcas = pts.filter((_, k) => k % passo === 0 || k === meses)
        .map(([x, y]) => `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="1.6"/>`).join("");
      const grade = [...Array(11)].map((_, i) => `<line x1="${4 + i * 9.2}" y1="6" x2="${4 + i * 9.2}" y2="94"/>`).join("") +
        [...Array(9)].map((_, i) => `<line x1="4" y1="${6 + i * 11}" x2="96" y2="${6 + i * 11}"/>`).join("");
      const ticksX = [...Array(11)].map((_, i) => `<line x1="${4 + i * 9.2}" y1="94" x2="${4 + i * 9.2}" y2="97"/>`).join("");
      const ticksY = [...Array(9)].map((_, i) => `<line x1="1" y1="${6 + i * 11}" x2="4" y2="${6 + i * 11}"/>`).join("");
      grafico = `<svg class="kpi-linha" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <g class="kpi-grade">${grade}</g>
        <g class="kpi-eixo">${ticksX}${ticksY}</g>
        <path d="${linha}" fill="none" stroke="currentColor" stroke-width="2.5" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
        <g class="kpi-marcas" fill="currentColor">${marcas}</g></svg>`;
    }
  }
  return `<div class="kpi kpi-investido destaque" id="kpi-investido">${grafico}<div class="k-conteudo">
    <div class="k-topo"><span class="k-icone"><svg viewBox="0 0 24 24">${ICONE.carteira}</svg></span><span class="k-rot">Total investido</span></div>
    <div class="k-val">${fmt(total)}</div><div class="k-det">${det}</div></div></div>`;
}

function desenharLegenda(cs) {
  $("legenda").innerHTML =
    cs.map((c) => `<span>${logo(c, "p")}${CARTOES[c].nome}</span>`).join("") +
    `<span><svg width="14" height="14" aria-hidden="true"><defs><pattern id="hach-leg" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="var(--grade)"/><rect width="2" height="4" fill="var(--tinta-3)"/></pattern></defs><rect width="14" height="14" rx="4" fill="url(#hach-leg)"/></svg>Previsto</span>`;
}

function desenharGrafico(meses, box) {
  if (!meses.length) { box.innerHTML = `<p class="vazio">Importe uma fatura para ver o gráfico.</p>`; return; }
  const largura = Math.max(box.clientWidth || 760, meses.length * (innerWidth < 700 ? 44 : 34) + 56);
  const altura = 300, m = { t: 30, r: 6, b: 40, l: 48 };
  const iw = largura - m.l - m.r, ih = altura - m.t - m.b;
  const tetoGraf = filtro === "todos" ? teto() : null;
  const max = Math.max(...meses.map((x) => x.total), tetoGraf || 0) || 1;
  const bruto = max / 4, mag = Math.pow(10, Math.floor(Math.log10(bruto)));
  const passo = [1, 1.5, 2, 2.5, 5, 10].map((k) => k * mag).find((v) => v >= bruto);
  const topo = passo * 4;
  const y = (v) => m.t + ih - (v / topo) * ih;
  const col = iw / meses.length;
  const bw = Math.max(8, Math.min(16, col * 0.32)); // barras finas
  const cs = visiveis();
  const hoje = mesAtual();

  let s = `<svg width="${largura}" height="${altura}" role="img" aria-label="Valor das faturas por mês">`;
  s += `<defs>${cs.map((c) => `<linearGradient id="grad-${c}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}"><stop offset="0" style="stop-color:color-mix(in srgb, ${cor(c)} 94%, #fff)"/><stop offset="1" style="stop-color:${cor(c)}"/></linearGradient><pattern id="hach-${c}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="${cor(c)}" opacity=".2"/><rect width="2" height="5" fill="${cor(c)}"/></pattern>`).join("")}</defs>`;
  for (let i = 0; i <= 4; i++) {
    const v = passo * i;
    s += `<line x1="${m.l}" x2="${largura - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grade)" ${i ? 'stroke-dasharray="2 5"' : ""}/>`;
    s += `<text x="${m.l - 10}" y="${y(v) + 4}" text-anchor="end">${fmtCurto(v)}</text>`;
  }
  // ordem: trilhos, linha do teto e só então as barras, para o teto não riscar os valores
  meses.forEach((_, i) => { s += `<rect class="trilho" x="${m.l + col * i + col / 2 - bw / 2}" y="${m.t}" width="${bw}" height="${ih}" rx="${bw / 2}"/>`; });
  if (tetoGraf) {
    s += `<line class="linha-teto" x1="${m.l}" x2="${largura - m.r}" y1="${y(tetoGraf)}" y2="${y(tetoGraf)}" pointer-events="none"/>`;
    s += `<text class="rot-teto" x="${largura - m.r - 4}" y="${y(tetoGraf) - 6}" text-anchor="end" pointer-events="none">teto ${fmtCurto(tetoGraf)}</text>`;
  }
  meses.forEach((mes, i) => {
    const cx = m.l + col * i + col / 2;
    s += `<g class="coluna${mes.mes === hoje ? " hoje" : ""}" data-i="${i}"><rect class="alvo" x="${m.l + col * i}" y="0" width="${col}" height="${altura}"/>`;
    let acum = 0;
    const segs = cs.filter((c) => mes.cartoes[c]?.valor > 0);
    segs.forEach((c, j) => {
      const v = mes.cartoes[c];
      const y0 = y(acum), y1 = y(acum + v.valor);
      const gap = j > 0 ? 3 : 0; // respiro entre os cartões
      const fill = v.tipo === "real" ? `url(#grad-${c})` : `url(#hach-${c})`;
      const h = Math.max(2, y0 - y1 - gap);
      const ult = j === segs.length - 1;
      const rt = Math.min(ult ? bw / 2 : 3, h / 2), rb = Math.min(j ? 3 : bw / 2, h / 2); // pontas arredondadas, emenda discreta
      const x0 = cx - bw / 2, x1 = cx + bw / 2, yb = y0 - gap, yt = yb - h;
      s += `<path class="barra" d="M${x0},${yb - rb} V${yt + rt} A${rt},${rt} 0 0 1 ${x0 + rt},${yt} H${x1 - rt} A${rt},${rt} 0 0 1 ${x1},${yt + rt} V${yb - rb} A${rb},${rb} 0 0 1 ${x1 - rb},${yb} H${x0 + rb} A${rb},${rb} 0 0 1 ${x0},${yb - rb} Z" fill="${fill}" pointer-events="none"/>`;
      acum += v.valor;
    });
    s += `<text class="valor-topo" x="${cx}" y="${y(mes.total) - 9}" text-anchor="middle" pointer-events="none">${fmtCurto(mes.total)}</text>`;
    s += `<rect class="pil" x="${cx - Math.min(25, col / 2)}" y="${altura - 28}" width="${Math.min(50, col)}" height="23" rx="11.5" pointer-events="none"/>`;
    s += `<text class="rot-mes" x="${cx}" y="${altura - 12}" text-anchor="middle" pointer-events="none">${rotuloMes(mes.mes)}</text></g>`;
  });
  s += `</svg>`;
  box.innerHTML = s;

  const tip = $("tooltip");
  box.querySelectorAll(".coluna").forEach((g) => {
    const mostrarTip = (ev) => {
      box.querySelectorAll(".coluna.ativa").forEach((x) => x.classList.remove("ativa"));
      g.classList.add("ativa");
      const mes = meses[+g.dataset.i];
      const linhas = cs.filter((c) => mes.cartoes[c]).map((c) => {
        const v = mes.cartoes[c];
        return `<div class="t-linha"><span>${logo(c, "p")} ${CARTOES[c].nome} <span class="t-tag">${v.tipo === "real" ? "fatura" : "previsto"}</span></span><b>${fmt(v.valor)}</b></div>`;
      }).join("");
      const n = mes.parcelas.length;
      tip.innerHTML = `<div class="t-mes">${MESES_LONGOS[+mes.mes.slice(5) - 1]} de ${mes.mes.slice(0, 4)}</div>${linhas}<div class="t-linha t-total"><span>Total</span><span>${fmt(mes.total)}</span></div>${n ? `<div style="margin-top:6px;color:#b9b5c0;font-size:12px">${n} parcela${n > 1 ? "s" : ""} prevista${n > 1 ? "s" : ""}</div>` : ""}`;
      tip.hidden = false;
      const r = tip.getBoundingClientRect();
      let x = ev.clientX + 16, yy = ev.clientY + 16;
      if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 16;
      if (yy + r.height > innerHeight - 8) yy = ev.clientY - r.height - 16;
      tip.style.left = Math.max(8, x) + "px";
      tip.style.top = Math.max(8, yy) + "px";
    };
    g.addEventListener("mousemove", mostrarTip);
    g.addEventListener("click", mostrarTip);
    g.addEventListener("mouseleave", () => { tip.hidden = true; g.classList.remove("ativa"); });
  });
}

// Melhor dia pra comprar no cartão: o dia seguinte ao fechamento do ciclo em aberto, pois a compra
// só entra na fatura do mês seguinte a esse, dando o maior prazo possível até o vencimento.
function melhorDiaCompra(fecha) {
  if (!fecha) return null;
  const [a, m, d] = fecha.split("-").map(Number);
  const prox = new Date(a, m - 1, d + 1);
  return `${String(prox.getDate()).padStart(2, "0")}/${String(prox.getMonth() + 1).padStart(2, "0")}`;
}
// Final do cartão (4 dígitos): o cadastrado em Conta > Final dos cartões (tabela "configuracoes") ou, sem ele,
// o do nome do arquivo importado ("fatura-aberta-final 1234-…"). Nunca no código: o repositório é público.
function finalCartao(c) {
  const salvo = config.finais_cartoes?.[c];
  if (/^\d{4}$/.test(salvo)) return salvo;
  const fs = estado.faturas.filter((f) => f.cartao === c).sort((a, b) => b.mes_ref.localeCompare(a.mes_ref));
  for (const f of fs) { const m = (f.arquivo || "").match(/final\D{0,3}(\d{4})(?!\d)/i); if (m) return m[1]; }
  return null;
}
// Cartões empilhados atrás e, na frente, o painel de vidro com o total de todos juntos.
// Clicar em um cartão traz ele para a frente e o vidro passa a mostrar só os dados dele; clicar de novo volta ao total.
let cartaoFrente = null;
function desenharResumo(d) {
  const sel = d.cs.length > 1 && d.cs.includes(cartaoFrente) ? cartaoFrente : null;
  const valorMes = (m) => (sel ? m.cartoes[sel]?.valor || 0 : m.total);
  const futuros = d.futuros;
  const prox = futuros[0];
  const comprometido = futuros.reduce((s, m) => s + valorMes(m), 0);
  const porCartao = d.cs.map((c) => ({ c, v: futuros.reduce((s, m) => s + (m.cartoes[c]?.valor || 0), 0) }));
  if (sel) porCartao.sort((a, b) => (a.c === sel) - (b.c === sel)); // o último da pilha é o da frente
  const fim = futuros.filter((m) => valorMes(m)).pop()?.mes || null;
  const parcelas = d.parcelasAtivas.filter((p) => !sel || p.cartao === sel).length;
  const n = porCartao.length;
  const linha = (icone, tit, sub, val) => `<div class="rc-item"><span class="rc-ic">${icone}</span><div class="rc-txt"><b>${tit}</b><small>${sub}</small></div><span class="rc-v">${val}</span></div>`;
  const svg = (x) => `<svg viewBox="0 0 24 24" aria-hidden="true">${x}</svg>`;
  const dias = (sel ? [sel] : d.cs).map((c) => ({ c, dia: melhorDiaCompra(d.abertas.find((a) => a.cartao === c)?.fecha) })).filter((x) => x.dia);
  $("resumo").innerHTML = `<div class="rc-cab">Resumo financeiro · já comprometido <sup>${n}</sup></div>
    <div class="rc-pilha">
      ${porCartao.map((x, i) => {
        const fin = finalCartao(x.c);
        return `<button type="button" class="rc-cartao ${x.c}" data-cartao="${x.c}" aria-pressed="${x.c === sel}"${n > 1 ? "" : " disabled"} style="--recuo:${(n - 1 - i) * 12}px"><span class="rc-marca">${logo(x.c)}<span><b>${CARTOES[x.c].nome}</b><small${fin ? ` aria-label="final ${fin}"` : ""}>••••${fin ? " " + fin : ""}</small></span></span><span class="rc-num">${fmt(x.v)}</span></button>`;
      }).join("")}
      <div class="rc-vidro">
        <div class="rc-rot">${n > 1 && !sel ? "Total de todos os cartões" : `Total ${CARTOES[sel || d.cs[0]].nome}`}</div>
        <div class="rc-total">${fmt(comprometido)}</div>
        <div class="rc-pe">${sel ? `<button type="button" class="rc-todos">Ver total de todos</button>` : `<span>${n > 1 ? `${n} cartões juntos` : "1 cartão"}</span>`}<span>${fim ? `até ${rotuloMes(fim, true)}` : "—"}</span></div>
      </div>
    </div>
    <div class="rc-lista">
      ${linha(svg(ICONE.doc), "Fatura em aberto", prox ? rotuloMes(prox.mes, true) : "—", fmt(prox ? valorMes(prox) : 0))}
      ${linha(svg(ICONE.relogio), "Parcelamentos ativos", fim ? `Última parcela em ${rotuloMes(fim, true)}` : "Nenhuma parcela", parcelas)}
      ${dias.map((x) => linha(logo(x.c), "Melhor dia de compra", CARTOES[x.c].nome, x.dia)).join("")}
    </div>`;
  const trocar = (c, foco) => {
    const el = $("resumo");
    const antes = {};
    el.querySelectorAll("[data-cartao]").forEach((b) => (antes[b.dataset.cartao] = b.offsetTop));
    cartaoFrente = c;
    desenharResumo(d);
    el.querySelector(`[data-cartao="${foco}"]`)?.focus({ preventScroll: true });
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.querySelectorAll("[data-cartao]").forEach((b) => {
      const dy = antes[b.dataset.cartao] - b.offsetTop;
      if (dy) b.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.3, .9, .3, 1)" });
    });
  };
  $("resumo").querySelectorAll("[data-cartao]").forEach((b) => (b.onclick = () => trocar(b.dataset.cartao === sel ? null : b.dataset.cartao, b.dataset.cartao)));
  const todos = $("resumo").querySelector(".rc-todos");
  if (todos) todos.onclick = () => trocar(null, sel);
}

// ---------- calendário ----------
function eventosCalendario(d) {
  const ev = d.faturas.map((f) => ({ data: f.vencimento, cartao: f.cartao, valor: Number(f.total), tipo: statusFatura(f), previsto: false }));
  // vencimentos previstos: mesmo dia da última fatura de cada cartão, nos meses com parcelas
  for (const c of d.cs) {
    const ult = d.faturas.filter((f) => f.cartao === c).sort((a, b) => a.mes_ref.localeCompare(b.mes_ref)).pop();
    if (!ult) continue;
    const dia = +ult.vencimento.slice(8);
    for (const m of d.meses) {
      if (m.mes <= ult.mes_ref || !m.cartoes[c]) continue;
      const [a, mm] = m.mes.split("-").map(Number);
      const dd = Math.min(dia, new Date(a, mm, 0).getDate());
      ev.push({ data: `${m.mes}-${String(dd).padStart(2, "0")}`, cartao: c, valor: m.cartoes[c].valor, tipo: "previsto", previsto: true });
    }
  }
  return ev;
}

function desenharCalendario(d) {
  const ev = eventosCalendario(d);
  const [a, m] = calMes.split("-").map(Number);
  const primeiro = new Date(a, m - 1, 1).getDay();
  const nDias = new Date(a, m, 0).getDate();
  const nAnt = new Date(a, m - 1, 0).getDate();
  const hoje = hojeISO();
  let dias = "";
  for (let i = primeiro - 1; i >= 0; i--) dias += `<div class="cal-dia fora"><span class="n">${nAnt - i}</span></div>`;
  for (let dia = 1; dia <= nDias; dia++) {
    const iso = `${calMes}-${String(dia).padStart(2, "0")}`;
    const doDia = ev.filter((e) => e.data === iso);
    const cls = ["cal-dia"];
    if (iso === hoje) cls.push("hoje");
    if (doDia.length) cls.push("venc");
    if (doDia.length && doDia.every((e) => e.tipo === "paga")) cls.push("paga");
    const titulo = doDia.map((e) => `${CARTOES[e.cartao].nome}: ${fmt(e.valor)} (${e.previsto ? "previsto" : ROT_STATUS[e.tipo].toLowerCase()})`).join("\n");
    dias += `<div class="${cls.join(" ")}"${titulo ? ` title="${esc(titulo)}"` : ""}${iso === hoje ? ' aria-current="date"' : ""}><span class="n">${dia}</span></div>`;
  }
  const resto = (7 - ((primeiro + nDias) % 7)) % 7;
  for (let i = 1; i <= resto; i++) dias += `<div class="cal-dia fora"><span class="n">${i}</span></div>`;

  const doMes = ev.filter((e) => e.data.startsWith(calMes)).sort((x, y) => x.data.localeCompare(y.data));
  $("calendario").innerHTML = `
    <div class="cal-cab"><h2>${MESES_LONGOS[m - 1]} ${a}</h2>
      <div class="cal-nav"><button class="icone-btn" id="cal-ant" aria-label="Mês anterior">${ICONE.ant}</button><button class="icone-btn" id="cal-prox" aria-label="Próximo mês">${ICONE.prox}</button></div></div>
    <div class="cal-semana"><span>D</span><span>S</span><span>T</span><span>Q</span><span>Q</span><span>S</span><span>S</span></div>
    <div class="cal-dias">${dias}</div>
    <div class="cal-eventos">${doMes.length ? doMes.map((e) => `<div class="cal-evento"><span class="data">${e.data.slice(8)}/${e.data.slice(5, 7)}</span>${logo(e.cartao, "p")}<span>${CARTOES[e.cartao].nome}${e.previsto ? ' <span class="tag">previsto</span>' : ""}</span><span class="valor">${fmt(e.valor)}</span></div>`).join("") : `<div class="sub">Nenhum vencimento neste mês.</div>`}</div>
    <div class="cal-legenda"><span><i style="background:#e0242f"></i>Hoje</span><span><i style="background:var(--amarelo)"></i>Vencimento</span><span><i style="background:var(--ok-bg);box-shadow:inset 0 0 0 1px var(--ok)"></i>Pago</span></div>`;
  $("cal-ant").onclick = () => { calMes = somaMes(calMes, -1); desenharCalendario(dadosFiltrados()); };
  $("cal-prox").onclick = () => { calMes = somaMes(calMes, 1); desenharCalendario(dadosFiltrados()); };
}

// ---------- categorias ----------
function somarCategorias(lancs) {
  const mapa = {};
  for (const l of lancs) {
    const c = categoria(l.descricao);
    (mapa[c.id] ||= { ...c, valor: 0 }).valor += Number(l.valor);
  }
  const ordem = [...CATEGORIAS, OUTROS].map((c) => c.id);
  return Object.values(mapa).filter((c) => c.valor > 0.005).map((c) => ({ ...c, valor: r2(c.valor) })).sort((a, b) => ordem.indexOf(a.id) - ordem.indexOf(b.id));
}

function desenharCategorias(d) {
  const ids = new Set(d.faturas.filter((f) => f.mes_ref === d.ref).map((f) => f.id));
  const reais = d.lancamentos.filter((l) => ids.has(l.fatura_id));
  // fatura em aberto ainda não tem PDF: usa as parcelas que já caem nela
  const cats = somarCategorias(reais.length ? reais : d.refMes.parcelas).sort((a, b) => b.valor - a.valor); // da maior para a menor
  $("cat-sub").textContent = d.ref ? (reais.length ? `Faturas de ${rotuloMes(d.ref, true)}` : `Fatura em aberto de ${rotuloMes(d.ref, true)} · parcelas já lançadas`) : "";
  if (!cats.length) { $("categorias").innerHTML = `<p class="vazio">Sem lançamentos.</p>`; return; }
  const total = cats.reduce((s, c) => s + c.valor, 0);
  const R = 56, C = 2 * Math.PI * R;
  let off = 0;
  const arcos = cats.map((c) => {
    const len = (c.valor / total) * C;
    const gap = cats.length > 1 ? Math.min(3, len / 3) : 0;
    const a = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${c.cor}" stroke-width="18" stroke-dasharray="${Math.max(0, len - gap)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"><title>${c.nome}: ${fmt(c.valor)}</title></circle>`;
    off += len;
    return a;
  }).join("");
  $("categorias").innerHTML = `<div class="rosca-wrap">
    <svg class="rosca" viewBox="0 0 140 140" role="img" aria-label="Gastos por categoria">${arcos}
      <text x="70" y="66" text-anchor="middle" font-size="11" fill="var(--tinta-2)">Total</text>
      <text x="70" y="84" text-anchor="middle" font-size="15" font-weight="800" fill="var(--tinta)">${fmtCurto(total)}</text></svg>
    <div class="cat-lista">${cats.map((c) => `<div class="cat-item"><i style="background:${c.cor}"></i><span class="nome">${c.nome}</span><b>${Math.round((c.valor / total) * 100)}%</b></div>`).join("")}</div></div>`;
}

function desenharProximas(d) {
  const abertas = d.faturas.filter((f) => statusFatura(f) !== "paga").sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const prevs = eventosCalendario(d).filter((e) => e.previsto).sort((a, b) => a.data.localeCompare(b.data));
  const itens = [
    ...abertas.map((f) => ({ c: f.cartao, data: f.vencimento, valor: Number(f.total), st: statusFatura(f) })),
    ...prevs.map((e) => ({ c: e.cartao, data: e.data, valor: e.valor, st: null })),
  ].slice(0, 4);
  $("proximas").innerHTML = itens.length ? itens.map((i) => {
    const dias = Math.round((new Date(i.data + "T12:00") - new Date(hojeISO() + "T12:00")) / 864e5);
    const quando = dias === 0 ? "vence hoje" : dias > 0 ? `em ${dias} dia${dias > 1 ? "s" : ""}` : `há ${-dias} dia${dias < -1 ? "s" : ""}`;
    return `<div class="item">${logo(i.c, "g")}<div class="i-txt"><div class="i-tit">${CARTOES[i.c].nome}</div><div class="i-sub">${dataBR(i.data)} · ${quando}</div></div><div><div class="i-val">${fmt(i.valor)}</div><div style="text-align:right;margin-top:3px">${i.st ? pill(i.st) : '<span class="tag">previsto</span>'}</div></div></div>`;
  }).join("") : `<p class="vazio">Nada a vencer.</p>`;
}


function anelMini(p, total, c) {
  const R = 15, C = 2 * Math.PI * R, f = p / total;
  return `<svg class="anel-mini" viewBox="0 0 38 38" aria-hidden="true"><circle cx="19" cy="19" r="${R}" fill="none" stroke="var(--linha)" stroke-width="4"/><circle cx="19" cy="19" r="${R}" fill="none" stroke="${cor(c)}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${f * C} ${C}" transform="rotate(-90 19 19)"/><text x="19" y="22.5" text-anchor="middle">${Math.round(f * 100)}%</text></svg>`;
}
const faltamTag = (p) => `<span class="faltam${p.faltam === 1 ? " ultima" : ""}">${p.faltam === 1 ? "última parcela" : `faltam ${p.faltam}`}</span>`;

function desenharParcelasResumo(ativas) {
  $("parcelas-resumo").innerHTML = ativas.length ? ativas.slice(0, 8).map((p) => `
    <div class="parc-card"><div class="p-topo">${anelMini(p.parcela, p.total_parcelas, p.cartao)}<div style="min-width:0;flex:1"><div class="p-nome" title="${esc(p.descricao)}">${esc(p.descricao)}</div><div class="sub">${logo(p.cartao, "p")} parcela ${p.parcela}/${p.total_parcelas}</div></div></div>
    <div class="p-meta"><span><b>${fmt(p.valor)}</b>/mês</span>${faltamTag(p)}</div></div>`).join("") : `<p class="vazio">Nenhum parcelamento em andamento.</p>`;
}

// ================= MINHAS FATURAS =================
document.querySelectorAll("#abas-status button").forEach((b) =>
  b.addEventListener("click", () => {
    statusLista = b.dataset.status;
    document.querySelectorAll("#abas-status button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    desenhar();
  })
);

function desenharListaFaturas(d) {
  const fs = [...d.faturas].filter((f) => statusLista === "todas" || statusFatura(f) === statusLista)
    .sort((a, b) => b.vencimento.localeCompare(a.vencimento) || a.cartao.localeCompare(b.cartao));
  if (!fs.length) { $("lista-faturas").innerHTML = `<p class="vazio">Nenhuma fatura ${statusLista === "todas" ? "importada" : "nesta situação"}.</p>`; return; }
  $("lista-faturas").innerHTML = `<div class="fatura-linha cab-lista"><span>Fatura</span><span>Categoria</span><span>Valor</span><span>Vencimento</span><span>Pagamento</span><span>Status</span><span></span></div>` +
    fs.map((f) => `<div class="fatura-linha">
      <div class="fl-nome">${logo(f.cartao, "g")}<div><b>${nomeFatura(f)}</b><small>${esc(f.arquivo || "")}</small></div></div>
      <div><span class="fl-rot">Categoria</span><span class="tag">Cartão de crédito</span></div>
      <div><span class="fl-rot">Valor</span><span class="fl-val">${fmt(f.total)}</span></div>
      <div><span class="fl-rot">Vencimento</span>${dataBR(f.vencimento)}</div>
      <div><span class="fl-rot">Pagamento</span>${dataBR(f.pago_em)}</div>
      <div>${pill(statusFatura(f))}</div>
      <div class="acoes-linha">
        <button class="icone-btn" data-ver="${f.id}" title="Visualizar" aria-label="Visualizar">${ICONE.ver}</button>
        <button class="icone-btn" data-editar="${f.id}" title="Editar" aria-label="Editar">${ICONE.editar}</button>
        <button class="icone-btn perigo" data-excluir="${f.id}" title="Excluir" aria-label="Excluir">${ICONE.excluir}</button>
      </div></div>`).join("");
  $("lista-faturas").querySelectorAll("[data-ver]").forEach((b) => (b.onclick = () => verFatura(b.dataset.ver)));
  $("lista-faturas").querySelectorAll("[data-editar]").forEach((b) => (b.onclick = () => editarFatura(b.dataset.editar)));
  $("lista-faturas").querySelectorAll("[data-excluir]").forEach((b) => (b.onclick = () => excluirFatura(b.dataset.excluir)));
}

function verFatura(id) {
  const f = estado.faturas.find((x) => x.id === id);
  const ls = estado.lancamentos.filter((l) => l.fatura_id === id).sort((a, b) => (a.data_compra || "").localeCompare(b.data_compra || ""));
  const confere = Math.abs(Number(f.total) - Number(f.soma_lancamentos)) < 0.05;
  $("ver-conteudo").innerHTML = `<div class="fl-nome" style="margin-bottom:14px">${logo(f.cartao, "g")}<div><h2>${nomeFatura(f)}</h2><div class="sub">${f.aberta ? "Fatura em aberto (valor parcial)" : "Fatura fechada"} · vence ${dataBR(f.vencimento)} · ${fmt(f.total)} · ${pill(statusFatura(f))}</div></div></div>
    <p class="sub ${confere ? "ok" : "alerta"}">${confere ? "✓ Os lançamentos conferem com o total da fatura" : "⚠ Soma dos lançamentos: " + fmt(f.soma_lancamentos)}</p>
    <div class="tabela-rolagem"><table><thead><tr><th>Data</th><th>Compra</th><th>Categoria</th><th>Parcela</th><th class="num">Valor</th></tr></thead><tbody>
    ${ls.map((l) => { const c = categoria(l.descricao); return `<tr><td>${(l.data_compra || "").split("-").reverse().join("/")}</td><td class="desc">${esc(l.descricao)}</td><td><span class="tag cat"><i style="background:${c.cor}"></i>${c.nome}</span></td><td>${l.parcela ? l.parcela + "/" + l.total_parcelas : "—"}</td><td class="num">${fmt(l.valor)}</td></tr>`; }).join("")}
    </tbody></table></div>`;
  $("dlg-ver").showModal();
}

let editando = null;
function editarFatura(id) {
  editando = estado.faturas.find((x) => x.id === id);
  $("editar-titulo").textContent = nomeFatura(editando);
  $("ed-total").value = Number(editando.total).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
  $("ed-venc").value = editando.vencimento;
  $("ed-pago").value = editando.pago_em || "";
  $("dlg-editar").showModal();
}
$("ed-pagar-hoje").addEventListener("click", () => { $("ed-pago").value = hojeISO(); });
$("form-editar").addEventListener("submit", async (e) => {
  e.preventDefault();
  const txt = $("ed-total").value.trim();
  const total = Number(/,/.test(txt) ? txt.replace(/\./g, "").replace(",", ".") : txt);
  if (!isFinite(total)) return aviso("Valor inválido.");
  const venc = $("ed-venc").value;
  const { error } = await sb.from("faturas").update({ total, vencimento: venc, mes_ref: venc.slice(0, 7), pago_em: $("ed-pago").value || null }).eq("id", editando.id);
  if (error) return aviso("Erro: " + error.message);
  $("dlg-editar").close();
  aviso("Fatura atualizada.");
  carregar();
});

async function excluirFatura(id) {
  const f = estado.faturas.find((x) => x.id === id);
  if (!confirm(`Excluir a ${nomeFatura(f)} e todos os lançamentos dela?`)) return;
  const { error } = await sb.from("faturas").delete().eq("id", id);
  if (error) aviso("Erro: " + error.message); else { aviso("Fatura excluída."); carregar(); }
}
document.querySelectorAll("[data-fechar]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

// ================= DESPESAS =================
$("desp-mes").addEventListener("change", (e) => { despMes = e.target.value; desenhar(); });
$("desp-busca").addEventListener("input", (e) => { despBusca = e.target.value.toLowerCase(); desenhar(); });

function desenharDespesas(d) {
  const meses = [...new Set(d.faturas.map((f) => f.mes_ref))].sort().reverse();
  if (!meses.includes(despMes)) despMes = meses[0];
  $("desp-mes").innerHTML = meses.map((m) => `<option value="${m}"${m === despMes ? " selected" : ""}>Faturas de ${MESES_LONGOS[+m.slice(5) - 1]}/${m.slice(0, 4)}</option>`).join("");
  const fats = d.faturas.filter((f) => f.mes_ref === despMes);
  const ids = new Map(fats.map((f) => [f.id, f]));
  const todos = d.lancamentos.filter((l) => ids.has(l.fatura_id)).map((l) => ({ ...l, cat: categoria(l.descricao), cartao: ids.get(l.fatura_id).cartao }));
  const cats = somarCategorias(todos);
  if (despCat && !cats.some((c) => c.id === despCat)) despCat = null;
  $("desp-cats").innerHTML = `<button data-cat="" aria-pressed="${!despCat}">Todas</button>` + cats.map((c) => `<button data-cat="${c.id}" aria-pressed="${despCat === c.id}"><i style="background:${c.cor}"></i>${c.nome} · ${fmt(c.valor)}</button>`).join("");
  $("desp-cats").querySelectorAll("button").forEach((b) => (b.onclick = () => { despCat = b.dataset.cat || null; desenhar(); }));
  const ls = todos.filter((l) => (!despCat || l.cat.id === despCat) && (!despBusca || l.descricao.toLowerCase().includes(despBusca)))
    .sort((a, b) => (b.data_compra || "").localeCompare(a.data_compra || ""));
  const soma = ls.reduce((s, l) => s + Number(l.valor), 0);
  $("desp-sub").textContent = `${ls.length} lançamento${ls.length === 1 ? "" : "s"} · ${fmt(soma)}`;
  $("lista-despesas").innerHTML = ls.length ? `<div class="tabela-rolagem"><table><thead><tr><th>Data</th><th>Compra</th><th>Categoria</th><th>Cartão</th><th>Parcela</th><th class="num">Valor</th></tr></thead><tbody>${ls.map((l) => `
    <tr><td>${(l.data_compra || "").split("-").reverse().join("/")}</td><td class="desc">${esc(l.descricao)}</td><td><span class="tag cat"><i style="background:${l.cat.cor}"></i>${l.cat.nome}</span></td><td>${logo(l.cartao, "p")}</td><td>${l.parcela ? l.parcela + "/" + l.total_parcelas : "—"}</td><td class="num"><b>${fmt(l.valor)}</b></td></tr>`).join("")}</tbody></table></div>` : `<p class="vazio">Nenhuma despesa encontrada.</p>`;

  const at = d.parcelasAtivas;
  $("parcelas").innerHTML = at.length ? `<div class="tabela-rolagem"><table><thead><tr><th>Compra</th><th>Parcela</th><th>Situação</th><th class="num">Valor/mês</th><th class="num">Falta pagar</th><th>Última</th></tr></thead><tbody>${at.map((p) => `
    <tr><td class="desc"><span class="celula-logo">${logo(p.cartao, "p")} ${esc(p.descricao)}</span></td>
    <td>${p.parcela}/${p.total_parcelas}<div class="barra-prog"><i style="width:${(p.parcela / p.total_parcelas) * 100}%;background:${cor(p.cartao)}"></i></div></td>
    <td>${faltamTag(p)}</td><td class="num">${fmt(p.valor)}</td><td class="num"><b>${fmt(p.restante)}</b></td><td>${rotuloMes(p.ultima_parcela)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="vazio">Nenhum parcelamento em andamento.</p>`;
}

// ================= RELATÓRIOS =================
function desenharRelatorios(d) {
  const reais = d.meses.filter((m) => Object.values(m.cartoes).some((c) => c.tipo === "real"));
  const media = reais.length ? reais.reduce((s, m) => s + m.total, 0) / reais.length : 0;
  const futuros = d.futuros;
  const maior = futuros.reduce((a, m) => (!a || m.total > a.total ? m : a), null);
  const compr = futuros.reduce((s, m) => s + m.total, 0);
  $("rel-kpis").innerHTML =
    kpi("Média das faturas fechadas", fmt(media), `${reais.length} mês(es) importado(s)`, ICONE.doc, "ic-neutro") +
    kpi("Maior mês já previsto", maior ? fmt(maior.total) : "—", maior ? rotuloMes(maior.mes, true) : "sem parcelas futuras", ICONE.alerta, "ic-pend") +
    kpi("Total comprometido", fmt(compr), futuros.length ? `até ${rotuloMes(futuros[futuros.length - 1].mes, true)}` : "", ICONE.carteira, "", "destaque");
  const cs = d.cs;
  $("tabela-meses").innerHTML = d.meses.length ? `<div class="tabela-rolagem"><table><thead><tr><th>Mês</th>${cs.map((c) => `<th class="num">${CARTOES[c].nome}</th>`).join("")}<th class="num">Total</th><th>Situação</th></tr></thead><tbody>${d.meses.map((m) => {
    const real = Object.values(m.cartoes).some((c) => c.tipo === "real");
    return `<tr><td><b>${MESES_LONGOS[+m.mes.slice(5) - 1]}/${m.mes.slice(0, 4)}</b></td>${cs.map((c) => `<td class="num">${m.cartoes[c] ? fmt(m.cartoes[c].valor) : "—"}</td>`).join("")}<td class="num"><b>${fmt(m.total)}</b></td><td><span class="tag">${real ? "fatura fechada" : "previsto"}</span></td></tr>`;
  }).join("")}</tbody></table></div>` : `<p class="vazio">Importe uma fatura para ver o relatório.</p>`;
}

// ================= CARTÕES =================
function desenharCartoes() {
  $("lista-cartoes").innerHTML = Object.keys(CARTOES).map((c) => {
    const fs = estado.faturas.filter((f) => f.cartao === c);
    const ids = new Set(fs.map((f) => f.id));
    const { meses, parcelasAtivas } = projetar(fs, estado.lancamentos.filter((l) => ids.has(l.fatura_id)));
    const ordenadas = [...fs].sort((a, b) => a.mes_ref.localeCompare(b.mes_ref));
    const ult = ordenadas.filter((f) => !f.aberta).pop() || ordenadas.pop(); // última FECHADA
    const ab = faturaEmAberto(c);
    const futuros = meses.filter((m) => ab && m.mes >= ab.mes);
    return `<article class="cartao">
      <div class="cc-plastico ${c}"><div class="cc-topo"><span class="cc-chip"></span><img src="img/${c}.png" alt="${CARTOES[c].nome}"></div>
        <div><div class="cc-rot">${ult ? `Última fechada: ${rotuloMes(ult.mes_ref, true)} · vence ${dataBR(ult.vencimento)}` : "Nenhuma fatura importada"}</div><div class="cc-val">${ult ? fmt(ult.total) : "—"}</div></div></div>
      <div class="cc-dados">
        <div class="cc-dado"><div class="r">Fatura em aberto${ab ? ` · ${rotuloMes(ab.mes)}` : ""}</div><div class="v">${fmt(futuros.find((m) => m.mes === ab?.mes)?.total || 0)}</div>${ab?.fecha ? `<div class="r">fecha em ${dataBR(ab.fecha)}</div>` : ""}</div>
        <div class="cc-dado"><div class="r">Já comprometido</div><div class="v">${fmt(futuros.reduce((s, m) => s + m.total, 0))}</div></div>
        <div class="cc-dado"><div class="r">Parcelamentos ativos</div><div class="v">${parcelasAtivas.length}</div></div>
        <div class="cc-dado"><div class="r">Situação</div><div class="v" style="font-size:14px;margin-top:4px">${ult ? pill(statusFatura(ult)) : "—"}</div></div>
      </div>
      <div class="linha-botoes"><button class="btn escuro" data-so="${c}">Ver só ${CARTOES[c].nome} no dashboard</button></div>
    </article>`;
  }).join("");
  $("lista-cartoes").querySelectorAll("[data-so]").forEach((b) => (b.onclick = () => { definirFiltro(b.dataset.so); location.hash = "dashboard"; }));
}

// ================= IMPORTAÇÃO =================
function linhaPagamentoAnterior(r) {
  if (!r.pagamento_anterior_em) return `<p class="sub">Não encontrei pagamento da fatura anterior neste arquivo.</p>`;
  const mesAnt = somaMes(r.mes_ref, -1);
  const ant = estado.faturas.find((f) => f.cartao === r.cartao && f.mes_ref === mesAnt);
  const quanto = `${fmt(r.pagamento_anterior_valor)} em ${dataBR(r.pagamento_anterior_em)}`;
  let fim;
  if (!ant) fim = `a fatura de ${rotuloMes(mesAnt, true)} ainda não foi importada; quando for, já entra como paga`;
  else if (ant.pago_em) fim = `a fatura de ${rotuloMes(mesAnt, true)} já estava marcada como paga`;
  else if (ant.total != null && Number(r.pagamento_anterior_valor) + 0.05 < Number(ant.total)) fim = `<span class="alerta">pagamento menor que a fatura de ${rotuloMes(mesAnt, true)} (${fmt(ant.total)}) — ela continua em aberto</span>`;
  else fim = `<b class="ok">a fatura de ${rotuloMes(mesAnt, true)} será marcada como paga</b>`;
  return `<p class="sub">✓ Pagamento da fatura anterior: ${quanto} · ${fim}</p>`;
}

// JSZip (abre o .xlsx) só é carregado quando alguém importa uma planilha
let jszipPromessa;
const carregarJSZip = () => window.JSZip ? Promise.resolve(window.JSZip) : (jszipPromessa ||= new Promise((ok, falha) => {
  const sc = document.createElement("script");
  sc.src = "vendor/jszip.min.js";
  sc.onload = () => ok(window.JSZip);
  sc.onerror = () => { jszipPromessa = null; falha(new Error("Não consegui carregar o leitor de planilhas.")); };
  document.head.appendChild(sc);
}));

// Extrato EM ABERTO do Bradesco: só traz as compras do ciclo. A fatura aberta = parcelas que já eram
// esperadas (continuação das parceladas da última fatura fechada) + compras novas. Nada é duplicado.
function somaMesData(iso, n) {
  const [a, m, d] = iso.split("-").map(Number);
  const x = new Date(a, m - 1 + n, Math.min(d, new Date(a, m + n, 0).getDate()));
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}
function completarExtratoAberto(r) {
  const fechadas = estado.faturas.filter((f) => f.cartao === r.cartao && !f.aberta).sort((a, b) => a.mes_ref.localeCompare(b.mes_ref));
  const base = fechadas[fechadas.length - 1];
  if (!base) throw new Error(`Para ler o extrato em aberto, importe antes a última fatura fechada do ${CARTOES[r.cartao].nome}.`);
  r.base = base;
  r.mes_ref = somaMes(base.mes_ref, 1);
  r.vencimento = somaMesData(base.vencimento, 1); // o extrato aberto não traz vencimento: usa o mesmo dia do mês seguinte
  const baseL = estado.lancamentos.filter((l) => l.fatura_id === base.id);
  const chave = (t) => t.toLowerCase().replace(/[^a-z0-9*]/g, "");
  const parecidas = (a, b) => { a = chave(a); b = chave(b); return a.length >= 6 && b.length >= 6 && (a.includes(b) || b.includes(a)); };
  // parcelas que a fatura fechada já deixava previstas para este mês
  const previstas = baseL.filter((l) => l.parcela && l.parcela < l.total_parcelas && Number(l.valor) > 0) // estorno não gera parcela futura
    .map((l) => ({ data_compra: l.data_compra, descricao: l.descricao, valor: Number(l.valor), parcela: l.parcela + 1, total_parcelas: l.total_parcelas }));
  const usadas = new Set(), jaExistiam = [], novos = [];
  for (const x of r.lancamentos) {
    if (x.parcela) {
      const i = previstas.findIndex((f, k) => !usadas.has(k) && f.total_parcelas === x.total_parcelas && f.parcela === x.parcela &&
        (parecidas(f.descricao, x.descricao) || f.data_compra === x.data_compra));
      if (i >= 0) { usadas.add(i); previstas[i].valor = x.valor; jaExistiam.push(previstas[i]); continue; } // já existia: só atualiza o valor
    } else if (baseL.some((b) => !b.parcela && b.data_compra === x.data_compra && Math.abs(Number(b.valor) - x.valor) < 0.005 && parecidas(b.descricao, x.descricao))) {
      jaExistiam.push(x); continue; // compra que já está na fatura fechada
    }
    novos.push(x);
  }
  r.lancamentos = [...previstas, ...novos];
  r.novos = novos; r.jaExistiam = jaExistiam;
  r.soma_lancamentos = Math.round(r.lancamentos.reduce((t, l) => t + l.valor, 0) * 100) / 100;
  r.total = r.soma_lancamentos;
  // conferência: o total do app = ciclo aberto + fatura fechada ainda não paga
  const devendo = base.pago_em ? 0 : Number(base.total);
  r.devendo = devendo;
  r.confere = r.total_extrato != null && Math.abs(r.total_extrato - (r.soma_pdf + devendo)) < 0.05;
  return r;
}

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
      let r;
      if (/\.xlsx$/i.test(arq.name)) r = await lerFaturaXlsx(await arq.arrayBuffer(), await carregarJSZip());
      else r = await lerFatura(await pdfjs.getDocument({ data: new Uint8Array(await arq.arrayBuffer()) }).promise);
      r.arquivo = arq.name;
      if (r.formato === "extrato_aberto") completarExtratoAberto(r);
      limparDescricoes(r.lancamentos);
      pendentes.push(r);
      const confere = r.total != null && Math.abs(r.total - r.soma_lancamentos) < 0.05;
      const parc = r.lancamentos.filter((l) => l.parcela && l.parcela < l.total_parcelas);
      const existe = estado.faturas.some((f) => f.cartao === r.cartao && f.mes_ref === r.mes_ref);
      if (r.formato === "extrato_aberto") {
        const li = (l) => `<tr${r.novos.includes(l) ? ' class="novo"' : ""}><td>${l.data_compra.split("-").reverse().join("/")}</td><td class="desc">${esc(l.descricao)}</td><td>${l.parcela ? l.parcela + "/" + l.total_parcelas : ""}</td><td class="num">${fmt(l.valor)}</td><td>${r.novos.includes(l) ? '<span class="tag">novo</span>' : ""}</td></tr>`;
        const jaNovas = r.novos.reduce((t, l) => t + l.valor, 0);
        html.push(`<div class="previa-item"><div class="fl-nome">${logo(r.cartao, "g")}<div><b>${CARTOES[r.cartao].nome} · extrato em aberto · ${rotuloMes(r.mes_ref, true)}</b><small>${esc(arq.name)}</small></div></div>
          <p class="sub" style="margin-top:10px">Fatura de ${rotuloMes(r.mes_ref, true)} (vencimento estimado ${dataBR(r.vencimento)}), valor parcial: <b>${fmt(r.total)}</b>${existe ? ' · <b class="alerta">vai substituir a fatura em aberto já importada</b>' : ""}</p>
          <p class="sub"><b>${r.jaExistiam.length}</b> lançamento(s) do extrato já existiam e <b>não foram duplicados</b> · <b>${r.novos.length}</b> compra(s) nova(s) adicionada(s)${r.novos.length ? ` (${fmt(jaNovas)})` : ""}</p>
          <p class="sub"><span class="${r.confere ? "ok" : "alerta"}">${r.confere
            ? `✓ confere: ${fmt(r.total_extrato)} no app = ${fmt(r.soma_pdf)} do ciclo aberto${r.devendo ? ` + ${fmt(r.devendo)} da fatura de ${rotuloMes(r.base.mes_ref, true)}, que ainda não foi paga` : ""}`
            : `⚠ o total do app (${r.total_extrato != null ? fmt(r.total_extrato) : "?"}) não bate com as linhas lidas (${fmt(r.soma_pdf)}) — confira`}</span></p>
          <p class="sub">Quando a fatura fechar, importe o PDF dela: ele substitui esta.</p>
          <details open><summary class="sub" style="cursor:pointer">Lançamentos desta fatura em aberto</summary><div class="lista"><table><tbody>${r.lancamentos.map(li).join("")}</tbody></table></div></details></div>`);
        continue;
      }
      html.push(`<div class="previa-item"><div class="fl-nome">${logo(r.cartao, "g")}<div><b>${CARTOES[r.cartao].nome} · vence ${dataBR(r.vencimento)}</b><small>${esc(arq.name)}</small></div></div>
        <p class="sub" style="margin-top:10px">Total da fatura <b>${r.total != null ? fmt(r.total) : "?"}</b> · ${r.lancamentos.length} lançamentos somando ${fmt(r.soma_lancamentos)} ·
        <span class="${confere ? "ok" : "alerta"}">${confere ? "✓ confere" : "⚠ não bate com o total — confira"}</span></p>
        <p class="sub">${parc.length} compras parceladas continuam nos próximos meses${existe ? ' · <b class="alerta">vai substituir a fatura já importada deste mês</b>' : ""}</p>
        <p class="sub">${r.aberta ? `<b>Fatura em aberto</b> · o valor é parcial, até hoje. Quando ela fechar, importe o PDF final: ele substitui esta` : r.proximo_fechamento ? `<b>Fatura fechada</b> · a próxima fica em aberto até <b>${dataBR(r.proximo_fechamento)}</b> e passa a ser a do painel` : "Não encontrei a previsão de fechamento da próxima fatura neste PDF."}</p>
        ${linhaPagamentoAnterior(r)}
        <details><summary class="sub" style="cursor:pointer">Ver lançamentos</summary><div class="lista"><table><tbody>${r.lancamentos.map((l) => `<tr><td>${l.data_compra.split("-").reverse().join("/")}</td><td class="desc">${esc(l.descricao)}</td><td>${l.parcela ? l.parcela + "/" + l.total_parcelas : ""}</td><td class="num">${fmt(l.valor)}</td></tr>`).join("")}</tbody></table></div></details></div>`);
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
      const antiga = estado.faturas.find((f) => f.cartao === r.cartao && f.mes_ref === r.mes_ref);
      await sb.from("faturas").delete().eq("cartao", r.cartao).eq("mes_ref", r.mes_ref);
      const { data: f, error } = await sb.from("faturas").insert({
        cartao: r.cartao, vencimento: r.vencimento, mes_ref: r.mes_ref, total: r.total,
        soma_lancamentos: r.soma_lancamentos, banco_proxima: r.banco_proxima, banco_demais: r.banco_demais, arquivo: r.arquivo,
        pago_em: antiga?.pago_em || null, // mantém o pagamento se a fatura for reimportada
        pagamento_anterior_em: r.pagamento_anterior_em, pagamento_anterior_valor: r.pagamento_anterior_valor,
        proximo_fechamento: r.proximo_fechamento, aberta: !!r.aberta,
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

// ================= DESEJO (antigo "Contas a pensar": simulações, não alteram as faturas) =================
const opcoesCartao = Object.entries(CARTOES).map(([c, x]) => `<option value="${c}">${x.nome}</option>`).join("");
$("sim-cartao").innerHTML = opcoesCartao;
let simEditando = null;
const fmtNum = (v) => Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2 });

// Parcelas da compra, a partir da fatura que está em aberto do cartão escolhido.
function parcelasDaSimulacao(sim) {
  const inicio = faturaEmAberto(sim.cartao)?.mes || mesAtual();
  const n = Number(sim.parcelas), total = Number(sim.valor);
  const base = Math.floor((total / n) * 100) / 100;
  return Array.from({ length: n }, (_, i) => ({
    mes: somaMes(inicio, i), n: i + 1,
    valor: i === n - 1 ? Math.round((total - base * (n - 1)) * 100) / 100 : base,
  }));
}
function tabelaSimulacao(itens) {
  const previsto = Object.fromEntries(projetar(estado.faturas, estado.lancamentos).meses.map((m) => [m.mes, m.total]));
  const somaPorMes = {};
  for (const it of itens) for (const p of parcelasDaSimulacao(it)) somaPorMes[p.mes] = (somaPorMes[p.mes] || 0) + p.valor;
  const meses = Object.keys(somaPorMes).sort();
  const t = teto();
  const linhas = meses.map((m) => {
    const base = previsto[m] || 0, novo = base + somaPorMes[m], acima = t && novo > t;
    return `<tr><td>${rotuloMes(m, true)}</td><td class="num">${fmt(base)}</td><td class="num">+ ${fmt(somaPorMes[m])}</td>
      <td class="num"><b>${fmt(novo)}</b></td><td>${t ? (acima ? '<span class="status vencida">acima do teto</span>' : '<span class="status paga">dentro do teto</span>') : ""}</td></tr>`;
  }).join("");
  return `<div class="tabela-rolagem"><table><thead><tr><th>Mês</th><th class="num">Faturas já previstas</th><th class="num">Esta compra</th><th class="num">Total com a compra</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>`;
}
function desenharContas() {
  const el = $("lista-sim");
  if (!simulacoes.length) { el.innerHTML = `<div class="cartao vazio"><p class="sub">Nenhuma compra simulada ainda. Preencha o formulário acima para ver como ela pesaria nas próximas faturas.</p></div>`; return; }
  const ativas = simulacoes.filter((s) => !s.desistiu_em && !s.comprado_em);
  const desistidas = simulacoes.filter((s) => s.desistiu_em);
  const compradas = simulacoes.filter((s) => s.comprado_em).sort((a, b) => b.comprado_em.localeCompare(a.comprado_em));
  const economizado = desistidas.reduce((t, s) => t + Number(s.valor), 0);
  const cards = ativas.map((s) => {
    const ps = parcelasDaSimulacao(s), p1 = ps[0];
    return `<article class="cartao sim">
      <header><div class="sim-id">${logo(s.cartao, "g")}<div><b>${esc(s.descricao)}</b>
        <div class="sub">${fmt(s.valor)} em ${s.parcelas}x de ${fmt(p1.valor)} · ${CARTOES[s.cartao].nome} · de ${rotuloMes(ps[0].mes, true)} a ${rotuloMes(ps[ps.length - 1].mes, true)}</div></div></div>
        <div class="sim-acoes"><button class="icone-btn" data-sim-editar="${s.id}" title="Editar">${ICONE.editar}</button><button class="btn claro comprado" data-sim-comprado="${s.id}">Comprado</button><button class="btn claro desistir" data-sim-desistir="${s.id}">Desistir da compra</button></div></header>
      ${tabelaSimulacao([s])}
    </article>`;
  }).join("");
  const junto = ativas.length > 1
    ? `<article class="cartao sim"><header><div><b>Todas as simulações somadas</b><div class="sub">Se você fizesse todas as compras acima</div></div></header>${tabelaSimulacao(ativas)}</article>` : "";
  const parabens = desistidas.length ? `<article class="cartao parabens">
      <div class="pb-icone" aria-hidden="true">🎉</div>
      <div><b>Parabéns! Você economizou ${fmt(economizado)}</b>
      <div class="sub">${desistidas.length === 1 ? "Desistindo de 1 compra" : `Desistindo de ${desistidas.length} compras`}</div>
      <ul class="pb-lista">${desistidas.map((s) => `<li><span>${esc(s.descricao)} <span class="sub">· ${s.parcelas}x · ${CARTOES[s.cartao].nome}</span></span><b>${fmt(s.valor)}</b>
        <button class="link-btn" data-sim-reconsiderar="${s.id}">reconsiderar</button>
        <button class="icone-btn perigo pequeno" data-sim-excluir="${s.id}" title="Excluir" aria-label="Excluir ${esc(s.descricao)}">${ICONE.excluir}</button></li>`).join("")}</ul></div></article>` : "";
  const historico = compradas.length ? `<article class="cartao historico">
      <div class="pb-icone" aria-hidden="true">🛍️</div>
      <div><b>Histórico de compras</b>
      <div class="sub">${compradas.length === 1 ? "1 compra feita" : `${compradas.length} compras feitas`} · mais recente primeiro</div>
      <ul class="pb-lista">${compradas.map((s) => `<li><span>${esc(s.descricao)} <span class="sub">· ${s.parcelas}x · ${CARTOES[s.cartao].nome} · comprado em ${new Date(s.comprado_em).toLocaleDateString("pt-BR")}</span></span><b>${fmt(s.valor)}</b>
        <button class="link-btn" data-sim-desfazer-compra="${s.id}">desfazer</button>
        <button class="icone-btn perigo pequeno" data-sim-excluir="${s.id}" title="Excluir" aria-label="Excluir ${esc(s.descricao)}">${ICONE.excluir}</button></li>`).join("")}</ul></div></article>` : "";
  el.innerHTML = parabens + historico + junto + cards;
  el.querySelectorAll("[data-sim-editar]").forEach((b) => b.addEventListener("click", () => editarSim(b.dataset.simEditar)));
  el.querySelectorAll("[data-sim-desistir]").forEach((b) => b.addEventListener("click", () => desistirSim(b.dataset.simDesistir, true)));
  el.querySelectorAll("[data-sim-reconsiderar]").forEach((b) => b.addEventListener("click", () => desistirSim(b.dataset.simReconsiderar, false)));
  el.querySelectorAll("[data-sim-comprado]").forEach((b) => b.addEventListener("click", () => marcarCompradaSim(b.dataset.simComprado, true)));
  el.querySelectorAll("[data-sim-desfazer-compra]").forEach((b) => b.addEventListener("click", () => marcarCompradaSim(b.dataset.simDesfazerCompra, false)));
  el.querySelectorAll("[data-sim-excluir]").forEach((b) => b.addEventListener("click", () => excluirSim(b.dataset.simExcluir)));
}
// Exclui de vez uma compra do histórico (desistida ou comprada).
async function excluirSim(id) {
  const sim = simulacoes.find((x) => x.id === id); if (!sim) return;
  const aviso2 = sim.desistiu_em ? "Ela deixa de contar no valor que você economizou." : "Ela sai do histórico de compras.";
  if (!confirm(`Excluir "${sim.descricao}" de vez? ${aviso2}`)) return;
  const { error } = await sb.from("simulacoes").delete().eq("id", id);
  if (error) return aviso("Erro ao excluir: " + error.message);
  simulacoes = simulacoes.filter((x) => x.id !== id);
  if (simEditando === id) limparFormSim();
  aviso("Compra excluída.");
  desenhar();
}
function limparFormSim() {
  simEditando = null;
  $("form-sim").reset(); $("sim-parc").value = 1;
  $("sim-titulo").textContent = "Nova compra para pensar";
  $("sim-salvar").textContent = "Salvar simulação"; $("sim-cancelar").hidden = true;
}
function editarSim(id) {
  const s = simulacoes.find((x) => x.id === id); if (!s) return;
  simEditando = id;
  $("sim-desc").value = s.descricao; $("sim-valor").value = fmtNum(s.valor); $("sim-parc").value = s.parcelas; $("sim-cartao").value = s.cartao;
  $("sim-titulo").textContent = "Editar simulação"; $("sim-salvar").textContent = "Salvar alterações"; $("sim-cancelar").hidden = false;
  scrollTo({ top: 0, behavior: "smooth" });
}
async function desistirSim(id, desistir) {
  const sim = simulacoes.find((x) => x.id === id); if (!sim) return;
  if (desistir && !confirm(`Desistir de "${sim.descricao}"? Você economiza ${fmt(sim.valor)}.`)) return;
  const { data, error } = await sb.from("simulacoes").update({ desistiu_em: desistir ? new Date().toISOString() : null }).eq("id", id).select().single();
  if (error) return aviso("Erro: " + error.message);
  simulacoes = simulacoes.map((x) => (x.id === id ? data : x));
  if (simEditando === id) limparFormSim();
  if (desistir) aviso(`Parabéns! Você economizou ${fmt(sim.valor)}.`, 4500);
  desenhar();
}
// Marca (ou desfaz) a compra como feita: ela sai da lista ativa e vai para o Histórico, mais recente primeiro.
async function marcarCompradaSim(id, comprada) {
  const sim = simulacoes.find((x) => x.id === id); if (!sim) return;
  if (comprada && !confirm(`Marcar "${sim.descricao}" como comprada? Ela vai para o histórico.`)) return;
  const { data, error } = await sb.from("simulacoes").update({ comprado_em: comprada ? new Date().toISOString() : null }).eq("id", id).select().single();
  if (error) return aviso("Erro: " + error.message);
  simulacoes = simulacoes.map((x) => (x.id === id ? data : x));
  if (simEditando === id) limparFormSim();
  if (comprada) aviso(`"${sim.descricao}" marcada como comprada.`);
  desenhar();
}
$("sim-cancelar").addEventListener("click", limparFormSim);
$("form-sim").addEventListener("submit", async (e) => {
  e.preventDefault();
  const valor = lerValor($("sim-valor").value), parcelas = parseInt($("sim-parc").value, 10);
  if (!(valor > 0)) return aviso("Digite um valor válido, como 3.000,00.");
  if (!(parcelas >= 1 && parcelas <= 120)) return aviso("Parcelas: entre 1 e 120.");
  const reg = { descricao: $("sim-desc").value.trim(), valor, parcelas, cartao: $("sim-cartao").value };
  const q = simEditando ? sb.from("simulacoes").update(reg).eq("id", simEditando) : sb.from("simulacoes").insert({ ...reg, user_id: usuario.id });
  const { data, error } = await q.select().single();
  if (error) return aviso("Erro ao salvar: " + error.message);
  simulacoes = simEditando ? simulacoes.map((x) => (x.id === simEditando ? data : x)) : [...simulacoes, data];
  limparFormSim();
  aviso("Simulação salva. Ela não altera as faturas.");
  desenhar();
});

// ================= INVESTIMENTOS =================
const TIPOS_INV = ["Cofrinho", "CDB", "Tesouro Direto", "LCI / LCA", "Poupança", "Fundo de investimento", "Ações / FIIs", "Previdência", "Outro"];
const opcoesTipo = (sel) => TIPOS_INV.concat(sel && !TIPOS_INV.includes(sel) ? [sel] : []).map((t) => `<option ${t === sel ? "selected" : ""}>${esc(t)}</option>`).join("");
$("inv-tipo").innerHTML = opcoesTipo();
function totaisInvestimento() {
  $("inv-total").textContent = fmt(investimentos.reduce((s, i) => s + Number(i.valor), 0));
  const por = {};
  for (const i of investimentos) por[i.tipo] = (por[i.tipo] || 0) + Number(i.valor);
  $("inv-tipos").innerHTML = Object.entries(por).sort((a, b) => b[1] - a[1]).map(([t, v]) => `<span class="chip-inv">${esc(t)} <b>${fmt(v)}</b></span>`).join("");
}
function desenharInvestimentos() {
  totaisInvestimento();
  desenharMetaInvestimentos();
  const box = $("inv-lista");
  if (box.contains(document.activeElement)) return; // não recria a lista enquanto a pessoa digita
  if (!investimentos.length) { box.innerHTML = `<p class="sub">Nenhum investimento cadastrado ainda.</p>`; return; }
  box.innerHTML = investimentos.map((i) => `<div class="inv-linha" data-id="${i.id}">
    <select data-campo="tipo" aria-label="Tipo">${opcoesTipo(i.tipo)}</select>
    <input data-campo="descricao" value="${esc(i.descricao)}" maxlength="80" placeholder="Descrição" aria-label="Descrição">
    <input data-campo="valor" value="${fmtNum(i.valor)}" inputmode="decimal" aria-label="Valor investido">
    <button class="icone-btn" data-inv-excluir="${i.id}" title="Excluir">${ICONE.excluir}</button></div>`).join("");
  box.querySelectorAll("[data-campo]").forEach((c) => c.addEventListener("change", () => salvarInv(c)));
  box.querySelectorAll("[data-inv-excluir]").forEach((b) => b.addEventListener("click", () => excluirInv(b.dataset.invExcluir)));
}
async function salvarInv(campo) {
  const id = campo.closest(".inv-linha").dataset.id, nome = campo.dataset.campo;
  let v = campo.value.trim();
  if (nome === "valor") {
    v = lerValor(v);
    if (v === null || !(v >= 0)) { aviso("Valor inválido."); return desenharInvestimentosForcado(); }
  }
  const { data, error } = await sb.from("investimentos").update({ [nome]: v, updated_at: new Date().toISOString() }).eq("id", id).select().single();
  if (error) return aviso("Erro ao salvar: " + error.message);
  investimentos = investimentos.map((x) => (x.id === id ? data : x));
  if (nome === "valor") campo.value = fmtNum(data.valor);
  totaisInvestimento();
  desenharMetaInvestimentos();
  aviso("Salvo.", 1200);
}
function desenharInvestimentosForcado() { document.activeElement?.blur(); desenharInvestimentos(); }
async function excluirInv(id) {
  if (!confirm("Excluir este investimento?")) return;
  const { error } = await sb.from("investimentos").delete().eq("id", id);
  if (error) return aviso("Erro: " + error.message);
  investimentos = investimentos.filter((x) => x.id !== id);
  desenharInvestimentosForcado();
}
$("form-inv").addEventListener("submit", async (e) => {
  e.preventDefault();
  const valor = lerValor($("inv-valor").value);
  if (valor === null || !(valor >= 0)) return aviso("Digite um valor válido, como 1.000,00.");
  const { data, error } = await sb.from("investimentos")
    .insert({ tipo: $("inv-tipo").value, descricao: $("inv-desc").value.trim(), valor, user_id: usuario.id })
    .select().single();
  if (error) return aviso("Erro ao salvar: " + error.message);
  investimentos = [...investimentos, data];
  e.target.reset();
  desenharInvestimentosForcado();
});

// ---------- meta de investimentos (fica na tabela compartilhada "configuracoes") ----------
function metaInvestimento() {
  const m = config.meta_investimentos;
  if (!m || !(Number(m.valor) > 0) || !m.data_alvo) return null;
  return { valor: Number(m.valor), anos: Number(m.anos) || null, dataAlvo: m.data_alvo };
}
function mesesEntre(hojeStr, alvoStr) {
  const hoje = new Date(hojeStr + "T00:00:00"), alvo = new Date(alvoStr + "T00:00:00");
  let meses = (alvo.getFullYear() - hoje.getFullYear()) * 12 + (alvo.getMonth() - hoje.getMonth());
  if (alvo.getDate() < hoje.getDate()) meses -= 1;
  return meses;
}
function desenharMetaInvestimentos() {
  const dash = $("kpi-investido");
  if (dash) dash.outerHTML = cardInvestido();
  const box = $("meta-inv-kpis");
  if (!box) return;
  const m = metaInvestimento();
  const total = investimentos.reduce((s, i) => s + Number(i.valor), 0);
  if (!m) {
    box.innerHTML =
      kpi("Meta de investimentos", "Nenhuma meta definida", "Clique em “Definir meta” para acompanhar.", ICONE.meta, "ic-neutro") +
      kpi("Total investido hoje", fmt(total), `${investimentos.length} investimento(s)`, ICONE.carteira, "ic-neutro") +
      kpi("Aporte mensal necessário", "—", "defina uma meta para calcular", ICONE.relogio, "ic-neutro");
    return;
  }
  const faltam = Math.max(0, m.valor - total);
  const meses = mesesEntre(hojeISO(), m.dataAlvo);
  const atingida = faltam <= 0;
  const venceu = !atingida && meses <= 0;
  const aporte = !atingida && meses > 0 ? faltam / meses : 0;
  box.innerHTML =
    kpi("Meta de investimentos", fmt(m.valor), `até ${rotuloMes(m.dataAlvo.slice(0, 7), true)}${m.anos ? ` · ${m.anos} ano(s)` : ""}`, ICONE.meta, "ic-neutro") +
    kpi("Falta para a meta", atingida ? "Meta atingida! 🎉" : fmt(faltam), `total investido hoje: ${fmt(total)}`, ICONE.carteira, atingida ? "ic-ok" : "ic-pend") +
    kpi("Aporte mensal necessário", atingida ? "—" : venceu ? "Prazo vencido" : fmt(aporte),
      atingida ? "nenhum aporte necessário" : venceu ? "ajuste o prazo da meta" : `por mês, nos próximos ${meses} mês(es)`,
      ICONE.relogio, atingida ? "ic-ok" : venceu ? "ic-venc" : "ic-pend", "destaque");
}
$("config-meta-inv").addEventListener("click", () => {
  const m = metaInvestimento();
  $("meta-inv-valor").value = m ? m.valor.toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : "";
  $("meta-inv-anos").value = m?.anos ?? "";
  $("dlg-meta-inv").showModal();
});
$("form-meta-inv").addEventListener("submit", async (e) => {
  e.preventDefault();
  const valor = lerValor($("meta-inv-valor").value);
  const anos = Number($("meta-inv-anos").value);
  let novaMeta = null;
  if (valor) {
    if (!(valor > 0)) return aviso("Digite um valor de meta válido.");
    if (!(anos > 0)) return aviso("Digite o prazo da meta em anos.");
    const hoje = new Date();
    const alvo = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
    alvo.setMonth(alvo.getMonth() + Math.round(anos * 12));
    const dataAlvo = `${alvo.getFullYear()}-${String(alvo.getMonth() + 1).padStart(2, "0")}-${String(alvo.getDate()).padStart(2, "0")}`;
    novaMeta = { valor, anos, data_alvo: dataAlvo };
  }
  const { error } = await sb.from("configuracoes").upsert({ chave: "meta_investimentos", valor: novaMeta, atualizado_por: usuario.id, updated_at: new Date().toISOString() });
  if (error) return aviso("Erro ao salvar: " + error.message);
  config.meta_investimentos = novaMeta;
  $("dlg-meta-inv").close();
  aviso(novaMeta ? "Meta de investimentos salva." : "Meta de investimentos desligada.");
  desenharMetaInvestimentos();
});

// ================= FINANCEIRO (orçamento mensal; só o dono vê) =================
const ANO_FIN = 2027;
const MESES_FIN = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
let financeiro = [];
const somaV = (v) => v.reduce((t, x) => t + Number(x || 0), 0);
const normalizaTxt = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
const pctSalario = (v, base) => (base > 0 ? `${(v / base * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : "—");
function totaisFin() {
  const mes = (tipo) => MESES_FIN.map((_, i) => financeiro.filter((r) => r.tipo === tipo).reduce((t, r) => t + Number(r.valores[i] || 0), 0));
  const ent = mes("entrada"), des = mes("despesa");
  // "% do salário" (quadro Despesas) usa a linha de Entradas cujo nome é "Salário".
  const salario = MESES_FIN.map((_, i) => financeiro
    .filter((r) => r.tipo === "entrada" && normalizaTxt(r.categoria) === "salario")
    .reduce((t, r) => t + Number(r.valores[i] || 0), 0));
  return { ent, des, sal: ent.map((e, i) => e - des[i]), salario };
}
function salarioAnualAtual() { return somaV(totaisFin().salario); }
const COR_ENT = "#257de0", COR_DES = "#f2a600";
function graficoFin(t) {
  const W = 760, H = 270, m = { t: 14, r: 8, b: 28, l: 52 };
  const max = Math.max(...t.ent, ...t.des, 1), passo = Math.pow(10, Math.floor(Math.log10(max))) / (max / Math.pow(10, Math.floor(Math.log10(max))) > 5 ? 1 : 2);
  const topo = Math.ceil(max / passo) * passo;
  const y = (v) => m.t + (1 - v / topo) * (H - m.t - m.b);
  const larg = (W - m.l - m.r) / 12;
  let g = "";
  for (let v = 0; v <= topo + 1; v += passo) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--linha)"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--tinta-3)">${fmtCurto(v)}</text>`;
  t.ent.forEach((e, i) => {
    const x0 = m.l + i * larg, bw = Math.min(10, larg * .2), cx = x0 + larg / 2;
    // cada vela tem uma área de mouse maior que ela (metade da coluna do mês), para ser fácil de acertar
    const barra = (v, x, cor, tipo, xa) => {
      if (!(v > 0)) return "";
      const h = Math.max(2, y(0) - y(v)), r = Math.min(bw / 2, h);
      return `<g class="fin-vela" data-mes="${i}" data-tipo="${tipo}" role="img" aria-label="${tipo === "entrada" ? "Entrada" : "Despesa"}, ${MESES_LONGOS[i]}: ${fmt(v)}"><rect x="${xa}" y="${m.t}" width="${larg / 2}" height="${y(0) - m.t}" fill="transparent"/><path d="M${x},${y(0)} v${-(h - r)} a${r},${r} 0 0 1 ${r},${-r} h${bw - 2 * r} a${r},${r} 0 0 1 ${r},${r} v${h - r} Z" fill="${cor}"/></g>`;
    };
    g += barra(e, cx - bw - 2, COR_ENT, "entrada", x0) + barra(t.des[i], cx + 2, COR_DES, "despesa", cx);
    g += `<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--tinta-3)">${MESES_FIN[i]}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Entradas e despesas por mês" style="width:100%;height:auto;min-width:520px">${g}</svg>`;
}
// Encosta o balão no cursor, sem deixar sair da tela.
function balaoNoCursor(tip, ev) {
  const r = tip.getBoundingClientRect();
  let x = ev.clientX + 16, y = ev.clientY + 16;
  if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 16;
  if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - 16;
  tip.style.left = Math.max(8, x) + "px"; tip.style.top = Math.max(8, y) + "px";
}
// Ao passar o mouse (ou tocar) numa vela: diz se é entrada ou despesa, o total do mês e o que compõe esse total.
function ligarGraficoFin(t) {
  const box = $("fin-grafico"), tip = $("tooltip");
  const limpar = () => { tip.hidden = true; box.querySelectorAll(".fin-vela.ativa").forEach((x) => x.classList.remove("ativa")); };
  box.querySelectorAll(".fin-vela").forEach((g) => {
    const i = +g.dataset.mes, tipo = g.dataset.tipo, ent = tipo === "entrada";
    const ativar = (ev) => {
      if (!g.classList.contains("ativa")) {
        limpar();
        g.classList.add("ativa");
        const itens = financeiro.filter((r) => r.tipo === tipo && Number(r.valores[i]) > 0).map((r) => ({ nome: r.categoria || "Sem nome", v: Number(r.valores[i]) })).sort((a, b) => b.v - a.v);
        const vis = itens.length > 6 ? itens.slice(0, 5) : itens, resto = itens.slice(vis.length);
        if (resto.length) vis.push({ nome: `Outras ${resto.length}`, v: somaV(resto.map((x) => x.v)) });
        tip.innerHTML = `<div class="t-tipo"><i style="background:${ent ? COR_ENT : COR_DES}"></i>${ent ? "Entrada" : "Despesa"}</div><div class="t-mes">${MESES_LONGOS[i]} de ${ANO_FIN}</div>${vis.map((x) => `<div class="t-linha"><span class="t-nome">${esc(x.nome)}</span><b>${fmt(x.v)}</b></div>`).join("")}<div class="t-linha t-total"><span>${ent ? "Total de entradas" : "Total de despesas"}</span><b>${fmt((ent ? t.ent : t.des)[i])}</b></div>`;
        tip.hidden = false;
      }
      balaoNoCursor(tip, ev);
    };
    g.addEventListener("mousemove", ativar);
    g.addEventListener("click", ativar);
    g.addEventListener("mouseleave", limpar);
  });
}
const CORES_PIZZA = ["#257de0", "#f2a600", "#e4572e", "#17a398", "#9b5de5", "#d6336c", "#6c8a2b", "#00a6d6", "#b5651d", "#7a7f87"];
let pizzaDados = [];
// Interatividade da pizza: a fatia sob o mouse salta para fora, as outras apagam um pouco e o balão explica o que ela é.
function ligarPizza() {
  const box = $("fin-pizza"), tip = $("tooltip");
  const ativar = (i, ev) => {
    box.classList.add("tem-ativa");
    box.querySelectorAll("[data-i]").forEach((el) => el.classList.toggle("ativa", +el.dataset.i === i));
    const f = pizzaDados[i]; if (!f) return;
    tip.innerHTML = `<div class="t-mes">${esc(f.nome)}</div><div class="t-linha"><span><i style="width:10px;height:10px;border-radius:3px;background:${f.cor};display:inline-block"></i> ${f.per}</span><b>${fmt(f.v)}</b></div><div class="t-linha t-total"><span>Do salário</span><span>${f.pct}</span></div>`;
    tip.hidden = false;
    balaoNoCursor(tip, ev);
  };
  const limpar = () => { box.classList.remove("tem-ativa"); box.querySelectorAll(".ativa").forEach((el) => el.classList.remove("ativa")); tip.hidden = true; };
  box.querySelectorAll("[data-i]").forEach((el) => {
    el.addEventListener("mousemove", (ev) => ativar(+el.dataset.i, ev));
    el.addEventListener("click", (ev) => ativar(+el.dataset.i, ev)); // toque no celular
    el.addEventListener("mouseleave", limpar);
  });
}
// Pizza: o salário do ano inteiro é 100%; cada fatia é uma despesa e, se sobrar, a fatia verde é o que não foi gasto.
let pizzaMes = -1; // -1 = ano todo; 0..11 = só aquele mês
function pizzaFin(t) {
  const mes = pizzaMes, noAno = mes < 0, nomePeriodo = noAno ? "no ano" : `em ${MESES_LONGOS[mes]}`;
  const salario = noAno ? somaV(t.salario) : t.salario[mes];
  // a cor é a da posição da despesa na tabela, para não mudar de uma fatia para outra ao trocar de mês
  const itens = financeiro.filter((r) => r.tipo === "despesa").map((r, i) => ({ nome: r.categoria || "Sem nome", v: noAno ? somaV(r.valores) : Number(r.valores[mes] || 0), cor: CORES_PIZZA[i % CORES_PIZZA.length] }))
    .filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  if (!(salario > 0)) return `<p class="sub">${noAno ? "Cadastre uma linha chamada “Salário” em Entradas para ver quanto cada despesa consome dele." : `Não há salário cadastrado em ${MESES_LONGOS[mes]}.`}</p>`;
  if (!itens.length) return `<p class="sub">Nenhuma despesa com valor ${nomePeriodo}.</p>`;
  const gasto = itens.reduce((s, x) => s + x.v, 0), sobra = salario - gasto;
  const fatias = itens.map((x) => ({ ...x, per: noAno ? "No ano" : `Em ${MESES_LONGOS[mes]}` }));
  if (sobra > 0) fatias.push({ nome: "Sobra do salário", v: sobra, cor: "#62b887", per: noAno ? "No ano" : `Em ${MESES_LONGOS[mes]}` });
  const base = Math.max(salario, gasto), R = 100, C = 110, SALTO = 10;
  let ang = -Math.PI / 2, svg = "";
  fatias.forEach((f, i) => {
    f.pct = pctSalario(f.v, salario);
    const frac = f.v / base, fim = ang + frac * 2 * Math.PI, meio = frac > 0.9999 ? -Math.PI / 2 : (ang + fim) / 2;
    const forma = frac > 0.9999
      ? `<circle cx="${C}" cy="${C}" r="${R}" fill="${f.cor}"/>`
      : `<path d="M${C} ${C} L${(C + R * Math.cos(ang)).toFixed(2)} ${(C + R * Math.sin(ang)).toFixed(2)} A${R} ${R} 0 ${frac > 0.5 ? 1 : 0} 1 ${(C + R * Math.cos(fim)).toFixed(2)} ${(C + R * Math.sin(fim)).toFixed(2)} Z" fill="${f.cor}" stroke="var(--cartao)" stroke-width="2"/>`;
    // --dx/--dy: para onde a fatia "salta" (para fora, na direção do meio dela)
    svg += `<g class="fatia" data-i="${i}" style="--dx:${(SALTO * Math.cos(meio)).toFixed(2)}px;--dy:${(SALTO * Math.sin(meio)).toFixed(2)}px">${forma}</g>`;
    ang = fim;
  });
  pizzaDados = fatias;
  const legenda = fatias.map((f, i) => `<li data-i="${i}"><i style="background:${f.cor}"></i><span class="nome">${esc(f.nome)}</span><span class="val">${fmt(f.v)}</span><b>${pctSalario(f.v, salario)}</b></li>`).join("");
  const resumo = sobra < 0 ? `<p class="sub" style="color:var(--venc)">As despesas passam do salário ${nomePeriodo} em ${fmt(-sobra)} (${pctSalario(gasto, salario)} do salário).</p>` : `<p class="sub">Despesas consomem ${pctSalario(gasto, salario)} do salário (${fmt(gasto)} de ${fmt(salario)} ${nomePeriodo}).</p>`;
  return `<svg viewBox="-14 -14 ${2 * C + 28} ${2 * C + 28}" role="img" aria-label="Quanto cada despesa consome do salário" class="pizza-svg" overflow="visible">${svg}</svg><div class="pizza-leg">${resumo}<ul>${legenda}</ul></div>`;
}
function desenharPizza(t = totaisFin()) { $("fin-pizza").innerHTML = pizzaFin(t); ligarPizza(); }
$("fin-pizza-mes").innerHTML = `<option value="-1">Ano todo</option>` + MESES_LONGOS.map((m, i) => `<option value="${i}">${m[0].toUpperCase() + m.slice(1)}</option>`).join("");
$("fin-pizza-mes").addEventListener("change", (e) => { pizzaMes = +e.target.value; desenharPizza(); });
function resumoFin() {
  const t = totaisFin();
  desenharPizza(t);
  const negativos = t.sal.filter((x) => x < 0).length;
  $("fin-kpis").innerHTML =
    kpi("Entradas no ano", fmt(somaV(t.ent)), `média ${fmt(somaV(t.ent) / 12)} por mês`, ICONE.carteira, "ic-ok") +
    kpi("Despesas no ano", fmt(somaV(t.des)), `média ${fmt(somaV(t.des) / 12)} por mês`, ICONE.despesa, "ic-venc ic-despesa") +
    kpi("Saldo do ano", fmt(somaV(t.sal)), negativos ? `${negativos} ${negativos > 1 ? "meses" : "mês"} no vermelho` : "nenhum mês no vermelho", ICONE.check, negativos ? "ic-saldo-neg" : "ic-saldo-ok", "destaque");
  $("fin-legenda").innerHTML = `<span><i style="background:${COR_ENT}"></i>Entradas</span><span><i style="background:${COR_DES}"></i>Despesas</span>`;
  $("fin-grafico").innerHTML = graficoFin(t);
  ligarGraficoFin(t);
  const sal = (v) => `<td class="num" style="color:${v < 0 ? "var(--venc)" : "inherit"}"><b>${fmtNum(v)}</b></td>`;
  $("fin-resumo").innerHTML = `<table class="fin-mini"><thead><tr><th>Mês</th><th class="num">Entr.</th><th class="num">Desp.</th><th class="num">Saldo</th></tr></thead><tbody>${
    t.ent.map((e, i) => `<tr><td>${MESES_FIN[i]}</td><td class="num">${fmtNum(e)}</td><td class="num">${fmtNum(t.des[i])}</td>${sal(t.sal[i])}</tr>`).join("")
  }<tr class="total"><td><b>Ano</b></td><td class="num"><b>${fmtNum(somaV(t.ent))}</b></td><td class="num"><b>${fmtNum(somaV(t.des))}</b></td>${sal(somaV(t.sal))}</tr></tbody></table>`;
  const salarioAno = somaV(t.salario);
  for (const tipo of ["entrada", "despesa"]) {
    const tot = $("fin-" + tipo + "s").querySelector("tfoot");
    if (!tot) continue;
    const v = tipo === "entrada" ? t.ent : t.des;
    // % do salário: só faz sentido para Despesas (quanto cada categoria consome do salário no ano).
    const colPctTotal = tipo === "despesa" ? `<td class="num"><b>${pctSalario(somaV(v), salarioAno)}</b></td>` : "";
    tot.innerHTML = `<tr><td><b>Total</b></td>${v.map((x) => `<td class="num"><b>${fmtNum(x)}</b></td>`).join("")}<td class="num"><b>${fmtNum(somaV(v))}</b></td>${colPctTotal}<td></td></tr>`;
    $("fin-" + tipo + "s").querySelectorAll("[data-total-linha]").forEach((c) => {
      const r = financeiro.find((x) => x.id === c.dataset.totalLinha); if (r) c.textContent = fmtNum(somaV(r.valores));
    });
    if (tipo === "despesa") {
      $("fin-despesas").querySelectorAll("[data-pct-linha]").forEach((c) => {
        const r = financeiro.find((x) => x.id === c.dataset.pctLinha); if (r) c.textContent = pctSalario(somaV(r.valores), salarioAno);
      });
    }
  }
}
function gradeFin(tipo) {
  const linhas = financeiro.filter((r) => r.tipo === tipo);
  const salarioAno = tipo === "despesa" ? salarioAnualAtual() : 0;
  const corpo = linhas.map((r) => {
    const colPct = tipo === "despesa" ? `<td class="num sub" data-pct-linha="${r.id}">${pctSalario(somaV(r.valores), salarioAno)}</td>` : "";
    return `<tr data-id="${r.id}"><td class="fin-nome"><input data-cat value="${esc(r.categoria)}" maxlength="60" aria-label="Nome"></td>${
    r.valores.map((v, i) => {
      const pago = tipo === "despesa" && !!(r.pagos || [])[i];
      return `<td${tipo === "despesa" ? ` class="fin-c${pago ? " pago" : ""}${Number(v) ? "" : " zero"}"` : ""}><input class="fin-v" data-mes="${i}" value="${fmtNum(v)}" inputmode="decimal" aria-label="${MESES_FIN[i]}">${
        tipo === "despesa" ? `<input type="checkbox" class="fin-pago" data-pago="${i}"${pago ? " checked" : ""} title="Marcar como pago" aria-label="Pago em ${MESES_FIN[i]}">` : ""}</td>`;
    }).join("")
  }<td class="num" data-total-linha="${r.id}">${fmtNum(somaV(r.valores))}</td>${colPct}<td><button class="icone-btn" data-fin-del="${r.id}" title="Excluir linha">${ICONE.excluir}</button></td></tr>`;
  }).join("");
  const thPct = tipo === "despesa" ? `<th class="num">% salário</th>` : "";
  $("fin-" + tipo + "s").innerHTML = `<table class="fin-grade"><thead><tr><th>Categoria</th>${MESES_FIN.map((m) => `<th class="num">${m}</th>`).join("")}<th class="num">Total</th>${thPct}<th></th></tr></thead><tbody>${corpo}</tbody><tfoot></tfoot></table>`;
}
function ligarGradeFin(tipo) {
  const box = $("fin-" + tipo + "s");
  box.querySelectorAll("input:not(.fin-pago)").forEach((inp) => {
    inp.addEventListener("focus", () => inp.select());
    inp.addEventListener("change", () => salvarFin(inp));
  });
  box.querySelectorAll(".fin-pago").forEach((cb) => cb.addEventListener("change", () => salvarPago(cb)));
  box.querySelectorAll("[data-fin-del]").forEach((b) => b.addEventListener("click", () => excluirFin(b.dataset.finDel)));
}
function desenharFinanceiro(forcar = false) {
  const foco = document.activeElement;
  for (const tipo of ["entrada", "despesa"]) {
    if (forcar || !$("fin-" + tipo + "s").contains(foco) || !$("fin-" + tipo + "s").firstChild) { gradeFin(tipo); ligarGradeFin(tipo); }
  }
  resumoFin();
}
async function salvarFin(inp) {
  const tr = inp.closest("tr"), id = tr.dataset.id, r = financeiro.find((x) => x.id === id); if (!r) return;
  let reg;
  if (inp.hasAttribute("data-cat")) reg = { categoria: inp.value.trim() };
  else {
    const txt = inp.value.trim(), v = txt === "" ? 0 : lerValor(txt);
    if (v === null || Number.isNaN(v) || v < 0) { aviso("Valor inválido."); inp.value = fmtNum(r.valores[+inp.dataset.mes]); return; }
    const valores = r.valores.slice(); valores[+inp.dataset.mes] = Math.round(v * 100) / 100;
    reg = { valores };
  }
  const { data, error } = await sb.from("financeiro_itens").update({ ...reg, updated_at: new Date().toISOString() }).eq("id", id).select().single();
  if (error) { aviso("Erro ao salvar: " + error.message); return; }
  Object.assign(r, data);
  if (!inp.hasAttribute("data-cat")) {
    inp.value = fmtNum(data.valores[+inp.dataset.mes]);
    inp.closest("td").classList.toggle("zero", !Number(data.valores[+inp.dataset.mes]));
  }
  resumoFin();
  aviso("Salvo.", 1200);
}
// Marca/desmarca uma despesa do mês como paga (a célula fica verde clarinho).
async function salvarPago(cb) {
  const tr = cb.closest("tr"), r = financeiro.find((x) => x.id === tr.dataset.id); if (!r) return;
  const mes = +cb.dataset.pago, marcado = cb.checked;
  const pagos = Array.from({ length: 12 }, (_, i) => (i === mes ? marcado : !!(r.pagos || [])[i]));
  cb.closest("td").classList.toggle("pago", marcado); // responde na hora; volta atrás se não salvar
  const { data, error } = await sb.from("financeiro_itens").update({ pagos, updated_at: new Date().toISOString() }).eq("id", r.id).select().single();
  if (error) { cb.checked = !marcado; cb.closest("td").classList.toggle("pago", !marcado); return aviso("Erro ao salvar: " + error.message); }
  Object.assign(r, data);
  aviso(marcado ? `${r.categoria || "Despesa"} · ${MESES_FIN[mes]}: pago ✓` : "Pago desmarcado.", 1400);
}
async function excluirFin(id) {
  const r = financeiro.find((x) => x.id === id); if (!r) return;
  if (!confirm(`Excluir a linha "${r.categoria || "sem nome"}" (${fmt(somaV(r.valores))} no ano)?`)) return;
  const { error } = await sb.from("financeiro_itens").delete().eq("id", id);
  if (error) return aviso("Erro: " + error.message);
  financeiro = financeiro.filter((x) => x.id !== id);
  document.activeElement?.blur(); desenharFinanceiro(true);
}
document.querySelectorAll("[data-fin-add]").forEach((b) => b.addEventListener("click", async () => {
  const tipo = b.dataset.finAdd, ordem = Math.max(0, ...financeiro.filter((r) => r.tipo === tipo).map((r) => r.ordem)) + 1;
  const { data, error } = await sb.from("financeiro_itens").insert({ tipo, categoria: tipo === "entrada" ? "Nova entrada" : "Nova despesa", ordem, ano: ANO_FIN, valores: Array(12).fill(0), pagos: Array(12).fill(false), user_id: usuario.id }).select().single();
  if (error) return aviso("Erro: " + error.message);
  financeiro = [...financeiro, data];
  desenharFinanceiro(true);
  const inp = $("fin-" + tipo + "s").querySelector(`tr[data-id="${data.id}"] [data-cat]`); inp?.focus(); inp?.select();
}));

let redim;
addEventListener("resize", () => { clearTimeout(redim); redim = setTimeout(() => estado.faturas.length && desenhar(), 150); });

iniciar();
