// Cobrança dos serviços recorrentes (aba Serviços: social media e afins) pelo WhatsApp.
//
// Três jeitos de chamar:
// 1. pg_cron (job servicos-cobranca, a cada 10 min), com x-cron-secret: gera as cobranças e manda
//    a mensagem de quem vence HOJE, já passou da hora de cobrar e ainda não recebeu.
//    Cada cobrança é reservada (nao_enviada -> enviando) antes de mandar, então nunca sai duas vezes.
// 2. Botão "Reenviar cobrança" da tela: { cobranca_id } com o login de quem tem acesso ao Escritório.
// 3. Botão "Enviar comprovante": { cobranca_id, acao: "comprovante" }, só para cobrança paga.
//
// Mensagem com {pix} e contrato sem chave Pix NÃO sai (vira erro), pra cliente nunca receber
// cobrança sem saber onde pagar. Tudo que sai fica em servicos_mensagens.
//
// Sai pelo WhatsApp da Worklash (1388, instância Worklash), a pedido dela em 04/11/2026: chave
// servicos_uazapi_token em campanha_config. Cuidado: o 1388 também é o canal do CRM.
import { createClient } from "npm:@supabase/supabase-js@2";

const TZ = "America/Sao_Paulo";
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const COMPROVANTE = `Oie, {nome}! 💙 Pagamento confirmado.

📋 Recibo de pagamento:

📦 Serviço: {servico}
🔢 Contrato: {contrato}
📆 Vencimento: {vencimento}
📆 Data do pagamento: {pago_em}
✅ Valor pago: {valor}

🧾 Guarde esta mensagem, ela serve como comprovante do pagamento.
Obrigada, viu! Qualquer coisa, tô aqui 💙`;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function agoraBR() {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date()).map((x) => [x.type, x.value]),
  );
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

const reais = (v: number) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBR = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "");

const numero = (t: string) => {
  const d = (t ?? "").replace(/\D/g, "");
  return d.length <= 11 ? `55${d}` : d;
};

