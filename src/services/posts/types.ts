/**
 * Posts + likes. Step 3: Base44 `Post` / `Like` pass-through.
 * Targets: `user_id`→`authorId`, `media_url`→`mediaUrl`, `venue_id`→`venueId`,
 * `created_date`→`createdAt`, `likes_count`→`likesCount`.
 */
export interface Post {
  id: string;
  user_id?: string;
  user_name?: string;
  user_avatar?: string;
  venue_id?: string;
  venue_name?: string;
  event_id?: string;
  media_url?: string;
  caption?: string;
  status?: string;
  likes_count?: number;
  comments_count?: number;
  created_date?: string;
  [k: string]: unknown;
}

export interface LikeRef {
  user_id?: string;
  post_id?: string;
  [k: string]: unknown;
}
