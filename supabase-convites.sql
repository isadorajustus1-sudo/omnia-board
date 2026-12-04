-- ===================================================================
-- Omnia Board: convite por e-mail (inclusive gente de fora da Omnia)
-- + Omnia Posts: só a equipe entra, e só a admin altera clientes.
--
-- Rode 1x no SQL Editor do Supabase (projeto soekfeaohvoznbadmkca).
-- Pode rodar de novo sem quebrar.
--
-- Por que as duas coisas no mesmo arquivo: o Board e o Omnia Posts dividem o
-- mesmo login e o mesmo banco. Quando alguém de fora entra no Board, ele
-- passa a ter uma sessão válida nesse banco, e várias tabelas do Omnia Posts
-- liberam leitura e escrita pra qualquer sessão (clientes, contas das redes,
-- fila de publicação). Por isso, antes de abrir o Board pra fora, as tabelas
-- do Omnia Posts passam a exigir e-mail @omniamarketing.com.br.
-- ===================================================================

-- ---------- 1. Quem é da equipe ----------
-- Lê o e-mail do próprio token da sessão. Não é security definer: não
-- precisa ler tabela nenhuma.
create or replace function public.is_equipe()
returns boolean language sql stable set search_path = public as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) like '%@omniamarketing.com.br';
$$;

create or replace function public.meu_email()
returns text language sql stable set search_path = public as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

-- ---------- 2. Convites por e-mail ----------
-- O convite é por e-mail, e não por conta, porque a pessoa de fora ainda não
-- tem conta quando é convidada.
create table if not exists public.board_invites (
  board_id   uuid not null references public.boards(id) on delete cascade,
  email      text not null check (email = lower(btrim(email)) and email like '%_@_%._%'),
  invited_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (board_id, email)
);
create index if not exists board_invites_email_idx on public.board_invites (email);
alter table public.board_invites enable row level security;

-- Acesso ao quadro: admin; quem criou; a equipe, se o quadro não for
-- restrito; membro antigo (board_members); e quem tem convite pelo e-mail.
create or replace function public.can_access_board(b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin()
      or exists (
        select 1 from public.boards
        where id = b
          and (created_by = auth.uid()
               or (public.is_equipe() and coalesce(restricted, false) = false))
      )
      or exists (select 1 from public.board_members where board_id = b and user_id = auth.uid())
      or exists (select 1 from public.board_invites where board_id = b and email = public.meu_email());
$$;

-- Convites: a equipe que tem acesso ao quadro vê, convida e remove. O
-- convidado vê só o próprio convite.
drop policy if exists p_bi_sel on public.board_invites;
create policy p_bi_sel on public.board_invites for select using (
  public.is_admin()
  or email = public.meu_email()
  or (public.is_equipe() and public.can_access_board(board_id))
);
drop policy if exists p_bi_ins on public.board_invites;
create policy p_bi_ins on public.board_invites for insert with check (
  public.is_equipe() and public.can_access_board(board_id)
);
drop policy if exists p_bi_del on public.board_invites;
create policy p_bi_del on public.board_invites for delete using (
  public.is_equipe() and public.can_access_board(board_id)
);

-- ---------- 3. Board: o que a pessoa de fora pode e não pode ----------
-- Criar quadro e pasta: só a equipe.
drop policy if exists p_boards_ins on public.boards;
create policy p_boards_ins on public.boards for insert with check (public.is_equipe());

drop policy if exists p_folders_ins on public.folders;
create policy p_folders_ins on public.folders for insert with check (public.is_equipe());

-- Pastas têm o nome dos clientes: quem é de fora não vê.
drop policy if exists p_folders_sel on public.folders;
create policy p_folders_sel on public.folders for select using (public.is_equipe() or public.is_admin());

-- Lista da equipe (nomes e e-mails): quem é de fora vê só o próprio perfil.
drop policy if exists p_profiles_sel on public.profiles;
create policy p_profiles_sel on public.profiles for select using (public.is_equipe() or id = auth.uid());

-- O convidado edita o conteúdo do quadro, mas não renomeia, não muda de
-- pasta, não destranca e não troca o dono.
create or replace function public.board_convidado_so_edita_conteudo()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_equipe() and not public.is_admin() then
    if new.name is distinct from old.name
       or new.folder_id is distinct from old.folder_id
       or new.restricted is distinct from old.restricted
       or new.created_by is distinct from old.created_by then
      raise exception 'Convidado só pode editar o conteúdo do quadro';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists board_convidado_so_edita_conteudo on public.boards;
create trigger board_convidado_so_edita_conteudo
  before update on public.boards
  for each row execute function public.board_convidado_so_edita_conteudo();

-- ---------- 4. Cadastro: aceita de fora só quem tem convite ----------
-- Antes só passava @omniamarketing.com.br. Agora passa também quem foi
-- convidado pra algum quadro.
create or replace function public.so_email_da_omnia()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if lower(coalesce(new.email, '')) not like '%@omniamarketing.com.br'
     and not exists (select 1 from public.board_invites i where i.email = lower(new.email)) then
    raise exception 'Cadastro permitido só com e-mail @omniamarketing.com.br ou com convite para um quadro';
  end if;
  return new;
end;
$$;

-- Conta nova: todo mundo ganha perfil do Board, mas só a equipe entra no
-- Omnia Posts. Sem isso, o convidado ganharia user_profiles e, pelo gatilho
-- atribuir_todos_os_clientes_a_pessoa, acesso a todos os clientes.
create or replace function public.handle_new_user_all_apps()
returns trigger language plpgsql security definer
set row_security to 'off' set search_path to 'public' as $$
begin
  -- App Omnia Board
  insert into public.profiles (id, email, name, is_admin)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    lower(new.email) = 'isadora@omniamarketing.com.br'
  )
  on conflict (id) do nothing;

  -- App Omnia Posts: só e-mail da Omnia. Entra como member; a edge function
  -- invite-user promove pra admin quando o convite partiu do Omnia Posts.
  if lower(coalesce(new.email, '')) like '%@omniamarketing.com.br' then
    insert into public.user_profiles (user_id, name, role)
    values (
      new.id,
      coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
      'member'
    )
    on conflict (user_id) do nothing;
  end if;

  return new;
