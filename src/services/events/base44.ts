import { table, invokeFn } from '../_base44';
import type { ListParams } from '../_shared';
import type {
  EventRecord, EventArtistLink, CommunityEventRecord, RespondEventArtistAction,
} from './types';

const Events = table<EventRecord>('Event');
const EventArtists = table<EventArtistLink>('EventArtist');
const CommunityEvents = table<CommunityEventRecord>('CommunityEvent');

/* -------- events -------- */
export const listEvents = (params: ListParams = {}): Promise<EventRecord[]> => Events.list(params);
export const getEvent = (id: string): Promise<EventRecord> => Events.get(id);
export const createEvent = (data: Partial<EventRecord>): Promise<EventRecord> => Events.create(data);
export const updateEvent = (id: string, data: Partial<EventRecord>): Promise<EventRecord> =>
  Events.update(id, data);

/* -------- event lineup (EventArtist) -------- */
export const listEventArtists = (params: ListParams = {}): Promise<EventArtistLink[]> =>
  EventArtists.list(params);
export const createEventArtist = (data: Partial<EventArtistLink>): Promise<EventArtistLink> =>
  EventArtists.create(data);

/** Artist side of a lineup booking — server-verified (functions/respondEventArtist.js). */
export const respondEventArtist = (
  args: { eventArtistId: string; action: RespondEventArtistAction },
): Promise<{ event_artist: EventArtistLink }> =>
  invokeFn('respondEventArtist', { event_artist_id: args.eventArtistId, action: args.action });

/* -------- community events -------- */
export const listCommunityEvents = (params: ListParams = {}): Promise<CommunityEventRecord[]> =>
  CommunityEvents.list(params);
export const createCommunityEvent = (
  data: Partial<CommunityEventRecord>,
): Promise<CommunityEventRecord> => CommunityEvents.create(data);
export const updateCommunityEvent = (
  id: string, data: Partial<CommunityEventRecord>,
): Promise<CommunityEventRecord> => CommunityEvents.update(id, data);
