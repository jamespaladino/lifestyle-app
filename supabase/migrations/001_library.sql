create table public.books (
  id uuid primary key default gen_random_uuid(),
  -- The creating account owns manual records. Open Library identifiers
  -- provide stable work identity within each account.
  owner_id uuid not null references auth.users on delete cascade default auth.uid(),
  external_source text,
  external_id text,
  title text not null check (length(trim(title)) > 0),
  subtitle text,
  authors text[] not null default '{}',
  description text,
  cover_url text,
  publication_year integer,
  isbn text,
  page_count integer check (page_count > 0),
  genres text[] not null default '{}',
  subjects text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id),
  unique (owner_id, external_source, external_id)
);
create table public.user_books (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  book_id uuid not null,
  status text not null default 'want' check (status in ('want','reading','finished','dnf')),
  rating smallint check (rating between 1 and 5),
  notes text not null default '',
  started_at date,
  finished_at date,
  finished_year integer check (finished_year between 1 and 9999),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (user_id, book_id) references public.books(owner_id,id) on delete cascade,
  unique (user_id, book_id),
  check (finished_at is null or (finished_year is not null and finished_year = extract(year from finished_at))),
  check (status = 'finished' or (finished_at is null and finished_year is null))
);
create index user_books_status on public.user_books(user_id,status,finished_year);
create table public.user_preferences (
  user_id uuid primary key references auth.users on delete cascade default auth.uid(),
  theme text not null default 'system' check (theme in ('light','dark','system')),
  preferred_library_view text not null default 'grid' check (preferred_library_view in ('grid','list')),
  preferred_sort_order text not null default 'added' check (preferred_sort_order in ('added','finished','title','author','rating','publication'))
);
alter table public.books enable row level security;
alter table public.user_books enable row level security;
alter table public.user_preferences enable row level security;
create policy "Owned metadata" on public.books for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "Private library" on public.user_books for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Private preferences" on public.user_preferences for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.books, public.user_books, public.user_preferences to authenticated;
create function public.library_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end;
$$;
create trigger books_touch before update on public.books for each row execute function public.library_touch();
create trigger user_books_touch before update on public.user_books for each row execute function public.library_touch();

-- An add either creates both records or rolls back. Serialize additions per account.
create function public.add_library_book(metadata jsonb, reading jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare metadata_id uuid; entry_id uuid; owner uuid := auth.uid();
begin
  if owner is null then raise exception 'Sign in to add books'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner::text, 0));
  if exists (
    select 1 from public.books b where b.owner_id = owner and (
      (b.external_source = metadata->>'external_source' and b.external_id = metadata->>'external_id')
      or (b.isbn is not null and regexp_replace(b.isbn,'[^0-9Xx]','','g') = regexp_replace(metadata->>'isbn','[^0-9Xx]','','g'))
      or (lower(regexp_replace(b.title,'[^[:alnum:]]','','g')) = lower(regexp_replace(metadata->>'title','[^[:alnum:]]','','g'))
          and (cardinality(b.authors) = 0 or jsonb_array_length(metadata->'authors') = 0
            or lower(regexp_replace(b.authors[1],'[^[:alnum:]]','','g')) = lower(regexp_replace(metadata->'authors'->>0,'[^[:alnum:]]','','g'))))
    )
  ) then raise exception 'This book is already in your library'; end if;
  insert into public.books(external_source,external_id,title,subtitle,authors,description,cover_url,publication_year,isbn,page_count,genres,subjects)
  select x.external_source,x.external_id,x.title,x.subtitle,x.authors,x.description,x.cover_url,x.publication_year,x.isbn,x.page_count,x.genres,x.subjects
  from jsonb_populate_record(null::public.books, metadata) x returning id into metadata_id;
  insert into public.user_books(book_id,status,rating,notes,started_at,finished_at,finished_year)
  values (metadata_id,reading->>'status',(reading->>'rating')::smallint,coalesce(reading->>'notes',''),
    (reading->>'started_at')::date,(reading->>'finished_at')::date,(reading->>'finished_year')::integer)
  returning id into entry_id;
  return (
    select to_jsonb(r) || jsonb_build_object('book', to_jsonb(b))
    from public.user_books r join public.books b on b.id = r.book_id
    where r.id = entry_id
  );
end;
$$;
revoke execute on function public.add_library_book(jsonb,jsonb) from public;
grant execute on function public.add_library_book(jsonb,jsonb) to authenticated;
