-- ============================================================
--  Medoria AI — النص هو المحاضرة
--  النص المستخرج بيتخزن في الداتابيز، وصور الصفحات اللي فيها رسومات
--  بتتخزن مضغوطة في التخزين، والملف الأصلي اختياري.
--  الملف ده idempotent — يتشغّل أكتر من مرة بدون مشاكل.
-- ============================================================

-- ١) حقول جديدة على المحاضرات
alter table public.lectures alter column storage_path set default '';
alter table public.lectures add column if not exists text_status   text not null default 'none';
alter table public.lectures add column if not exists text_pages    integer not null default 0;
alter table public.lectures add column if not exists text_chars    integer not null default 0;
alter table public.lectures add column if not exists text_bytes    integer not null default 0;
alter table public.lectures add column if not exists visual_pages  integer not null default 0;
alter table public.lectures add column if not exists visual_bytes  integer not null default 0;
alter table public.lectures add column if not exists keep_original boolean not null default true;
alter table public.lectures add column if not exists original_bytes bigint not null default 0;

-- ٢) صفحات المحاضرة: نص كل صفحة + صورة الصفحة لو فيها رسومات
create table if not exists public.lecture_pages (
    lecture_id  uuid    not null references public.lectures (id) on delete cascade,
    page_no     integer not null,
    text        text    not null default '',
    text_norm   text    not null default '',
    source      text    not null default 'text',
    ocr_conf    real,
    visual_path text,
    primary key (lecture_id, page_no)
);

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'lecture_pages_source_check') then
        alter table public.lecture_pages
            add constraint lecture_pages_source_check check (source in ('text', 'ocr'));
    end if;
end $$;

create extension if not exists pg_trgm;
create index if not exists lecture_pages_norm_trgm on public.lecture_pages using gin (text_norm gin_trgm_ops);

-- ٣) تنضيف النص للبحث: بدون تشكيل، ألف موحّدة، ى→ي، ة→ه
create or replace function public.norm_search(t text)
returns text
language sql
immutable
as $$
    select btrim(regexp_replace(
        lower(translate(coalesce(t, ''),
            'أإآٱىةؤئـًٌٍَُِّْ',
            'ااااييهوو')),
        '\s+', ' ', 'g'));
$$;

-- ٤) سياسات الصفحات: تشوفها زي ما بتشوف المحاضرة، وتكتبها لو انت اللي رفعتها أو الأدمن
alter table public.lecture_pages enable row level security;

drop policy if exists pages_select on public.lecture_pages;
create policy pages_select on public.lecture_pages
    for select to anon, authenticated
    using (exists (
        select 1 from public.lectures l
        where l.id = lecture_pages.lecture_id
          and (l.status = 'approved' or l.submitted_by = auth.uid() or public.is_admin())
    ));

drop policy if exists pages_insert on public.lecture_pages;
create policy pages_insert on public.lecture_pages
    for insert to authenticated
    with check (exists (
        select 1 from public.lectures l
        where l.id = lecture_pages.lecture_id
          and (l.submitted_by = auth.uid() or public.is_admin())
    ));

drop policy if exists pages_update on public.lecture_pages;
create policy pages_update on public.lecture_pages
    for update to authenticated
    using (exists (
        select 1 from public.lectures l
        where l.id = lecture_pages.lecture_id
          and (l.submitted_by = auth.uid() or public.is_admin())
    ));

drop policy if exists pages_delete on public.lecture_pages;
create policy pages_delete on public.lecture_pages
    for delete to authenticated
    using (exists (
        select 1 from public.lectures l
        where l.id = lecture_pages.lecture_id
          and (l.submitted_by = auth.uid() or public.is_admin())
    ));

-- ٥) قراءة صور الصفحات من التخزين: زي المحاضرة نفسها
drop policy if exists lectures_storage_read_visuals on storage.objects;
create policy lectures_storage_read_visuals on storage.objects
    for select to anon, authenticated
    using (
        bucket_id = 'lectures'
        and name like '%/visuals/%'
        and exists (
            select 1 from public.lectures l
            where l.status = 'approved'
              and split_part(storage.objects.name, '/', 1) = l.submitted_by::text
              and split_part(storage.objects.name, '/', 3) = l.id::text
        )
    );

drop policy if exists lectures_storage_read_visuals_own on storage.objects;
create policy lectures_storage_read_visuals_own on storage.objects
    for select to authenticated
    using (
        bucket_id = 'lectures'
        and name like '%/visuals/%'
        and split_part(storage.objects.name, '/', 1) = auth.uid()::text
    );

-- ٦) البحث في نصوص المحاضرات (بيرجع الصفحة والجملة اللي فيها الكلمة)
create or replace function public.search_pages(q text, lim integer default 40)
returns table (lecture_id uuid, page_no integer, snippet text, score integer)
language sql
stable
security definer
set search_path = public
as $$
    with n as (select public.norm_search(q) as q),
    hit as (
        select p.lecture_id, p.page_no, p.text_norm,
               position(n.q in p.text_norm) as pos
        from public.lecture_pages p, n
        where length(n.q) >= 3
          and p.text_norm like '%' || n.q || '%'
          and exists (
              select 1 from public.lectures l
              where l.id = p.lecture_id
                and (l.status = 'approved' or l.submitted_by = auth.uid() or public.is_admin())
          )
        limit 400
    )
    select h.lecture_id, h.page_no,
           btrim(substr(h.text_norm,
                        greatest(1, h.pos - 60),
                        length((select q from n)) + 140)) as snippet,
           (length(h.text_norm) - length(replace(h.text_norm, (select q from n), ''))) / greatest(1, length((select q from n))) as score
    from hit h
    order by score desc, h.page_no asc
    limit lim;
$$;

grant execute on function public.search_pages(text, integer) to anon, authenticated;

-- ٧) نوع جديد: صورة (تصوير موبايل لصفحة)
alter table public.lectures drop constraint if exists lectures_kind_check;
alter table public.lectures add constraint lectures_kind_check
    check (kind in ('pdf', 'slides', 'audio', 'video', 'image'));
