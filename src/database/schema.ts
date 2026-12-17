import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

/* Flicker schema v2 (PostgreSQL 14+): Drizzle mirror of schema.sql.
 * Conventions
 *  - Ids are UUIDv7 generated in the app (time-sortable), so there are no DB defaults on uuid keys.
 *  - Ordering and pagination use the v7 id, not a created_at column.
 *  - Pair tables (friendships, streaks) store the pair once, with user_low < user_high.
 *  - Timestamps are timestamptz and come back as JS Dates.
 */

// ---------------------------------------------------------------- helpers
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => ts('created_at').notNull().defaultNow();

/** Overlay blocks drawn on top of media. x and y are the block's center as a 0..1 fraction of the
 *  media frame; array order is draw order. Field-level validation lives in the API (zod). */
export type OverlayBlock = {
  type: 'text';
  text: string;
  x: number;
  y: number;
  rotation: number;
  scale: number;
  color: string;
  font: string;
  background: string | null;
};

const overlaysCheck = (name: string, col: AnyPgColumn) =>
  check(
    name,
    sql`CASE WHEN jsonb_typeof(${col}) = 'array'
             THEN jsonb_array_length(${col}) <= 20 AND octet_length((${col})::text) <= 10000
             ELSE false END`,
  );

// ---------------------------------------------------------------- enums
export const platformEnum = pgEnum('platform', ['ios', 'android']);
export const friendshipStatusEnum = pgEnum('friendship_status', ['pending', 'accepted']);
export const mediaKindEnum = pgEnum('media_kind', ['photo', 'video', 'audio']);
export const mediaPurposeEnum = pgEnum('media_purpose', ['snap', 'story', 'chat']);
// pending_upload -> ready -> pending_delete -> deleted. 'deleted' keeps a tombstone row because
// snaps.media_id is RESTRICT; a retention job purges old snap rows first, then their tombstones.
export const mediaStateEnum = pgEnum('media_state', ['pending_upload', 'ready', 'pending_delete', 'deleted']);
// draft (upload-intent issued) -> committed (recipients attached) | failed
export const commitStateEnum = pgEnum('commit_state', ['draft', 'committed', 'failed']);
// per recipient: sent -> delivered -> opened, or sent/delivered -> expired
export const deliveryStateEnum = pgEnum('delivery_state', ['sent', 'delivered', 'opened', 'expired']);
export const storyAudienceEnum = pgEnum('story_audience', ['all_friends', 'selected']);
export const reportStatusEnum = pgEnum('report_status', ['open', 'reviewing', 'actioned', 'dismissed']);

// ---------------------------------------------------------------- users / devices
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    authProviderId: text('auth_provider_id').notNull().unique(), // Clerk user id (JWT "sub")
    username: text('username').notNull().unique(), // always stored lowercase
    displayName: text('display_name').notNull(),
    avatarUrl: text('avatar_url'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(), // set by the app on update
    deletedAt: ts('deleted_at'), // start of the account-deletion grace period
    lastSeenAt: ts('last_seen_at')
  },
  (t) => [
    check('users_username_format', sql`${t.username} = lower(${t.username}) AND ${t.username} ~ '^[a-z0-9_.]{3,30}$'`),
  ],
);

export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    installationId: text('installation_id').notNull(), // stable per app install, generated on device
    platform: platformEnum('platform').notNull(),
    pushToken: text('push_token'), // null once the provider reports it invalid
    pushTokenUpdatedAt: ts('push_token_updated_at'),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('devices_user_installation_uq').on(t.userId, t.installationId),
    // A push token belongs to exactly one device row (upsert must null it on the old row first).
    uniqueIndex('devices_push_token_uq')
      .on(t.pushToken)
      .where(sql`${t.pushToken} IS NOT NULL`),
  ],
);

// ---------------------------------------------------------------- social graph
export const friendships = pgTable(
  'friendships',
  {
    userLow: uuid('user_low')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    userHigh: uuid('user_high')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: friendshipStatusEnum('status').notNull().default('pending'),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    acceptedAt: ts('accepted_at'),
  },
  (t) => [
    primaryKey({ columns: [t.userLow, t.userHigh] }),
    index('friendships_high_idx').on(t.userHigh, t.status),
    check('friendships_pair_order', sql`${t.userLow} < ${t.userHigh}`),
    check('friendships_requester_in_pair', sql`${t.requestedBy} IN (${t.userLow}, ${t.userHigh})`),
    check('friendships_accepted_at_matches_status', sql`(${t.status} = 'accepted') = (${t.acceptedAt} IS NOT NULL)`),
  ],
);

