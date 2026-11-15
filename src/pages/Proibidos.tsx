import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Ban, Info, Loader2, Plus, Search, Trash2 } from "lucide-react";

// Números que não recebem disparo no WhatsApp (tabela disparo_proibidos).
// O bloqueio em si acontece nos disparos; esta tela só mostra a lista e deixa incluir ou tirar alguém.
const MOTIVOS = ["pediu pra sair", "recusou", "reclamou", "número errado"];

const COR_MOTIVO: Record<string, string> = {
  "pediu pra sair": "border-amber-500/40 text-amber-600",
  "recusou": "border-border text-muted-foreground",
  "reclamou": "border-destructive/40 text-destructive",
  "número errado": "border-sky-500/40 text-sky-600",
};

type Proibido = {
  chave: string; telefone: string; nome: string | null; motivo: string | null;
  frase: string | null; origem: string | null; criado_em: string | null; criado_por: string | null;
};

type Form = { nome: string; telefone: string; motivo: string; frase: string };
const FORM_VAZIO: Form = { nome: "", telefone: "", motivo: MOTIVOS[0], frase: "" };

const soDigitos = (v: string) => v.replace(/\D/g, "");
const maiuscula = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);

function formatarTelefone(tel: string) {
  const d = soDigitos(tel);
  const local = (n: string) => `(${n.slice(0, 2)}) ${n.slice(2, n.length - 4)}-${n.slice(-4)}`;
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) return `+55 ${local(d.slice(2))}`;
  if (d.length === 10 || d.length === 11) return local(d);
  return d ? `+${d}` : tel;
}

function formatarData(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Sao_Paulo" });
}

export default function Proibidos() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [busca, setBusca] = useState("");
  const [motivo, setMotivo] = useState("todos");
  const [form, setForm] = useState<Form | null>(null);
  const [tirar, setTirar] = useState<Proibido | null>(null);

  const { data: lista = [], isLoading, error } = useQuery({
    queryKey: ["disparo-proibidos"],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).from("disparo_proibidos").select("*").order("criado_em", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Proibido[];
    },
  });

  const filtrados = useMemo(() => {
    const texto = busca.trim().toLowerCase();
    const numeros = soDigitos(busca);
    return lista.filter((p) => {
      if (motivo !== "todos" && p.motivo !== motivo) return false;
      if (!texto) return true;
      if ((p.nome ?? "").toLowerCase().includes(texto)) return true;
      return numeros.length > 0 && soDigitos(p.telefone).includes(numeros);
    });
  }, [lista, busca, motivo]);

  const adicionar = useMutation({
    mutationFn: async () => {
      if (!form) return;
      const telefone = soDigitos(form.telefone);
      if (telefone.length < 8) throw new Error("Escreva o telefone completo, com DDD.");
      const meta = (user?.user_metadata ?? {}) as Record<string, string | undefined>;
      const criado_por = meta.nome || meta.full_name || meta.name || user?.email || null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).from("disparo_proibidos").insert({
        chave: telefone.slice(-8),
        telefone,
        nome: form.nome.trim() || null,
        motivo: form.motivo,
        frase: form.frase.trim() || null,
        origem: "Cadastrado na tela",
        criado_por,
      });
      if (error) {
        if (error.code === "23505") throw new Error("Esse número já está na lista de proibidos.");
        throw new Error(error.message);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["disparo-proibidos"] });
      setForm(null);
      toast.success("Número adicionado. Ele não recebe mais disparo.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remover = useMutation({
    mutationFn: async (p: Proibido) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).from("disparo_proibidos").delete().eq("chave", p.chave);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["disparo-proibidos"] });
      setTirar(null);
      toast.success("Número tirado da lista. Ele volta a receber disparo.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <Ban className="h-6 w-6 text-primary" /> Números proibidos
          </h1>
          <p className="text-sm text-muted-foreground">Quem está aqui não recebe disparo nenhum no WhatsApp.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-lg border border-border bg-card px-3 py-1.5">
            <strong>{lista.length}</strong> {lista.length === 1 ? "número" : "números"}
          </span>
          <Button onClick={() => setForm(FORM_VAZIO)}>
            <Plus className="mr-1 h-4 w-4" /> Adicionar número
          </Button>
        </div>
      </div>

      <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        A lista vale para a fila da Black e para o disparo no privado da aba Campanhas. Quem pede pra sair entra aqui e fica de fora dos próximos envios.
      </p>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar por nome ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <Select value={motivo} onValueChange={setMotivo}>
          <SelectTrigger className="sm:w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos os motivos</SelectItem>
            {MOTIVOS.map((m) => <SelectItem key={m} value={m}>{maiuscula(m)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="flex h-40 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
      ) : error ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          Não deu pra carregar a lista agora. Atualize a página e tente de novo.
        </div>
      ) : filtrados.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {lista.length === 0 ? "Nenhum número proibido ainda." : "Nenhum número encontrado com esse filtro."}
        </div>
      ) : (
        <div className="space-y-2">
          {lista.length !== filtrados.length && (
            <p className="text-xs text-muted-foreground">Mostrando {filtrados.length} de {lista.length}.</p>
          )}
          {filtrados.map((p) => (
            <div key={p.chave} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold leading-tight">{p.nome || "Sem nome"}</h3>
                  {p.motivo && (
                    <Badge variant="outline" className={`text-[11px] ${COR_MOTIVO[p.motivo] ?? ""}`}>{maiuscula(p.motivo)}</Badge>
                  )}
                </div>
                <p className="text-sm tabular-nums text-muted-foreground">{formatarTelefone(p.telefone)}</p>
                {p.frase && <p className="break-words text-sm italic">"{p.frase}"</p>}
                <p className="text-xs text-muted-foreground">
                  {[p.origem, formatarData(p.criado_em), p.criado_por ? `por ${p.criado_por}` : ""].filter(Boolean).join(" · ")}
                </p>
              </div>
              <Button variant="outline" size="sm" className="shrink-0 self-start" onClick={() => setTirar(p)}>
                <Trash2 className="mr-1 h-4 w-4" /> Tirar da lista
              </Button>
            </div>
          ))}
        </div>
      )}

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Adicionar número</DialogTitle></DialogHeader>
          {form && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Nome</Label>
                <Input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Telefone com DDD *</Label>
                <Input type="tel" inputMode="tel" placeholder="55 11 91234 5678" value={form.telefone} onChange={(e) => setForm({ ...form, telefone: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Motivo</Label>
                <Select value={form.motivo} onValueChange={(v) => setForm({ ...form, motivo: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {MOTIVOS.map((m) => <SelectItem key={m} value={m}>{maiuscula(m)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Observação (o que a pessoa escreveu)</Label>
                <Textarea rows={3} value={form.frase} onChange={(e) => setForm({ ...form, frase: e.target.value })} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setForm(null)}>Cancelar</Button>
            <Button onClick={() => adicionar.mutate()} disabled={adicionar.isPending}>Adicionar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!tirar} onOpenChange={(o) => !o && setTirar(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Tirar da lista?</AlertDialogTitle>
            <AlertDialogDescription>
              {tirar?.nome || "Esse número"} ({tirar ? formatarTelefone(tirar.telefone) : ""}) volta a receber os disparos no WhatsApp.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={remover.isPending}
              onClick={(e) => { e.preventDefault(); if (tirar) remover.mutate(tirar); }}
            >
              Tirar da lista
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
