import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type {
  EventRecord, EventArtistLink, CommunityEventRecord, RespondEventArtistAction,
} from './types';

export const {
  listEvents, getEvent, createEvent, updateEvent,
  listEventArtists, createEventArtist, respondEventArtist,
  listCommunityEvents, createCommunityEvent, updateCommunityEvent,
} = resolve('events', { base44, supabase });
