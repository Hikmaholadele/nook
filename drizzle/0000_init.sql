CREATE SEQUENCE "public"."sync_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "bookmarks" (
	"user_id" uuid NOT NULL,
	"id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"notebook_id" text,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"read" boolean DEFAULT false NOT NULL,
	CONSTRAINT "bookmarks_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "cards" (
	"user_id" uuid NOT NULL,
	"id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"deck_id" text NOT NULL,
	"note_id" text,
	"front" text NOT NULL,
	"back" text NOT NULL,
	"suspended" boolean DEFAULT false NOT NULL,
	"state" text NOT NULL,
	"due" bigint NOT NULL,
	"interval" double precision NOT NULL,
	"ease" double precision NOT NULL,
	"reps" integer NOT NULL,
	"lapses" integer NOT NULL,
	"step" integer NOT NULL,
	"last_reviewed_at" bigint,
	CONSTRAINT "cards_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "decks" (
	"user_id" uuid NOT NULL,
	"id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	CONSTRAINT "decks_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "note_tags" (
	"user_id" uuid NOT NULL,
	"id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"note_id" text NOT NULL,
	"tag_id" text NOT NULL,
	CONSTRAINT "note_tags_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "notebooks" (
	"user_id" uuid NOT NULL,
	"id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"name" text NOT NULL,
	"parent_id" text,
	"icon" text,
	"sort_order" double precision DEFAULT 0 NOT NULL,
	CONSTRAINT "notebooks_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "notes" (
	"user_id" uuid NOT NULL,
	"id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"notebook_id" text,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	CONSTRAINT "notes_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "review_logs" (
	"user_id" uuid NOT NULL,
	"id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"card_id" text NOT NULL,
	"rating" integer NOT NULL,
	"reviewed_at" bigint NOT NULL,
	"state_before" text NOT NULL,
	"interval_before" double precision NOT NULL,
	"interval_after" double precision NOT NULL,
	"duration_ms" integer NOT NULL,
	CONSTRAINT "review_logs_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "tags" (
	"user_id" uuid NOT NULL,
	"id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"deleted_at" bigint,
	"seq" bigint DEFAULT nextval('sync_seq') NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	CONSTRAINT "tags_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"session_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "bookmarks" ADD CONSTRAINT "bookmarks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decks" ADD CONSTRAINT "decks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note_tags" ADD CONSTRAINT "note_tags_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notebooks" ADD CONSTRAINT "notebooks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_logs" ADD CONSTRAINT "review_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookmarks_user_seq_idx" ON "bookmarks" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "cards_user_seq_idx" ON "cards" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "cards_deck_idx" ON "cards" USING btree ("user_id","deck_id");--> statement-breakpoint
CREATE INDEX "cards_due_idx" ON "cards" USING btree ("user_id","due");--> statement-breakpoint
CREATE INDEX "decks_user_seq_idx" ON "decks" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "note_tags_user_seq_idx" ON "note_tags" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "note_tags_tag_idx" ON "note_tags" USING btree ("user_id","tag_id");--> statement-breakpoint
CREATE INDEX "notebooks_user_seq_idx" ON "notebooks" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "notes_user_seq_idx" ON "notes" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "notes_notebook_idx" ON "notes" USING btree ("user_id","notebook_id");--> statement-breakpoint
CREATE INDEX "review_logs_user_seq_idx" ON "review_logs" USING btree ("user_id","seq");--> statement-breakpoint
CREATE INDEX "review_logs_card_idx" ON "review_logs" USING btree ("user_id","card_id");--> statement-breakpoint
CREATE INDEX "tags_user_seq_idx" ON "tags" USING btree ("user_id","seq");