// Blocks are one-directional and independent of friendship state.
export const blocks = pgTable(
  'blocks',
  {
    blockerId: uuid('blocker_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    blockedId: uuid('blocked_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.blockerId, t.blockedId] }),
    index('blocks_blocked_idx').on(t.blockedId),
    check('blocks_not_self', sql`${t.blockerId} <> ${t.blockedId}`),
  ],
);

// ---------------------------------------------------------------- media
// One row per blob. Snaps and stories reference it; the sweeper owns blob deletion.
// owner_id is SET NULL on account deletion so the row survives long enough for the sweeper to
// delete the blob. A reconciler marks media with no snap/story referencing it as pending_delete.
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
    kind: mediaKindEnum('kind').notNull(),
    purpose: mediaPurposeEnum('purpose').notNull().default('snap'),
    waveform: smallint('waveform').array(),
    storageKey: text('storage_key').notNull().unique(),
    mimeType: text('mime_type').notNull(),
    declaredSizeBytes: bigint('declared_size_bytes', { mode: 'number' }).notNull(),
    actualSizeBytes: bigint('actual_size_bytes', { mode: 'number' }), // from HEAD at commit time
    durationMs: integer('duration_ms'),
    width: integer('width'),
    height: integer('height'),
    blurhash: text('blurhash'),
    state: mediaStateEnum('state').notNull().default('pending_upload'),
    createdAt: createdAt(),
    readyAt: ts('ready_at'),
    holdUntil: ts('hold_until'), // report/moderation retention; the sweeper skips until then
  },
  (t) => [
    check('media_declared_size_positive', sql`${t.declaredSizeBytes} > 0`),
    check('media_duration_range', sql`${t.durationMs} BETWEEN 1 AND 3600000`),
    check('media_duration_only_timed', sql`${t.kind} IN ('video', 'audio') OR ${t.durationMs} IS NULL`),
    check('media_audio_has_duration', sql`${t.kind} <> 'audio' OR ${t.durationMs} IS NOT NULL`),
    check('media_snap_story_duration_cap',
      sql`${t.purpose} NOT IN ('snap', 'story') OR ${t.durationMs} IS NULL OR ${t.durationMs} <= 10000`),
    check('media_waveform_rules',
      sql`${t.waveform} IS NULL OR (${t.kind} = 'audio'
                     AND array_length(${t.waveform}, 1) BETWEEN 16 AND 128
                     AND 0 <= ALL (${t.waveform}) AND 255 >= ALL (${t.waveform}))`),
    index('media_pending_upload_idx')
      .on(t.createdAt)
      .where(sql`${t.state} = 'pending_upload'`),
      index('media_snap_ready_idx').on(t.createdAt).where(sql`${t.purpose} = 'snap' AND ${t.state} = 'ready'`),
    // Sweeper work queue.
    index('media_pending_delete_idx')
      .on(t.holdUntil.asc().nullsFirst())
      .where(sql`${t.state} = 'pending_delete'`),
  ],
);

