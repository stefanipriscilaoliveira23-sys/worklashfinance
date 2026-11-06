// Ponte da aba Tráfego pago: o Escritório pergunta, a Torre de Controle responde.
//
// Mesmo desenho da ponte da Visão. O gasto da Meta, o pixel e as vendas moram
// no CRM, então a conta é feita lá (GET /api/v1/public/trafego/...). A chave
// do CRM mora em `integracao_segredos` e nunca chega no navegador.
//
// `verify_jwt` sozinho não barra (a chave anônima do site também é JWT),
// por isso a conferência é feita na mão: usuário de verdade + acesso ao Escritório.
// Só leitura.
import { createClient } from "jsr:@supabase/supabase-js@2";

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const CRM = "https://crm.worklash.com.br/api/v1/public/trafego";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

/** Lista fechada pra ninguém usar a ponte como proxy. */
const PERMITIDAS = new Set(["resumo", "hierarquia", "analises", "publico", "fontes"]);
const DATA = /^\d{4}-\d{2}-\d{2}$/;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const jwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "").trim();
    if (!jwt) return json({ erro: "sem token" }, 401);

    const { data: quem } = await admin.auth.getUser(jwt);
    if (!quem?.user) return json({ erro: "não autenticado" }, 401);

    const { data: ok } = await admin.rpc("tem_acesso_escritorio", { _user_id: quem.user.id });
    if (ok !== true) return json({ erro: "sem acesso ao Escritório" }, 403);

    const corpo = await req.json().catch(() => ({}));
    const rota = String(corpo.rota ?? "resumo");
    if (!PERMITIDAS.has(rota)) return json({ erro: "rota não permitida" }, 400);

    const { data: segredo } = await admin
      .from("integracao_segredos").select("valor").eq("chave", "crm_api_key_visao").single();
    if (!segredo?.valor) return json({ erro: "chave do CRM não configurada" }, 500);

    const params = new URLSearchParams();
    if (DATA.test(String(corpo.de ?? ""))) params.set("de", corpo.de);
    if (DATA.test(String(corpo.ate ?? ""))) params.set("ate", corpo.ate);
    if (corpo.origem) params.set("origem", String(corpo.origem));
    if (corpo.somentePago === false) params.set("somentePago", "false");
    if (corpo.nivel) params.set("nivel", String(corpo.nivel));
    if (corpo.paiId) params.set("paiId", String(corpo.paiId));
    if (corpo.quebra) params.set("quebra", String(corpo.quebra));
    const qs = params.toString();

    const r = await fetch(`${CRM}/${rota}${qs ? `?${qs}` : ""}`, {
      headers: { Authorization: `Bearer ${segredo.valor}` },
      signal: AbortSignal.timeout(55000),
    });
    if (!r.ok) {
      const falha = await r.json().catch(() => null);
      const motivo = typeof falha?.message === "string" ? falha.message : `Torre de Controle respondeu ${r.status}`;
      return json({ erro: motivo }, 502);
    }
    return json(await r.json());
  } catch (e) {
    return json({ erro: String(e) }, 500);
  }
});
