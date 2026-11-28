-- ISOLATED DATABASE ONLY. Minimal storage/wallet schema; production function bodies loaded by runner.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
CREATE FUNCTION public.is_admin(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public.memory_book_extension_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'immutable'; END $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,preferred_language text);
CREATE TABLE public.memory_book_projects(id uuid PRIMARY KEY,user_id uuid,status text,completed_at timestamptz,expires_at timestamptz,retention_expires_at timestamptz,updated_at timestamptz);
CREATE TABLE public.credit_wallets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid UNIQUE,balance integer DEFAULT 0,purchased_balance integer DEFAULT 0,reserved integer DEFAULT 0,lifetime_spent integer DEFAULT 0);
CREATE TYPE public.credit_txn_type AS ENUM('storage_extension');
CREATE TABLE public.credit_transactions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),wallet_id uuid,user_id uuid,txn_type public.credit_txn_type,amount integer,balance_after integer,description text,metadata jsonb,bucket text);
CREATE TABLE public.notification_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,notification_type text,channel text,payload jsonb,status text,scheduled_for timestamptz,sent_at timestamptz,created_at timestamptz DEFAULT now());