// ---------------------------------------------------------------- snaps
export const snaps = pgTable(
  'snaps',
  {
    id: uuid('id').primaryKey(), // returned by upload-intent
    senderId: uuid('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    mediaId: uuid('media_id')
      .notNull()
      .unique()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    clientSendId: uuid('client_send_id').notNull(),
    allowSave: boolean('allow_save').notNull().default(false), // the sender 
    // Set at commit time. The media deleter must reset this to '[]' when the media goes
    // pending_delete (overlay text is content).
    overlays: jsonb('overlays').$type<OverlayBlock[]>().notNull().default(sql`'[]'::jsonb`),
    viewSeconds: smallint('view_seconds'), // null = until released
    state: commitStateEnum('state').notNull().default('draft'),
    createdAt: createdAt(),
    committedAt: ts('committed_at'),
  },
  (t) => [
    unique('snaps_sender_client_send_uq').on(t.senderId, t.clientSendId), // idempotent sends
    index('snaps_sender_idx').on(t.senderId, t.id.desc().nullsFirst()),
    check('snaps_view_seconds_range', sql`${t.viewSeconds} BETWEEN 1 AND 10`),
    overlaysCheck('snaps_overlays_shape', t.overlays),
  ],
);

export const snapRecipients = pgTable(
  'snap_recipients',
  {
    snapId: uuid('snap_id')
      .notNull()
      .references(() => snaps.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    state: deliveryStateEnum('state').notNull().default('sent'),
    deliveredAt: ts('delivered_at'),
    openedAt: ts('opened_at'),
    openDeviceId: uuid('open_device_id').references(() => devices.id, { onDelete: 'set null' }),
    openGraceUntil: ts('open_grace_until'), // the same device may re-request the URL until here
    expiredAt: ts('expired_at'),
    expiresAt: ts('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.snapId, t.recipientId] }),
    check('snap_recipients_opened_at_matches_state', sql`(${t.state} = 'opened') = (${t.openedAt} IS NOT NULL)`),
    check('snap_recipients_expired_at_matches_state', sql`(${t.state} = 'expired') = (${t.expiredAt} IS NOT NULL)`),
    // Inbox page: newest first, keyed by snap id (UUIDv7 = created order).
    index('snap_recipients_inbox_idx').on(t.recipientId, t.snapId.desc().nullsFirst()),
    // Unopened snaps (badge counts) and the expiry sweeper only ever touch live rows.
    index('snap_recipients_live_idx')
      .on(t.recipientId, t.snapId.desc().nullsFirst())
      .where(sql`${t.state} IN ('sent', 'delivered')`),
    index('snap_recipients_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.state} IN ('sent', 'delivered')`),
  ],
);

// ---------------------------------------------------------------- stories
export const stories = pgTable(
  'stories',
  {
    id: uuid('id').primaryKey(),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    mediaId: uuid('media_id')
      .notNull()
      .unique()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    clientPostId: uuid('client_post_id').notNull(),
    overlays: jsonb('overlays').$type<OverlayBlock[]>().notNull().default(sql`'[]'::jsonb`), // same shape and rules as snaps.overlays
    audience: storyAudienceEnum('audience').notNull().default('all_friends'),
    state: commitStateEnum('state').notNull().default('draft'),
    viewCount: integer('view_count').notNull().default(0), // flushed in batches from Redis counters
    createdAt: createdAt(),
    committedAt: ts('committed_at'),
    expiresAt: ts('expires_at').notNull(),
  },
  (t) => [
    unique('stories_author_client_post_uq').on(t.authorId, t.clientPostId),
    overlaysCheck('stories_overlays_shape', t.overlays),
    index('stories_feed_idx')
      .on(t.authorId, t.id.desc().nullsFirst())
      .where(sql`${t.state} = 'committed'`),
    index('stories_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.state} = 'committed'`),
  ],
);

export const storyAudienceMembers = pgTable(
  'story_audience_members',
  {
    storyId: uuid('story_id')
      .notNull()
      .references(() => stories.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.storyId, t.userId] })],
);

export const storyViews = pgTable(
  'story_views',
  {
    storyId: uuid('story_id')
      .notNull()
      .references(() => stories.id, { onDelete: 'cascade' }),
    viewerId: uuid('viewer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    viewedAt: ts('viewed_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.storyId, t.viewerId] }), // INSERT ... ON CONFLICT DO NOTHING = idempotent
    index('story_views_viewer_idx').on(t.viewerId, t.storyId),
  ],
);

// ---------------------------------------------------------------- streaks
// A streak extends only when BOTH sides have sent within the window, so both directions are tracked.
export const streaks = pgTable(
  'streaks',
  {
    userLow: uuid('user_low').notNull(),
    userHigh: uuid('user_high').notNull(),
    count: integer('count').notNull().default(0),
    lowSentAt: ts('low_sent_at'),
    highSentAt: ts('high_sent_at'),
    lastExtendedAt: ts('last_extended_at'),
    expiresAt: ts('expires_at'),
    warnedAt: ts('warned_at'),
  },
  (t) => [
    primaryKey({ columns: [t.userLow, t.userHigh] }),
    foreignKey({
      columns: [t.userLow, t.userHigh],
      foreignColumns: [friendships.userLow, friendships.userHigh],
    }).onDelete('cascade'),
    check('streaks_pair_order', sql`${t.userLow} < ${t.userHigh}`),
    check('streaks_count_non_negative', sql`${t.count} >= 0`),
    index('streaks_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.count} > 0`),
  ],
);

// ---------------------------------------------------------------- sync log + outbox
// Per-user append-only change log. Client syncs with GET /sync?after=<last_id>. Needed because
// "since created_at" cannot report state changes (delivered/opened) to the sender.
// Prune rows older than ~30 days; a client further behind does a full resync.
export const userEvents = pgTable(
  'user_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(), // snap.received | snap.delivered | snap.opened | friend.request | story.posted
    refId: uuid('ref_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('user_events_user_idx').on(t.userId, t.id)],
);

// Transactional outbox: written in the same transaction as the state change, relayed to BullMQ by
// a worker (SELECT ... FOR UPDATE SKIP LOCKED). A Redis outage can no longer lose a push.
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    topic: text('topic').notNull(), // push.dispatch | socket.emit | media.verify | ...
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    availableAt: ts('available_at').notNull().defaultNow(),
    processedAt: ts('processed_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('outbox_pending_idx')
      .on(t.availableAt)
      .where(sql`${t.processedAt} IS NULL`),
  ],
);

// ---------------------------------------------------------------- reports
export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey(),
    reporterId: uuid('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    targetUserId: uuid('target_user_id').references(() => users.id, { onDelete: 'set null' }),
    targetSnapId: uuid('target_snap_id').references(() => snaps.id, { onDelete: 'set null' }),
    targetStoryId: uuid('target_story_id').references(() => stories.id, { onDelete: 'set null' }),
    evidenceMediaId: uuid('evidence_media_id').references(() => mediaAssets.id, { onDelete: 'restrict' }),
    reason: text('reason').notNull(),
    details: text('details'),
    status: reportStatusEnum('status').notNull().default('open'),
    createdAt: createdAt(),
    resolvedAt: ts('resolved_at'),
  },
  (t) => [
    check('reports_has_target', sql`num_nonnulls(${t.targetUserId}, ${t.targetSnapId}, ${t.targetStoryId}) >= 1`),
    index('reports_open_idx')
      .on(t.createdAt)
      .where(sql`${t.status} IN ('open', 'reviewing')`),
  ],
);
export const messageKindEnum = pgEnum('message_kind', ['text', 'media', 'snap', 'call']);
export const callKindEnum = pgEnum('call_kind', ['audio', 'video']);
// ringing -> in_progress -> ended
// ringing -> declined (callee) | canceled (caller) | missed (timeout) | failed (technical, before answer)
export const callStateEnum = pgEnum('call_state', [
  'ringing',
  'in_progress',
  'ended',
  'declined',
  'canceled',
  'missed',
  'failed',
]);

// ---------------------------------------------------------------- conversations
// One row per friend pair. Created in the same transaction that accepts the friend request, so every
// friend already has one. Unfriending deletes the friendship, which cascades to the conversation and
// everything in it (messages, members, calls).
export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey(),
    userLow: uuid('user_low').notNull(),
    userHigh: uuid('user_high').notNull(),
    // Counter used to number messages 1, 2, 3 ... Incremented inside the send transaction, so the row
    // lock serialises sends in this conversation and seq values become visible in order, without gaps.
    lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
    lastActivityAt: ts('last_activity_at').notNull().defaultNow(), // sorts the chat list
    disappearAfterSeconds: integer('disappear_after_seconds').default(86400),
    createdAt: createdAt(),
  },
  (t) => [
    unique('conversations_pair_uq').on(t.userLow, t.userHigh), // one conversation per pair
    check('conversations_pair_order', sql`${t.userLow} < ${t.userHigh}`),
    check('conversations_last_seq_nonneg', sql`${t.lastSeq} >= 0`),
    foreignKey({
      name: 'conversations_friendship_fk',
      columns: [t.userLow, t.userHigh],
      foreignColumns: [friendships.userLow, friendships.userHigh],
    }).onDelete('cascade'),
  ],
);

