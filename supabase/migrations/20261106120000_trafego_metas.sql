-- Metas da aba Tráfego pago: o que a Meta não sabe e só ela decide.
-- Uma linha só (id = 1). Meta de ROAS e limite de investimento por mês.
create table if not exists public.trafego_metas (
  id int primary key default 1 check (id = 1),
  meta_roas numeric not null default 3,
  limite_mensal numeric not null default 3000,
  atualizado_em timestamptz not null default now(),
  atualizado_por text
);
insert into public.trafego_metas (id) values (1) on conflict do nothing;
alter table public.trafego_metas enable row level security;
create policy "escritorio le metas de trafego" on public.trafego_metas
  for select to authenticated using (public.tem_acesso_escritorio(auth.uid()));
create policy "escritorio altera metas de trafego" on public.trafego_metas
  for update to authenticated using (public.tem_acesso_escritorio(auth.uid()))
  with check (public.tem_acesso_escritorio(auth.uid()));
