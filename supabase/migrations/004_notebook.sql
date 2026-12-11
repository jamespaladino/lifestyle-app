-- Notebook: photos, passages, highlights, notes, AI conversations, reading angles and AI usage.
-- Every row belongs to one reader and to one of that reader's books, and is deleted with the book.
-- Photos live in the private `notebook-assets` storage bucket under <user id>/<asset id>.<ext>.

create table public.notebook_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  user_book_id uuid not null,
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  size_bytes integer not null check (size_bytes > 0),
  created_at timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, user_book_id) references public.user_books(user_id, id) on delete cascade
);

create table public.notebook_passages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  user_book_id uuid not null,
  asset_id uuid,
  original_ocr_text text check (length(original_ocr_text) <= 40000),
  corrected_text text not null check (length(trim(corrected_text)) between 1 and 20000),
  page_number integer check (page_number between 1 and 100000),
  chapter text check (length(chapter) <= 200),
  capture_method text not null check (capture_method in ('camera', 'upload', 'drop', 'paste-image', 'paste-text', 'manual', 'imported')),
  recognition jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (user_id, user_book_id) references public.user_books(user_id, id) on delete cascade,
  foreign key (user_id, asset_id) references public.notebook_assets(user_id, id) on delete set null (asset_id)
);
create index notebook_passages_book on public.notebook_passages(user_id, user_book_id);

create table public.notebook_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  user_book_id uuid not null,
  title text not null check (length(trim(title)) between 1 and 200),
  passage_ids uuid[] not null default '{}',
  context_entry_ids uuid[] not null default '{}',
  reading_angle_enabled boolean not null default true,
  library_context_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, user_book_id) references public.user_books(user_id, id) on delete cascade
);
create index notebook_conversations_book on public.notebook_conversations(user_id, user_book_id);

create table public.notebook_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  user_book_id uuid not null,
  type text not null check (type in ('conversation', 'highlight', 'note')),
  title text not null check (length(trim(title)) between 1 and 200),
  content text not null default '' check (length(content) <= 20000),
  passage_ids uuid[] not null default '{}',
  conversation_id uuid,
  page_number integer check (page_number between 1 and 100000),
  chapter text check (length(chapter) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (user_id, user_book_id) references public.user_books(user_id, id) on delete cascade,
  foreign key (user_id, conversation_id) references public.notebook_conversations(user_id, id) on delete cascade,
  check ((type = 'conversation') = (conversation_id is not null)),
  check (type <> 'highlight' or cardinality(passage_ids) > 0),
  check (type <> 'note' or length(trim(content)) > 0)
);
create index notebook_entries_book on public.notebook_entries(user_id, user_book_id, created_at desc);
create index notebook_entries_conversation on public.notebook_entries(conversation_id);

create table public.notebook_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  conversation_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (length(content) <= 100000),
  attached_passage_ids uuid[] not null default '{}',
  provider text,
  model text,
  model_tier text check (model_tier in ('standard', 'deep')),
  replaces uuid,
  error text,
  stopped boolean not null default false,
  usage jsonb,
  created_at timestamptz not null default now(),
  foreign key (user_id, conversation_id) references public.notebook_conversations(user_id, id) on delete cascade
);
create index notebook_messages_conversation on public.notebook_messages(conversation_id, created_at);

create table public.reading_angles (
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  user_book_id uuid not null,
  text text not null default '' check (length(text) <= 600),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (user_id, user_book_id),
  foreign key (user_id, user_book_id) references public.user_books(user_id, id) on delete cascade
);

-- Usage outlives books and conversations so spending history stays complete.
create table public.ai_usage (
  id uuid primary key,
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  created_at timestamptz not null default now(),
  provider text not null,
  model text not null,
  tier text not null check (tier in ('standard', 'deep')),
  feature text not null,
  user_book_id uuid,
  conversation_id uuid,
  input_tokens integer,
  output_tokens integer,
  cache_read_tokens integer,
  cache_write_tokens integer,
  reasoning_tokens integer,
  cost_usd numeric(12, 6),
  duration_ms integer
);
create index ai_usage_user_time on public.ai_usage(user_id, created_at desc);

