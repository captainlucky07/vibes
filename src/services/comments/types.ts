/** Comments on posts. Step 3: Base44 `Comment` pass-through. */
export interface Comment {
  id: string;
  post_id?: string;
  user_id?: string;
  user_name?: string;
  user_avatar?: string;
  text?: string;
  status?: string;
  created_date?: string;
  [k: string]: unknown;
}
