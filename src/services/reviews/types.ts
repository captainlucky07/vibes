/** Venue reviews. Step 3: Base44 `Review` pass-through. */
export interface Review {
  id: string;
  venue_id?: string;
  user_id?: string;
  rating?: number;
  body?: string;
  status?: string;
  created_date?: string;
  [k: string]: unknown;
}