// deno-lint-ignore no-explicit-any
function montar(modelo: string, c: any, cb: any, hoje: string) {
  const venc: string = cb.vencimento;
  const dow = new Date(`${venc}T12:00:00-03:00`).getUTCDay();
  const quando = venc === hoje ? "hoje" : `${DIAS[dow]}, ${venc.slice(8, 10)}/${venc.slice(5, 7)}`;
  const vars: Record<string, string> = {
    nome: String(c.cliente_nome ?? "").trim().split(/\s+/)[0] ?? "",
    valor: reais(cb.valor ?? c.valor),
    vencimento: dataBR(venc),
    quando,
    servico: c.servico ?? "",
    contrato: c.numero_contrato ?? "",
    pix: c.chave_pix ?? "",
    pago_em: dataBR(cb.pago_em),
  };
  return modelo.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)).replace(/\n{3,}/g, "\n\n").trim();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: cfgRows } = await db.from("campanha_config").select("chave, valor");
    const cfg = Object.fromEntries((cfgRows ?? []).map((r) => [r.chave, r.valor]));
    const base = cfg.uazapi_base;
    const token = cfg.servicos_uazapi_token;
    if (!base || !token) return json({ erro: "WhatsApp não configurado (servicos_uazapi_token)" }, 500);

    const body = await req.json().catch(() => ({}));
    const viaCron = !!cfg.cron_segredo && req.headers.get("x-cron-secret") === cfg.cron_segredo;
    if (!viaCron) {
      const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: u } = await db.auth.getUser(jwt);
      if (!u?.user) return json({ erro: "não autorizado" }, 401);
      const { data: ok } = await db.rpc("tem_acesso_escritorio", { _user_id: u.user.id });
      if (!ok) return json({ erro: "sem acesso" }, 403);
      if (!body?.cobranca_id) return json({ erro: "cobranca_id obrigatório" }, 400);
    }

    const agora = agoraBR();
    const enviar = async (tel: string, texto: string) => {
      const r = await fetch(`${base}/send/text`, {
        method: "POST",
        headers: { token, "Content-Type": "application/json" },
        body: JSON.stringify({ number: numero(tel), text: texto, delay: 2500 }),
      });
      const t = await r.text();
      if (!r.ok) throw new Error(`WhatsApp recusou (${r.status}): ${t.slice(0, 200)}`);
    };
    const logar = (cobranca_id: string, tipo: string, status: string, texto: string, erro: string | null) =>
      db.from("servicos_mensagens").insert({ cobranca_id, tipo, origem: viaCron ? "automatica" : "manual", status, texto, erro });

    // ---------- comprovante ----------
    if (!viaCron && body.acao === "comprovante") {
      const { data: cb } = await db.from("servicos_cobrancas").select("*, servicos_contratos(*)").eq("id", body.cobranca_id).maybeSingle();
      if (!cb) return json({ erro: "cobrança não encontrada" }, 404);
      if (cb.status !== "pago") return json({ erro: "Essa semana ainda não está paga" }, 400);
      // deno-lint-ignore no-explicit-any
      const c = (cb as any).servicos_contratos;
      const texto = montar(COMPROVANTE, c, cb, agora.dia);
      try {
        if (!c.cliente_telefone) throw new Error("Cadastro sem WhatsApp da cliente");
        await enviar(c.cliente_telefone, texto);
        await db.from("servicos_cobrancas").update({ comprovante_enviado_em: new Date().toISOString() }).eq("id", cb.id);
        await logar(cb.id, "comprovante", "enviada", texto, null);
        return json({ ok: true, enviados: [{ id: cb.id, ok: true }] });
      } catch (e) {
        const erro = String((e as Error).message ?? e);
        await logar(cb.id, "comprovante", "erro", texto, erro);
        return json({ ok: true, enviados: [{ id: cb.id, ok: false, erro }] });
      }
    }

    // ---------- cobrança ----------
    let fila: string[] = [];
    if (viaCron) {
      await db.rpc("servicos_gerar_cobrancas");
      const { data, error } = await db.from("servicos_cobrancas")
        .select("id, servicos_contratos!inner(status, cobranca_automatica, hora_cobranca)")
        .eq("vencimento", agora.dia).eq("status", "pendente").eq("mensagem_status", "nao_enviada");
      if (error) throw error;
      // deno-lint-ignore no-explicit-any
      fila = (data ?? []).filter((r: any) => {
        const c = r.servicos_contratos;
        return c.status === "ativo" && c.cobranca_automatica && String(c.hora_cobranca).slice(0, 5) <= agora.hora;
      }).map((r) => r.id);
    } else {
      fila = [body.cobranca_id];
    }

    const resultados = [];
    for (const id of fila) {
      let q = db.from("servicos_cobrancas").update({ mensagem_status: "enviando" }).eq("id", id).eq("status", "pendente");
      if (viaCron) q = q.eq("mensagem_status", "nao_enviada");
      const { data: cb } = await q.select("*, servicos_contratos(*)").maybeSingle();
      if (!cb) { resultados.push({ id, ok: false, erro: "Essa semana não está em aberto" }); continue; }
      // deno-lint-ignore no-explicit-any
      const c = (cb as any).servicos_contratos;
      const texto = montar(c.mensagem_modelo, c, cb, agora.dia);
      try {
        if (!c.cliente_telefone) throw new Error("Cadastro sem WhatsApp da cliente");
        if (c.mensagem_modelo.includes("{pix}") && !String(c.chave_pix ?? "").trim())
          throw new Error("Falta a chave Pix no cadastro, por isso a cobrança não saiu");
        await enviar(c.cliente_telefone, texto);
        await db.from("servicos_cobrancas").update({
          mensagem_status: "enviada", mensagem_enviada_em: new Date().toISOString(), mensagem_texto: texto, mensagem_erro: null,
        }).eq("id", id);
        await logar(id, "cobranca", "enviada", texto, null);
        resultados.push({ id, ok: true });
      } catch (e) {
        const erro = String((e as Error).message ?? e);
        await db.from("servicos_cobrancas").update({ mensagem_status: "erro", mensagem_texto: texto, mensagem_erro: erro }).eq("id", id);
        await logar(id, "cobranca", "erro", texto, erro);
        resultados.push({ id, ok: false, erro });
      }
    }
    return json({ ok: true, enviados: resultados });
  } catch (e) {
    return json({ erro: String((e as Error).message ?? e) }, 500);
  }
});