end;
$$;

-- ---------- 5. Omnia Posts: só a equipe ----------
-- Política RESTRITIVA: soma com as que já existem (todas precisam passar).
-- Não muda nada pra equipe; barra qualquer sessão que não seja da Omnia.
-- Não afeta o role anon (páginas públicas) nem o service role (edge functions).
do $$
declare t text;
begin
  foreach t in array array[
    'user_profiles', 'client_assignments', 'diagnosticos_metodo', 'agency_credentials',
    'lp_contatos', 'social_accounts', 'scheduled_publish_queue', 'clients', 'posts',
    'post_history', 'diagnostics', 'diagnostic_answers', 'diagnostic_materials',
    'relatorios_carteira'
  ] loop
    execute format('drop policy if exists so_equipe on public.%I', t);
    execute format(
      'create policy so_equipe on public.%I as restrictive for all to authenticated
         using (public.is_equipe()) with check (public.is_equipe())', t);
  end loop;
end $$;

-- Arquivos: a equipe sobe em qualquer pasta do post-media; convidado só na
-- pasta das imagens do Board (colar print no quadro).
drop policy if exists so_equipe_ou_board on storage.objects;
create policy so_equipe_ou_board on storage.objects as restrictive for insert to authenticated
  with check (public.is_equipe() or (bucket_id = 'post-media' and name like 'board/%'));

-- ---------- 6. Omnia Posts: só a admin altera clientes ----------
-- Criar, editar e apagar cliente, conta de rede conectada e quem cuida de
-- cada cliente: só quem tem is_admin em profiles (hoje, só a Isadora). A
-- equipe continua lendo tudo isso e mexendo nos posts normalmente.
do $$
declare t text;
begin
  foreach t in array array['clients', 'social_accounts', 'client_assignments'] loop
    execute format('drop policy if exists so_admin_insere on public.%I', t);
    execute format('drop policy if exists so_admin_altera on public.%I', t);
    execute format('drop policy if exists so_admin_apaga on public.%I', t);
    execute format('create policy so_admin_insere on public.%I as restrictive for insert to authenticated with check (public.is_admin())', t);
    execute format('create policy so_admin_altera on public.%I as restrictive for update to authenticated using (public.is_admin()) with check (public.is_admin())', t);
    execute format('create policy so_admin_apaga on public.%I as restrictive for delete to authenticated using (public.is_admin())', t);
  end loop;
end $$;

-- ---------- Conferência (deve voltar: true, true, 0) ----------
-- select public.is_equipe() is not null as ok_funcao,
--        exists (select 1 from pg_policies where policyname = 'so_equipe' and tablename = 'clients') as ok_politica,
--        (select count(*) from public.board_invites) as convites;