// ---------------------------------------------------------------- conversation_members
// Two rows per conversation, one per person. Holds everything that is personal to one person.
export const conversationMembers = pgTable(
  'conversation_members',
  {
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // "My phone has received every message up to this seq." Only ever moves forward.
    lastDeliveredSeq: bigint('last_delivered_seq', { mode: 'number' }).notNull().default(0),
    // "I have seen every message up to this seq." Only ever moves forward, and never passes delivered.
    lastReadSeq: bigint('last_read_seq', { mode: 'number' }).notNull().default(0),
    // "Clear chat" for me only: messages with seq <= this are hidden from me.
    clearedBeforeSeq: bigint('cleared_before_seq', { mode: 'number' }).notNull().default(0),
    // When the two watermarks above last moved. Lets the UI show "Read 3:45 PM" under the last message.
    lastDeliveredAt: ts('last_delivered_at'),
    lastReadAt: ts('last_read_at'),
    mutedUntil: ts('muted_until'), // the push worker skips this person until then
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.userId] }),
    index('conversation_members_user_idx').on(t.userId), // "my conversations"
    check('conversation_members_read_le_delivered', sql`${t.lastReadSeq} >= 0 AND ${t.lastReadSeq} <= ${t.lastDeliveredSeq}`),
    check('conversation_members_cleared_nonneg', sql`${t.clearedBeforeSeq} >= 0`),
  ],
);

