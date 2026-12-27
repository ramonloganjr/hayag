CREATE TYPE "public"."access_status" AS ENUM('open', 'blocked', 'unreachable', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."case_event_kind" AS ENUM('allegation', 'referral', 'filing', 'warrant', 'travel_order', 'arrest', 'bail', 'hearing', 'order', 'asset_order', 'archive', 'judgment', 'acquittal', 'dismissal', 'appeal', 'clemency', 'statement');--> statement-breakpoint
CREATE TYPE "public"."case_stage" AS ENUM('allegation', 'investigation', 'charged', 'on_trial', 'archived', 'decided_appealable', 'convicted_final', 'acquitted', 'dismissed', 'forfeiture_final', 'resolved_other');--> statement-breakpoint
CREATE TYPE "public"."case_type" AS ENUM('plunder', 'graft', 'malversation', 'forfeiture', 'impeachment', 'quo_warranto', 'election', 'administrative', 'international');--> statement-breakpoint
CREATE TYPE "public"."citation_support" AS ENUM('supports', 'contradicts', 'context');--> statement-breakpoint
CREATE TYPE "public"."citizenship_finding" AS ENUM('ph_citizen_upheld', 'natural_born_upheld', 'dual_by_birth', 'foreign_naturalized', 'renunciation_effective', 'renunciation_lacking', 'not_ph_citizen', 'unresolved_claim');--> statement-breakpoint
CREATE TYPE "public"."dataset_version_state" AS ENUM('received', 'profiled', 'loaded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."dataset_target" AS ENUM('generic', 'contracts');--> statement-breakpoint
CREATE TYPE "public"."document_kind" AS ENUM('decision', 'statute', 'constitution', 'issuance', 'disclosure', 'audit', 'legislative', 'international', 'dataset', 'roster', 'news', 'research');--> statement-breakpoint
CREATE TYPE "public"."evidence_class" AS ENUM('court_ruling', 'official_record', 'official_statement', 'news_report', 'open_dataset', 'conflicting');--> statement-breakpoint
CREATE TYPE "public"."job_state" AS ENUM('queued', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."jurisdiction_level" AS ENUM('country', 'region', 'province', 'city', 'municipality', 'barangay', 'party_list');--> statement-breakpoint
CREATE TYPE "public"."organization_kind" AS ENUM('company', 'agency', 'court', 'party', 'nonprofit', 'international');--> statement-breakpoint
CREATE TYPE "public"."record_state" AS ENUM('draft', 'pending_review', 'published', 'disputed', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."record_type" AS ENUM('person', 'term', 'citizenship', 'disclosure', 'case', 'case_event', 'relationship', 'organization', 'document', 'dataset', 'contract');--> statement-breakpoint
CREATE TYPE "public"."relationship_basis" AS ENUM('documented', 'alleged', 'analytical');--> statement-breakpoint
CREATE TYPE "public"."relationship_kind" AS ENUM('party_to', 'company_named', 'co_owner_alleged', 'owner', 'director', 'business_interest', 'awarded', 'office_held', 'succeeded', 'relative_declared', 'beneficiary');--> statement-breakpoint
CREATE TYPE "public"."review_decision" AS ENUM('pass', 'return', 'reject');--> statement-breakpoint
CREATE TYPE "public"."review_state" AS ENUM('open', 'approved', 'returned', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."review_step" AS ENUM('source_check', 'legal_review', 'editorial_approval');--> statement-breakpoint
CREATE TYPE "public"."document_rights" AS ENUM('public_domain', 'open_license', 'link_only', 'restricted');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('super_admin', 'research_admin', 'research_analyst', 'legal_reviewer', 'data_verifier', 'editor', 'contributor');--> statement-breakpoint
CREATE TYPE "public"."source_kind" AS ENUM('court', 'legislature', 'agency', 'law_library', 'international', 'news', 'open_data');--> statement-breakpoint
CREATE TYPE "public"."submission_kind" AS ENUM('correction', 'dispute', 'new_document');--> statement-breakpoint
CREATE TYPE "public"."submission_state" AS ENUM('received', 'in_review', 'accepted', 'declined');--> statement-breakpoint
CREATE TYPE "public"."verification_status" AS ENUM('unverified_import', 'awaiting_review', 'human_verified', 'disputed', 'superseded');--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" uuid,
	"actor_label" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"prev_hash" text,
	"hash" text
);
--> statement-breakpoint
CREATE TABLE "case_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"occurred_on" date NOT NULL,
	"precision" text DEFAULT 'day' NOT NULL,
	"kind" "case_event_kind" NOT NULL,
	"stage_after" "case_stage",
	"title" text NOT NULL,
	"detail" text,
	"evidence" "evidence_class" NOT NULL,
	"state" "record_state" DEFAULT 'pending_review' NOT NULL,
	"verification" "verification_status" DEFAULT 'awaiting_review' NOT NULL,
	"last_verified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "case_parties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"person_id" uuid,
	"organization_id" uuid,
	"role" text NOT NULL,
	"stage" "case_stage" NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"docket_no" text,
	"forum" text NOT NULL,
	"type" "case_type" NOT NULL,
	"stage" "case_stage" NOT NULL,
	"stage_as_of" date NOT NULL,
	"summary" text NOT NULL,
	"limits" text NOT NULL,
	"amount" numeric(20, 2),
	"amount_note" text,
	"evidence" "evidence_class" NOT NULL,
	"is_international" boolean DEFAULT false NOT NULL,
	"state" "record_state" DEFAULT 'pending_review' NOT NULL,
	"verification" "verification_status" DEFAULT 'awaiting_review' NOT NULL,
	"last_verified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', hayag_unaccent(coalesce(title,'') || ' ' || coalesce(docket_no,''))), 'A') || setweight(to_tsvector('english', hayag_unaccent(coalesce(summary,''))), 'B')) STORED,
	CONSTRAINT "cases_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "citations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"record_type" "record_type" NOT NULL,
	"record_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"support" "citation_support" DEFAULT 'supports' NOT NULL,
	"locator" text,
	"quote" text,
	"quote_found" boolean,
	"quote_checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "citizenship_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"finding" "citizenship_finding" NOT NULL,
	"country" text,
	"statement" text NOT NULL,
	"office_sought" text,
	"decided_on" date,
	"legal_effect" text NOT NULL,
	"limits" text NOT NULL,
	"evidence" "evidence_class" NOT NULL,
	"state" "record_state" DEFAULT 'pending_review' NOT NULL,
	"verification" "verification_status" DEFAULT 'awaiting_review' NOT NULL,
	"last_verified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "collection_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"collection_id" uuid NOT NULL,
	"record_type" "record_type" NOT NULL,
	"record_id" uuid NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"seen_version" integer DEFAULT 0 NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "collections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"question" text,
	"notes" text DEFAULT '' NOT NULL,
	"visibility" text DEFAULT 'private' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contract_contractors" (
	"contract_id" bigint NOT NULL,
	"contractor_key" text NOT NULL,
	"share" smallint NOT NULL,
	CONSTRAINT "contract_contractors_contract_id_contractor_key_pk" PRIMARY KEY("contract_id","contractor_key")
);
--> statement-breakpoint
CREATE TABLE "contract_stats" (
	"version_id" uuid NOT NULL,
	"region_code" text NOT NULL,
	"year" smallint NOT NULL,
	"work_type" text NOT NULL,
	"status" text NOT NULL,
	"contracts" integer NOT NULL,
	"with_budget" integer NOT NULL,
	"budget" numeric(20, 2) NOT NULL,
	CONSTRAINT "contract_stats_version_id_region_code_year_work_type_status_pk" PRIMARY KEY("version_id","region_code","year","work_type","status")
);
--> statement-breakpoint
CREATE TABLE "contractors" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"former_name" text,
	"license_no" text,
	"license_flag" text,
	"name_variants" text[] DEFAULT '{}'::text[] NOT NULL,
	"contract_count" integer DEFAULT 0 NOT NULL,
	"solo_value" numeric(20, 2) DEFAULT '0' NOT NULL,
	"joint_value" numeric(20, 2) DEFAULT '0' NOT NULL,
	"first_year" smallint,
	"last_year" smallint
);
--> statement-breakpoint
CREATE TABLE "contracts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"version_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"contract_no" text NOT NULL,
	"description" text NOT NULL,
	"category" text,
	"work_type" text NOT NULL,
	"status" text,
	"budget" numeric(20, 2),
	"amount_paid" numeric(20, 2),
	"progress" double precision,
	"office" text,
	"region" text,
	"region_code" text,
	"contractor_raw" text,
	"started_on" date,
	"completed_on" date,
	"year" smallint,
	"program" text,
	"fund_source" text,
	"lat" double precision,
	"lng" double precision,
	"flags" text[] DEFAULT '{}'::text[] NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', contract_no || ' ' || description || ' ' || coalesce(contractor_raw,''))) STORED
);
--> statement-breakpoint
CREATE TABLE "dataset_rows" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"version_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"row_hash" text NOT NULL,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dataset_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"step" smallint NOT NULL,
	"name" text NOT NULL,
	"detail" text NOT NULL,
	"rows_in" integer,
	"rows_out" integer,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dataset_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"sha256" text NOT NULL,
	"byte_size" bigint NOT NULL,
	"format" text NOT NULL,
	"storage_key" text NOT NULL,
	"original_name" text NOT NULL,
	"retrieved_from" text NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"state" "dataset_version_state" DEFAULT 'received' NOT NULL,
	"row_count" integer,
	"columns" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"quality" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "datasets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"source_id" uuid NOT NULL,
	"url" text,
	"target" "dataset_target" DEFAULT 'generic' NOT NULL,
	"license" text NOT NULL,
	"population" text NOT NULL,
	"limitations" text NOT NULL,
	"is_public" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "datasets_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "disclosures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"as_of" date NOT NULL,
	"total_assets" numeric(20, 2),
	"total_liabilities" numeric(20, 2),
	"net_worth" numeric(20, 2) NOT NULL,
	"is_joint" boolean DEFAULT false NOT NULL,
	"interests" text[] DEFAULT '{}'::text[] NOT NULL,
	"note" text,
	"checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"evidence" "evidence_class" NOT NULL,
	"state" "record_state" DEFAULT 'pending_review' NOT NULL,
	"verification" "verification_status" DEFAULT 'awaiting_review' NOT NULL,
	"last_verified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"sha256" text NOT NULL,
	"byte_size" bigint NOT NULL,
	"mime" text NOT NULL,
	"storage_key" text,
	"retrieved_from" text NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"extractor" text NOT NULL,
	"page_count" integer,
	"text" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (to_tsvector('english', hayag_unaccent(left(coalesce(text,''), 600000)))) STORED
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"kind" "document_kind" NOT NULL,
	"source_id" uuid NOT NULL,
	"url" text NOT NULL,
	"official_url" text,
	"docket_no" text,
	"document_date" date,
	"published_on" date,
	"rights" "document_rights" NOT NULL,
	"summary" text,
	"legal_context" text,
	"topics" text[] DEFAULT '{}'::text[] NOT NULL,
	"retrieved_at" timestamp with time zone,
	"state" "record_state" DEFAULT 'pending_review' NOT NULL,
	"verification" "verification_status" DEFAULT 'awaiting_review' NOT NULL,
	"last_verified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', hayag_unaccent(coalesce(title,'') || ' ' || coalesce(docket_no,''))), 'A') || setweight(to_tsvector('english', hayag_unaccent(coalesce(summary,''))), 'B')) STORED,
	CONSTRAINT "documents_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"state" "job_state" DEFAULT 'queued' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"max_attempts" smallint DEFAULT 3 NOT NULL,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"locked_by" text,
	"last_error" text,
	"result" jsonb,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "jurisdictions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"level" "jurisdiction_level" NOT NULL,
	"region_code" text,
	"parent_id" uuid,
	"psgc" text,
	CONSTRAINT "jurisdictions_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "match_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"left_type" "record_type" NOT NULL,
	"left_id" uuid NOT NULL,
	"left_label" text NOT NULL,
	"right_type" text NOT NULL,
	"right_key" text NOT NULL,
	"right_label" text NOT NULL,
	"score" double precision NOT NULL,
	"reasons" text[] NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "offices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"title" text NOT NULL,
	"plural" text NOT NULL,
	"branch" text NOT NULL,
	"is_elective" boolean NOT NULL,
	"citizenship_rule" text NOT NULL,
	"citizenship_basis" text NOT NULL,
	"seats" integer,
	"sort" smallint NOT NULL,
	CONSTRAINT "offices_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"kind" "organization_kind" NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"contractor_key" text,
	"note" text,
	"state" "record_state" DEFAULT 'pending_review' NOT NULL,
	"verification" "verification_status" DEFAULT 'awaiting_review' NOT NULL,
	"last_verified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"full_name" text NOT NULL,
	"sort_name" text NOT NULL,
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"wikidata_id" text,
	"wikipedia_title" text,
	"state" "record_state" DEFAULT 'pending_review' NOT NULL,
	"verification" "verification_status" DEFAULT 'awaiting_review' NOT NULL,
	"last_verified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', hayag_unaccent(full_name || ' ' || sort_name || ' ' || hayag_join(aliases)))) STORED,
	CONSTRAINT "people_slug_unique" UNIQUE("slug"),
	CONSTRAINT "people_wikidata_id_unique" UNIQUE("wikidata_id")
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_limits_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
CREATE TABLE "record_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"record_type" "record_type" NOT NULL,
	"record_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"change_note" text NOT NULL,
	"changed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "relationships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_type" "record_type" NOT NULL,
	"subject_id" uuid NOT NULL,
	"object_type" "record_type" NOT NULL,
	"object_id" uuid NOT NULL,
	"kind" "relationship_kind" NOT NULL,
	"basis" "relationship_basis" NOT NULL,
	"statement" text NOT NULL,
	"started_on" date,
	"ended_on" date,
	"evidence" "evidence_class" NOT NULL,
	"state" "record_state" DEFAULT 'pending_review' NOT NULL,
	"verification" "verification_status" DEFAULT 'awaiting_review' NOT NULL,
	"last_verified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"step" "review_step" NOT NULL,
	"decision" "review_decision" NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"note" text,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"record_type" "record_type" NOT NULL,
	"record_id" uuid NOT NULL,
	"is_sensitive" boolean NOT NULL,
	"state" "review_state" DEFAULT 'open' NOT NULL,
	"reason" text NOT NULL,
	"submitted_by" uuid,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"every_hours" integer NOT NULL,
	"next_run_at" timestamp with time zone NOT NULL,
	"last_run_at" timestamp with time zone,
	"is_enabled" boolean DEFAULT true NOT NULL,
	CONSTRAINT "schedules_kind_unique" UNIQUE("kind")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"user_agent" text
);
--> statement-breakpoint
CREATE TABLE "source_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"from_version" integer,
	"to_version" integer,
	"summary" text NOT NULL,
	"acknowledged_by" uuid,
	"acknowledged_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "source_checks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"source_id" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"http_status" integer,
	"latency_ms" integer,
	"outcome" "access_status" NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"organization" text NOT NULL,
	"kind" "source_kind" NOT NULL,
	"url" text NOT NULL,
	"holds" text NOT NULL,
	"access_status" "access_status" DEFAULT 'unknown' NOT NULL,
	"access_note" text,
	"limitations" text,
	"license" text,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"last_checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sources_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tracking_code" text NOT NULL,
	"kind" "submission_kind" NOT NULL,
	"record_type" "record_type",
	"record_id" uuid,
	"record_label" text,
	"message" text NOT NULL,
	"evidence_url" text,
	"contact_name" text,
	"contact_email" text,
	"state" "submission_state" DEFAULT 'received' NOT NULL,
	"response" text,
	"handled_by" uuid,
	"handled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submissions_tracking_code_unique" UNIQUE("tracking_code")
);
--> statement-breakpoint
CREATE TABLE "terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"office_id" uuid NOT NULL,
	"jurisdiction_id" uuid,
	"district" text,
	"party" text,
	"started_on" date,
	"ended_on" date,
	"end_reason" text,
	"is_current" boolean DEFAULT false NOT NULL,
	"note" text,
	"coc_url" text,
	"state" "record_state" DEFAULT 'pending_review' NOT NULL,
	"verification" "verification_status" DEFAULT 'awaiting_review' NOT NULL,
	"last_verified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "timeline_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"collection_id" uuid NOT NULL,
	"occurred_on" date NOT NULL,
	"title" text NOT NULL,
	"document_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "role" DEFAULT 'contributor' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "case_events" ADD CONSTRAINT "case_events_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_parties" ADD CONSTRAINT "case_parties_case_id_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_parties" ADD CONSTRAINT "case_parties_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_parties" ADD CONSTRAINT "case_parties_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citations" ADD CONSTRAINT "citations_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizenship_records" ADD CONSTRAINT "citizenship_records_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_items" ADD CONSTRAINT "collection_items_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collections" ADD CONSTRAINT "collections_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_contractors" ADD CONSTRAINT "contract_contractors_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_stats" ADD CONSTRAINT "contract_stats_version_id_dataset_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."dataset_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_version_id_dataset_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."dataset_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dataset_rows" ADD CONSTRAINT "dataset_rows_version_id_dataset_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."dataset_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dataset_steps" ADD CONSTRAINT "dataset_steps_version_id_dataset_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."dataset_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dataset_versions" ADD CONSTRAINT "dataset_versions_dataset_id_datasets_id_fk" FOREIGN KEY ("dataset_id") REFERENCES "public"."datasets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "datasets" ADD CONSTRAINT "datasets_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disclosures" ADD CONSTRAINT "disclosures_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_decisions" ADD CONSTRAINT "review_decisions_item_id_review_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."review_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_decisions" ADD CONSTRAINT "review_decisions_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_changes" ADD CONSTRAINT "source_changes_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_checks" ADD CONSTRAINT "source_checks_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms" ADD CONSTRAINT "terms_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms" ADD CONSTRAINT "terms_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms" ADD CONSTRAINT "terms_jurisdiction_id_jurisdictions_id_fk" FOREIGN KEY ("jurisdiction_id") REFERENCES "public"."jurisdictions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_entries" ADD CONSTRAINT "timeline_entries_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_entries" ADD CONSTRAINT "timeline_entries_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_target_idx" ON "audit_log" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "audit_at_idx" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "case_events_case_idx" ON "case_events" USING btree ("case_id","occurred_on");--> statement-breakpoint
