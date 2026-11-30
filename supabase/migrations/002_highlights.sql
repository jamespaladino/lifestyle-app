-- Highlights: passages a reader saves from a book in their library.
-- Each highlight belongs to one of the reader's user_books rows and is deleted with it.
alter table public.user_books add constraint user_books_user_id_id_key unique (user_id, id);

create table public.highlights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  user_book_id uuid not null,
  text text not null check (length(trim(text)) between 1 and 10000),
  page integer check (page between 1 and 100000),
  created_at timestamptz not null default now(),
  -- The composite key keeps a highlight on one of the same reader's books.
  foreign key (user_id, user_book_id) references public.user_books(user_id, id) on delete cascade
);
create index highlights_user_book on public.highlights(user_id, user_book_id, created_at);

alter table public.highlights enable row level security;
create policy "Private highlights" on public.highlights for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, delete on public.highlights to authenticated;
