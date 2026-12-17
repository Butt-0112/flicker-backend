CREATE TYPE "commit_state" AS ENUM('draft', 'committed', 'failed');--> statement-breakpoint
CREATE TYPE "delivery_state" AS ENUM('sent', 'delivered', 'opened', 'expired');--> statement-breakpoint
CREATE TYPE "friendship_status" AS ENUM('pending', 'accepted');--> statement-breakpoint
CREATE TYPE "media_kind" AS ENUM('photo', 'video');--> statement-breakpoint
CREATE TYPE "media_state" AS ENUM('pending_upload', 'ready', 'pending_delete', 'deleted');--> statement-breakpoint
CREATE TYPE "platform" AS ENUM('ios', 'android');--> statement-breakpoint
CREATE TYPE "report_status" AS ENUM('open', 'reviewing', 'actioned', 'dismissed');--> statement-breakpoint
CREATE TYPE "story_audience" AS ENUM('all_friends', 'selected');--> statement-breakpoint
CREATE TABLE "blocks" (
	"blocker_id" uuid,
	"blocked_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blocks_pkey" PRIMARY KEY("blocker_id","blocked_id"),
	CONSTRAINT "blocks_not_self" CHECK ("blocker_id" <> "blocked_id")
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"installation_id" text NOT NULL,
	"platform" "platform" NOT NULL,
	"push_token" text,
	"push_token_updated_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "devices_user_installation_uq" UNIQUE("user_id","installation_id")
);
--> statement-breakpoint
CREATE TABLE "friendships" (
	"user_low" uuid,
	"user_high" uuid,
	"status" "friendship_status" DEFAULT 'pending'::"friendship_status" NOT NULL,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_at" timestamp with time zone,
	CONSTRAINT "friendships_pkey" PRIMARY KEY("user_low","user_high"),
	CONSTRAINT "friendships_pair_order" CHECK ("user_low" < "user_high"),
	CONSTRAINT "friendships_requester_in_pair" CHECK ("requested_by" IN ("user_low", "user_high")),
	CONSTRAINT "friendships_accepted_at_matches_status" CHECK (("status" = 'accepted') = ("accepted_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY,
	"owner_id" uuid,
	"kind" "media_kind" NOT NULL,
	"storage_key" text NOT NULL UNIQUE,
	"mime_type" text NOT NULL,
	"declared_size_bytes" bigint NOT NULL,
	"actual_size_bytes" bigint,
	"duration_ms" integer,
	"width" integer,
	"height" integer,
	"blurhash" text,
	"state" "media_state" DEFAULT 'pending_upload'::"media_state" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ready_at" timestamp with time zone,
	"hold_until" timestamp with time zone,
	CONSTRAINT "media_declared_size_positive" CHECK ("declared_size_bytes" > 0),
	CONSTRAINT "media_duration_range" CHECK ("duration_ms" BETWEEN 1 AND 10000),
	CONSTRAINT "media_duration_only_video" CHECK ("kind" = 'video' OR "duration_ms" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "outbox_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "outbox_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"topic" text NOT NULL,
	"payload" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY,
	"reporter_id" uuid,
	"target_user_id" uuid,
	"target_snap_id" uuid,
	"target_story_id" uuid,
	"evidence_media_id" uuid,
	"reason" text NOT NULL,
	"details" text,
	"status" "report_status" DEFAULT 'open'::"report_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "reports_has_target" CHECK (num_nonnulls("target_user_id", "target_snap_id", "target_story_id") >= 1)
);
--> statement-breakpoint
CREATE TABLE "snap_recipients" (
	"snap_id" uuid,
	"recipient_id" uuid,
	"state" "delivery_state" DEFAULT 'sent'::"delivery_state" NOT NULL,
	"delivered_at" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"open_device_id" uuid,
	"open_grace_until" timestamp with time zone,
	"expired_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "snap_recipients_pkey" PRIMARY KEY("snap_id","recipient_id"),
	CONSTRAINT "snap_recipients_opened_at_matches_state" CHECK (("state" = 'opened') = ("opened_at" IS NOT NULL)),
	CONSTRAINT "snap_recipients_expired_at_matches_state" CHECK (("state" = 'expired') = ("expired_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "snaps" (
	"id" uuid PRIMARY KEY,
	"sender_id" uuid NOT NULL,
	"media_id" uuid NOT NULL UNIQUE,
	"client_send_id" uuid NOT NULL,
	"overlays" jsonb DEFAULT '[]' NOT NULL,
	"view_seconds" smallint,
	"state" "commit_state" DEFAULT 'draft'::"commit_state" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"committed_at" timestamp with time zone,
	CONSTRAINT "snaps_sender_client_send_uq" UNIQUE("sender_id","client_send_id"),
	CONSTRAINT "snaps_view_seconds_range" CHECK ("view_seconds" BETWEEN 1 AND 10),
	CONSTRAINT "snaps_overlays_shape" CHECK (CASE WHEN jsonb_typeof("overlays") = 'array'
             THEN jsonb_array_length("overlays") <= 20 AND octet_length(("overlays")::text) <= 10000
             ELSE false END)
);
--> statement-breakpoint
CREATE TABLE "stories" (
	"id" uuid PRIMARY KEY,
	"author_id" uuid NOT NULL,
	"media_id" uuid NOT NULL UNIQUE,
	"client_post_id" uuid NOT NULL,
	"overlays" jsonb DEFAULT '[]' NOT NULL,
	"audience" "story_audience" DEFAULT 'all_friends'::"story_audience" NOT NULL,
	"state" "commit_state" DEFAULT 'draft'::"commit_state" NOT NULL,
	"view_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"committed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "stories_author_client_post_uq" UNIQUE("author_id","client_post_id"),
	CONSTRAINT "stories_overlays_shape" CHECK (CASE WHEN jsonb_typeof("overlays") = 'array'
             THEN jsonb_array_length("overlays") <= 20 AND octet_length(("overlays")::text) <= 10000
             ELSE false END)
);
--> statement-breakpoint
CREATE TABLE "story_audience_members" (
	"story_id" uuid,
	"user_id" uuid,
	CONSTRAINT "story_audience_members_pkey" PRIMARY KEY("story_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "story_views" (
	"story_id" uuid,
	"viewer_id" uuid,
	"viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_views_pkey" PRIMARY KEY("story_id","viewer_id")
);
--> statement-breakpoint
CREATE TABLE "streaks" (
	"user_low" uuid,
	"user_high" uuid,
	"count" integer DEFAULT 0 NOT NULL,
	"low_sent_at" timestamp with time zone,
	"high_sent_at" timestamp with time zone,
	"last_extended_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"warned_at" timestamp with time zone,
	CONSTRAINT "streaks_pkey" PRIMARY KEY("user_low","user_high"),
	CONSTRAINT "streaks_pair_order" CHECK ("user_low" < "user_high"),
	CONSTRAINT "streaks_count_non_negative" CHECK ("count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "user_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "user_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"ref_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY,
	"auth_provider_id" text NOT NULL UNIQUE,
	"username" text NOT NULL UNIQUE,
	"display_name" text NOT NULL,
	"avatar_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "users_username_format" CHECK ("username" = lower("username") AND "username" ~ '^[a-z0-9_.]{3,30}$')
);
--> statement-breakpoint
CREATE INDEX "blocks_blocked_idx" ON "blocks" ("blocked_id");--> statement-breakpoint
CREATE UNIQUE INDEX "devices_push_token_uq" ON "devices" ("push_token") WHERE "push_token" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "friendships_high_idx" ON "friendships" ("user_high","status");--> statement-breakpoint
CREATE INDEX "media_pending_upload_idx" ON "media_assets" ("created_at") WHERE "state" = 'pending_upload';--> statement-breakpoint
CREATE INDEX "media_pending_delete_idx" ON "media_assets" ("hold_until" NULLS FIRST) WHERE "state" = 'pending_delete';--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox_events" ("available_at") WHERE "processed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "reports_open_idx" ON "reports" ("created_at") WHERE "status" IN ('open', 'reviewing');--> statement-breakpoint
CREATE INDEX "snap_recipients_inbox_idx" ON "snap_recipients" ("recipient_id","snap_id" DESC);--> statement-breakpoint
CREATE INDEX "snap_recipients_live_idx" ON "snap_recipients" ("recipient_id","snap_id" DESC) WHERE "state" IN ('sent', 'delivered');--> statement-breakpoint
CREATE INDEX "snap_recipients_expiry_idx" ON "snap_recipients" ("expires_at") WHERE "state" IN ('sent', 'delivered');--> statement-breakpoint
CREATE INDEX "snaps_sender_idx" ON "snaps" ("sender_id","id" DESC);--> statement-breakpoint
CREATE INDEX "stories_feed_idx" ON "stories" ("author_id","id" DESC) WHERE "state" = 'committed';--> statement-breakpoint
CREATE INDEX "stories_expiry_idx" ON "stories" ("expires_at") WHERE "state" = 'committed';--> statement-breakpoint
CREATE INDEX "story_views_viewer_idx" ON "story_views" ("viewer_id","story_id");--> statement-breakpoint
CREATE INDEX "streaks_expiry_idx" ON "streaks" ("expires_at") WHERE "count" > 0;--> statement-breakpoint
CREATE INDEX "user_events_user_idx" ON "user_events" ("user_id","id");--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocker_id_users_id_fkey" FOREIGN KEY ("blocker_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "blocks" ADD CONSTRAINT "blocks_blocked_id_users_id_fkey" FOREIGN KEY ("blocked_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "friendships" ADD CONSTRAINT "friendships_user_low_users_id_fkey" FOREIGN KEY ("user_low") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "friendships" ADD CONSTRAINT "friendships_user_high_users_id_fkey" FOREIGN KEY ("user_high") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "friendships" ADD CONSTRAINT "friendships_requested_by_users_id_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_owner_id_users_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_reporter_id_users_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_target_user_id_users_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_target_snap_id_snaps_id_fkey" FOREIGN KEY ("target_snap_id") REFERENCES "snaps"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_target_story_id_stories_id_fkey" FOREIGN KEY ("target_story_id") REFERENCES "stories"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_evidence_media_id_media_assets_id_fkey" FOREIGN KEY ("evidence_media_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "snap_recipients" ADD CONSTRAINT "snap_recipients_snap_id_snaps_id_fkey" FOREIGN KEY ("snap_id") REFERENCES "snaps"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "snap_recipients" ADD CONSTRAINT "snap_recipients_recipient_id_users_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "snap_recipients" ADD CONSTRAINT "snap_recipients_open_device_id_devices_id_fkey" FOREIGN KEY ("open_device_id") REFERENCES "devices"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "snaps" ADD CONSTRAINT "snaps_sender_id_users_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "snaps" ADD CONSTRAINT "snaps_media_id_media_assets_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "stories" ADD CONSTRAINT "stories_author_id_users_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "stories" ADD CONSTRAINT "stories_media_id_media_assets_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "story_audience_members" ADD CONSTRAINT "story_audience_members_story_id_stories_id_fkey" FOREIGN KEY ("story_id") REFERENCES "stories"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "story_audience_members" ADD CONSTRAINT "story_audience_members_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "story_views" ADD CONSTRAINT "story_views_story_id_stories_id_fkey" FOREIGN KEY ("story_id") REFERENCES "stories"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "story_views" ADD CONSTRAINT "story_views_viewer_id_users_id_fkey" FOREIGN KEY ("viewer_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "streaks" ADD CONSTRAINT "streaks_user_low_user_high_friendships_user_low_user_high_fkey" FOREIGN KEY ("user_low","user_high") REFERENCES "friendships"("user_low","user_high") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "user_events" ADD CONSTRAINT "user_events_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;