// ---------------------------------------------------------------- calls
// History and state machine of 1:1 calls. The live media (WebRTC) never touches the database.
export const calls = pgTable(
  'calls',
  {
    id: uuid('id').primaryKey(),
    conversationId: uuid('conversation_id').notNull(),
    callerId: uuid('caller_id').notNull(),
    calleeId: uuid('callee_id').notNull(),
    kind: callKindEnum('kind').notNull(),
    state: callStateEnum('state').notNull().default('ringing'),
    clientCallId: uuid('client_call_id').notNull(), // idempotent "start call" retries
    createdAt: createdAt(), // when it started ringing
    answeredAt: ts('answered_at'),
    endedAt: ts('ended_at'),
  },
  (t) => [
    // Both parties must be members of the conversation (the database enforces it).
    foreignKey({
      name: 'calls_caller_member_fk',
      columns: [t.conversationId, t.callerId],
      foreignColumns: [conversationMembers.conversationId, conversationMembers.userId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'calls_callee_member_fk',
      columns: [t.conversationId, t.calleeId],
      foreignColumns: [conversationMembers.conversationId, conversationMembers.userId],
    }).onDelete('cascade'),
    unique('calls_caller_client_uq').on(t.callerId, t.clientCallId),
    check('calls_distinct_parties', sql`${t.callerId} <> ${t.calleeId}`),
    // A live call (ringing or in progress) has no end time; a finished one always has.
    check('calls_live_iff_not_ended', sql`(${t.state} IN ('ringing', 'in_progress')) = (${t.endedAt} IS NULL)`),
    // Only calls that were answered have an answered_at.
    check('calls_answered_iff_connected', sql`(${t.state} IN ('in_progress', 'ended')) = (${t.answeredAt} IS NOT NULL)`),
    check(
      'calls_time_order',
      sql`(${t.answeredAt} IS NULL OR ${t.answeredAt} >= ${t.createdAt})
          AND (${t.endedAt} IS NULL OR ${t.endedAt} >= COALESCE(${t.answeredAt}, ${t.createdAt}))`,
    ),
    // At most one live call per conversation. If both people call each other at the same instant,
    // the second insert fails and the service turns it into "join the existing call".
    uniqueIndex('calls_one_live_per_conversation')
      .on(t.conversationId)
      .where(sql`${t.state} IN ('ringing', 'in_progress')`),
    index('calls_ringing_idx')
      .on(t.createdAt)
      .where(sql`${t.state} = 'ringing'`), // the missed-call timeout sweeper
  ],
);

// ---------------------------------------------------------------- messages
// The conversation timeline. Text, snaps and call events share one numbering (seq), so they sort together.
export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey(),
    conversationId: uuid('conversation_id').notNull(),
    seq: bigint('seq', { mode: 'number' }).notNull(), // 1, 2, 3 ... within this conversation
    senderId: uuid('sender_id').notNull(),
    replyToId: uuid("reply_to_id").references((): AnyPgColumn => messages.id, { onDelete: "set null" }),
    kind: messageKindEnum('kind').notNull(),
    body: text('body'), // text messages only; NULL after the sender unsends it
    // A snap or call message only points at the real thing. State is read from those tables.
    snapId: uuid('snap_id').references(() => snaps.id, { onDelete: 'cascade' }),
    callId: uuid('call_id').references(() => calls.id, { onDelete: 'cascade' }),
    // RESTRICT: a file that a message still uses can never be removed from media_assets.
    mediaId: uuid('media_id').references(() => mediaAssets.id, { onDelete: 'restrict' }),
    clientMsgId: uuid('client_msg_id').notNull(), // idempotent send: a retry returns the same row
    createdAt: createdAt(), // server time only; client clocks are never trusted
    deletedAt: ts('deleted_at'), // unsent: the row stays as a tombstone so seq numbers keep their meaning
    expiresAt: ts('expires_at'), // optional retention; NULL keeps the message until the chat is cleared
  },
  (t) => [
    // The sender must be a member of the conversation (the database enforces it).
    foreignKey({
      name: 'messages_sender_member_fk',
      columns: [t.conversationId, t.senderId],
      foreignColumns: [conversationMembers.conversationId, conversationMembers.userId],
    }).onDelete('cascade'),
    // This unique constraint is also the index that serves "latest messages" and "messages after seq N".
    unique('messages_sender_client_uq').on(t.senderId, t.clientMsgId),
    unique('messages_conversation_snap_uq').on(t.conversationId, t.snapId), // a snap appears once per conversation
    unique('messages_call_uq').on(t.callId),
    unique('messages_media_uq').on(t.mediaId),
    index('messages_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.expiresAt} IS NOT NULL`), // the retention sweeper
    check('messages_seq_positive', sql`${t.seq} >= 1`),
    // Length and blank checks apply whenever there is a body.
    check(
      'messages_body_rules',
      sql`${t.body} IS NULL OR (char_length(${t.body}) BETWEEN 1 AND 4000 AND btrim(${t.body}) <> '')`,
    ),
    check('messages_caption_length', sql`${t.kind} <> 'media' OR ${t.body} IS NULL OR char_length(${t.body}) <= 1000`),
    check('messages_reply_rules', sql`${t.replyToId} IS NULL OR (${t.kind} = 'text' AND ${t.replyToId} <> ${t.id})`),
    // Each kind has exactly the fields it needs, and no others.
    check(
      'messages_kind_shape',
      sql`(${t.kind} = 'text'
             AND ${t.snapId} IS NULL AND ${t.callId} IS NULL AND ${t.mediaId} IS NULL
             AND ((${t.deletedAt} IS NULL AND ${t.body} IS NOT NULL)
               OR (${t.deletedAt} IS NOT NULL AND ${t.body} IS NULL)))
          OR (${t.kind} = 'snap'
             AND ${t.mediaId} IS NULL AND ${t.snapId} IS NOT NULL AND ${t.replyToId} IS NULL AND ${t.callId} IS NULL AND ${t.body} IS NULL AND ${t.deletedAt} IS NULL)
          OR (${t.kind} = 'call'
             AND ${t.mediaId} IS NULL AND ${t.callId} IS NOT NULL AND ${t.replyToId} IS NULL AND ${t.snapId} IS NULL AND ${t.body} IS NULL AND ${t.deletedAt} IS NULL)
          OR (${t.kind} = 'media'
             AND ${t.mediaId} IS NOT NULL AND ${t.snapId} IS NULL AND ${t.callId} IS NULL)`,
    ),
  ],
);

