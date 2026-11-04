// Cobrança dos serviços recorrentes (aba Serviços: social media e afins) pelo WhatsApp.
//
// Dois jeitos de chamar:
// 1. pg_cron (job servicos-cobranca, a cada 10 min), com x-cron-secret: gera as cobranças do dia
//    e manda a mensagem de quem vence HOJE, já passou da hora de cobrar e ainda não recebeu.
//    Cada cobrança é reservada (nao_enviada -> enviando) antes de mandar, então nunca sai duas vezes.
// 2. Botão "Cobrar agora" da tela, com o login de quem tem acesso ao Escritório e { cobranca_id }:
//    manda na hora, mesmo que já tenha mandado antes (é um clique de propósito).
//
// Sai pelo WhatsApp pessoal da Stéfani (instância stefani, 0079), chave uazapi_token_pessoal em
// campanha_config. O 1388 fica de fora porque ban nele derruba o CRM.
import { createClient } from "npm:@supabase/supabase-js@2";

const TZ = "America/Sao_Paulo";
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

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

const reais = (v: number) =>
  "R$ " + Number(v).toLocaleString("pt-BR", { minimumFractionDigits: Number(v) % 1 ? 2 : 0, maximumFractionDigits: 2 });

const numero = (t: string) => {
  const d = (t ?? "").replace(/\D/g, "");
  return d.length <= 11 ? `55${d}` : d;
};

// deno-lint-ignore no-explicit-any
export function montarMensagem(modelo: string, c: any, vencimento: string, hoje: string) {
  const [a, m, d] = vencimento.split("-");
  const dow = new Date(`${vencimento}T12:00:00-03:00`).getUTCDay();
  const quando = vencimento === hoje ? "hoje" : `${DIAS[dow]}, ${d}/${m}`;
  const primeiroNome = String(c.cliente_nome ?? "").trim().split(/\s+/)[0] ?? "";
  let txt = modelo
    .replaceAll("{nome}", primeiroNome)
    .replaceAll("{valor}", reais(c.valor))
    .replaceAll("{vencimento}", `${d}/${m}/${a}`)
    .replaceAll("{quando}", quando)
    .replaceAll("{servico}", c.servico ?? "");
  // {pix} vazio some junto com a linha em que está
  if (c.chave_pix) txt = txt.replaceAll("{pix}", c.chave_pix);
  else txt = txt.split("\n").filter((l) => !l.includes("{pix}")).join("\n");
  return txt.replace(/\n{3,}/g, "\n\n").trim();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: cfgRows } = await db.from("campanha_config").select("chave, valor");
    const cfg = Object.fromEntries((cfgRows ?? []).map((r) => [r.chave, r.valor]));
    const base = cfg.uazapi_base;
    const token = cfg.uazapi_token_pessoal;
    if (!base || !token) return json({ erro: "WhatsApp não configurado (uazapi_token_pessoal)" }, 500);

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
      // reserva
      let q = db.from("servicos_cobrancas").update({ mensagem_status: "enviando" }).eq("id", id);
      if (viaCron) q = q.eq("mensagem_status", "nao_enviada");
      const { data: reservada } = await q.select("id, vencimento, servicos_contratos(*)").maybeSingle();
      if (!reservada) continue;
      // deno-lint-ignore no-explicit-any
      const c = (reservada as any).servicos_contratos;
      const texto = montarMensagem(c.mensagem_modelo, c, reservada.vencimento, agora.dia);
      try {
        if (!c.cliente_telefone) throw new Error("Contrato sem WhatsApp da cliente");
        const r = await fetch(`${base}/send/text`, {
          method: "POST",
          headers: { token, "Content-Type": "application/json" },
          body: JSON.stringify({ number: numero(c.cliente_telefone), text: texto, delay: 2500 }),
        });
        const t = await r.text();
        if (!r.ok) throw new Error(`uazapi ${r.status}: ${t.slice(0, 300)}`);
        await db.from("servicos_cobrancas").update({
          mensagem_status: "enviada", mensagem_enviada_em: new Date().toISOString(),
          mensagem_texto: texto, mensagem_erro: null,
        }).eq("id", id);
        resultados.push({ id, ok: true });
      } catch (e) {
        await db.from("servicos_cobrancas").update({
          mensagem_status: "erro", mensagem_texto: texto, mensagem_erro: String((e as Error).message ?? e),
        }).eq("id", id);
        resultados.push({ id, ok: false, erro: String((e as Error).message ?? e) });
      }
    }
    return json({ ok: true, enviados: resultados });
  } catch (e) {
    return json({ erro: String((e as Error).message ?? e) }, 500);
  }
});