CREATE INDEX "case_parties_case_idx" ON "case_parties" USING btree ("case_id");--> statement-breakpoint
CREATE INDEX "case_parties_person_idx" ON "case_parties" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "cases_search_idx" ON "cases" USING gin ("search");--> statement-breakpoint
CREATE INDEX "cases_stage_idx" ON "cases" USING btree ("stage");--> statement-breakpoint
CREATE INDEX "citations_record_idx" ON "citations" USING btree ("record_type","record_id");--> statement-breakpoint
CREATE INDEX "citations_document_idx" ON "citations" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "citizenship_person_idx" ON "citizenship_records" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "citizenship_state_idx" ON "citizenship_records" USING btree ("state");--> statement-breakpoint
CREATE UNIQUE INDEX "collection_items_key" ON "collection_items" USING btree ("collection_id","record_type","record_id");--> statement-breakpoint
CREATE INDEX "collections_owner_idx" ON "collections" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "contract_contractors_key_idx" ON "contract_contractors" USING btree ("contractor_key");--> statement-breakpoint
CREATE INDEX "contractors_count_idx" ON "contractors" USING btree ("contract_count");--> statement-breakpoint
CREATE INDEX "contractors_trgm_idx" ON "contractors" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "contracts_version_no_key" ON "contracts" USING btree ("version_id","contract_no");--> statement-breakpoint
CREATE INDEX "contracts_region_year_idx" ON "contracts" USING btree ("version_id","region_code","year");--> statement-breakpoint
CREATE INDEX "contracts_work_type_idx" ON "contracts" USING btree ("version_id","work_type");--> statement-breakpoint
CREATE INDEX "contracts_budget_idx" ON "contracts" USING btree ("version_id","budget" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "contracts_search_idx" ON "contracts" USING gin ("search");--> statement-breakpoint
CREATE UNIQUE INDEX "dataset_rows_key" ON "dataset_rows" USING btree ("version_id","row_number");--> statement-breakpoint
CREATE INDEX "dataset_rows_hash_idx" ON "dataset_rows" USING btree ("version_id","row_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "dataset_steps_key" ON "dataset_steps" USING btree ("version_id","step");--> statement-breakpoint
CREATE UNIQUE INDEX "dataset_versions_no_key" ON "dataset_versions" USING btree ("dataset_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "dataset_versions_sha_key" ON "dataset_versions" USING btree ("dataset_id","sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "disclosures_person_asof_key" ON "disclosures" USING btree ("person_id","as_of");--> statement-breakpoint
CREATE UNIQUE INDEX "document_versions_no_key" ON "document_versions" USING btree ("document_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "document_versions_sha_key" ON "document_versions" USING btree ("document_id","sha256");--> statement-breakpoint
CREATE INDEX "document_versions_search_idx" ON "document_versions" USING gin ("search");--> statement-breakpoint
CREATE INDEX "documents_search_idx" ON "documents" USING gin ("search");--> statement-breakpoint
CREATE INDEX "documents_kind_idx" ON "documents" USING btree ("kind");--> statement-breakpoint
CREATE INDEX "documents_source_idx" ON "documents" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "documents_date_idx" ON "documents" USING btree ("document_date");--> statement-breakpoint
CREATE INDEX "jobs_queue_idx" ON "jobs" USING btree ("state","run_after");--> statement-breakpoint
CREATE INDEX "jurisdictions_region_idx" ON "jurisdictions" USING btree ("region_code");--> statement-breakpoint
CREATE UNIQUE INDEX "match_candidates_key" ON "match_candidates" USING btree ("left_id","right_key");--> statement-breakpoint
CREATE INDEX "organizations_contractor_idx" ON "organizations" USING btree ("contractor_key");--> statement-breakpoint
CREATE INDEX "people_search_idx" ON "people" USING gin ("search");--> statement-breakpoint
CREATE INDEX "people_trgm_idx" ON "people" USING gin (hayag_unaccent("full_name") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "people_sort_idx" ON "people" USING btree ("sort_name");--> statement-breakpoint
CREATE UNIQUE INDEX "record_versions_key" ON "record_versions" USING btree ("record_type","record_id","version");--> statement-breakpoint
CREATE INDEX "relationships_subject_idx" ON "relationships" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "relationships_object_idx" ON "relationships" USING btree ("object_type","object_id");--> statement-breakpoint
CREATE UNIQUE INDEX "relationships_identity_key" ON "relationships" USING btree ("subject_id","object_id","kind");--> statement-breakpoint
CREATE INDEX "review_decisions_item_idx" ON "review_decisions" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "review_items_state_idx" ON "review_items" USING btree ("state","opened_at");--> statement-breakpoint
CREATE UNIQUE INDEX "review_items_open_key" ON "review_items" USING btree ("record_type","record_id") WHERE state = 'open';--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expiry_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "source_checks_source_idx" ON "source_checks" USING btree ("source_id","checked_at");--> statement-breakpoint
CREATE INDEX "submissions_state_idx" ON "submissions" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "terms_person_idx" ON "terms" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "terms_office_idx" ON "terms" USING btree ("office_id","is_current");--> statement-breakpoint
CREATE INDEX "terms_jurisdiction_idx" ON "terms" USING btree ("jurisdiction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "terms_identity_key" ON "terms" USING btree ("person_id","office_id","started_on") WHERE started_on is not null;--> statement-breakpoint
CREATE INDEX "timeline_entries_collection_idx" ON "timeline_entries" USING btree ("collection_id","occurred_on");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_key" ON "users" USING btree (lower("email"));