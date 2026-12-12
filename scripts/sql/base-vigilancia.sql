-- Base mínima tipo Supabase para la vigilancia oficial (sobre
-- base-supabase-turnos.sql): esquema storage con buckets y objects.
create schema if not exists storage;
create table storage.buckets (id text primary key, name text not null, public boolean not null default false);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null, created_at timestamptz not null default now(), unique (bucket_id, name));
grant usage on schema storage to anon, authenticated, service_role;
