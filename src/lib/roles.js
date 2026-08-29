export const ACCOUNT_TYPES = [
  { key: 'user', label: 'Customer', desc: 'For normal nightlife users.', role: 'user', route: '/onboarding' },
  { key: 'business', label: 'Business', desc: 'For clubs, lounges, restaurants and other businesses.', role: 'venue_owner', route: '/business/register' },
  { key: 'dj', label: 'DJ / Artist', desc: 'For DJs, musicians, performers and artists.', role: 'dj', route: '/artist/dashboard' },
  { key: 'promoter', label: 'Promoter', desc: 'For people organizing and promoting events.', role: 'promoter', route: '/promoter/dashboard' },
  { key: 'staff', label: 'Service Staff', desc: 'For waiters, waitresses and approved venue staff.', role: 'staff', route: '/staff/dashboard' },
];

export const CUSTOMER_GENRES = [
  'Amapiano', 'Afrobeat/Afrobeats', 'Hip-Hop', 'House', 'Deep House',
  'Gqom', 'R&B', 'Lounge', 'Live Music', 'Other',
];

export const NIGHTLIFE_INTERESTS = [
  'Clubbing', 'Live DJ sets', 'Bottomless brunches', 'Rooftop lounges',
  'Sundowners', 'Concerts', 'Private parties', 'Networking events', 'Date nights',
];

export const BUDGET_OPTIONS = ['Budget-friendly', 'Mid-range', 'Premium', 'Luxury'];

export const VERIFICATION_STATUS_INFO = {
  draft: { label: 'Draft', color: 'text-muted-foreground', bg: 'bg-secondary/60', dot: 'bg-muted-foreground' },
  submitted: { label: 'Submitted', color: 'text-primary', bg: 'bg-primary/15', dot: 'bg-primary' },
  under_review: { label: 'Under Review', color: 'text-gold', bg: 'bg-gold/15', dot: 'bg-gold' },
  more_info: { label: 'More Info Required', color: 'text-gold', bg: 'bg-gold/15', dot: 'bg-gold' },
  approved: { label: 'Approved', color: 'text-emerald-400', bg: 'bg-emerald-400/15', dot: 'bg-emerald-400' },
  verified: { label: 'Verified', color: 'text-emerald-400', bg: 'bg-emerald-400/15', dot: 'bg-emerald-400' },
  pending: { label: 'Pending', color: 'text-primary', bg: 'bg-primary/15', dot: 'bg-primary' },
  rejected: { label: 'Rejected', color: 'text-destructive', bg: 'bg-destructive/15', dot: 'bg-destructive' },
  suspended: { label: 'Suspended', color: 'text-destructive', bg: 'bg-destructive/15', dot: 'bg-destructive' },
  none: { label: 'Not Applied', color: 'text-muted-foreground', bg: 'bg-secondary/60', dot: 'bg-muted-foreground' },
};

export const VERIFICATION_BADGES = {
  business: { label: 'Verified Business', icon: 'Building2' },
  artist: { label: 'Verified Artist', icon: 'Music2' },
  promoter: { label: 'Verified Promoter', icon: 'Megaphone' },
  staff: { label: 'Verified Staff', icon: 'Users' },
};

export const BUSINESS_TYPES = [
  { value: 'club', label: 'Club' },
  { value: 'lounge', label: 'Lounge' },
  { value: 'restaurant', label: 'Restaurant' },
  { value: 'bar', label: 'Bar' },
  { value: 'brand', label: 'Brand' },
  { value: 'promotion', label: 'Promotion Company' },
  { value: 'other', label: 'Other' },
];

export const STAFF_SPECIALTIES = [
  'Waiter', 'Waitress', 'Bartender', 'Host', 'VIP Service', 'Bottle Service',
  'Security', 'Door', 'Promotions', 'Events',
];

export function statusInfo(status) {
  return VERIFICATION_STATUS_INFO[status] || VERIFICATION_STATUS_INFO.none;
}