do $$
declare name text;
begin
  foreach name in array array['notebook_assets', 'notebook_passages', 'notebook_conversations', 'notebook_entries',
    'notebook_messages', 'reading_angles', 'ai_usage'] loop
    execute format('alter table public.%I enable row level security', name);
    execute format('create policy "Private notebook" on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', name);
    execute format('grant select, insert, update, delete on public.%I to authenticated', name);
  end loop;
end $$;

create trigger notebook_passages_touch before update on public.notebook_passages for each row execute function public.library_touch();
create trigger notebook_conversations_touch before update on public.notebook_conversations for each row execute function public.library_touch();
create trigger notebook_entries_touch before update on public.notebook_entries for each row execute function public.library_touch();

-- Deletes an entry with its conversation and messages, then any passages and photos nothing else uses.
-- Returns the storage paths of deleted photos so the client can remove the files.
create function public.delete_notebook_entry(target uuid) returns text[]
language plpgsql security invoker set search_path = '' as $$
declare
  owner uuid := auth.uid();
  entry public.notebook_entries;
  candidates uuid[];
  orphans uuid[];
  assets uuid[];
  paths text[];
begin
  select * into entry from public.notebook_entries where id = target and user_id = owner;
  if not found then return '{}'; end if;
  candidates := entry.passage_ids;
  if entry.conversation_id is not null then
    select candidates || c.passage_ids into candidates from public.notebook_conversations c
      where c.id = entry.conversation_id and c.user_id = owner;
    delete from public.notebook_conversations where id = entry.conversation_id and user_id = owner;
  end if;
  delete from public.notebook_entries where id = target and user_id = owner;

  select coalesce(array_agg(p.id), '{}') into orphans from public.notebook_passages p
    where p.user_id = owner and p.id = any(candidates)
      and not exists (select 1 from public.notebook_entries e where e.user_id = owner and p.id = any(e.passage_ids))
      and not exists (select 1 from public.notebook_conversations c where c.user_id = owner and p.id = any(c.passage_ids));
  select coalesce(array_agg(distinct p.asset_id) filter (where p.asset_id is not null), '{}') into assets
    from public.notebook_passages p where p.id = any(orphans);
  delete from public.notebook_passages where id = any(orphans) and user_id = owner;

  with gone as (
    delete from public.notebook_assets a where a.user_id = owner and a.id = any(assets)
      and not exists (select 1 from public.notebook_passages p where p.user_id = owner and p.asset_id = a.id)
    returning storage_path
  ) select coalesce(array_agg(storage_path), '{}') into paths from gone;
  return paths;
end;
$$;
revoke execute on function public.delete_notebook_entry(uuid) from public;
grant execute on function public.delete_notebook_entry(uuid) to authenticated;

-- Private photo storage: each reader can only reach files under their own user id folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('notebook-assets', 'notebook-assets', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy "Own notebook photos" on storage.objects for all to authenticated
  using (bucket_id = 'notebook-assets' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'notebook-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Copy existing highlights and page notes into the Notebook, keeping their ids.
-- The highlights table is left in place, unchanged, as a fallback; it can be dropped once the Notebook is verified.
insert into public.notebook_passages (id, user_id, user_book_id, corrected_text, page_number, capture_method, created_at, updated_at)
select h.id, h.user_id, h.user_book_id, trim(h.text), h.page, 'imported', h.created_at, h.created_at
from public.highlights h where h.kind = 'highlight'
on conflict (id) do nothing;

insert into public.notebook_entries (id, user_id, user_book_id, type, title, content, passage_ids, page_number, created_at, updated_at)
select h.id, h.user_id, h.user_book_id, h.kind,
  case when length(t.flat) <= 80 then t.flat else left(t.flat, 79) || '…' end,
  case when h.kind = 'highlight' then coalesce(trim(h.note), '') else trim(h.text) end,
  case when h.kind = 'highlight' then array[h.id] else '{}'::uuid[] end,
  case when h.kind = 'note' then h.page end,
  h.created_at, h.created_at
from public.highlights h
cross join lateral (select regexp_replace(trim(h.text), '\s+', ' ', 'g') as flat) t
on conflict (id) do nothing;
