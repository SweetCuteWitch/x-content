// Only the fields of Telegram Bot API objects that the bot uses.

export interface TgUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TgEntity {
  type: string;
  offset: number;
  length: number;
  url?: string;
}

export interface TgMessage {
  message_id: number;
  message_thread_id?: number;
  is_topic_message?: boolean;
  chat: { id: number; type: string };
  from?: TgUser;
  sender_chat?: { id: number; title?: string };
  /** Signature of the admin who published a channel post, when the channel shows signatures. */
  author_signature?: string;
  text?: string;
  caption?: string;
  entities?: TgEntity[];
  caption_entities?: TgEntity[];
  reply_to_message?: { message_id: number };
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  channel_post?: TgMessage;
}

// A post from X, reduced to what the bot shows.

export interface PostAuthor {
  name: string;
  screenName: string;
  url: string;
}

export interface VideoFormat {
  url: string;
  bitrate?: number;
  size?: number;
  width?: number;
  height?: number;
}

export type PostMedia =
  | { kind: "photo"; url: string; width?: number; height?: number }
  | {
      kind: "video" | "gif";
      url: string;
      formats: VideoFormat[];
      thumbnailUrl?: string;
      width?: number;
      height?: number;
      duration?: number;
    };

export interface Post {
  id: string;
  url: string;
  text: string;
  author: PostAuthor;
  likes?: number;
  reposts?: number;
  replies?: number;
  views?: number | null;
  media: PostMedia[];
  /** The quoted post; "unavailable" when it was deleted or is private. */
  quote?: Post | "unavailable";
}
