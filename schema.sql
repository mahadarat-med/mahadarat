-- ============================================================
--  محاضرات كلية الطب — مخطط قاعدة البيانات على Supabase
--  شغّل الملف ده كله مرة واحدة من: Supabase → SQL Editor → New query
--  الملف بيقدر يتشغّل أكتر من مرة بدون ما يضيّع بيانات (idempotent).
-- ============================================================

-- ١) جدول الملفات الشخصية (كل مستخدم ليه صف هنا)
create table if not exists public.profiles (
    id          uuid primary key references auth.users on delete cascade,
    full_name   text not null default '',
    role        text not null default 'member' check (role in ('member', 'admin')),
    created_at  timestamptz not null default now()
);

-- ٢) هل المستخدم الحالي أدمن؟
--    الدالة دي بتتستخدم في كل سياسة، فالأدمن هو الوحيد اللي بيشوف الطلبات
--    والموافقة بتتم في الداتابيز نفسها، مش في الواجهة بس.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'admin'
    );
$$;

-- ٣) منع أي مستخدم من ترقية نفسه لأدمن
create or replace function public.protect_profile_role()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    -- الطلبات اللي جاية من SQL Editor أو من مفتاح الخدمة (بدون مستخدم) مسموح لها
    if auth.uid() is null then
        return new;
    end if;
    if new.role is distinct from old.role and not public.is_admin() then
        raise exception 'تغيير الصلاحية مسموح للأدمن بس';
    end if;
    return new;
end;
$$;

drop trigger if exists profiles_protect_role on public.profiles;
create trigger profiles_protect_role
    before update on public.profiles
    for each row execute function public.protect_profile_role();

-- ٤) إنشاء الملف الشخصي تلقائياً عند التسجيل
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.profiles (id, full_name)
    values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''))
    on conflict (id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
    for select to authenticated
    using (id = auth.uid() or public.is_admin());

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
    for update to authenticated
    using (id = auth.uid())
    with check (id = auth.uid());

-- ٥) جدول المحاضرات
create table if not exists public.lectures (
    id               uuid primary key default gen_random_uuid(),
    year             text not null,
    subject          text not null,
    title            text not null,
    doctor           text not null,
    lecture_date     date not null default current_date,
    kind             text not null check (kind in ('pdf', 'slides', 'audio', 'video')),
    storage_path     text not null,
    size_bytes       bigint not null default 0,
    duration_seconds integer,
    status           text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
    submitted_by     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
    review_note      text,
    reviewed_by      uuid references public.profiles (id),
    reviewed_at      timestamptz,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);

create index if not exists lectures_status_date_idx on public.lectures (status, lecture_date desc);
create index if not exists lectures_year_subject_idx on public.lectures (year, subject);
create index if not exists lectures_submitted_by_idx on public.lectures (submitted_by);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists lectures_touch_updated_at on public.lectures;
create trigger lectures_touch_updated_at
    before update on public.lectures
    for each row execute function public.touch_updated_at();

alter table public.lectures enable row level security;

-- المنشور للكل، والطلب بيشوفه صاحبه والأدمن بس
drop policy if exists lectures_select on public.lectures;
create policy lectures_select on public.lectures
    for select to authenticated
    using (status = 'approved' or submitted_by = auth.uid() or public.is_admin());

-- المنشور متاح للزوار كمان (بدون تسجيل دخول) — الطلبات والمرفوض لأ
drop policy if exists lectures_select_anon on public.lectures;
create policy lectures_select_anon on public.lectures
    for select to anon
    using (status = 'approved');

-- أي عضو يقدر يضيف طلب بحالته pending وبنفسه، وميقدرش يضيف حاجة منشورة
drop policy if exists lectures_insert_own on public.lectures;
create policy lectures_insert_own on public.lectures
    for insert to authenticated
    with check (
        submitted_by = auth.uid()
        and (status = 'pending' or public.is_admin())
    );

-- الموافقة والرفض والتعديل للأدمن بس (العضو ميقدرش يعدّل حتى طلبه)
drop policy if exists lectures_update_admin on public.lectures;
create policy lectures_update_admin on public.lectures
    for update to authenticated
    using (public.is_admin())
    with check (public.is_admin());

drop policy if exists lectures_delete_admin on public.lectures;
create policy lectures_delete_admin on public.lectures
    for delete to authenticated
    using (public.is_admin());

-- ٦) مخزن الملفات: باكت خاص (مش عام)
insert into storage.buckets (id, name, public)
values ('lectures', 'lectures', false)
on conflict (id) do nothing;

-- العضو يرفع جوّا مجلده هو بس: <user-id>/<file>
drop policy if exists lectures_storage_insert on storage.objects;
create policy lectures_storage_insert on storage.objects
    for insert to authenticated
    with check (
        bucket_id = 'lectures'
        and (storage.foldername(name))[1] = auth.uid()::text
    );

-- الزوار يقرأوا ملفات المحاضرات المنشورة بس
drop policy if exists lectures_storage_read_anon on storage.objects;
create policy lectures_storage_read_anon on storage.objects
    for select to anon
    using (
        bucket_id = 'lectures'
        and exists (
            select 1 from public.lectures l
            where l.storage_path = storage.objects.name
              and l.status = 'approved'
        )
    );

-- القراءة: صاحب الملف، أو الأدمن، أو أي حد لو المحاضرة منشورة
drop policy if exists lectures_storage_read on storage.objects;
create policy lectures_storage_read on storage.objects
    for select to authenticated
    using (
        bucket_id = 'lectures'
        and (
            public.is_admin()
            or (storage.foldername(name))[1] = auth.uid()::text
            or exists (
                select 1 from public.lectures l
                where l.storage_path = storage.objects.name
                  and l.status = 'approved'
            )
        )
    );

-- ============================================================
--  بعد تشغيل الملف: اعمل مستخدمك من Authentication → Users،
--  وبعدين شغّل السطر ده عشان تبقى الأدمن الوحيد:
--
--  update public.profiles set role = 'admin'
--  where id = (select id from auth.users where email = 'بريدك@مثال.com');
-- ============================================================
