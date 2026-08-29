/**
 * Business onboarding. Step 3: Base44 `BusinessApplication` pass-through.
 * (Business membership / venue ownership reads are via `venues` + `useActivatedRoles`.)
 * Targets: `owner_id`→`ownerId`, `venue_id`→`venueId`, `admin_feedback`→`adminFeedback`.
 */
export interface BusinessApplication {
  id: string;
  owner_id?: string;
  owner_name?: string;
  owner_email?: string;
  business_name?: string;
  business_type?: string;
  status?: string;
  venue_id?: string;
  admin_feedback?: string;
  submitted_at?: string;
  reviewed_at?: string;
  created_date?: string;
  [k: string]: unknown;
}