export const messagePlays = pgTable(
  'message_plays',
  {
    conversationId: uuid('conversation_id').notNull(),
    messageId: uuid('message_id').notNull(),
    userId: uuid('user_id').notNull(),
    playedAt: ts('played_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.userId] }), // played twice = still one row
    // The message must be in this conversation, and the person must be a member of it.
    foreignKey({
      name: 'message_plays_message_fk',
      columns: [t.conversationId, t.messageId],
      foreignColumns: [messages.conversationId, messages.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'message_plays_member_fk',
      columns: [t.conversationId, t.userId],
      foreignColumns: [conversationMembers.conversationId, conversationMembers.userId],
    }).onDelete('cascade'),
  ],
);

// ---------------------------------------------------------------- message_saves
// "Save in chat." One row per person per saved message. While a message has at least one save, the
// retention sweeper will not delete it. Visible to both people in the conversation.
export const messageSaves = pgTable(
  'message_saves',
  {
    conversationId: uuid('conversation_id').notNull(),
    messageId: uuid('message_id').notNull(),
    userId: uuid('user_id').notNull(),
    savedAt: ts('saved_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.userId] }), // saving twice = still one row
    foreignKey({
      name: 'message_saves_message_fk',
      columns: [t.conversationId, t.messageId],
      foreignColumns: [messages.conversationId, messages.id],
    }).onDelete('cascade'), // the message is deleted (unsend, retention): its saves go too
    foreignKey({
      name: 'message_saves_member_fk',
      columns: [t.conversationId, t.userId],
      foreignColumns: [conversationMembers.conversationId, conversationMembers.userId],
    }).onDelete('cascade'),
    index('message_saves_conversation_idx').on(t.conversationId, t.savedAt), // the "Saved" list of a chat
  ],
);

// ---------------------------------------------------------------- snap_replays
// A replay is a deliberate second look at a snap you already opened. Each person gets ONE per UTC day,
// on any snap, and only within 24 hours of opening it (the API checks the window). The database
// enforces the daily limit, so two simultaneous taps cannot both succeed.

export const snapReplays = pgTable(
  'snap_replays',
  {
    snapId: uuid('snap_id').notNull(),
    recipientId: uuid('recipient_id').notNull(),
    replayedAt: ts('replayed_at').notNull().defaultNow(),
    // The UTC day of the replay. A plain column filled by default, because a unique index cannot
    // contain a time-zone conversion expression.
    replayDay: date('replay_day', { mode: 'string' }).notNull().default(sql`(now() AT TIME ZONE 'UTC')::date`),
  },
  (t) => [
    primaryKey({ columns: [t.snapId, t.recipientId, t.replayDay] }),
    // It must be a snap this person actually received.
    foreignKey({
      name: 'snap_replays_recipient_fk',
      columns: [t.snapId, t.recipientId],
      foreignColumns: [snapRecipients.snapId, snapRecipients.recipientId],
    }).onDelete('cascade'),
    unique('snap_replays_one_per_day_uq').on(t.recipientId, t.replayDay),
  ],
);

// ---------------------------------------------------------------- media_variants
// Smaller copies of a file, made by a worker after the upload is confirmed. Lists, previews and the
// chat list load these instead of the original. The original stays in media_assets.
//   thumb:  a small image (about 320 px) for photos and video posters in lists
//   poster: the first frame of a video
// Voice notes need no variant: their waveform is already stored on the media row.
export const mediaVariantEnum = pgEnum('media_variant', ['thumb', 'poster']);

export const mediaVariants = pgTable(
  'media_variants',
  {
    mediaId: uuid('media_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    variant: mediaVariantEnum('variant').notNull(),
    storageKey: text('storage_key').notNull().unique(),
    mimeType: text('mime_type').notNull(),
    width: integer('width'),
    height: integer('height'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.mediaId, t.variant] }), // at most one of each variant per file
    check('media_variants_size_positive', sql`${t.sizeBytes} > 0`),
  ],
);
export const deviceCursors = pgTable(
  'device_cursors',
  {
    deviceId: uuid('device_id').notNull(),
    userId: uuid('user_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    ackedSeq: bigint('acked_seq', { mode: 'number' }).notNull().default(0),
    ackedAt: ts('acked_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.deviceId, t.conversationId] }),
    // The device must belong to this user, and this user must be a member of the conversation.
    foreignKey({
      name: 'device_cursors_device_fk',
      columns: [t.deviceId, t.userId],
       foreignColumns: [devices.id, devices.userId],
    }).onDelete('cascade'), // logging a device out removes its cursors; the person's watermark stays
    foreignKey({
      name: 'device_cursors_member_fk',
      columns: [t.conversationId, t.userId],
      foreignColumns: [conversationMembers.conversationId, conversationMembers.userId],
    }).onDelete('cascade'),
    check('device_cursors_acked_nonneg', sql`${t.ackedSeq} >= 0`),
  ],
);


// ---------------------------------------------------------------- row types
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Conversation = typeof conversations.$inferSelect;
export type ConversationMember = typeof conversationMembers.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type Call = typeof calls.$inferSelect;
export type Device = typeof devices.$inferSelect;
export type Friendship = typeof friendships.$inferSelect;
export type MediaAsset = typeof mediaAssets.$inferSelect;
export type Snap = typeof snaps.$inferSelect;
export type SnapRecipient = typeof snapRecipients.$inferSelect;
export type Story = typeof stories.$inferSelect;
export type OutboxEvent = typeof outboxEvents.$inferSelect;