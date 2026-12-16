ALTER TABLE "decks" ADD COLUMN "new_per_day" integer;--> statement-breakpoint
ALTER TABLE "decks" ADD COLUMN "reviews_per_day" integer;--> statement-breakpoint
ALTER TABLE "decks" ADD COLUMN "learning_steps" jsonb;--> statement-breakpoint
ALTER TABLE "decks" ADD COLUMN "relearning_steps" jsonb;