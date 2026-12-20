import 'dotenv/config';
import express from 'express';
import session from 'express-session';
import passport from 'passport';
import { Strategy as SteamStrategy } from 'passport-steam';
import { Strategy as DiscordStrategy } from 'passport-discord';
import path from 'path';

import { createClient } from '@supabase/supabase-js';
import screenshotHandler from './api/screenshots.js';
import leaderboardsHandler from './api/leaderboards.js';
import gamesHandler from './api/games.js';
import teamsHandler from './api/teams.js';
import steamgiftsHandler from './api/steamgifts.js';
import { savePreviousEventAndResetTeams } from './api/events.js';

let supabaseClient: any = null;

async function fetchAllRows<T = any>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  pageSize: number = 1000
): Promise<{ data: T[]; error: any }> {
  const allRows: T[] = [];
  let from = 0;
  while (true) {
    const to = from + pageSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) return { data: allRows, error };
    if (!data || data.length === 0) break;
    allRows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return { data: allRows, error: null };
}

function toNumericGameId(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).trim().replace(/^steam_/, '');
  if (!/^\d+$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isSafeInteger(num) || num <= 0 || num > 2147483647) return null;
  return num;
}

async function forceRecalculateEventWinner(supabase: any, eventId: string) {
  try {
    const { data: event } = await supabase
      .from('events')
      .select('id, is_active, description')
      .eq('id', eventId)
      .maybeSingle();

    if (!event) return;

    // Fetch verified submissions for this event or null event_id
    const { data: verifiedSubs } = await fetchAllRows((from, to) =>
      supabase
        .from('submissions')
        .select('user_id, points, calculated_score')
        .or(`event_id.eq.${eventId},event_id.is.null`)
        .eq('status', 'verified')
        .range(from, to)
    );

    const { data: uets } = await supabase
      .from('user_event_teams')
      .select('steamid, team')
      .eq('event_id', eventId);

    const uetMap = new Map<string, string>();
    (uets || []).forEach((u: any) => uetMap.set(u.steamid, u.team));

    const { data: profiles } = await supabase
      .from('profiles')
      .select('steamid, team');
    const profMap = new Map<string, string>();
    (profiles || []).forEach((p: any) => profMap.set(p.steamid, p.team));

    const teamPoints: Record<string, number> = { blue: 0, green: 0, purple: 0, red: 0 };
    (verifiedSubs || []).forEach((sub: any) => {
      if (sub.user_id === 'system_notification') return;
      let team: string | null = null;
      if (sub.user_id?.startsWith('team_pts_')) {
        team = sub.user_id.substring('team_pts_'.length);
      } else {
        team = uetMap.get(sub.user_id) || profMap.get(sub.user_id) || null;
      }
      const pts = Number(sub.points !== undefined && sub.points !== null ? sub.points : sub.calculated_score) || 0;
      if (team && teamPoints[team] !== undefined) {
        teamPoints[team] += pts;
      }
    });

    let maxPts = -1;
    let bestTeam: string | null = null;
    for (const t in teamPoints) {
      if (teamPoints[t] > maxPts && teamPoints[t] > 0) {
        maxPts = teamPoints[t];
        bestTeam = t;
      }
    }

    if (bestTeam) {
      const updatedDesc = event.description
        ? (event.description.includes('<!--WINNER:')
            ? event.description.replace(/<!--WINNER:.*?-->/, `<!--WINNER:${bestTeam}-->`)
            : `${event.description}\n<!--WINNER:${bestTeam}-->`)
        : `<!--WINNER:${bestTeam}-->`;

      await supabase
        .from('events')
        .update({ winner_team: bestTeam, description: updatedDesc })
        .eq('id', eventId);
      console.log(`[Backfill] Updated winner for event ${eventId} to ${bestTeam}`);
    }
  } catch (err) {
    console.error('[RecalculateWinner] Error:', err);
  }
}

async function backfillSubmissionEventIds(supabase: any) {
  if (!supabase) return;
  try {
    console.log('[Backfill] Checking if submissions need event_id backfilling...');
    const { data: events, error: eventsErr } = await supabase
      .from('events')
      .select('id, start_date, end_date, is_active')
      .order('start_date', { ascending: true });

    if (eventsErr || !events || events.length === 0) {
      console.log('[Backfill] No events found.');
      return;
    }

    const activeEvent = events.find((e: any) => e.is_active) || events[events.length - 1];

    const { data: nullSubs, error: subsErr } = await fetchAllRows((from, to) =>
      supabase
        .from('submissions')
        .select('id, created_at, user_id')
        .is('event_id', null)
        .range(from, to)
    );

    if (subsErr) {
      console.error('[Backfill] Error querying null event_id submissions:', subsErr);
      return;
    }

    if (nullSubs && nullSubs.length > 0) {
      console.log(`[Backfill] Found ${nullSubs.length} submissions with null event_id. Backfilling...`);
      for (const sub of nullSubs) {
        if (sub.user_id === 'system_notification') continue;
        let matchedEventId = activeEvent ? activeEvent.id : events[0].id;

        if (sub.created_at && events.length > 1) {
          const subDate = new Date(sub.created_at).getTime();
          for (let i = 0; i < events.length; i++) {
            const ev = events[i];
            const start = new Date(ev.start_date).getTime();
            const end = ev.end_date ? new Date(ev.end_date).getTime() : Date.now();
            if (subDate >= start && subDate <= end) {
              matchedEventId = ev.id;
              break;
            }
          }
        }

        await supabase
          .from('submissions')
          .update({ event_id: matchedEventId })
          .eq('id', sub.id);
      }
      console.log('[Backfill] Successfully backfilled submission event_ids.');
    } else {
      console.log('[Backfill] All submissions already have an event_id.');
    }

    // Only automatically recalculate winner for the currently active event on startup
    if (activeEvent && activeEvent.is_active) {
      await forceRecalculateEventWinner(supabase, activeEvent.id);
    }
  } catch (err) {
    console.error('[Backfill] Error in backfillSubmissionEventIds:', err);
  }
}

async function backfillEventTeams(supabase: any) {
  if (!supabase) return;
  try {
    console.log('[Backfill] Checking if user_event_teams needs backfilling...');

    // First do a quick check query to see if the table exists
    const { error: tableCheckErr } = await supabase
      .from('user_event_teams')
      .select('steamid, event_id')
      .limit(1);

    if (tableCheckErr) {
      if (String(tableCheckErr.message || '').includes('does not exist') || tableCheckErr.code === '42P01') {
        console.warn('⚠️ [Backfill Warning] Table "user_event_teams" does not exist in Supabase yet. Please execute the SQL creation script in your Supabase SQL Editor.');
        return;
      }
      console.error('[Backfill] Error during table presence check:', tableCheckErr);
      return;
    }

    // Fetch existing records from user_event_teams so we NEVER overwrite existing admin choices
    const { data: existingUets } = await supabase
      .from('user_event_teams')
      .select('steamid, event_id');

    const existingUetSet = new Set<string>();
    (existingUets || []).forEach((u: any) => {
      if (u.steamid && u.event_id) {
        existingUetSet.add(`${u.steamid}_${u.event_id}`);
      }
    });

    // 1. Fetch all submissions (paginated) to map user_id -> event_id
    const { data: subs, error: subsError } = await fetchAllRows((from, to) =>
      supabase
        .from('submissions')
        .select('user_id, event_id')
        .range(from, to)
    );
      
    if (subsError) {
      console.error('[Backfill] Error fetching submissions:', subsError);
      return;
    }
    
    // 2. Fetch all profiles to get their current team as the initial default for missing entries
    const { data: profiles, error: profsError } = await supabase
      .from('profiles')
      .select('steamid, team');
      
    if (profsError) {
      console.error('[Backfill] Error fetching profiles:', profsError);
      return;
    }
    
    const profileTeamMap = new Map<string, string>();
    (profiles || []).forEach((p: any) => {
      if (p.steamid && p.team) {
        profileTeamMap.set(p.steamid, p.team);
      }
    });

    // 3. For each unique combination of user_id and event_id in submissions, ONLY insert if missing
    const uniqueUserEvents = new Set<string>();
    const toInsert: any[] = [];
    
    (subs || []).forEach((sub: any) => {
      if (!sub.user_id || !sub.event_id) return;
      if (sub.user_id.startsWith('team_pts_') || sub.user_id === 'system_notification') return;
      
      const key = `${sub.user_id}_${sub.event_id}`;
      // CRITICAL: NEVER overwrite existing user_event_teams set by admins
      if (!existingUetSet.has(key) && !uniqueUserEvents.has(key)) {
        uniqueUserEvents.add(key);
        const currentTeam = profileTeamMap.get(sub.user_id);
        if (currentTeam) {
          toInsert.push({
            steamid: sub.user_id,
            event_id: sub.event_id,
            team: currentTeam
          });
        }
      }
    });
    
    // 4. Also map current profiles to the active event if they don't have records yet
    const { data: activeEvent } = await supabase
      .from('events')
      .select('id')
      .eq('is_active', true)
      .maybeSingle();
      
    if (activeEvent) {
      (profiles || []).forEach((p: any) => {
        if (!p.steamid || !p.team) return;
        const key = `${p.steamid}_${activeEvent.id}`;
        if (!existingUetSet.has(key) && !uniqueUserEvents.has(key)) {
          uniqueUserEvents.add(key);
          toInsert.push({
            steamid: p.steamid,
            event_id: activeEvent.id,
            team: p.team
          });
        }
      });
    }

    if (toInsert.length > 0) {
      console.log(`[Backfill] Preparing to insert ${toInsert.length} missing user event-team relations...`);
      for (let i = 0; i < toInsert.length; i += 100) {
        const chunk = toInsert.slice(i, i + 100);
        const { error: upsertErr } = await supabase
          .from('user_event_teams')
          .upsert(chunk, { onConflict: 'steamid,event_id' });
          
        if (upsertErr) {
          console.error('[Backfill] Batch insert error:', upsertErr);
        }
      }
      console.log('[Backfill] Completed successfully.');
    } else {
      console.log('[Backfill] All user event teams up to date.');
    }
  } catch (err) {
    console.error('[Backfill] Unexpected error running backfill:', err);
  }
}

async function snapshotEventTeams(supabase: any, eventId: string) {
  if (!supabase || !eventId) return;
  try {
    const { data: profiles } = await supabase.from('profiles').select('steamid, team');
    if (!profiles || profiles.length === 0) return;

    const { data: existingUets } = await supabase
      .from('user_event_teams')
      .select('steamid, team')
      .eq('event_id', eventId);

    const existingMap = new Map<string, string>();
    (existingUets || []).forEach((u: any) => {
      if (u.steamid) existingMap.set(u.steamid, u.team);
    });

    const rowsToUpsert: any[] = [];
    profiles.forEach((p: any) => {
      if (!p.steamid) return;
      const teamToSave = existingMap.get(p.steamid) || (p.team && p.team !== 'none' ? p.team : null);
      if (teamToSave && teamToSave !== 'none') {
        rowsToUpsert.push({
          steamid: String(p.steamid),
          event_id: String(eventId),
          team: teamToSave
        });
      }
    });

    if (rowsToUpsert.length > 0) {
      const { error } = await supabase
        .from('user_event_teams')
        .upsert(rowsToUpsert, { onConflict: 'steamid,event_id' });
      if (error) {
        console.warn(`[SnapshotEventTeams] Error saving event teams for ${eventId}:`, error.message);
      } else {
        console.log(`[SnapshotEventTeams] Successfully snapshotted ${rowsToUpsert.length} user event teams for event ${eventId}`);
      }
    }
  } catch (err) {
    console.error(`[SnapshotEventTeams] Exception for event ${eventId}:`, err);
  }
}

function getSupabase() {
  if (!supabaseClient) {
    const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_KEY;
    
    if (!url || !key) {
      console.warn('Supabase credentials missing. Session persistence and profile sync will fail.');
      return null;
    }
    
    console.log('Initializing Supabase client with URL:', url.substring(0, 10) + '...');
    supabaseClient = createClient(url, key);

    // Run backfill asynchronously
    setTimeout(() => {
      backfillSubmissionEventIds(supabaseClient)
        .then(() => backfillEventTeams(supabaseClient))
        .catch(err => {
          console.error('[Backfill] Failed:', err);
        });
    }, 1000);
  }
  return supabaseClient;
}

function isUuid(val: string): boolean {
  if (!val || typeof val !== 'string') return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

function buildProfileOrFilter(key: string): string {
  if (!key) return 'steamid.eq.none';
  const cleanDiscordId = key.startsWith('discord_') ? key.replace('discord_', '') : key;
  const prefixedDiscordId = `discord_${cleanDiscordId}`;
  if (isUuid(key)) {
    return `id.eq.${key},steamid.eq.${key},discord_id.eq.${key},discord_id.eq.${cleanDiscordId},steam_name.ilike.${key},discord_name.ilike.${key}`;
  }
  return `steamid.eq.${key},steamid.eq.${prefixedDiscordId},discord_id.eq.${key},discord_id.eq.${cleanDiscordId},steam_name.ilike.${key},discord_name.ilike.${key}`;
}

import util from 'util';
import { execFile } from 'child_process';
const execFilePromise = util.promisify(execFile);

interface SubmissionNotesMeta {
  hasNoAchievements: boolean;
  level?: number;
  userNotes: string;
  adminName?: string;
  adminId?: string;
  adminEditNote?: string;
  adminEditedBy?: string;
  adminEditedAt?: string;
}

function parseNotesMeta(notes: string): SubmissionNotesMeta {
  if (notes && typeof notes === 'string') {
    const trimmed = notes.trim();
    const startIdx = trimmed.indexOf('__META_START__');
    if (startIdx !== -1) {
      const endIdx = trimmed.indexOf('__META_END__', startIdx);
      if (endIdx !== -1) {
        try {
          const jsonStr = trimmed.slice(startIdx + '__META_START__'.length, endIdx);
          const meta = JSON.parse(jsonStr);
          const userNotes = (trimmed.slice(0, startIdx) + trimmed.slice(endIdx + '__META_END__'.length)).trim();
          return {
            hasNoAchievements: !!meta.hasNoAchievements,
            level: meta.level,
            userNotes,
            adminName: meta.adminName,
            adminId: meta.adminId,
            adminEditNote: typeof meta.adminEditNote === 'string' ? meta.adminEditNote : undefined,
            adminEditedBy: typeof meta.adminEditedBy === 'string' ? meta.adminEditedBy : undefined,
            adminEditedAt: typeof meta.adminEditedAt === 'string' ? meta.adminEditedAt : undefined
          };
        } catch (e) {
          // Fallback
        }
      }
    }
  }
  return {
    hasNoAchievements: false,
    level: undefined,
    userNotes: notes || ''
  };
}

function serializeNotesMeta(
  hasNoAchievements: boolean,
  level: number | undefined,
  userNotes: string,
  adminName?: string,
  adminId?: string,
  adminEditNote?: string,
  adminEditedBy?: string,
  adminEditedAt?: string
): string {
  const cleanEditNote = typeof adminEditNote === 'string' ? adminEditNote.trim() : '';
  const metaObj: Record<string, any> = {};
  if (hasNoAchievements) {
    metaObj.hasNoAchievements = true;
    if (level !== undefined) metaObj.level = level;
  }
  if (adminName) metaObj.adminName = adminName;
  if (adminId) metaObj.adminId = adminId;
  if (cleanEditNote) {
    metaObj.adminEditNote = cleanEditNote;
    if (adminEditedBy) metaObj.adminEditedBy = adminEditedBy;
    if (adminEditedAt) metaObj.adminEditedAt = adminEditedAt;
  }
  if (Object.keys(metaObj).length > 0) {
    return `__META_START__${JSON.stringify(metaObj)}__META_END__${userNotes}`;
  }
  return userNotes;
}

function calculateNonAchievementPoints(level: number, hoursPlayed: number, hltbMain: number, hltbExtras: number, completionStatus: string): number {
  let basePoints = 20;
  if (hoursPlayed >= 50) {
    basePoints = 200;
  } else if (hoursPlayed >= 25) {
    basePoints = 100;
  } else if (hoursPlayed >= 15) {
    basePoints = 75;
  } else if (hoursPlayed >= 8) {
    basePoints = 40;
  } else {
    basePoints = 20;
  }

  if (level === 0) {
    return Math.round(basePoints * 0.1);
  } else if (level === 1) {
    return Math.round(basePoints * 0.4);
  } else { // Level 2
    const bonus = completionStatus === 'completed' ? 20 : 0;
    return basePoints + bonus;
  }
}

function computeSubmissionPoints(sub: any): number {
  if (!sub) return 0;

  // Manual/system entries
  if (sub.game_name === 'Screenshot Points' || sub.game_name === 'Bingo Points' || sub.game_name === 'Team Award' || sub.platform === 'System') {
    return Number(sub.points !== undefined && sub.points !== null ? sub.points : sub.calculated_score) || 0;
  }

  // Hours
  const hours = Number(sub.hours_during || 0);
  const hoursBefore = Number(sub.hours_before || 0);
  const adjustedHours = Math.max(0, hours - hoursBefore);

  // Multiplier
  let calcMultiplier = Number(sub.multiplier || 0);
  if (!calcMultiplier || calcMultiplier <= 0) {
    if (adjustedHours < 8) calcMultiplier = 1.0;
    else if (adjustedHours < 15) calcMultiplier = 2.0;
    else if (adjustedHours < 25) calcMultiplier = 3.0;
    else calcMultiplier = 4.0;
  }

  const meta = parseNotesMeta(sub.notes || '');
  const isBeatenPrev = sub.beaten_previous === 'yes';
  const effectiveStatus = (sub.completion_status === 'beaten' && isBeatenPrev) ? 'unfinished' : (sub.completion_status || 'unfinished');

  if (meta.hasNoAchievements) {
    const initialLvl = meta.level !== undefined ? meta.level : 2;
    return calculateNonAchievementPoints(initialLvl, adjustedHours, 0, 0, effectiveStatus);
  }

  const achievements = Number(sub.achievements_during || 0);
  let bonus = 0;
  if (effectiveStatus === 'completed') {
    bonus = 30;
  } else if (effectiveStatus === 'beaten') {
    bonus = 15;
  }

  let calcPoints = Math.round(achievements * calcMultiplier) + bonus;

  if (calcPoints === 0 && (Number(sub.calculated_score) > 0 || Number(sub.points) > 0)) {
    calcPoints = Number(sub.calculated_score || sub.points || 0);
  }

  return Math.max(0, calcPoints);
}

// Helper to extract authenticated user from Passport session, headers, query, or body
async function getAuthUser(req: any, supabase?: any) {
  // 1. Passport session
  if (req && (req as any).user) {
    const sessionUser = (req as any).user;
    if (sessionUser.isAdmin || sessionUser.role === 'admin' || sessionUser.role === 'admins' || sessionUser.role === 'owner') {
      return sessionUser;
    }
    // If session user exists but lacks admin flag/role, enrich from profiles table
    if (supabase) {
      const sId = sessionUser.id || sessionUser.steamid || sessionUser.steam_id || sessionUser.discord_id;
      if (sId) {
        try {
          const { data: dbProfile } = await supabase
            .from('profiles')
            .select('*')
            .or(buildProfileOrFilter(String(sId)))
            .maybeSingle();
          if (dbProfile) {
            return {
              ...dbProfile,
              ...sessionUser,
              id: dbProfile.id || sessionUser.id,
              steamid: dbProfile.steamid || sessionUser.steamid,
              role: dbProfile.role,
              isAdmin: dbProfile.role === 'admin' || dbProfile.role === 'admins' || dbProfile.role === 'owner'
            };
          }
        } catch (e) {
          // ignore
        }
      }
    }
    return sessionUser;
  }

  // 1.5. Authorization header (Bearer Supabase access token)
  if (req && req.headers) {
    const authHeader = req.headers['authorization'] || req.headers['Authorization'];
    if (authHeader && typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ') && supabase) {
      try {
        const token = authHeader.substring(7).trim();
        const { data: { user: sbUser }, error: sbErr } = await supabase.auth.getUser(token);
        if (sbUser && !sbErr) {
          const candIds = [
            sbUser.id,
            sbUser.user_metadata?.provider_id,
            sbUser.user_metadata?.sub,
            sbUser.email
          ].filter(Boolean);

          for (const cand of candIds) {
            const { data: profile } = await supabase
              .from('profiles')
              .select('*')
              .or(buildProfileOrFilter(String(cand)))
              .maybeSingle();

            const isSbAdmin = profile?.role === 'admin' || profile?.role === 'admins' || profile?.role === 'owner';
            if (profile && isSbAdmin) {
              return {
                id: profile.id || sbUser.id,
                steamid: profile?.steamid || null,
                steamId: profile?.steamid || null,
                steam_id: profile?.steamid || null,
                discord_id: profile?.discord_id || sbUser.user_metadata?.provider_id || sbUser.id,
                role: profile.role,
                isAdmin: true,
                ...profile
              };
            }
          }
          // If token user is not an admin, don't return early; allow headers/body check to identify admin
        }
      } catch (tokenErr) {
        // ignore invalid token
      }
    }
  }

  const isValidId = (val: any) => typeof val === 'string' && val.trim() !== '' && val.trim() !== 'null' && val.trim() !== 'undefined';

  // 2. Request headers sent by frontend
  if (req && req.headers) {
    const rawUserId = isValidId(req.headers['x-user-id']) ? String(req.headers['x-user-id']).trim() : null;
    const rawSteamId = isValidId(req.headers['x-steam-id']) ? String(req.headers['x-steam-id']).trim() : null;
    const rawDiscordId = isValidId(req.headers['x-discord-id']) ? String(req.headers['x-discord-id']).trim() : null;
    const rawAdminId = isValidId(req.headers['x-admin-id']) ? String(req.headers['x-admin-id']).trim() : null;
    const rawAdminName = isValidId(req.headers['x-admin-name']) ? String(req.headers['x-admin-name']).trim() : null;

    const steamId = rawSteamId && /^\d{15,20}$/.test(rawSteamId) ? rawSteamId : null;
    const discordId = rawDiscordId ? rawDiscordId.replace('discord_', '') : null;
    const userId = rawUserId || rawAdminId || steamId || (discordId ? `discord_${discordId}` : null) || rawAdminName;

    if (userId || steamId || discordId || rawAdminName) {
      const isUserIdSteam = typeof userId === 'string' && /^\d{15,20}$/.test(userId);
      const effectiveSteamId = steamId || (isUserIdSteam ? userId : null);
      const cleanDiscord = discordId || (!isUserIdSteam && userId && userId.startsWith('discord_') ? userId.replace('discord_', '') : null);
      const effectiveUserId = userId || effectiveSteamId || (cleanDiscord ? `discord_${cleanDiscord}` : null) || rawAdminName;

      let userObj: any = {
        id: effectiveUserId,
        steamid: effectiveSteamId,
        steamId: effectiveSteamId,
        steam_id: effectiveSteamId,
        discord_id: cleanDiscord,
        provider: effectiveSteamId ? 'steam' : 'discord'
      };

      if (supabase && effectiveUserId) {
        try {
          const { data: dbProfile } = await supabase
            .from('profiles')
            .select('*')
            .or(buildProfileOrFilter(String(effectiveUserId)))
            .maybeSingle();

          if (dbProfile) {
            userObj = {
              ...dbProfile,
              ...userObj,
              id: dbProfile.id || effectiveUserId,
              steamid: dbProfile.steamid || effectiveSteamId,
              steamId: dbProfile.steamid || effectiveSteamId,
              steam_id: dbProfile.steamid || effectiveSteamId,
              role: dbProfile.role,
              isAdmin: dbProfile.role === 'admin' || dbProfile.role === 'admins' || dbProfile.role === 'owner'
            };
          }
        } catch (e) {
          // ignore
        }
      }

      return userObj;
    }
  }

  // 3. Query params or body
  if (req) {
    const rawParam = (isValidId(req.query?.adminId) && req.query.adminId) ||
                     (isValidId(req.query?.userId) && req.query.userId) ||
                     (isValidId(req.query?.steamId) && req.query.steamId) ||
                     (isValidId(req.query?.discordId) && req.query.discordId) ||
                     (isValidId(req.body?.adminId) && req.body.adminId) ||
                     (isValidId(req.body?.userId) && req.body.userId) ||
                     (isValidId(req.body?.steamId) && req.body.steamId) ||
                     (isValidId(req.body?.steamid) && req.body.steamid) ||
                     (isValidId(req.body?.discordId) && req.body.discordId);

    if (rawParam && typeof rawParam === 'string' && rawParam.trim() !== '') {
      const cleanId = rawParam.trim();
      const isNumeric = /^\d{15,20}$/.test(cleanId);
      const discordClean = !isNumeric && cleanId.startsWith('discord_') ? cleanId.replace('discord_', '') : null;
      let userObj: any = {
        id: cleanId,
        steamid: isNumeric ? cleanId : null,
        steamId: isNumeric ? cleanId : null,
        discord_id: discordClean,
        provider: isNumeric ? 'steam' : 'discord'
      };

      if (supabase) {
        try {
          const { data: dbProfile } = await supabase
            .from('profiles')
            .select('*')
            .or(buildProfileOrFilter(cleanId))
            .maybeSingle();

          if (dbProfile) {
            userObj = {
              ...dbProfile,
              ...userObj,
              role: dbProfile.role,
              isAdmin: dbProfile.role === 'admin' || dbProfile.role === 'admins' || dbProfile.role === 'owner'
            };
          }
        } catch (e) {
          // ignore
        }
      }
      return userObj;
    }
  }

  // 4. Fallback for demo mode
  if (req && req.query && req.query.demo === 'true') {
    return {
      id: '76561198117650232',
      steamid: '76561198117650232',
      steamId: '76561198117650232',
      displayName: 'Demo User',
      isAdmin: true,
      role: 'admin'
    };
  }

  return null;
}

// Helper for Steam API calls with database caching
async function resolveSteamId(currentUser: any, supabase: any): Promise<string | null> {
  if (!currentUser) return null;

  const isNumericId = (val: any) => typeof val === 'string' && /^\d{15,20}$/.test(val);

  // 1. Check explicit steam properties on currentUser object
  if (currentUser.steamid && isNumericId(String(currentUser.steamid))) return String(currentUser.steamid);
  if (currentUser.steam_id && isNumericId(String(currentUser.steam_id))) return String(currentUser.steam_id);
  if (currentUser.steamId && isNumericId(String(currentUser.steamId))) return String(currentUser.steamId);

  // 2. Check if currentUser.id itself is a 17-digit numeric Steam ID
  if (currentUser.id && isNumericId(String(currentUser.id))) return String(currentUser.id);

  // 3. If provider is steam, currentUser.id is likely steam id
  if (currentUser.provider === 'steam' && isNumericId(String(currentUser.id))) {
    return String(currentUser.id);
  }

  // 4. Look up profile in Supabase using currentUser's discord_id or user.id
  if (supabase) {
    const discordId = currentUser.discord_id || currentUser.discordId || (currentUser.provider === 'discord' ? currentUser.id : null);
    if (discordId) {
      const cleanDiscId = String(discordId).replace('discord_', '');
      const { data: profile } = await supabase
        .from('profiles')
        .select('steamid')
        .or(`discord_id.eq.${cleanDiscId},discord_id.eq.${discordId},steamid.eq.${discordId}`)
        .maybeSingle();
      if (profile?.steamid && isNumericId(String(profile.steamid))) {
        return String(profile.steamid);
      }
    }

    if (currentUser.id) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('steamid')
        .eq('id', String(currentUser.id))
        .maybeSingle();
      if (profile?.steamid && isNumericId(String(profile.steamid))) {
        return String(profile.steamid);
      }
    }
  }

  // 5. Fallback to any numeric ID if steamid property exists
  const fallback = currentUser.steamid || currentUser.steam_id || currentUser.steamId || currentUser.id;
  if (fallback && String(fallback) !== 'undefined' && String(fallback) !== 'null' && isNumericId(String(fallback))) {
    return String(fallback);
  }

  return null;
}

// Helper to resolve Steam ID from 17-digit number, profile URL, or vanity URL name
async function resolveInputSteamId(rawInput: string): Promise<string | null> {
  if (!rawInput) return null;
  const clean = rawInput.trim();
  
  if (/^\d{17}$/.test(clean)) return clean;
  
  const profileUrlMatch = clean.match(/\/profiles\/(\d{17})/);
  if (profileUrlMatch) return profileUrlMatch[1];
  
  let vanityName = clean;
  const idUrlMatch = clean.match(/\/id\/([^\/]+)/);
  if (idUrlMatch) vanityName = idUrlMatch[1];
  
  try {
    const apiKey = process.env.STEAM_API_KEY;
    if (apiKey && apiKey !== 'DUMMY_KEY') {
      const res = await fetch(`https://api.steampowered.com/ISteamUser/ResolveVanityURL/v0001/?key=${apiKey}&vanityurl=${encodeURIComponent(vanityName)}`);
      if (res.ok) {
        const data = await res.json();
        if (data?.response?.result === 1 && data?.response?.steamid) {
          return data.response.steamid;
        }
      }
    }
  } catch (err) {
    console.warn('Vanity URL resolution failed:', err);
  }
  
  return null;
}

async function fetchSteamOwnedGames(steamId: string, supabase: any) {
  if (!supabase) return null;
  
  // 1. Check database cache first
  const cacheMinutes = 60; // Cache for 1 hour
  const { data: profile } = await supabase
    .from('profiles')
    .select('owned_games, steam_updated_at')
    .eq('steamid', steamId)
    .maybeSingle();

  if (profile?.owned_games && Array.isArray(profile.owned_games) && profile.owned_games.length > 0 && profile?.steam_updated_at) {
    const updatedAt = new Date(profile.steam_updated_at).getTime();
    if (Date.now() - updatedAt < cacheMinutes * 60 * 1000) {
      console.log(`[Steam Cache] Using DB cache for ${steamId}`);
      return profile.owned_games;
    }
  }

  const apiKey = process.env.STEAM_API_KEY;
  if (!apiKey) {
    console.warn('[Steam API] STEAM_API_KEY is not configured in environment.');
    return (profile?.owned_games && Array.isArray(profile.owned_games)) ? profile.owned_games : null;
  }
  
  try {
    console.log(`[Steam API] Fetching owned games for ${steamId}`);
    const response = await fetch(`https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/?key=${apiKey}&steamid=${steamId}&format=json&include_appinfo=1&include_played_free_games=1`);
    if (!response.ok) {
      console.error(`[Steam API] Error HTTP ${response.status} when fetching owned games for ${steamId}`);
      return (profile?.owned_games && Array.isArray(profile.owned_games)) ? profile.owned_games : null;
    }
    const data: any = await response.json();
    const games = data.response?.games || [];
    
    // Update database cache
    if (Array.isArray(games) && games.length > 0) {
      await supabase.from('profiles').update({
        owned_games: games,
        steam_updated_at: new Date().toISOString()
      }).eq('steamid', steamId);
    }
    
    return games;
  } catch (err) {
    console.error('Steam Owned Games Fetch Failed:', err);
    return (profile?.owned_games && Array.isArray(profile.owned_games)) ? profile.owned_games : null;
  }
}

async function fetchSteamAchievementCountForUser(steamId: string, appId: number | string) {
  const apiKey = process.env.STEAM_API_KEY;
  if (!apiKey) return 0;
  
  try {
    console.log(`[Steam API] Fetching user achievements for App ID ${appId} and user ${steamId}`);
    const response = await fetch(`https://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v0001/?appid=${appId}&key=${apiKey}&steamid=${steamId}`);
    const data: any = await response.json();
    
    if (data.playerstats?.success) {
      const achievements = data.playerstats.achievements || [];
      return achievements.filter((a: any) => a.achieved === 1).length;
    }
    return 0;
  } catch (err) {
    console.error(`Failed to fetch user achievements for App ID ${appId}:`, err);
    return 0;
  }
}

async function fetchSteamAchievementCount(appId: number | string): Promise<number> {
  const numericAppId = String(appId).replace(/^steam_/, '').trim();
  if (!numericAppId || !/^\d+$/.test(numericAppId)) return 0;

  // 1. Try Steam Store appdetails API (no API key required, reliable for all public store games)
  try {
    const res = await fetch(`https://store.steampowered.com/api/appdetails?appids=${numericAppId}`);
    if (res.ok) {
      const data: any = await res.json();
      if (data && data[numericAppId]?.success) {
        const total = data[numericAppId].data?.achievements?.total;
        if (typeof total === 'number' && total >= 0) {
          return total;
        }
      }
    }
  } catch (err) {
    console.warn(`[Steam Store] appdetails achievements lookup failed for App ID ${numericAppId}:`, err);
  }

  // 2. Fall back to Steam Web API if STEAM_API_KEY is configured
  const apiKey = process.env.STEAM_API_KEY;
  if (!apiKey) return 0;
  
  try {
    console.log(`[Steam API] Fetching achievements schema for App ID ${numericAppId}`);
    const response = await fetch(`https://api.steampowered.com/ISteamUserStats/GetSchemaForGame/v2/?key=${apiKey}&appid=${numericAppId}`);
    if (response.ok) {
      const data: any = await response.json();
      const achievements = data.game?.availableGameStats?.achievements || [];
      return achievements.length;
    }
  } catch (err) {
    console.error(`Failed to fetch achievements for App ID ${numericAppId}:`, err);
  }
  return 0;
}

const getAndSyncGameData = async (supabase: any, title: string, gameId: string, image: string, steamAppId?: number | string) => {
    const numericSteamAppId = toNumericGameId(steamAppId);
    const numericGameId = toNumericGameId(gameId);
    const resolvedNumericId = numericGameId ?? numericSteamAppId;
    const safeGameId = resolvedNumericId !== null
      ? String(resolvedNumericId)
      : (gameId && String(gameId) !== 'undefined' && String(gameId) !== 'null' && String(gameId).trim() !== '')
        ? String(gameId).trim()
        : `custom_${Date.now()}`;

    // 1. Check if game already exists in our 'games' table (integer columns only)
    let existingGame: any = null;
    if (resolvedNumericId !== null) {
      const orParts = [`id.eq.${resolvedNumericId}`];
      if (numericSteamAppId !== null) {
        orParts.push(`steam_appid.eq.${numericSteamAppId}`);
      } else {
        orParts.push(`steam_appid.eq.${resolvedNumericId}`);
      }
      const { data } = await supabase
        .from('games')
        .select('*')
        .or(Array.from(new Set(orParts)).join(','))
        .limit(1)
        .maybeSingle();
      existingGame = data;
    } else if (title) {
      const { data } = await supabase
        .from('games')
        .select('*')
        .eq('title', title)
        .limit(1)
        .maybeSingle();
      existingGame = data;
    }

    // If game exists and has HLTB data (> 0) and total achievements (if steam), return existing ID
    if (existingGame && (existingGame.hltb_main > 0 || existingGame.hltb_main === -1)) {
        // If we have a steam app id now but didn't have total achievements before, we should update
        if (numericSteamAppId !== null && !existingGame.total_achievements) {
          // Continue to update
        } else {
          return String(existingGame.id);
        }
    }

    // 2. Fetch HLTB data (if game is new OR has 0 hours/null in DB)
    let hltb: any = null;
    try {
      console.log(`[Sync] Fetching HLTB for: ${title}`);
      hltb = await getHLTBData(title);
    } catch (e) {
      console.warn('HLTB fetch failed during sync:', e);
    }

    // 2.5 Fetch Total Achievements if Steam
    let totalAchievements = existingGame?.total_achievements || 0;
    if (numericSteamAppId !== null) {
      const steamTotal = await fetchSteamAchievementCount(numericSteamAppId);
      if (steamTotal > 0) totalAchievements = steamTotal;
    }

    // 3. Upsert into the 'games' table using integer id only
    const upsertId = existingGame?.id ?? resolvedNumericId;
    if (upsertId !== null && upsertId !== undefined) {
      const gameData: any = {
        id: upsertId,
        title: title || 'Unknown Game',
        image_url: image || '',
        hltb_main: hltb?.notFound ? -1 : (hltb?.hltb_main || existingGame?.hltb_main || 0),
        hltb_extras: hltb?.hltb_extras || existingGame?.hltb_extras || 0,
        hltb_completionist: hltb?.hltb_completionist || existingGame?.hltb_completionist || 0,
        total_achievements: totalAchievements,
        updated_at: new Date().toISOString()
      };

      if (numericSteamAppId !== null) {
        gameData.steam_appid = numericSteamAppId;
      }

      const { error: upsertError } = await supabase
        .from('games')
        .upsert(gameData, { onConflict: 'id' });

      if (upsertError) {
        console.error('Failed to sync game record:', upsertError);
      }

      return String(upsertId);
    }

    return safeGameId;
};

async function getHLTBData(title: string): Promise<any> {
  return null;
}

const hltbCache = new Map<string, any>();

async function createServer() {
  const app = express();
  const PRIMARY_PORT = 3000;
  const ENV_PORT = process.env.PORT ? Number(process.env.PORT) : null;
  const PORT = PRIMARY_PORT;

  // Middleware
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));

  // Graceful JSON & payload error handler - ensure we NEVER return raw HTML 413 or syntax error
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && (err.type === 'entity.too.large' || err.status === 413)) {
      return res.status(413).json({ error: 'Image file is too large. Please select an image under 10MB.' });
    }
    if (err && err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ error: 'Invalid JSON payload' });
    }
    next(err);
  });
  
  const isCloud = process.env.NODE_ENV === 'production' || 
                  process.env.VERCEL === '1' || 
                  (process.env.APP_URL && process.env.APP_URL.includes('https')) ||
                  !!process.env.K_SERVICE;

  console.log('[Server] Starting initialization. Cloud Mode:', isCloud);

  // Health check for Vercel
  app.get('/api/health', async (req, res) => {
    let bridgeWorking = false;
    try {
      // Quick test with a known game
      const test = await getHLTBData('Undertale');
      bridgeWorking = !!test;
    } catch (e) {
      console.warn('HLTB Bridge status check failed:', e);
    }

    res.json({ 
      status: 'ok', 
      isCloud, 
      hasSupabase: !!process.env.SUPABASE_URL,
      hasSteam: !!process.env.STEAM_API_KEY,
      hltbBridge: bridgeWorking ? 'connected' : 'error/not_installed',
      timestamp: new Date().toISOString()
    });
  });

  // Custom Supabase Session Store
  class SupabaseStore extends session.Store {
    supabase: any;
    constructor() {
      super();
      this.supabase = getSupabase();
      console.log('SupabaseStore initialized. Client available:', !!this.supabase);
      if (this.supabase) {
        console.log('[SessionStore] Initialized.');
      }
    }

    async get(sid: string, callback: (err: any, session?: any) => void) {
      if (!this.supabase) return callback(null, null);
      try {
        const { data, error } = await this.supabase
          .from('sessions')
          .select('data')
          .eq('id', sid)
          .maybeSingle();

        if (error) {
          console.error('[SessionStore] Get Error for', sid, ':', error);
          return callback(error);
        }
        if (!data) {
          return callback(null, null);
        }
        
        callback(null, data.data);
      } catch (err) {
        console.error('[SessionStore] Get Exception:', err);
        callback(err);
      }
    }

    async set(sid: string, sessionData: any, callback: (err?: any) => void) {
      if (!this.supabase) return callback();
      try {
        console.log('[SessionStore] Setting session:', sid);
        // Calculate expiry
        const expires_at = sessionData.cookie?.expires 
          ? new Date(sessionData.cookie.expires).toISOString()
          : new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();

        const { error } = await this.supabase
          .from('sessions')
          .upsert({
            id: sid,
            data: sessionData,
            expires_at
          }, { onConflict: 'id' });

        if (error) {
          console.error('[SessionStore] Set Error for', sid, ':', error);
          if (error.code === '42P01') {
            console.error('CRITICAL: The "sessions" table does not exist in Supabase.');
          }
        }
        callback(error);
      } catch (err) {
        console.error('[SessionStore] Set Exception:', err);
        callback(err);
      }
    }

    async destroy(sid: string, callback: (err?: any) => void) {
      if (!this.supabase) return callback();
      try {
        const { error } = await this.supabase
          .from('sessions')
          .delete()
          .eq('id', sid);
        callback(error);
      } catch (err) {
        console.error('[SessionStore] Destroy Exception:', err);
        callback(err);
      }
    }
  }

  app.use(session({
    secret: process.env.SESSION_SECRET || 'gwg-tracker-secret',
    resave: false,
    saveUninitialized: false,
    name: 'gwg.sid',
    proxy: true,
    store: new SupabaseStore(),
    cookie: {
      secure: isCloud, 
      sameSite: 'none', 
      maxAge: 1000 * 60 * 60 * 24 * 30, 
      httpOnly: true,
    }
  }));

  // Debug middleware for sessions
  app.use((req, res, next) => {
    if (process.env.NODE_ENV !== 'production') {
      console.log(`${req.method} ${req.url} - Session ID: ${(req as any).sessionID} - User: ${!!(req as any).user}`);
    }
    next();
  });

  app.use(passport.initialize());
  app.use(passport.session());

  passport.serializeUser((user: any, done) => done(null, user));
  passport.deserializeUser((user: any, done) => done(null, user));

  const getAppBaseUrl = (req: any) => {
    if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
    const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] || req.get('host');
    let url = `${protocol}://${host}`;
    if (url.includes('.run.app') || url.includes('.ais.') || url.includes('.vercel.app') || protocol === 'https') {
      url = url.replace('http://', 'https://');
    }
    return url.replace(/\/$/, '');
  };

  const initialAppUrl = (process.env.APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')).replace(/\/$/, '');

  // Auth Strategies
  const steamApiKey = process.env.STEAM_API_KEY;
  passport.use(new SteamStrategy({
    returnURL: `${initialAppUrl}/auth/steam/return`,
    realm: initialAppUrl,
    apiKey: steamApiKey || 'DUMMY_KEY'
  }, (identifier: string, profile: any, done: (err: any, user?: any) => void) => {
    profile.identifier = identifier;
    profile.id = profile.id || identifier.split('/').pop();
    return done(null, profile);
  }));

  passport.use(new DiscordStrategy({
    clientID: process.env.DISCORD_CLIENT_ID || 'dummy',
    clientSecret: process.env.DISCORD_CLIENT_SECRET || 'dummy',
    callbackURL: `${initialAppUrl}/auth/discord/callback`,
    scope: ['identify', 'guilds']
  }, (accessToken, refreshToken, profile, done) => {
    return done(null, profile);
  }));

  // Auth Routes
  const handleSteamLoginRedirect = (req: any, res: any) => {
    const appUrl = getAppBaseUrl(req);
    const returnTo = `${appUrl}/auth/steam/return`;
    const params = new URLSearchParams({
      'openid.ns': 'http://specs.openid.net/auth/2.0',
      'openid.mode': 'checkid_setup',
      'openid.return_to': returnTo,
      'openid.realm': appUrl,
      'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
      'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select'
    });
    const steamUrl = `https://steamcommunity.com/openid/login?${params.toString()}`;
    if (req.query.json === 'true') {
      return res.json({ url: steamUrl });
    }
    return res.redirect(steamUrl);
  };

  app.get('/api/auth/steam/url', handleSteamLoginRedirect);
  app.get('/api/auth/steam/login', handleSteamLoginRedirect);

  app.get('/auth/steam', (req, res, next) => {
    const appUrl = getAppBaseUrl(req);
    const strategy = (passport as any)._strategies.steam;
    if (strategy) {
      strategy._returnURL = `${appUrl}/auth/steam/return`;
      strategy._realm = appUrl;
    }
    passport.authenticate('steam')(req, res, next);
  });

  app.get(['/auth/steam/return', '/auth/steam/return/'], (req, res, next) => {
    const appUrl = getAppBaseUrl(req);
    const strategy = (passport as any)._strategies.steam;
    if (strategy) {
      strategy._returnURL = `${appUrl}/auth/steam/return`;
      strategy._realm = appUrl;
    }

    const previousUser = (req as any).user;

    passport.authenticate('steam', { failureRedirect: '/?error=AuthFailed' }, (err: any, user: any) => {
      if (err) {
        console.error('Steam Auth Error:', err);
        return res.redirect('/?error=' + encodeURIComponent(err.message || 'Auth Error'));
      }
      if (!user) return res.redirect('/');
      
      (req as any).logIn(user, async (loginErr: any) => {
        if (loginErr) {
          console.error('❌ Login Error:', loginErr);
          return res.redirect('/?error=LoginFailed');
        }
        
        const supabase = getSupabase();
        if (supabase) {
          try {
            const steamId = String(user.id || user._json?.steamid);
            console.log('--- SYNC START ---');
            console.log('Syncing Steam ID:', steamId);

            // Check if we are linking Steam to an active Discord-only account
            if (previousUser && previousUser.id && String(previousUser.id).startsWith('discord_')) {
              console.log('Linking Steam ID to Discord-only account:', previousUser.id);
              
              // Verify that this steam ID is not already linked to another profile
              const { data: existingSteamProfile } = await supabase
                .from('profiles')
                .select('steamid')
                .eq('steamid', steamId)
                .maybeSingle();

              if (existingSteamProfile) {
                console.warn('❌ Linking failed: This Steam account is already linked to another profile.');
                return res.redirect('/?error=' + encodeURIComponent('This Steam account is already linked to another user.'));
              }

              // Update associated tables
              await supabase.from('submissions').update({ user_id: steamId }).eq('user_id', previousUser.id);
              await supabase.from('user_event_teams').update({ steamid: steamId }).eq('steamid', previousUser.id);

              // Update the actual profile's steamid and info
              const { error: syncError } = await supabase.from('profiles').update({
                steamid: steamId,
                steam_name: user.displayName || user.personaname || 'Steam User',
                steam_avatar: user.photos?.[2]?.value || user.photos?.[0]?.value || user._json?.avatarfull || null,
                last_login: new Date().toISOString()
              }).eq('steamid', previousUser.id);

              if (syncError) {
                console.error('❌ Supabase Link Update Error:', syncError.message);
              } else {
                console.log('✅ Supabase Link Update Success!');
              }
            } else {
              // Standard Steam sign-in/upsert
              const { data, error: syncError } = await supabase.from('profiles').upsert({
                steamid: steamId,
                steam_name: user.displayName || user.personaname || 'Steam User',
                steam_avatar: user.photos?.[2]?.value || user.photos?.[0]?.value || user._json?.avatarfull || null,
                last_login: new Date().toISOString()
              }, { onConflict: 'steamid' }).select();
              
              if (syncError) {
                console.error('❌ Supabase Sync Error:', syncError.message);
              } else {
                console.log('✅ Supabase Sync Success! Data in DB:', data);
              }
            }
            console.log('--- SYNC END ---');
          } catch (dbErr) {
            console.error('❌ Critical Database Exception:', dbErr);
          }
        }

        if ((req as any).session) {
          (req as any).session.save(() => res.redirect('/'));
        } else {
          res.redirect('/');
        }
      });
      
    })(req, res, next);
  });

  app.get('/api/auth/discord/url', (req, res) => {
    const clientId = process.env.DISCORD_CLIENT_ID;
    const appUrl = getAppBaseUrl(req);
    if (!clientId) {
      console.warn('[Auth] DISCORD_CLIENT_ID not explicitly configured in env, falling back to app /auth/discord route');
    }
    // Direct through /auth/discord so Passport handles OAuth state & session initialization cleanly
    res.json({ url: `${appUrl}/auth/discord` });
  });

  app.get('/auth/discord', (req, res, next) => {
    const appUrl = getAppBaseUrl(req);
    const strategy = (passport as any)._strategies.discord;
    if (strategy) {
      strategy._callbackURL = `${appUrl}/auth/discord/callback`;
    }
    passport.authenticate('discord')(req, res, next);
  });

  app.get('/auth/discord/callback', (req, res, next) => {
    const appUrl = getAppBaseUrl(req);
    const strategy = (passport as any)._strategies.discord;
    if (strategy) {
      strategy._callbackURL = `${appUrl}/auth/discord/callback`;
    }
    passport.authenticate('discord', async (err: any, user: any) => {
      if (err || !user) {
        const errorMsg = err?.message || 'Discord authentication failed.';
        return res.send(`
          <html><body><script>
            if (window.opener && !window.opener.closed) {
              try {
                window.opener.postMessage({ type: 'DISCORD_AUTH_FAILURE', error: ${JSON.stringify(errorMsg)} }, '*');
                window.close();
              } catch(e) {
                window.location.href = '/?error=' + encodeURIComponent(${JSON.stringify(errorMsg)});
              }
            } else {
              window.location.href = '/?error=' + encodeURIComponent(${JSON.stringify(errorMsg)});
            }
          </script></body></html>
        `);
      }

      // Read required server (guild) ID from env
      const requiredGuildId = process.env.DISCORD_GUILD_ID;
      if (requiredGuildId) {
        const guilds = user.guilds || [];
        const isMember = guilds.some((g: any) => String(g.id) === String(requiredGuildId));
        if (!isMember) {
          const guildErrMsg = 'You must be a member of our Discord server to log in.';
          return res.send(`
            <html><body><script>
              if (window.opener && !window.opener.closed) {
                try {
                  window.opener.postMessage({ type: 'DISCORD_AUTH_FAILURE', error: ${JSON.stringify(guildErrMsg)} }, '*');
                  window.close();
                } catch(e) {
                  window.location.href = '/?error=' + encodeURIComponent(${JSON.stringify(guildErrMsg)});
                }
              } else {
                window.location.href = '/?error=' + encodeURIComponent(${JSON.stringify(guildErrMsg)});
              }
            </script></body></html>
          `);
        }
      }

      const currentUser = (req as any).user;
      const supabase = getSupabase();
      
      const discordName = user.global_name || user.username || user.displayName || 'Discord User';
      const discordAvatar = user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png` : null;

      if (currentUser && supabase) {
        // SCENARIO A: Already authenticated via Steam, link Discord to existing profile
        try {
          const currentSteamId = currentUser.id || currentUser.steam_id || currentUser.steamid;
          await supabase.from('profiles').update({
            discord_id: user.id,
            discord_name: discordName,
            discord_avatar: discordAvatar
          }).eq('steamid', currentSteamId);

          Object.assign(currentUser, {
            discord_id: user.id,
            discord_name: discordName,
            discord_avatar: discordAvatar
          });
        } catch (dbErr) {
          console.error('Failed to link Discord to Supabase:', dbErr);
        }
      } else if (supabase) {
        // SCENARIO B: Log in with Discord primary account
        try {
          // Check if profile already exists with this discord_id
          const { data: existingProfile, error: profileErr } = await supabase
            .from('profiles')
            .select('*')
            .or(`discord_id.eq.${user.id},discord_id.eq.discord_${user.id},steamid.eq.discord_${user.id}`)
            .maybeSingle();

          let sessionUser: any = null;
          let needsReg = false;

          const hasRealSteam = existingProfile && existingProfile.steamid && !String(existingProfile.steamid).startsWith('discord_');

          if (existingProfile) {
            // Update last_login
            await supabase.from('profiles').update({
              last_login: new Date().toISOString()
            }).eq('steamid', existingProfile.steamid);
            
            sessionUser = {
              id: existingProfile.steamid,
              steamid: existingProfile.steamid,
              discord_id: user.id,
              provider: 'discord',
              needs_registration: !hasRealSteam
            };
            needsReg = !hasRealSteam;
          } else {
            // First time Discord login: flag for registration prompt on frontend, do not insert profile yet
            sessionUser = {
              id: `discord_${user.id}`,
              steamid: `discord_${user.id}`,
              discord_id: user.id,
              discord_name: discordName,
              discord_avatar: discordAvatar,
              provider: 'discord',
              needs_registration: true
            };
            needsReg = true;
          }

          await new Promise<void>((resolve, reject) => {
            (req as any).logIn(sessionUser, (loginErr: any) => {
              if (loginErr) reject(loginErr);
              else resolve();
            });
          });
        } catch (dbErr) {
          console.error('Failed to log in Discord-only user:', dbErr);
          return res.send(`
            <html><body><script>
              if (window.opener && !window.opener.closed) {
                try {
                  window.opener.postMessage({ type: 'DISCORD_AUTH_FAILURE', error: 'Failed to establish local session.' }, '*');
                  window.close();
                } catch(e) {
                  window.location.href = '/?error=SessionFailed';
                }
              } else {
                window.location.href = '/?error=SessionFailed';
              }
            </script></body></html>
          `);
        }
      }

      res.send(`
        <html><body><script>
          if (window.opener && !window.opener.closed) {
            try {
              window.opener.postMessage({ type: 'DISCORD_AUTH_SUCCESS', user: ${JSON.stringify(user)}, needsRegistration: ${!Boolean((req as any).user?.steamid && !(req as any).user?.needs_registration)} }, '*');
              window.close();
            } catch(e) {
              window.location.href = '/';
            }
          } else {
            window.location.href = '/';
          }
        </script></body></html>
      `);
    })(req, res, next);
  });

  app.post('/api/auth/complete-registration', async (req, res) => {
    const supabase = getSupabase();
    const currentUser = await getAuthUser(req, supabase);
    if (!currentUser) {
      return res.status(401).json({ error: 'Unauthorized: Please log in with Discord first.' });
    }

    const { hasSteam, steamId } = req.body;
    const sessionUser = (req as any).user || currentUser;

    const rawDiscordId = currentUser.discord_id || currentUser.discordId || (typeof currentUser.id === 'string' && currentUser.id.startsWith('discord_') ? currentUser.id.replace('discord_', '') : currentUser.id);
    const discordId = String(rawDiscordId).replace('discord_', '');
    const discordName = currentUser.discord_name || currentUser.discordName || currentUser.displayName || 'Discord User';
    const discordAvatar = currentUser.discord_avatar || currentUser.discordAvatar || null;

    if (!discordId) {
      return res.status(400).json({ error: 'No Discord account associated with current session.' });
    }

    if (!supabase) {
      return res.status(500).json({ error: 'Database connection is unavailable.' });
    }

    try {
      if (!hasSteam) {
        // Create new user (Discord-only)
        const fallbackId = `discord_${discordId}`;
        const newProfile = {
          steamid: fallbackId,
          steam_name: discordName,
          steam_avatar: discordAvatar || 'https://cdn.discordapp.com/embed/avatars/0.png',
          discord_id: discordId,
          discord_name: discordName,
          discord_avatar: discordAvatar,
          active_avatar: 'discord',
          team: 'none',
          role: 'member',
          status: 'Ready for Event #3',
          points: 0,
          last_login: new Date().toISOString(),
          created_at: new Date().toISOString()
        };

        const { error: insertErr } = await supabase.from('profiles').upsert(newProfile, { onConflict: 'steamid' });
        if (insertErr) {
          console.error('Failed to insert new Discord-only profile:', insertErr);
          return res.status(500).json({ error: 'Failed to create profile: ' + insertErr.message });
        }

        // Update session
        sessionUser.id = fallbackId;
        sessionUser.steamid = fallbackId;
        delete sessionUser.needs_registration;

        if ((req as any).session) {
          return (req as any).session.save((err: any) => {
            if (err) return res.status(500).json({ error: 'Failed to save session' });
            return res.json({ success: true, user: sessionUser });
          });
        }
        return res.json({ success: true, user: sessionUser });

      } else {
        // Yes, they have a Steam account
        const targetSteamId = await resolveInputSteamId(steamId);
        if (!targetSteamId) {
          return res.status(400).json({ error: 'Invalid Steam ID or URL. Please enter a valid 17-digit Steam ID (e.g. 76561198117650232) or Steam profile link.' });
        }

        // Check if there's already an existing member with that steamid
        const { data: existingMember, error: queryErr } = await supabase
          .from('profiles')
          .select('*')
          .eq('steamid', targetSteamId)
          .maybeSingle();

        if (queryErr) {
          console.error('Failed to query existing member:', queryErr);
          return res.status(500).json({ error: 'Database query failed.' });
        }

        let steamName = discordName;
        let steamAvatar = discordAvatar;
        try {
          const apiKey = process.env.STEAM_API_KEY;
          if (apiKey && apiKey !== 'DUMMY_KEY') {
            const steamRes = await fetch(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${apiKey}&steamids=${targetSteamId}`);
            if (steamRes.ok) {
              const steamData = await steamRes.json();
              const player = steamData?.response?.players?.[0];
              if (player) {
                steamName = player.personaname || player.realname || discordName;
                steamAvatar = player.avatarfull || player.avatarmedium || player.avatar || discordAvatar;
              }
            }
          }
        } catch (err) {
          console.warn('Failed to fetch Steam profile summaries from API:', err);
        }

        if (!existingMember) {
          // Check if there's a temporary discord_ profile to convert
          const { data: tempProfile } = await supabase
            .from('profiles')
            .select('*')
            .or(`discord_id.eq.${discordId},steamid.eq.discord_${discordId}`)
            .maybeSingle();

          if (tempProfile) {
            // Update existing temp profile
            await supabase
              .from('profiles')
              .update({
                steamid: targetSteamId,
                steam_name: steamName,
                steam_avatar: steamAvatar || tempProfile.steam_avatar,
                discord_id: discordId,
                discord_name: discordName,
                discord_avatar: discordAvatar,
                needs_registration: false,
                last_login: new Date().toISOString()
              })
              .eq('id', tempProfile.id);
          } else {
            // Insert new profile
            const newProfile = {
              steamid: targetSteamId,
              steam_name: steamName,
              steam_avatar: steamAvatar || 'https://avatars.akamai.steamstatic.com/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg',
              discord_id: discordId,
              discord_name: discordName,
              discord_avatar: discordAvatar,
              active_avatar: 'discord',
              team: 'none',
              role: 'member',
              status: 'Ready for Event',
              points: 0,
              needs_registration: false,
              last_login: new Date().toISOString(),
              created_at: new Date().toISOString()
            };

            const { error: insertErr } = await supabase.from('profiles').insert(newProfile);
            if (insertErr) {
              console.error('Failed to insert new linked Steam profile:', insertErr);
              return res.status(500).json({ error: 'Failed to create profile: ' + insertErr.message });
            }
          }
        } else {
          // If there is already an existing member with that steamid, sync Discord info to that existing profile
          if (existingMember.discord_id && String(existingMember.discord_id) !== String(discordId)) {
            return res.status(400).json({ error: `This Steam account is already linked to another Discord account (${existingMember.discord_name || existingMember.discord_id}).` });
          }

          // Link this Discord account to the existing Steam account profile
          const { error: updateErr } = await supabase
            .from('profiles')
            .update({
              discord_id: discordId,
              discord_name: discordName,
              discord_avatar: discordAvatar,
              needs_registration: false,
              last_login: new Date().toISOString()
            })
            .eq('steamid', targetSteamId);

          if (updateErr) {
            console.error('Failed to link existing Steam profile to Discord:', updateErr);
            return res.status(500).json({ error: 'Failed to link account.' });
          }
        }

        // Reassign any previous submissions, event teams, or adjustments logged under discord_ ID
        const oldDiscordUserIds = [`discord_${discordId}`, discordId];
        for (const oldId of oldDiscordUserIds) {
          try {
            await supabase.from('submissions').update({ user_id: targetSteamId }).eq('user_id', oldId);
            await supabase.from('submissions').update({ steamid: targetSteamId }).eq('steamid', oldId);
            await supabase.from('user_event_teams').update({ steamid: targetSteamId }).eq('steamid', oldId);
            await supabase.from('team_adjustments').update({ user_id: targetSteamId }).eq('user_id', oldId);
          } catch (e) {
            console.warn('[Sync] Non-critical error migrating data to targetSteamId:', e);
          }
        }

        // Recalculate total points for targetSteamId
        await syncUserPoints(supabase, targetSteamId);

        // Update session
        sessionUser.id = targetSteamId;
        sessionUser.steamid = targetSteamId;
        sessionUser.needs_registration = false;
        delete sessionUser.needs_registration;

        if ((req as any).session) {
          return (req as any).session.save((err: any) => {
            if (err) return res.status(500).json({ error: 'Failed to save session' });
            return res.json({ success: true, user: sessionUser });
          });
        }
        return res.json({ success: true, user: sessionUser });
      }
    } catch (err: any) {
      console.error('Complete registration error:', err);
      return res.status(500).json({ error: 'Internal server error: ' + (err.message || err) });
    }
  });

  app.post('/api/profile/update', async (req, res) => {
    if (!(req as any).isAuthenticated || !(req as any).isAuthenticated()) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { displayName, status } = req.body;
    const user = (req as any).user;
    const supabase = getSupabase();
    
    const steamId = user.id || user.steamid || user.steam_id || user.steamId;

    if (supabase && steamId) {
      try {
        const { error } = await supabase.from('profiles').update({
          steam_name: displayName,
          status: status
        }).eq('steamid', steamId);

        if (error) throw error;
        
        // Update session user object mapping
        user.displayName = displayName;
        user.steam_name = displayName;
        user.status = status;
        
        if ((req as any).session) {
          return (req as any).session.save((err: any) => {
            if (err) {
              console.error('Profile Session Save Error:', err);
              return res.status(500).json({ error: 'Failed to update session' });
            }
            return res.json({ success: true, user });
          });
        }
        
        return res.json({ success: true, user });
      } catch (err) {
        console.error('Failed to update profile:', err);
        return res.status(500).json({ error: 'Failed to update profile' });
      }
    }
    
    // Fallback if no supabase (demo mode or misconfigured)
    user.displayName = displayName;
    user.status = status;
    res.json({ success: true, user });
  });

  app.post('/api/profile/avatar-preference', async (req, res) => {
    if (!(req as any).isAuthenticated || !(req as any).isAuthenticated()) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { preference } = req.body;
    if (preference !== 'steam' && preference !== 'discord') {
      return res.status(400).json({ error: 'Invalid preference' });
    }

    const user = (req as any).user;
    const supabase = getSupabase();
    const userId = user.id || user.steamid || user.steam_id || user.steamId;

    if (supabase && userId) {
      try {
        const { error } = await supabase
          .from('profiles')
          .update({ active_avatar: preference })
          .eq('steamid', userId);

        if (error) throw error;

        // Update working session
        user.active_avatar = preference;

        if ((req as any).session) {
          return (req as any).session.save((err: any) => {
            if (err) return res.status(500).json({ error: 'Failed to update session' });
            return res.json({ success: true, active_avatar: preference });
          });
        }
        return res.json({ success: true, active_avatar: preference });
      } catch (err) {
        console.error('Failed to update avatar preference:', err);
        return res.status(500).json({ error: 'Failed to update avatar preference' });
      }
    }
    res.status(400).json({ error: 'Profile not found' });
  });


  app.get('/api/hltb_bridge', async (req, res) => {
    const { name } = req.query;
    if (!name) return res.status(400).json({ error: 'Name required' });

    try {
      const pythonScript = path.join(process.cwd(), 'api', 'hltb_bridge.py');
      const cmds = ['python3', 'python'];
      let stdout = '';
      let lastError = null;

      for (const cmd of cmds) {
        try {
          const result = await execFilePromise(cmd, [pythonScript, String(name)]);
          stdout = result.stdout;
          lastError = null;
          break;
        } catch (err) { lastError = err; }
      }

      if (lastError && !stdout) throw lastError;

      const jsonMatch = stdout.match(/\{.*\}/s) || stdout.match(/null/);
      if (jsonMatch && jsonMatch[0] !== 'null') {
        const data = JSON.parse(jsonMatch[0]);
        return res.json(data);
      }
      res.json({ hltb_main: 0, hltb_extras: 0, hltb_completionist: 0, notFound: true });
    } catch (err) {
      console.error('[Bridge Error]:', err);
      res.status(500).json({ error: String(err) });
    }
  });

  app.get('/api/hltb/:title', async (req, res) => {
    if (!(req as any).isAuthenticated || !(req as any).isAuthenticated()) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const { title } = req.params;
    if (hltbCache.has(title)) {
      return res.json(hltbCache.get(title));
    }

    const supabase = getSupabase();
    if (supabase) {
      try {
        const { data: cachedGame } = await supabase
          .from('games')
          .select('hltb_main, hltb_extras, hltb_completionist')
          .eq('title', title)
          .maybeSingle();

        if (cachedGame && cachedGame.hltb_main > 0) {
           const transformed = {
             hltb_main: cachedGame.hltb_main,
             hltb_extras: cachedGame.hltb_extras,
             hltb_completionist: cachedGame.hltb_completionist
           };
           hltbCache.set(title, transformed);
           return res.json(transformed);
        }
      } catch (err) {
        console.warn('Supabase HLTB cache check failed:', err);
      }
    }

    try {
      const data = await getHLTBData(title);
      if (data) {
        hltbCache.set(title, data);
        
        // Save to Supabase for persistence
        const supabase = getSupabase();
        if (supabase) {
          supabase.from('games').upsert({
            title: title,
            hltb_main: data.hltb_main || 0,
            hltb_extras: data.hltb_extras || 0,
            hltb_completionist: data.hltb_completionist || 0,
            updated_at: new Date().toISOString()
          }, { onConflict: 'title' }).then(({error}: any) => {
             if (error) console.error('[Supabase Cache Save] Error:', error);
          });
        }
        
        return res.json(data);
      }
      const notFoundData = { hltb_main: 0, hltb_extras: 0, hltb_completionist: 0, notFound: true };
      hltbCache.set(title, notFoundData);
      res.json(notFoundData);
    } catch (err) {
      console.error('HLTB search failed:', err);
      res.status(500).json({ error: true });
    }
  });

  app.get('/api/me', async (req, res) => {
    if ((req as any).isAuthenticated && (req as any).isAuthenticated()) {
      const user = (req as any).user;
      const supabase = getSupabase();
      
      let profileData = null;
      let error = null;

      if (supabase) {
        const queryId = user.id || user.steamid || user.steam_id || user.steamId;
        
        try {
          // 1. Try to fetch by steamid
          if (queryId) {
            const { data, error: err1 } = await supabase
              .from('profiles')
              .select('*')
              .eq('steamid', queryId)
              .maybeSingle();
            
            if (data && !err1) {
              profileData = data;
            } else {
              error = err1;
            }
          }

          // 2. Try to fetch by discord_id if not found yet (handles Discord-only logins)
          const discordId = user.discord_id || (user.provider === 'discord' ? user.id : null);
          if (!profileData && discordId) {
            const { data, error: err2 } = await supabase
              .from('profiles')
              .select('*')
              .eq('discord_id', discordId)
              .maybeSingle();
            
            if (data && !err2) {
              profileData = data;
              error = null;
            }
          }
        } catch (err) {
          console.error('Error in /api/me fetching from Supabase:', err);
        }
      }

      if (profileData) {
        let eventTeams: Record<string, string> = {};
        const steamIdForUET = profileData.steamid;
        const candidateKeys = Array.from(new Set([
          profileData.steamid ? String(profileData.steamid).trim() : null,
          profileData.discord_id ? String(profileData.discord_id).trim() : null,
          profileData.discord_id ? `discord_${String(profileData.discord_id).trim().replace('discord_', '')}` : null,
          profileData.id ? String(profileData.id).trim() : null,
          user.id ? String(user.id).trim() : null,
          user.steamid ? String(user.steamid).trim() : null
        ].filter(Boolean))) as string[];

        try {
          const { data: eventTeamsData } = await supabase
            .from('user_event_teams')
            .select('event_id, team')
            .in('steamid', candidateKeys);

          (eventTeamsData || []).forEach((row: any) => {
            if (row.event_id && row.team) {
              eventTeams[row.event_id] = row.team;
            }
          });
        } catch (uetError) {
          console.warn('[Session Me] Could not fetch user_event_teams:', uetError);
        }

        // Fetch active event
        let activeEventTeam: string | null = null;
        let activeEventPoints = 0;
        try {
          const { data: activeEvent } = await supabase
            .from('events')
            .select('id')
            .eq('is_active', true)
            .maybeSingle();

          if (activeEvent?.id) {
            activeEventTeam = eventTeams[activeEvent.id] || null;

            // Compute points strictly for active event
            const { data: activeSubs } = await supabase
              .from('submissions')
              .select('points, calculated_score, status')
              .in('user_id', candidateKeys)
              .eq('event_id', activeEvent.id)
              .or('status.eq.verified,status.eq.approved');

            (activeSubs || []).forEach((s: any) => {
              const pts = Number(s.points !== undefined && s.points !== null ? s.points : s.calculated_score) || 0;
              activeEventPoints += Math.round(pts);
            });

            const { data: activeAdjs } = await supabase
              .from('team_adjustments')
              .select('points')
              .in('user_id', candidateKeys)
              .eq('event_id', activeEvent.id);

            (activeAdjs || []).forEach((a: any) => {
              activeEventPoints += Math.round(Number(a.points) || 0);
            });
          }
        } catch (e) {
          console.warn('[Session Me] Error calculating active event points:', e);
        }

        // Apply active avatar choice
        let finalAvatar = profileData.steam_avatar;
        if (profileData.active_avatar === 'discord' && profileData.discord_avatar) {
          finalAvatar = profileData.discord_avatar;
        }

        // Resolve effective team: prefer activeEventTeam, fallback to profileData.team
        const effectiveTeam = (activeEventTeam && activeEventTeam !== 'none')
          ? activeEventTeam
          : ((profileData.team && profileData.team !== 'none') ? profileData.team : 'none');

        // Keep profiles.team in sync if user was assigned in user_event_teams
        if (effectiveTeam !== 'none' && profileData.team !== effectiveTeam) {
          if (profileData.id) {
            supabase.from('profiles').update({ team: effectiveTeam }).eq('id', profileData.id).then();
          }
          if (profileData.steamid) {
            supabase.from('profiles').update({ team: effectiveTeam }).eq('steamid', profileData.steamid).then();
          }
        }

        // Merge database data with session data for the frontend
        return res.json({
          ...user,
          ...profileData,
          team: effectiveTeam,
          points: activeEventPoints,
          steam_avatar: finalAvatar,
          isAdmin: profileData.role === 'admin' || profileData.role === 'admins',
          eventTeams: eventTeams
        });
      }
      
      return res.json(user);
    }
    // Check if demo query param is set (useful for quick testing)
    if (req.query.demo === 'true') {
      const demoUser = {
        id: '76561198117650232',
        displayName: 'Demo User',
        photos: [{ value: 'https://avatars.akamai.steamstatic.com/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg' }],
        team: 'blue',
        isAdmin: true,
        points: 420,
        status: 'Exploring the platform!'
      };
      // Use passport's logIn to establish session
      return (req as any).logIn(demoUser, (err: any) => {
        if (err) return res.json(null);
        if ((req as any).session) {
          (req as any).session.save(() => res.json(demoUser));
        } else {
          res.json(demoUser);
        }
      });
    }
    res.json(null);
  });

  // Game Search Routes
  app.all(['/api/game-search', '/api/games/search', '/api/games'], gamesHandler);

  app.get('/api/games/:id', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    const numericId = toNumericGameId(req.params.id);
    if (numericId === null) {
      return res.status(400).json({ error: 'Invalid game ID' });
    }

    const { data, error } = await supabase
      .from('games')
      .select('*, submissions(count)')
      .or(`id.eq.${numericId},steam_appid.eq.${numericId}`)
      .limit(1)
      .maybeSingle();

    if (error) {
       console.error('[API] Game fetch error:', error);
       return res.status(500).json({ error: `Database error: ${error.message}`, details: error.details });
    }
    if (!data) return res.status(404).json({ error: 'Game not found' });
    res.json(data);
  });

  // Admin APIs
  const adminOnly = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const supabase = getSupabase();
    let currentUser = (req as any).user;

    // 1. Quick check if already marked as admin in session/user
    if (currentUser && (currentUser.isAdmin || currentUser.role === 'admin' || currentUser.role === 'admins' || currentUser.role === 'owner')) {
      (req as any).user = currentUser;
      return next();
    }

    // 2. If currentUser is not set, or is set but lacks role/admin info, fetch via getAuthUser
    const authUser = await getAuthUser(req, supabase);
    if (authUser) {
      currentUser = currentUser ? { ...currentUser, ...authUser } : authUser;
      (req as any).user = currentUser;
      if (currentUser.isAdmin || currentUser.role === 'admin' || currentUser.role === 'admins' || currentUser.role === 'owner') {
        return next();
      }
    }

    if (!currentUser && (req as any).isAuthenticated && (req as any).isAuthenticated()) {
      currentUser = (req as any).user;
      if (currentUser && (currentUser.isAdmin || currentUser.role === 'admin' || currentUser.role === 'admins' || currentUser.role === 'owner')) {
        return next();
      }
    }

    // 3. Fallback: Check ALL candidate admin IDs/names from session, headers, body, query
    const idsToCheck = [
      currentUser?.id,
      currentUser?.steam_id,
      currentUser?.steamid,
      currentUser?.steamId,
      currentUser?.discord_id,
      currentUser?.discordId,
      currentUser?.displayName,
      currentUser?.steam_name,
      currentUser?.discord_name,
      req.headers['x-user-id'],
      req.headers['x-steam-id'],
      req.headers['x-discord-id'],
      req.headers['x-admin-id'],
      req.headers['x-admin-name'],
      req.body?.adminId,
      req.body?.userId,
      req.body?.steamId,
      req.body?.steamid,
      req.body?.discordId,
      req.body?.adminName,
      req.body?.userName,
      req.query?.adminId,
      req.query?.userId,
      req.query?.steamId,
      req.query?.discordId,
      req.query?.adminName
    ].filter(id => Boolean(id && String(id).trim() && String(id).trim() !== 'null' && String(id).trim() !== 'undefined' && String(id).trim().toLowerCase() !== 'admin'));

    if (supabase && idsToCheck.length > 0) {
      for (const uid of idsToCheck) {
        try {
          const { data: profile } = await supabase
            .from('profiles')
            .select('role, steamid, id, steam_name, discord_name, team')
            .or(buildProfileOrFilter(String(uid).trim()))
            .maybeSingle();

          if (profile && (profile.role === 'admin' || profile.role === 'admins' || profile.role === 'owner')) {
            currentUser = {
              ...(currentUser || {}),
              ...profile,
              role: profile.role,
              isAdmin: true,
              id: profile.id || profile.steamid,
              steamid: profile.steamid,
              steamId: profile.steamid,
              steam_id: profile.steamid,
              discord_id: profile.discord_id,
              steam_name: profile.steam_name,
              discord_name: profile.discord_name
            };
            (req as any).user = currentUser;
            return next();
          }
        } catch (e) {
          // continue checking other candidates
        }
      }
    }

    // 4. Demo mode fallback
    if (req.query?.demo === 'true' || req.headers['x-demo'] === 'true') {
      (req as any).user = {
        id: '76561198108489988',
        steamid: '76561198108489988',
        steamId: '76561198108489988',
        steam_name: 'Sky',
        role: 'admin',
        isAdmin: true
      };
      return next();
    }

    // 5. If candidate identities were found but none is an admin, return 403 Forbidden;
    // If no candidate identity was provided at all, return 401 Unauthorized
    if (idsToCheck.length > 0) {
      console.log(`[Admin Auth] Denied: User ${idsToCheck.join(',')} does not have an admin role.`);
      return res.status(403).json({ error: 'Forbidden: Admin access required' });
    }

    console.log('[Admin Auth] Denied: Not authenticated');
    return res.status(401).json({ error: 'Unauthorized' });
  };

  app.use('/api/admin', adminOnly);

  // SteamGifts Admin-Only Endpoints
  app.all(['/api/admin/steamgifts', '/api/steamgifts'], adminOnly, steamgiftsHandler);

  app.get('/api/admin/users', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      const { data: users, error } = await supabase
        .from('profiles')
        .select('*')
        .order('last_login', { ascending: false, nullsFirst: false });

      if (error) {
        console.error('[Admin Users] Error fetching profiles:', error);
        return res.status(500).json({ error: error.message });
      }

      // Fetch active event
      const { data: actEvt } = await supabase
        .from('events')
        .select('id')
        .eq('is_active', true)
        .maybeSingle();

      const activeEvtId = actEvt?.id;

      // Fetch all user event teams to attach to user objects
      let eventTeamsMap: Record<string, Record<string, string>> = {};
      try {
        const { data: allEventTeams } = await supabase
          .from('user_event_teams')
          .select('steamid, event_id, team');
        
        (allEventTeams || []).forEach((row: any) => {
          if (row.steamid && row.event_id && row.team) {
            const key = String(row.steamid).trim();
            if (!eventTeamsMap[key]) {
              eventTeamsMap[key] = {};
            }
            eventTeamsMap[key][row.event_id] = row.team;
          }
        });
      } catch (err) {
        console.warn('[Admin Users] Failed to load user_event_teams:', err);
      }

      // Compute active event points per user
      const userEventPoints: Record<string, number> = {};
      if (activeEvtId) {
        try {
          const { data: activeSubs } = await fetchAllRows((from, to) =>
            supabase
              .from('submissions')
              .select('user_id, points, calculated_score, status')
              .eq('event_id', activeEvtId)
              .or('status.eq.verified,status.eq.approved')
              .range(from, to)
          );

          (activeSubs || []).forEach((s: any) => {
            const uid = String(s.user_id || '').trim();
            const pts = Math.round(Number(s.points !== undefined && s.points !== null ? s.points : s.calculated_score) || 0);
            if (uid) {
              userEventPoints[uid] = (userEventPoints[uid] || 0) + pts;
              const clean = uid.replace('discord_', '');
              userEventPoints[clean] = (userEventPoints[clean] || 0) + pts;
            }
          });

          const { data: activeAdjs } = await fetchAllRows((from, to) =>
            supabase
              .from('team_adjustments')
              .select('user_id, points')
              .eq('event_id', activeEvtId)
              .range(from, to)
          );

          (activeAdjs || []).forEach((a: any) => {
            const uid = String(a.user_id || '').trim();
            const pts = Math.round(Number(a.points) || 0);
            if (uid) {
              userEventPoints[uid] = (userEventPoints[uid] || 0) + pts;
              const clean = uid.replace('discord_', '');
              userEventPoints[clean] = (userEventPoints[clean] || 0) + pts;
            }
          });
        } catch (e) {
          console.warn('[Admin Users] Failed to compute active event points:', e);
        }
      }

      const transformedUsers = (users || []).map((u: any) => {
        const effectiveId = String(u.steamid || u.discord_id || u.id || '');
        const sid = u.steamid ? String(u.steamid).trim() : '';
        const did = u.discord_id ? String(u.discord_id).trim() : '';
        const uid = u.id ? String(u.id).trim() : '';

        const userTeams = {
          ...(sid && eventTeamsMap[sid] ? eventTeamsMap[sid] : {}),
          ...(did && eventTeamsMap[did] ? eventTeamsMap[did] : {}),
          ...(did && eventTeamsMap[`discord_${did}`] ? eventTeamsMap[`discord_${did}`] : {}),
          ...(uid && eventTeamsMap[uid] ? eventTeamsMap[uid] : {})
        };

        const activeTeam = activeEvtId ? (userTeams[activeEvtId] || null) : null;
        const activePts = (sid && userEventPoints[sid]) ||
                          (did && userEventPoints[did]) ||
                          (did && userEventPoints[`discord_${did}`]) ||
                          (uid && userEventPoints[uid]) ||
                          0;

        return {
          ...u,
          steamid: effectiveId,
          steam_name: u.steam_name || u.steamName || u.discord_name || u.discordName || 'User',
          steam_avatar: (u.active_avatar === 'discord' && u.discord_avatar) ? u.discord_avatar : (u.steam_avatar || u.discord_avatar || ''),
          team: activeTeam,
          points: activePts,
          eventTeams: userTeams
        };
      });

      res.json(transformedUsers);
    } catch (err) {
      console.error('[Admin Users] Exception:', err);
      res.status(500).json({ error: 'Failed to fetch users' });
    }
  });

  // Helper to ensure an event's winner team is calculated and permanently saved to the event record
  async function ensureEventWinnerSaved(supabase: any, eventId: string) {
    try {
      const { data: event } = await supabase
        .from('events')
        .select('id, is_active, winner_team, description')
        .eq('id', eventId)
        .maybeSingle();

      if (!event) return null;

      let winnerTeam: string | null = event.winner_team || null;
      if (!winnerTeam && event.description) {
        const match = event.description.match(/<!--WINNER:(.*?)-->/);
        if (match && match[1]) {
          winnerTeam = match[1];
        } else {
          const matchScores = event.description.match(/<!--EVENT_SCORES:(.*?)-->/s);
          if (matchScores && matchScores[1]) {
            try {
              const parsed = JSON.parse(matchScores[1]);
              if (parsed.winnerTeam) {
                winnerTeam = parsed.winnerTeam;
              } else if (parsed.teamTotals) {
                let maxPts = -1;
                let topTeam: string | null = null;
                for (const [t, pts] of Object.entries(parsed.teamTotals)) {
                  const num = Number(pts) || 0;
                  if (num > maxPts && num > 0) {
                    maxPts = num;
                    topTeam = t;
                  }
                }
                if (topTeam) winnerTeam = topTeam;
              }
            } catch (e) {}
          }
        }
      }

      if (!winnerTeam) {
        // Calculate winner team from verified submissions (paginated)
        const { data: verifiedSubs } = await fetchAllRows((from, to) =>
          supabase
            .from('submissions')
            .select('user_id, points')
            .eq('event_id', eventId)
            .eq('status', 'verified')
            .range(from, to)
        );

        const { data: uets } = await supabase
          .from('user_event_teams')
          .select('steamid, team')
          .eq('event_id', eventId);

        const uetMap = new Map<string, string>();
        (uets || []).forEach((u: any) => uetMap.set(u.steamid, u.team));

        const { data: profiles } = await supabase
          .from('profiles')
          .select('steamid, team');
        const profMap = new Map<string, string>();
        (profiles || []).forEach((p: any) => profMap.set(p.steamid, p.team));

        const teamPoints: Record<string, number> = { blue: 0, green: 0, purple: 0, red: 0 };
        (verifiedSubs || []).forEach((sub: any) => {
          if (sub.user_id === 'system_notification') return;
          let team: string | null = null;
          if (sub.user_id.startsWith('team_pts_')) {
            team = sub.user_id.substring('team_pts_'.length);
          } else {
            team = uetMap.get(sub.user_id) || profMap.get(sub.user_id) || null;
          }
          if (team && teamPoints[team] !== undefined) {
            teamPoints[team] += Number(sub.points || 0);
          }
        });

        let maxPts = -1;
        let bestTeam: string | null = null;
        for (const t in teamPoints) {
          if (teamPoints[t] > maxPts && teamPoints[t] > 0) {
            maxPts = teamPoints[t];
            bestTeam = t;
          }
        }
        winnerTeam = bestTeam;

        if (winnerTeam) {
          const updatedDesc = event.description
            ? (event.description.includes('<!--WINNER:')
                ? event.description.replace(/<!--WINNER:.*?-->/, `<!--WINNER:${winnerTeam}-->`)
                : `${event.description}\n<!--WINNER:${winnerTeam}-->`)
            : `<!--WINNER:${winnerTeam}-->`;

          await supabase
            .from('events')
            .update({ winner_team: winnerTeam, description: updatedDesc })
            .eq('id', eventId);
        }
      }
      return winnerTeam;
    } catch (err) {
      console.error('Failed to ensure event winner saved:', err);
      return null;
    }
  }

  // Helper to calculate and permanently snapshot event scores into event metadata
  async function ensureEventScoresSaved(supabase: any, eventId: string, forceResync: boolean = false) {
    if (!supabase || !eventId) return;
    try {
      const { data: event } = await supabase
        .from('events')
        .select('*')
        .eq('id', eventId)
        .maybeSingle();

      if (!event) return;

      const { data: activeEvent } = await supabase
        .from('events')
        .select('id')
        .eq('is_active', true)
        .maybeSingle();

      const isCurrentOrActive = activeEvent ? activeEvent.id === eventId : Boolean(event.is_active);
      if (!isCurrentOrActive && !forceResync) return;

      // 1. Fetch current submissions and team adjustments strictly for this event (paginated)
      const { data: allSubs } = await fetchAllRows((from, to) =>
        supabase
          .from('submissions')
          .select('*')
          .eq('event_id', eventId)
          .range(from, to)
      );

      const isMatchingSub = (sub: any) => {
        if (!sub.user_id || sub.user_id === 'system_notification' || sub.game_name === 'Event Update') return false;
        const isVerified = sub.status === 'verified' || sub.status === 'approved' || !sub.status;
        if (!isVerified) return false;
        return Boolean(sub.event_id && String(sub.event_id) === String(eventId));
      };

      const verifiedSubs = (allSubs || []).filter(isMatchingSub);

      const { data: allAdjustments } = await fetchAllRows((from, to) =>
        supabase
          .from('team_adjustments')
          .select('*')
          .eq('event_id', eventId)
          .range(from, to)
      );

      const isMatchingAdj = (adj: any) => {
        return Boolean(adj.event_id && String(adj.event_id) === String(eventId));
      };

      const eventAdjustments = (allAdjustments || []).filter(isMatchingAdj);

      // 2. Fetch user_event_teams & profiles
      const { data: uets } = await supabase
        .from('user_event_teams')
        .select('steamid, team')
        .eq('event_id', eventId);

      const uetMap = new Map<string, string>();
      (uets || []).forEach((u: any) => {
        if (u.steamid && u.team) uetMap.set(String(u.steamid), u.team);
      });

      const { data: profiles } = await supabase
        .from('profiles')
        .select('steamid, discord_id, id, team, points, steam_name, discord_name');
      const profileMap = new Map<string, any>();
      (profiles || []).forEach((p: any) => {
        if (p.steamid) profileMap.set(String(p.steamid).trim(), p);
        if (p.discord_id) {
          const rawDid = String(p.discord_id).trim();
          const cleanDid = rawDid.startsWith('discord_') ? rawDid.replace('discord_', '') : rawDid;
          profileMap.set(rawDid, p);
          profileMap.set(cleanDid, p);
          profileMap.set(`discord_${cleanDid}`, p);
        }
        if (p.id) profileMap.set(String(p.id).trim(), p);
      });

      // Parse existing saved scores if present
      let existingSaved: any = null;
      if (event.description && event.description.includes('<!--EVENT_SCORES:')) {
        try {
          const match = event.description.match(/<!--EVENT_SCORES:(.*?)-->/s);
          if (match && match[1]) {
            existingSaved = JSON.parse(match[1]);
          }
        } catch (e) {
          console.warn('Failed to parse existing EVENT_SCORES tag:', e);
        }
      }

      const teamAdjustments: Record<string, number> = { blue: 0, green: 0, purple: 0, red: 0, ...(existingSaved?.teamAdjustments || {}) };

      // Calculate points from live submissions
      const profileLivePoints = new Map<any, number>();
      const genericLivePoints = new Map<string, number>();

      verifiedSubs.forEach((sub: any) => {
        const pts = Number(sub.points !== undefined && sub.points !== null ? sub.points : sub.calculated_score) || 0;
        if (String(sub.user_id).startsWith('team_pts_')) {
          const team = String(sub.user_id).substring('team_pts_'.length);
          if (teamAdjustments[team] !== undefined) {
            teamAdjustments[team] += pts;
          }
          return;
        }

        const rawSid = String(sub.user_id).trim();
        const cleanSid = rawSid.startsWith('discord_') ? rawSid.replace('discord_', '') : rawSid;
        const prof = profileMap.get(rawSid) || profileMap.get(cleanSid);
        if (prof) {
          profileLivePoints.set(prof, (profileLivePoints.get(prof) || 0) + pts);
        } else {
          genericLivePoints.set(cleanSid, (genericLivePoints.get(cleanSid) || 0) + pts);
        }
      });

      eventAdjustments.forEach((adj: any) => {
        const pts = Number(adj.points) || 0;
        if (adj.user_id && String(adj.user_id).startsWith('team_pts_')) {
          const team = String(adj.user_id).substring('team_pts_'.length);
          if (teamAdjustments[team] !== undefined) {
            teamAdjustments[team] += pts;
          }
          return;
        }
        if (adj.user_id) {
          const rawSid = String(adj.user_id).trim();
          const cleanSid = rawSid.startsWith('discord_') ? rawSid.replace('discord_', '') : rawSid;
          const prof = profileMap.get(rawSid) || profileMap.get(cleanSid);
          if (prof) {
            profileLivePoints.set(prof, (profileLivePoints.get(prof) || 0) + pts);
          } else {
            genericLivePoints.set(cleanSid, (genericLivePoints.get(cleanSid) || 0) + pts);
          }
        }
      });

      const userScores: Record<string, number> = {};
      const userTeams: Record<string, string> = { ...(existingSaved?.userTeams || {}) };

      // Map profiles into userScores and userTeams
      (profiles || []).forEach((p: any) => {
        const primaryId = p.steamid ? String(p.steamid) : (p.discord_id ? `discord_${p.discord_id}` : String(p.id));
        const candidateKeys = [
          p.steamid ? String(p.steamid) : null,
          p.discord_id ? String(p.discord_id) : null,
          p.discord_id ? `discord_${p.discord_id}` : null,
          p.id ? String(p.id) : null
        ].filter(Boolean) as string[];

        // Check if forced by admin
        if (existingSaved?.forcedByAdmin && !forceResync) {
          let forcedPts: number | null = null;
          for (const k of candidateKeys) {
            if (existingSaved.userScores?.[k] !== undefined) {
              forcedPts = Number(existingSaved.userScores[k]) || 0;
              break;
            }
          }
          if (forcedPts !== null) {
            userScores[primaryId] = forcedPts;
            if (p.steamid) userScores[String(p.steamid)] = forcedPts;
            if (p.discord_id) userScores[`discord_${p.discord_id}`] = forcedPts;
          }
        } else if (isCurrentOrActive || forceResync) {
          const livePts = profileLivePoints.get(p) || 0;
          if (livePts > 0) {
            userScores[primaryId] = livePts;
            if (p.steamid) userScores[String(p.steamid)] = livePts;
            if (p.discord_id) userScores[`discord_${p.discord_id}`] = livePts;
          }
        } else {
          const livePts = profileLivePoints.get(p) || 0;
          let savedPts = 0;
          for (const k of candidateKeys) {
            if (existingSaved?.userScores?.[k] !== undefined) {
              savedPts = Math.max(savedPts, Number(existingSaved.userScores[k]) || 0);
            }
          }
          const finalPts = Math.max(livePts, savedPts);
          if (finalPts > 0) {
            userScores[primaryId] = finalPts;
            if (p.steamid) userScores[String(p.steamid)] = finalPts;
            if (p.discord_id) userScores[`discord_${p.discord_id}`] = finalPts;
          }
        }

        // Determine team strictly from user_event_teams or savedScores (no profiles.team fallback)
        let team = 'none';
        for (const k of candidateKeys) {
          if (uetMap.get(k) && uetMap.get(k) !== 'none') {
            team = uetMap.get(k)!;
            break;
          }
          if (existingSaved?.userTeams?.[k] && existingSaved.userTeams[k] !== 'none') {
            team = existingSaved.userTeams[k];
            break;
          }
        }
        if (team !== 'none') {
          userTeams[primaryId] = team;
          if (p.steamid) userTeams[String(p.steamid)] = team;
          if (p.discord_id) userTeams[`discord_${p.discord_id}`] = team;
        }
      });

      // Handle generic users without profile
      genericLivePoints.forEach((pts, uid) => {
        if (!userScores[uid] && pts > 0) {
          userScores[uid] = pts;
        }
      });

      // Preserve existing userTeams from user_event_teams
      (uets || []).forEach((u: any) => {
        if (u.steamid && u.team && u.team !== 'none') {
          userTeams[String(u.steamid)] = u.team;
        }
      });

      // Calculate team totals from user scores
      const teamUserSums: Record<string, number> = { blue: 0, green: 0, purple: 0, red: 0 };
      (profiles || []).forEach((p: any) => {
        const primaryId = p.steamid ? String(p.steamid) : (p.discord_id ? `discord_${p.discord_id}` : String(p.id));
        const pts = userScores[primaryId] || (p.steamid ? userScores[String(p.steamid)] : 0) || (p.discord_id ? userScores[`discord_${p.discord_id}`] : 0) || 0;
        const team = userTeams[primaryId] || (p.steamid ? userTeams[String(p.steamid)] : null) || (p.discord_id ? userTeams[`discord_${p.discord_id}`] : null);
        if (team && teamUserSums[team] !== undefined) {
          teamUserSums[team] += pts;
        }
      });

      const teamTotals: Record<string, number> = { blue: 0, green: 0, purple: 0, red: 0 };
      ['blue', 'green', 'purple', 'red'].forEach((t) => {
        const liveTotal = (teamUserSums[t] || 0) + (teamAdjustments[t] || 0);
        if (existingSaved?.forcedByAdmin && existingSaved?.teamTotals?.[t] !== undefined && !forceResync) {
          teamTotals[t] = Number(existingSaved.teamTotals[t]) || 0;
        } else if (isCurrentOrActive || forceResync) {
          teamTotals[t] = liveTotal;
        } else {
          const existingTot = Number(existingSaved?.teamTotals?.[t]) || 0;
          teamTotals[t] = Math.max(liveTotal, existingTot);
        }
      });

      // Determine winner team
      let winnerTeam: string | null = null;
      let maxPts = -1;
      for (const t of ['blue', 'purple', 'green', 'red']) {
        if (teamTotals[t] > maxPts && teamTotals[t] > 0) {
          maxPts = teamTotals[t];
          winnerTeam = t;
        }
      }
      if (!winnerTeam) winnerTeam = event.winner_team;

      const newSnapshot = {
        teamTotals,
        userScores: (existingSaved?.forcedByAdmin && existingSaved?.userScores && !forceResync)
          ? { ...userScores, ...existingSaved.userScores }
          : userScores,
        userTeams,
        teamAdjustments,
        winnerTeam: winnerTeam || existingSaved?.winnerTeam || event.winner_team,
        forcedByAdmin: existingSaved?.forcedByAdmin && !forceResync ? true : undefined,
        forcedAt: existingSaved?.forcedByAdmin && !forceResync ? existingSaved.forcedAt : undefined,
        updatedAt: new Date().toISOString()
      };

      const snapshotStr = `<!--EVENT_SCORES:${JSON.stringify(newSnapshot)}-->`;
      let updatedDesc = event.description || '';
      if (updatedDesc.includes('<!--EVENT_SCORES:')) {
        updatedDesc = updatedDesc.replace(/<!--EVENT_SCORES:.*?-->/s, snapshotStr);
      } else {
        updatedDesc = updatedDesc ? `${updatedDesc}\n${snapshotStr}` : snapshotStr;
      }

      if (winnerTeam) {
        const winnerStr = `<!--WINNER:${winnerTeam}-->`;
        if (updatedDesc.includes('<!--WINNER:')) {
          updatedDesc = updatedDesc.replace(/<!--WINNER:.*?-->/, winnerStr);
        } else {
          updatedDesc = `${updatedDesc}\n${winnerStr}`;
        }
      }

      await supabase
        .from('events')
        .update({
          winner_team: winnerTeam || event.winner_team,
          description: updatedDesc
        })
        .eq('id', eventId);

      console.log(`[EnsureEventScoresSaved] Saved score snapshot for event ${eventId} (forceResync=${forceResync})`, teamTotals);
    } catch (err) {
      console.error(`[EnsureEventScoresSaved] Error saving scores for event ${eventId}:`, err);
    }
  }

  // Helper to sync points
  async function syncUserPoints(supabase: any, steamid: string, eventIdToSync?: string) {
    if (!steamid || steamid === 'system_notification' || String(steamid).startsWith('team_pts_')) return null;

    try {
      console.log(`[Sync] Starting sync for user ${steamid}`);

      const cleanSteamId = String(steamid).trim();
      const cleanDiscordId = cleanSteamId.startsWith('discord_') ? cleanSteamId.replace('discord_', '') : cleanSteamId;

      // Lookup candidate IDs for user
      const { data: profile } = await supabase
        .from('profiles')
        .select('steamid, discord_id, id')
        .or(`steamid.eq.${cleanSteamId},steamid.eq.${cleanDiscordId},discord_id.eq.${cleanSteamId},discord_id.eq.${cleanDiscordId},id.eq.${cleanSteamId},id.eq.${cleanDiscordId}`)
        .maybeSingle();

      const candidateIds = Array.from(new Set([
        cleanSteamId,
        cleanDiscordId,
        `discord_${cleanDiscordId}`,
        profile?.steamid ? String(profile.steamid).trim() : null,
        profile?.discord_id ? String(profile.discord_id).trim() : null,
        profile?.discord_id ? `discord_${String(profile.discord_id).trim().replace('discord_', '')}` : null,
        profile?.id ? String(profile.id).trim() : null
      ].filter(Boolean))) as string[];
      
      let targetEventId = eventIdToSync;
      if (!targetEventId) {
        let { data: activeEvent, error: eventError } = await supabase
          .from('events')
          .select('id')
          .eq('is_active', true)
          .maybeSingle();

        if (eventError) {
          console.error(`[Sync] Error fetching active event during sync for ${steamid}:`, eventError);
        }

        if (!activeEvent) {
          const { data: recentEvent } = await supabase
            .from('events')
            .select('id')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          activeEvent = recentEvent;
        }
        targetEventId = activeEvent?.id;
      }

      let totalPoints = 0;

      if (targetEventId) {
        // Sum verified submissions strictly for target event
        const { data: userSubmissions, error: subError } = await supabase
          .from('submissions')
          .select('points, calculated_score, id, status, user_id, event_id, game_name, platform')
          .in('user_id', candidateIds)
          .eq('event_id', targetEventId);

        if (subError) {
          console.error(`[Sync] Error fetching submissions for ${steamid}:`, subError);
          throw subError;
        }

        const verifiedSubmissions = (userSubmissions || []).filter((sub: any) => {
          if (sub.game_name === 'Event Update') return false;
          return sub.status === 'verified' || sub.status === 'approved' || !sub.status;
        });

        // Fetch valid screenshots count to guard against orphaned points
        const { data: validScreenshots } = await supabase
          .from('screenshot_submissions')
          .select('id, user_id')
          .in('user_id', candidateIds)
          .eq('event_id', targetEventId);

        const validCount = (validScreenshots || []).length;
        let screenshotPointsSeen = 0;

        for (const sub of verifiedSubmissions) {
          const isScreenshot = sub.platform === 'Screenshot Event' || 
            (sub.game_name && sub.game_name.includes('Screenshot Contest Submission')) ||
            (sub.game_name && sub.game_name.includes('Screenshot Submission'));

          if (isScreenshot) {
            if (screenshotPointsSeen >= validCount) {
              // Excess/orphaned screenshot submission row from a deleted screenshot - do not count
              continue;
            }
            screenshotPointsSeen++;
          }

          const pts = Number(sub.points !== undefined && sub.points !== null ? sub.points : sub.calculated_score) || 0;
          totalPoints += Math.round(pts);
        }

        // Add user adjustments strictly for target event
        const { data: userAdjustments } = await supabase
          .from('team_adjustments')
          .select('points, event_id')
          .in('user_id', candidateIds)
          .eq('event_id', targetEventId);

        (userAdjustments || []).forEach((adj: any) => {
          totalPoints += Math.round(Number(adj.points) || 0);
        });
      } else {
        totalPoints = 0;
      }

      console.log(`[Sync] Calculated totalPoints: ${totalPoints} for user ${steamid}`);

      const orFilterParts = candidateIds.map(cid => {
        const clean = cid.replace('discord_', '');
        return `steamid.eq.${cid},steamid.eq.${clean},discord_id.eq.${cid},discord_id.eq.${clean},id.eq.${cid}`;
      });
      const orFilter = orFilterParts.join(',');

      const { data: updateResult, error: profileError } = await supabase
        .from('profiles')
        .update({ points: totalPoints })
        .or(orFilter)
        .select();

      if (profileError) {
        console.error(`[Sync] Error updating profile for ${steamid}:`, profileError);
      } else {
        console.log(`[Sync] Successfully updated profile for ${steamid}. New data:`, updateResult?.[0]);
      }

      // If targetEventId exists, also sync event snapshot if it exists or is saved
      if (targetEventId) {
        try {
          await ensureEventScoresSaved(supabase, targetEventId);
        } catch (e) {
          console.warn('[Sync] ensureEventScoresSaved warning:', e);
        }
      }
        
      return totalPoints;
    } catch (err) {
      console.error('Failed to sync points for user:', steamid, err);
      return null;
    }
  }

  async function resyncAllUsersPoints(supabase: any) {
    try {
      const { data: users } = await supabase
        .from('profiles')
        .select('steamid')
        .neq('steamid', 'system_notification');

      if (users && users.length > 0) {
        for (const u of users) {
          const effectiveId = String(u.steamid || '');
          if (effectiveId) {
            await syncUserPoints(supabase, effectiveId);
          }
        }
      }
    } catch (err) {
      console.error('Failed to resync all users points:', err);
    }
  }

  app.get('/api/leaderboard/users', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      // 1. Fetch active event & its snapshot (if any)
      const { data: allEvents } = await supabase.from('events').select('*');
      const activeEvent = (allEvents || []).find((e: any) => Boolean(e.is_active) || String(e.is_active) === 'true') ||
        (allEvents || []).sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())[0];

      let savedScores: any = null;
      if (activeEvent?.description && activeEvent.description.includes('<!--EVENT_SCORES:')) {
        try {
          const match = activeEvent.description.match(/<!--EVENT_SCORES:(.*?)-->/s);
          if (match && match[1]) {
            savedScores = JSON.parse(match[1]);
          }
        } catch (e) {}
      }

      // Fetch user_event_teams for active event
      let uetMap = new Map<string, string>();
      if (activeEvent?.id) {
        const { data: uets } = await supabase
          .from('user_event_teams')
          .select('steamid, team')
          .eq('event_id', activeEvent.id);

        (uets || []).forEach((u: any) => {
          if (u.steamid && u.team && u.team !== 'none') {
            uetMap.set(String(u.steamid).trim(), u.team);
          }
        });
      }

      // 2. Fetch all profiles
      const { data: allProfiles, error: profileErr } = await supabase
        .from('profiles')
        .select('steamid, steam_name, steam_avatar, discord_id, discord_name, discord_avatar, active_avatar, team, status, points, role, id');

      if (profileErr) return res.status(500).json({ error: profileErr.message });

      // Build profileMap for robust multi-ID resolution across Steam, Discord, and UUID
      const profileMap = new Map<string, any>();
      (allProfiles || []).forEach((p: any) => {
        if (p.steamid) profileMap.set(String(p.steamid).trim(), p);
        if (p.discord_id) {
          const rawDid = String(p.discord_id).trim();
          const cleanDid = rawDid.startsWith('discord_') ? rawDid.replace('discord_', '') : rawDid;
          profileMap.set(rawDid, p);
          profileMap.set(cleanDid, p);
          profileMap.set(`discord_${cleanDid}`, p);
        }
        if (p.id) profileMap.set(String(p.id).trim(), p);
      });

      // 3. Fetch submissions strictly for active event (paginated)
      const { data: allSubs, error: subError } = activeEvent?.id
        ? await fetchAllRows((from, to) =>
            supabase
              .from('submissions')
              .select('id, user_id, points, calculated_score, game_name, status, platform, event_id, notes')
              .eq('event_id', activeEvent.id)
              .range(from, to)
          )
        : { data: [], error: null };

      if (subError) throw subError;

      const verifiedSubs = (allSubs || []).filter((sub: any) => {
        const isVerified = sub.status === 'verified' || sub.status === 'approved' || !sub.status;
        if (!isVerified) return false;
        return Boolean(activeEvent && sub.event_id && String(sub.event_id) === String(activeEvent.id));
      });

      // 4. Fetch valid screenshot submissions to guard against orphaned screenshot points
      const { data: allScreenshots } = await supabase.from('screenshot_submissions').select('user_id');
      const userScreenshotCount: Record<string, number> = {};
      (allScreenshots || []).forEach((sc: any) => {
        const rawId = String(sc.user_id || '').trim();
        const cleanUid = rawId.startsWith('discord_') ? rawId.replace('discord_', '') : rawId;
        if (cleanUid) {
          userScreenshotCount[cleanUid] = (userScreenshotCount[cleanUid] || 0) + 1;
          const prof = profileMap.get(rawId) || profileMap.get(cleanUid);
          if (prof) {
            if (prof.steamid) userScreenshotCount[String(prof.steamid)] = (userScreenshotCount[String(prof.steamid)] || 0) + 1;
            if (prof.discord_id) {
              const dClean = String(prof.discord_id).replace('discord_', '');
              userScreenshotCount[dClean] = (userScreenshotCount[dClean] || 0) + 1;
              userScreenshotCount[`discord_${dClean}`] = (userScreenshotCount[`discord_${dClean}`] || 0) + 1;
            }
            if (prof.id) userScreenshotCount[String(prof.id)] = (userScreenshotCount[String(prof.id)] || 0) + 1;
          }
        }
      });

      // 5. Aggregate live submission points per profile
      const profilePointsMap = new Map<any, number>();
      const userScreenshotPointRowsCount: Record<string, number> = {};

      (verifiedSubs || []).forEach((sub: any) => {
        if (!sub.user_id || sub.user_id === 'system_notification' || String(sub.user_id).startsWith('team_pts_')) return;
        if (sub.game_name === 'Event Update') return;

        const rawSubUserId = String(sub.user_id || '').trim();
        const cleanSubUserId = rawSubUserId.startsWith('discord_') ? rawSubUserId.replace('discord_', '') : rawSubUserId;
        const prof = profileMap.get(rawSubUserId) || profileMap.get(cleanSubUserId);

        const isScreenshotPoint = sub.platform === 'Screenshot Event' || 
          (sub.game_name && sub.game_name.includes('Screenshot Contest Submission')) ||
          (sub.game_name && sub.game_name.includes('Screenshot Submission'));

        if (isScreenshotPoint) {
          const checkKey = prof?.steamid || prof?.discord_id || cleanSubUserId;
          const allowed = userScreenshotCount[checkKey] || userScreenshotCount[cleanSubUserId] || 0;
          const seen = userScreenshotPointRowsCount[checkKey] || 0;
          if (seen >= allowed) {
            // Orphaned/excess point row from a deleted screenshot - do not count
            return;
          }
          userScreenshotPointRowsCount[checkKey] = seen + 1;
        }

        const pts = Math.round(Number(sub.points !== undefined && sub.points !== null ? sub.points : sub.calculated_score) || 0);

        if (prof) {
          profilePointsMap.set(prof, (profilePointsMap.get(prof) || 0) + pts);
        }
      });

      // 6. Fetch adjustments strictly for active event (paginated)
      const { data: allAdjustments } = activeEvent?.id
        ? await fetchAllRows((from, to) =>
            supabase
              .from('team_adjustments')
              .select('user_id, points, event_id')
              .eq('event_id', activeEvent.id)
              .range(from, to)
          )
        : { data: [] };
      const adjustments = (allAdjustments || []).filter((adj: any) => {
        return Boolean(activeEvent && adj.event_id && String(adj.event_id) === String(activeEvent.id));
      });

      (adjustments || []).forEach((adj: any) => {
        if (!adj.user_id || String(adj.user_id).startsWith('team_pts_')) return;
        const pts = Math.round(Number(adj.points) || 0);
        const rawAdjUserId = String(adj.user_id || '').trim();
        const cleanAdjUserId = rawAdjUserId.startsWith('discord_') ? rawAdjUserId.replace('discord_', '') : rawAdjUserId;
        const prof = profileMap.get(rawAdjUserId) || profileMap.get(cleanAdjUserId);
        if (prof) {
          profilePointsMap.set(prof, (profilePointsMap.get(prof) || 0) + pts);
        }
      });

      // 7. Check if forcedByAdmin scores exist in activeEvent snapshot
      const forcedUserScores = (savedScores?.forcedByAdmin && savedScores?.userScores) ? savedScores.userScores : null;

      // Filter and enrich profiles: include if assigned to a team in user_event_teams or has points in active event
      const eligibleProfiles = (allProfiles || []).filter((p: any) => {
        const sid = p.steamid ? String(p.steamid).trim() : null;
        const did = p.discord_id ? String(p.discord_id).trim() : null;
        const cleanDid = did ? did.replace('discord_', '') : null;
        const uid = p.id ? String(p.id).trim() : null;

        const uetTeam = (sid && uetMap.get(sid)) ||
                        (did && uetMap.get(did)) ||
                        (cleanDid && (uetMap.get(cleanDid) || uetMap.get(`discord_${cleanDid}`))) ||
                        (uid && uetMap.get(uid)) ||
                        null;
        const effectiveTeam = uetTeam || (p.team && p.team !== 'none' ? p.team : 'none');
        const hasTeam = effectiveTeam && effectiveTeam !== 'none';
        const livePts = profilePointsMap.get(p) || 0;
        return hasTeam || livePts > 0;
      });

      const transformedUsers = eligibleProfiles.map((u: any) => {
        let finalAvatar = u.steam_avatar;
        if (u.active_avatar === 'discord' && u.discord_avatar) {
          finalAvatar = u.discord_avatar;
        }

        const sid = u.steamid ? String(u.steamid).trim() : null;
        const did = u.discord_id ? String(u.discord_id).trim() : null;
        const cleanDid = did ? did.replace('discord_', '') : null;
        const uid = u.id ? String(u.id).trim() : null;

        const uetTeam = (sid && uetMap.get(sid)) ||
                        (did && uetMap.get(did)) ||
                        (cleanDid && (uetMap.get(cleanDid) || uetMap.get(`discord_${cleanDid}`))) ||
                        (uid && uetMap.get(uid)) ||
                        null;
        const effectiveTeam = uetTeam || (u.team && u.team !== 'none' ? u.team : 'none');

        let userFinalPoints = profilePointsMap.get(u) || 0;

        if (forcedUserScores) {
          const rawCandidateIds = [
            u.steamid ? String(u.steamid) : null,
            u.discord_id ? String(u.discord_id) : null,
            u.discord_id ? `discord_${u.discord_id}` : null,
            u.id ? String(u.id) : null
          ].filter(Boolean) as string[];

          for (const cid of rawCandidateIds) {
            if (forcedUserScores[cid] !== undefined) {
              userFinalPoints = Number(forcedUserScores[cid]) || 0;
              break;
            }
          }
        }

        return {
          ...u,
          team: effectiveTeam,
          points: userFinalPoints,
          steam_avatar: finalAvatar
        };
      });

      transformedUsers.sort((a, b) => b.points - a.points);
      
      res.json(transformedUsers);
    } catch (err: any) {
      console.error('Failed to fetch leaderboard users:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.all('/api/leaderboards', (req, res) => leaderboardsHandler(req as any, res as any));
  app.all('/api/screenshots', (req, res) => screenshotHandler(req as any, res as any));
  app.all('/api/teams', (req, res) => teamsHandler(req as any, res as any));

  app.post(['/api/admin/start-new-event', '/api/admin/reset-event-teams'], async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });
    const { eventId, targetEventId } = req.body || {};
    let activeEvtId = eventId || targetEventId;
    if (!activeEvtId) {
      const { data: act } = await supabase.from('events').select('id').eq('is_active', true).maybeSingle();
      activeEvtId = act?.id;
    }
    if (!activeEvtId) return res.status(400).json({ error: 'No active event specified or found' });
    await savePreviousEventAndResetTeams(supabase, activeEvtId);
    return res.status(200).json({ success: true, message: 'Saved previous event teams and reset users for new event' });
  });

  app.post('/api/admin/close-event', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });
    const eventId = req.body?.id || req.body?.eventId;
    if (!eventId) return res.status(400).json({ error: 'Missing event ID' });
    await supabase.from('events').update({ is_active: false }).eq('id', eventId);
    return res.status(200).json({ success: true });
  });

  app.get('/api/leaderboard/games', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      const { eventId } = req.query;
      let targetEventId = eventId ? String(eventId) : null;

      // Fetch active event info safely
      const { data: allEvents } = await supabase.from('events').select('id, is_active');
      const activeEvent = (allEvents || []).find((e: any) => Boolean(e.is_active) || String(e.is_active) === 'true');

      if (!targetEventId || targetEventId === 'null' || targetEventId === 'undefined') {
        if (!activeEvent) return res.json([]);
        targetEventId = activeEvent.id;
      }

      const isActiveTarget = activeEvent ? activeEvent.id === targetEventId : false;

      // 2. Query submissions for target event (paginated)
      const { data: submissions, error } = await fetchAllRows((from, to) => {
        let subQuery = supabase
          .from('submissions')
          .select('game_id, game_name, game_image, steam_appid, user_id, user_name, user_avatar, event_id, status, points, calculated_score');

        if (targetEventId === 'all') {
          // No event_id filter
        } else if (isActiveTarget) {
          subQuery = subQuery.or(`event_id.eq.${targetEventId},event_id.is.null`);
        } else {
          subQuery = subQuery.eq('event_id', targetEventId);
        }

        return subQuery.range(from, to);
      });

      if (error) throw error;
      if (!submissions || submissions.length === 0) return res.json([]);

      // Filter out non-game entries AND filter for approved/verified submissions
      const isApproved = (s: any) => 
        s.status === 'verified' || 
        s.status === 'approved';

      const validSubmissions = submissions.filter((s: any) => {
        if (!s.game_name) return false;
        if (!isApproved(s)) return false;
        const lower = s.game_name.toLowerCase();
        if (
          lower === 'event update' || 
          lower === 'team adjustment' || 
          lower === 'bingo points' || 
          lower === 'screenshot points' || 
          lower === 'team award' || 
          lower.includes('manual award')
        ) return false;
        return true;
      });

      if (validSubmissions.length === 0) return res.json([]);

      // 3. Fetch user profiles for these submissions
      const userIds = Array.from(new Set(validSubmissions.map((s: any) => s.user_id).filter(Boolean)));
      let profileMap: Record<string, any> = {};

      if (userIds.length > 0) {
        const { data: profiles } = await supabase
          .from('profiles')
          .select('steamid, id, discord_id, steam_name, discord_name, steam_avatar, discord_avatar, active_avatar');

        (profiles || []).forEach((p: any) => {
          let avatar = p.steam_avatar || p.discord_avatar || '';
          if (p.active_avatar === 'discord' && p.discord_avatar) avatar = p.discord_avatar;
          
          const profileObj = {
            steamid: p.steamid || p.id || (p.discord_id ? `discord_${p.discord_id}` : 'gamer'),
            steam_name: p.steam_name || p.discord_name || 'Member',
            steam_avatar: avatar
          };

          const keys = [p.steamid, p.id, p.discord_id, p.discord_id ? `discord_${p.discord_id}` : null].filter(Boolean);
          keys.forEach(k => {
            profileMap[String(k)] = profileObj;
          });
        });
      }

      // 4. Group by game
      const gamesMap = new Map();
      validSubmissions.forEach((s: any) => {
        const key = s.game_id || s.game_name || (s.steam_appid ? String(s.steam_appid) : null);
        if (!key) return;

        if (!gamesMap.has(key)) {
          gamesMap.set(key, {
            game_id: s.game_id || key,
            game_name: s.game_name,
            game_image: s.game_image,
            steam_appid: s.steam_appid,
            users: []
          });
        }
        const game = gamesMap.get(key);
        const profile = profileMap[String(s.user_id)];
        const userObj = profile || {
          steamid: s.user_id,
          steam_name: s.user_name || 'Member',
          steam_avatar: s.user_avatar || ''
        };

        if (!game.users.find((u: any) => u.steamid === userObj.steamid)) {
          game.users.push(userObj);
        }
      });

      res.json(Array.from(gamesMap.values()));
    } catch (err) {
      console.error('Failed to fetch games leaderboard:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/leaderboard/event/:eventId', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    const { eventId } = req.params;
    console.log(`\n[Leaderboard API] === Fetching event leaderboard for eventId: "${eventId}" ===`);

    try {
      // 1. Fetch event metadata
      let { data: event, error: eventErr } = await supabase
        .from('events')
        .select('*')
        .eq('id', eventId)
        .maybeSingle();

      if (eventErr || !event) {
        console.warn(`[Leaderboard API] Event not found or query error for eventId: "${eventId}"`, eventErr);
        return res.status(404).json({ error: 'Event not found' });
      }

      console.log(`[Leaderboard API] Event found: "${event.title || event.name}" (ID: ${event.id}, is_active: ${event.is_active})`);

      // 1.5 Parse saved score snapshot if available
      let savedScores: any = null;
      if (event.description && event.description.includes('<!--EVENT_SCORES:')) {
        try {
          const match = event.description.match(/<!--EVENT_SCORES:(.*?)-->/s);
          if (match && match[1]) {
            savedScores = JSON.parse(match[1]);
            console.log(`[Leaderboard API] Parsed saved score snapshot. forcedByAdmin: ${Boolean(savedScores?.forcedByAdmin)}, forcedAt: ${savedScores?.forcedAt || 'N/A'}`);
            if (savedScores?.forcedByAdmin) {
              console.log(`[Leaderboard API] Forced team totals:`, savedScores?.teamTotals);
              console.log(`[Leaderboard API] Forced user scores count: ${Object.keys(savedScores?.userScores || {}).length}`);
            }
          }
        } catch (e) {
          console.warn('[Leaderboard API] Failed to parse saved EVENT_SCORES:', e);
        }
      } else {
        console.log(`[Leaderboard API] No saved score snapshot in event description.`);
      }

      // If event is not active and missing snapshot, generate & save snapshot now
      if (!event.is_active && !savedScores) {
        console.log(`[Leaderboard API] Event is inactive and lacks snapshot. Auto-generating snapshot...`);
        await ensureEventScoresSaved(supabase, eventId);
        const { data: reFetchedEv } = await supabase.from('events').select('description').eq('id', eventId).maybeSingle();
        if (reFetchedEv?.description && reFetchedEv.description.includes('<!--EVENT_SCORES:')) {
          try {
            const match = reFetchedEv.description.match(/<!--EVENT_SCORES:(.*?)-->/s);
            if (match && match[1]) {
              savedScores = JSON.parse(match[1]);
              console.log(`[Leaderboard API] Generated and loaded initial snapshot:`, savedScores?.teamTotals);
            }
          } catch (e) {}
        }
      }

      // 2. Fetch all verified submissions and adjustments for this event
      const { data: activeEvent } = await supabase
        .from('events')
        .select('id')
        .eq('is_active', true)
        .maybeSingle();

      const isCurrentOrActive = activeEvent ? activeEvent.id === eventId : Boolean(event.is_active);

      const { data: allEventSubs, error: subErr } = await fetchAllRows((from, to) =>
        supabase
          .from('submissions')
          .select('*')
          .eq('event_id', eventId)
          .range(from, to)
      );

      if (subErr) throw subErr;

      const isMatchingSub = (sub: any) => {
        if (!sub.user_id || sub.user_id === 'system_notification' || sub.game_name === 'Event Update') return false;
        const isVerified = sub.status === 'verified' || sub.status === 'approved' || !sub.status;
        if (!isVerified) return false;
        return Boolean(sub.event_id && String(sub.event_id) === String(eventId));
      };

      const eventSubs = (allEventSubs || []).filter(isMatchingSub);

      const { data: allAdjustments } = await fetchAllRows((from, to) =>
        supabase
          .from('team_adjustments')
          .select('*')
          .eq('event_id', eventId)
          .range(from, to)
      );

      const isMatchingAdj = (adj: any) => {
        return Boolean(adj.event_id && String(adj.event_id) === String(eventId));
      };

      const eventAdjustments = (allAdjustments || []).filter(isMatchingAdj);

      console.log(`[Leaderboard API] Verified submissions retrieved: ${eventSubs.length}, adjustments: ${eventAdjustments.length}`);

      // 3. Fetch user_event_teams for this event
      const { data: uets } = await supabase
        .from('user_event_teams')
        .select('steamid, team')
        .eq('event_id', eventId);

      const uetMap = new Map<string, string>();
      (uets || []).forEach((u: any) => {
        if (u.steamid) uetMap.set(String(u.steamid), u.team);
      });

      // 4. Fetch profiles
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, steamid, steam_name, steam_avatar, discord_name, discord_avatar, discord_id, active_avatar, team, status, role, points');

      const profileMap = new Map<string, any>();
      (profiles || []).forEach((p: any) => {
        if (p.steamid) profileMap.set(String(p.steamid).trim(), p);
        if (p.discord_id) {
          const rawDid = String(p.discord_id).trim();
          const cleanDid = rawDid.startsWith('discord_') ? rawDid.replace('discord_', '') : rawDid;
          profileMap.set(rawDid, p);
          profileMap.set(cleanDid, p);
          profileMap.set(`discord_${cleanDid}`, p);
        }
        if (p.id) profileMap.set(String(p.id).trim(), p);
      });

      // 5. Calculate user event points & team adjustments
      const teamAdjustments: Record<string, number> = { blue: 0, green: 0, purple: 0, red: 0, ...(savedScores?.teamAdjustments || {}) };
      const adjustmentLogs: any[] = [];

      const profileLivePoints = new Map<any, number>();
      const genericLivePoints = new Map<string, number>();

      (eventSubs || []).forEach((sub: any) => {
        const pts = Number(sub.points !== undefined && sub.points !== null ? sub.points : sub.calculated_score) || 0;

        if (String(sub.user_id).startsWith('team_pts_')) {
          const team = String(sub.user_id).substring('team_pts_'.length);
          if (teamAdjustments[team] !== undefined) {
            teamAdjustments[team] += pts;
          }
          adjustmentLogs.push({
            id: sub.id,
            user_id: sub.user_id,
            notes: sub.notes || 'Bonus points awarded',
            points: pts,
            created_at: sub.created_at
          });
          return;
        }

        const rawSid = String(sub.user_id).trim();
        const cleanSid = rawSid.startsWith('discord_') ? rawSid.replace('discord_', '') : rawSid;
        const prof = profileMap.get(rawSid) || profileMap.get(cleanSid);
        if (prof) {
          profileLivePoints.set(prof, (profileLivePoints.get(prof) || 0) + pts);
        } else {
          genericLivePoints.set(cleanSid, (genericLivePoints.get(cleanSid) || 0) + pts);
        }
      });

      (eventAdjustments || []).forEach((adj: any) => {
        const pts = Number(adj.points) || 0;
        if (adj.user_id && String(adj.user_id).startsWith('team_pts_')) {
          const team = String(adj.user_id).substring('team_pts_'.length);
          if (teamAdjustments[team] !== undefined) {
            teamAdjustments[team] += pts;
          }
          adjustmentLogs.push({
            id: adj.id,
            user_id: adj.user_id,
            notes: adj.reason || adj.notes || 'Team adjustment',
            points: pts,
            created_at: adj.created_at
          });
          return;
        }
        if (adj.user_id) {
          const rawSid = String(adj.user_id).trim();
          const cleanSid = rawSid.startsWith('discord_') ? rawSid.replace('discord_', '') : rawSid;
          const prof = profileMap.get(rawSid) || profileMap.get(cleanSid);
          if (prof) {
            profileLivePoints.set(prof, (profileLivePoints.get(prof) || 0) + pts);
          } else {
            genericLivePoints.set(cleanSid, (genericLivePoints.get(cleanSid) || 0) + pts);
          }
          adjustmentLogs.push({
            id: adj.id,
            user_id: adj.user_id,
            notes: adj.reason || adj.notes || 'Point adjustment',
            points: pts,
            created_at: adj.created_at
          });
        }
      });

      // 6. Build User List and unified user points
      const usersList: any[] = [];
      const userTeamsMap: Record<string, string> = { ...(savedScores?.userTeams || {}) };

      (profiles || []).forEach((p: any) => {
        const primaryId = p.steamid ? String(p.steamid) : (p.discord_id ? `discord_${p.discord_id}` : String(p.id));
        const candidateKeys = [
          p.steamid ? String(p.steamid) : null,
          p.discord_id ? String(p.discord_id) : null,
          p.discord_id ? `discord_${p.discord_id}` : null,
          p.id ? String(p.id) : null
        ].filter(Boolean) as string[];

        let points = 0;
        if (savedScores?.forcedByAdmin && savedScores?.userScores) {
          for (const k of candidateKeys) {
            if (savedScores.userScores[k] !== undefined) {
              points = Number(savedScores.userScores[k]) || 0;
              break;
            }
          }
        } else if (isCurrentOrActive) {
          points = profileLivePoints.get(p) || 0;
        } else {
          const livePts = profileLivePoints.get(p) || 0;
          let savedPts = 0;
          for (const k of candidateKeys) {
            if (savedScores?.userScores?.[k] !== undefined) {
              savedPts = Math.max(savedPts, Number(savedScores.userScores[k]) || 0);
            }
          }
          points = Math.max(livePts, savedPts);
        }

        // Determine user team strictly from user_event_teams or savedScores (no profiles.team fallback)
        let userTeam = 'none';
        for (const k of candidateKeys) {
          if (uetMap.get(k) && uetMap.get(k) !== 'none') {
            userTeam = uetMap.get(k)!;
            break;
          }
          if (savedScores?.userTeams?.[k] && savedScores.userTeams[k] !== 'none') {
            userTeam = savedScores.userTeams[k];
            break;
          }
        }
        if (userTeam !== 'none') {
          userTeamsMap[primaryId] = userTeam;
        }

        let finalAvatar = p.steam_avatar || '';
        if (p.active_avatar === 'discord' && p.discord_avatar) {
          finalAvatar = p.discord_avatar;
        } else if (!finalAvatar && p.discord_avatar) {
          finalAvatar = p.discord_avatar;
        }

        if (points > 0 || userTeam !== 'none' || p.steamid || p.discord_id) {
          usersList.push({
            steamid: primaryId,
            steam_name: p.steam_name || p.discord_name || 'User',
            steam_avatar: finalAvatar,
            discord_name: p.discord_name || null,
            team: userTeam,
            status: p.status || '',
            role: p.role || 'user',
            points: points
          });
        }
      });

      // Include generic users without profiles
      genericLivePoints.forEach((pts, uid) => {
        if (!usersList.find(u => u.steamid === uid)) {
          let forcedPts: number | null = null;
          if (savedScores?.forcedByAdmin && savedScores?.userScores?.[uid] !== undefined) {
            forcedPts = Number(savedScores.userScores[uid]) || 0;
          }
          const savedPts = Number(savedScores?.userScores?.[uid]) || 0;
          const finalPts = forcedPts !== null ? forcedPts : Math.max(pts, savedPts);
          const team = uetMap.get(uid) || savedScores?.userTeams?.[uid] || 'none';
          usersList.push({
            steamid: uid,
            steam_name: uid.startsWith('discord_') ? `Discord User (${uid.slice(-4)})` : uid,
            steam_avatar: '',
            discord_name: null,
            team: team,
            status: '',
            role: 'user',
            points: finalPts
          });
        }
      });

      usersList.sort((a, b) => b.points - a.points);
      const allUsers = usersList.map((u, idx) => ({ ...u, rank: idx + 1 }));

      // 7. Calculate Team Standings
      const teamUserSums: Record<string, number> = { blue: 0, green: 0, purple: 0, red: 0 };
      const teamUserCounts: Record<string, number> = { blue: 0, green: 0, purple: 0, red: 0 };

      allUsers.forEach(u => {
        if (u.team && teamUserSums[u.team] !== undefined) {
          teamUserSums[u.team] += Number(u.points) || 0;
          teamUserCounts[u.team] += 1;
        }
      });

      const teamStandings = ['blue', 'purple', 'green', 'red'].map((t) => {
        const liveTotal = (teamUserSums[t] || 0) + (teamAdjustments[t] || 0);
        let totalTeamPoints = liveTotal;

        if (savedScores?.forcedByAdmin && savedScores?.teamTotals?.[t] !== undefined) {
          totalTeamPoints = Number(savedScores.teamTotals[t]);
        } else if (isCurrentOrActive) {
          totalTeamPoints = liveTotal;
        } else if (savedScores?.teamTotals?.[t] !== undefined) {
          const savedTot = Number(savedScores.teamTotals[t]) || 0;
          totalTeamPoints = Math.max(liveTotal, savedTot);
        }

        let memberCount = teamUserCounts[t] || 0;
        if (memberCount === 0 && profiles) {
          memberCount = (profiles || []).filter((p: any) => p.team === t).length;
        }

        return {
          team: t,
          points: totalTeamPoints,
          members: memberCount,
          rank: 1
        };
      });

      teamStandings.sort((a, b) => b.points - a.points);
      teamStandings.forEach((s, idx) => { s.rank = idx + 1; });

      let calculatedWinner = event.winner_team || savedScores?.winnerTeam || null;
      if (!calculatedWinner && teamStandings.length > 0 && teamStandings[0].points > 0) {
        calculatedWinner = teamStandings[0].team;
      }

      console.log(`[Leaderboard API] Standings calculated successfully for "${event.title || event.name}":`);
      console.log(`[Leaderboard API] Team Standings:`, teamStandings.map(t => `${t.team}: ${t.points} pts (${t.members} members)`).join(' | '));
      const topSample = allUsers.slice(0, 5).map(u => `${u.steam_name} (${u.team}): ${u.points} pts`).join(', ');
      console.log(`[Leaderboard API] User Standings (Top 5 of ${allUsers.length}):`, topSample || 'None');

      res.json({
        event: {
          id: event.id,
          title: event.title,
          is_active: event.is_active,
          winner_team: calculatedWinner,
          start_date: event.start_date,
          end_date: event.end_date,
          description: event.description
        },
        standings: teamStandings,
        topUsers: allUsers,
        totalParticipants: usersList.length,
        adjustments: adjustmentLogs
      });
    } catch (err: any) {
      console.error('[Leaderboard API] Failed to fetch event leaderboard:', err);
      res.status(500).json({ error: 'Internal server error', details: err.message });
    }
  });

  // Admin route to forcefully re-sync/recompute event scores from verified submissions & team assignments
  app.post('/api/admin/resync-event-scores', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    const { eventId } = req.body;
    console.log(`\n[Admin API] === Request to re-sync event scores for eventId: "${eventId}" ===`);
    if (!eventId) return res.status(400).json({ error: 'eventId is required' });

    try {
      await ensureEventWinnerSaved(supabase, eventId);
      await ensureEventScoresSaved(supabase, eventId, true);

      const { data: updatedEvent, error } = await supabase
        .from('events')
        .select('*')
        .eq('id', eventId)
        .maybeSingle();

      if (error || !updatedEvent) {
        console.warn(`[Admin API] Event not found during resync for eventId: "${eventId}"`);
        return res.status(404).json({ error: 'Event not found' });
      }

      console.log(`[Admin API] Successfully re-synced scores for "${updatedEvent.title || updatedEvent.name}"`);
      res.json({ success: true, event: updatedEvent });
    } catch (err: any) {
      console.error('[Admin API] Failed to resync event scores:', err);
      res.status(500).json({ error: 'Failed to resync event scores', details: err.message });
    }
  });

  // Admin route to force explicit score overrides for an event
  app.post('/api/admin/force-event-scores', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    const { eventId, teamTotals, userScores, teamAdjustments, winnerTeam } = req.body;
    console.log(`\n[Admin API] === Request to FORCE event scores for eventId: "${eventId}" ===`);
    console.log(`[Admin API] Payload: teamTotals=`, teamTotals, `userScores count=${Object.keys(userScores || {}).length}, winnerTeam=${winnerTeam}`);

    if (!eventId) return res.status(400).json({ error: 'eventId is required' });

    try {
      const { data: event, error: fetchErr } = await supabase
        .from('events')
        .select('*')
        .eq('id', eventId)
        .maybeSingle();

      if (fetchErr || !event) return res.status(404).json({ error: 'Event not found' });

      let existingSaved: any = {};
      if (event.description && event.description.includes('<!--EVENT_SCORES:')) {
        try {
          const match = event.description.match(/<!--EVENT_SCORES:(.*?)-->/s);
          if (match && match[1]) existingSaved = JSON.parse(match[1]);
        } catch (e) {}
      }

      // Explicit user score overrides
      const mergedUserScores: Record<string, number> = {};
      if (userScores && typeof userScores === 'object') {
        for (const [k, v] of Object.entries(userScores)) {
          mergedUserScores[k] = Number(v) || 0;
        }
      } else if (existingSaved.userScores) {
        Object.assign(mergedUserScores, existingSaved.userScores);
      }

      const mergedTeamAdjustments = {
        blue: 0, green: 0, purple: 0, red: 0,
        ...(existingSaved.teamAdjustments || {}),
        ...(teamAdjustments || {})
      };

      const mergedTeamTotals: Record<string, number> = {
        blue: Number(teamTotals?.blue ?? existingSaved?.teamTotals?.blue ?? 0),
        green: Number(teamTotals?.green ?? existingSaved?.teamTotals?.green ?? 0),
        purple: Number(teamTotals?.purple ?? existingSaved?.teamTotals?.purple ?? 0),
        red: Number(teamTotals?.red ?? existingSaved?.teamTotals?.red ?? 0)
      };

      // Ensure user teams mapping is preserved
      const { data: allProfiles } = await supabase.from('profiles').select('steamid, team');
      const userTeamsMap: Record<string, string> = { ...(existingSaved.userTeams || {}) };
      (allProfiles || []).forEach((p: any) => {
        if (p.steamid && p.team && p.team !== 'none' && !userTeamsMap[p.steamid]) {
          userTeamsMap[p.steamid] = p.team;
        }
      });

      // Calculate winning team if not explicitly provided
      let finalWinner = winnerTeam;
      if (!finalWinner) {
        let maxPts = -1;
        for (const t of ['blue', 'purple', 'green', 'red']) {
          if (mergedTeamTotals[t] > maxPts && mergedTeamTotals[t] > 0) {
            maxPts = mergedTeamTotals[t];
            finalWinner = t;
          }
        }
      }
      if (!finalWinner) finalWinner = event.winner_team;

      const newSnapshot = {
        teamTotals: mergedTeamTotals,
        userScores: mergedUserScores,
        userTeams: userTeamsMap,
        teamAdjustments: mergedTeamAdjustments,
        forcedByAdmin: true,
        forcedAt: new Date().toISOString()
      };

      const snapshotStr = `<!--EVENT_SCORES:${JSON.stringify(newSnapshot)}-->`;
      let updatedDesc = event.description || '';
      if (updatedDesc.includes('<!--EVENT_SCORES:')) {
        updatedDesc = updatedDesc.replace(/<!--EVENT_SCORES:.*?-->/s, snapshotStr);
      } else {
        updatedDesc = updatedDesc ? `${updatedDesc}\n${snapshotStr}` : snapshotStr;
      }

      if (finalWinner) {
        const winnerStr = `<!--WINNER:${finalWinner}-->`;
        if (updatedDesc.includes('<!--WINNER:')) {
          updatedDesc = updatedDesc.replace(/<!--WINNER:.*?-->/, winnerStr);
        } else {
          updatedDesc = `${updatedDesc}\n${winnerStr}`;
        }
      }

      const { error: updateErr } = await supabase
        .from('events')
        .update({
          winner_team: finalWinner || event.winner_team,
          description: updatedDesc
        })
        .eq('id', eventId);

      if (updateErr) {
        console.error('[Admin API] Database update error in force-event-scores:', updateErr);
        throw updateErr;
      }

      console.log(`[Admin API] Successfully wrote forced snapshot to database for event "${event.title || event.name}" (ID: ${eventId}).`);
      console.log(`[Admin API] Final Forced Standings:`, mergedTeamTotals, `Winner: ${finalWinner}`);

      res.json({
        success: true,
        message: 'Event scores successfully forced and locked!',
        snapshot: newSnapshot,
        winnerTeam: finalWinner
      });
    } catch (err: any) {
      console.error('[Admin API] Failed to force event scores:', err);
      res.status(500).json({ error: 'Failed to force event scores', details: err.message });
    }
  });

  app.get('/api/users/:steamid', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    const { steamid } = req.params;
    const cleanId = String(steamid || '').startsWith('discord_') ? String(steamid).replace('discord_', '') : String(steamid || '');
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(steamid);

    const filterParts = [
      `steamid.eq.${steamid}`,
      `steamid.eq.${cleanId}`,
      `steamid.eq.discord_${cleanId}`,
      `discord_id.eq.${steamid}`,
      `discord_id.eq.${cleanId}`
    ];
    if (isUuid) {
      filterParts.unshift(`id.eq.${steamid}`);
    }

    let query = supabase.from('profiles')
      .select('steamid, steam_name, steam_avatar, discord_name, discord_avatar, discord_id, active_avatar, team, status, points, role, created_at, id')
      .or(filterParts.join(','))
      .limit(1);

    const { data: profiles, error } = await query;
    const profile = profiles?.[0];

    if (error || !profile) return res.status(404).json({ error: 'User not found' });

    const userCandIds = Array.from(new Set([
      steamid,
      cleanId,
      `discord_${cleanId}`,
      profile.steamid ? String(profile.steamid).trim() : null,
      profile.discord_id ? String(profile.discord_id).trim() : null,
      profile.discord_id ? `discord_${String(profile.discord_id).trim()}` : null,
      profile.id ? String(profile.id).trim() : null
    ].filter(Boolean))) as string[];

    let eventTeams: Record<string, string> = {};
    try {
      const uetFilter = userCandIds.map(id => `steamid.eq.${id}`).join(',');
      const { data: eventTeamsData } = await supabase
        .from('user_event_teams')
        .select('event_id, team')
        .or(uetFilter);

      (eventTeamsData || []).forEach((row: any) => {
        if (row.event_id && row.team) {
          eventTeams[row.event_id] = row.team;
        }
      });
    } catch (uetError) {
      console.warn('[Get User] Could not fetch user_event_teams:', uetError);
    }

    // Determine final avatar output based on choice
    let finalAvatar = profile.steam_avatar;
    if (profile.active_avatar === 'discord' && profile.discord_avatar) {
      finalAvatar = profile.discord_avatar;
    }
    
    // Compute active event points for profile
    let activeEventPts = 0;
    let activeEvent: any = null;
    try {
      const { data: actEvt } = await supabase
        .from('events')
        .select('id')
        .eq('is_active', true)
        .maybeSingle();
      activeEvent = actEvt;

      if (!activeEvent) {
        const { data: recentEvent } = await supabase
          .from('events')
          .select('id')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        activeEvent = recentEvent;
      }

      const candidateIds = Array.from(new Set([
        profile.steamid ? String(profile.steamid) : null,
        profile.discord_id ? String(profile.discord_id) : null,
        profile.discord_id ? `discord_${profile.discord_id}` : null,
        profile.id ? String(profile.id) : null
      ].filter(Boolean))) as string[];

      if (candidateIds.length > 0) {
        const filterParts = candidateIds.flatMap(id => [`user_id.eq.${id}`, `steamid.eq.${id}`]);
        let subQ = supabase.from('submissions').select('points, calculated_score, status, game_name').or(filterParts.join(','));
        if (activeEvent) {
          subQ = subQ.or(`event_id.eq.${activeEvent.id},event_id.is.null`);
        }
        const { data: profileSubs } = await subQ;
        (profileSubs || []).forEach((s: any) => {
          if (s.status === 'verified' || s.status === 'approved' || (!s.status && (Number(s.points) > 0 || Number(s.calculated_score) > 0))) {
            if (s.user_id === 'system_notification' || String(s.user_id).startsWith('team_pts_') || s.game_name === 'Event Update') return;
            activeEventPts += Math.round(Number(s.points !== undefined && s.points !== null ? s.points : s.calculated_score) || 0);
          }
        });

        const adjFilterParts = candidateIds.map(id => `user_id.eq.${id}`);
        let adjQ = supabase.from('team_adjustments').select('points').or(adjFilterParts.join(','));
        if (activeEvent) {
          adjQ = adjQ.or(`event_id.eq.${activeEvent.id},event_id.is.null`);
        }
        const { data: profileAdjs } = await adjQ;
        (profileAdjs || []).forEach((a: any) => {
          if (!a.user_id || String(a.user_id).startsWith('team_pts_')) return;
          activeEventPts += Math.round(Number(a.points) || 0);
        });
      }
    } catch (err) {
      console.warn('Failed to compute profile points:', err);
    }

    const calculatedUserPoints = activeEventPts > 0 ? activeEventPts : (profile.points || 0);

    // Transform to frontend format
    const transformedUser = {
      uid: String(profile.steamid || profile.discord_id || profile.id || steamid),
      steamId: String(profile.steamid || profile.discord_id || profile.id || steamid),
      steamName: profile.steam_name || profile.discord_name || 'Gamer',
      steamAvatar: finalAvatar || 'https://avatars.akamai.steamstatic.com/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg',
      discordName: profile.discord_name || null,
      discordAvatar: profile.discord_avatar || null,
      discordId: profile.discord_id || null,
      active_avatar: profile.active_avatar || 'steam',
      team: (profile.team && profile.team !== 'none' ? profile.team : null) || (activeEvent?.id && eventTeams[activeEvent.id]) || 'none',
      status: profile.status || '',
      points: Number(calculatedUserPoints) || 0,
      role: profile.role || 'member',
      isAdmin: profile.role === 'admin' || profile.role === 'admins' || profile.is_admin === true,
      createdAt: profile.created_at,
      eventTeams: eventTeams || {}
    };
    
    res.json(transformedUser);
  });

  app.post('/api/admin/update-user-team', async (req, res) => {
    try {
      const { targetSteamId, targetSteamIds, team, eventId, userId, targetTeamId } = req.body || {};
      const rawTargetTeam = targetTeamId !== undefined ? targetTeamId : team;
      const dbTeam = (!rawTargetTeam || rawTargetTeam === 'none' || rawTargetTeam === 'unassigned') ? null : String(rawTargetTeam).trim();

      const rawIds: string[] = Array.isArray(targetSteamIds) && targetSteamIds.length > 0
        ? targetSteamIds.map(String)
        : (userId ? [String(userId)] : (targetSteamId ? [String(targetSteamId)] : []));

      console.log('[Admin] Update Team Start:', { rawIds, team: dbTeam, eventId });

      const supabase = getSupabase();
      if (!supabase) {
        console.error('[Admin] Database unavailable');
        return res.status(500).json({ error: 'Database unavailable' });
      }

      if (rawIds.length === 0) {
        return res.status(400).json({ error: 'No user ID provided' });
      }

      // 1. Resolve active event if eventId not explicitly provided
      let targetEventId = eventId;
      if (!targetEventId) {
        const { data: activeEvent } = await supabase
          .from('events')
          .select('id')
          .eq('is_active', true)
          .maybeSingle();
        targetEventId = activeEvent?.id;
      }

      // 2. Perform atomic team update: write to profiles table, user_event_teams, and synchronize screenshot submissions
      const updatedRecords: any[] = [];
      for (const id of rawIds) {
        const cleanId = String(id).trim();
        const cleanDiscord = cleanId.startsWith('discord_') ? cleanId.replace('discord_', '') : cleanId;

        // Resolve profile safely without UUID cast syntax errors
        const profOrParts: string[] = [
          `steamid.eq.${cleanId}`,
          `steamid.eq.${cleanDiscord}`,
          `steamid.eq.discord_${cleanDiscord}`,
          `discord_id.eq.${cleanId}`,
          `discord_id.eq.${cleanDiscord}`
        ];
        if (isUuid(cleanId)) {
          profOrParts.unshift(`id.eq.${cleanId}`);
        }
        if (isUuid(cleanDiscord)) {
          profOrParts.unshift(`id.eq.${cleanDiscord}`);
        }

        const { data: prof } = await supabase
          .from('profiles')
          .select('id, steamid, discord_id, team, steam_name, discord_name')
          .or(profOrParts.join(','))
          .maybeSingle();

        const primarySteamId = prof?.steamid ? String(prof.steamid).trim() : cleanId;

        const candidateKeys = Array.from(new Set([
          cleanId,
          cleanDiscord,
          `discord_${cleanDiscord}`,
          prof?.steamid ? String(prof.steamid).trim() : null,
          prof?.discord_id ? String(prof.discord_id).trim() : null,
          prof?.discord_id ? `discord_${String(prof.discord_id).trim().replace('discord_', '')}` : null,
          prof?.id ? String(prof.id).trim() : null
        ].filter(Boolean))) as string[];

        // A. Update user's profile team in profiles table safely
        try {
          if (prof?.id) {
            await supabase.from('profiles').update({ team: dbTeam }).eq('id', prof.id);
          }
          if (prof?.steamid) {
            await supabase.from('profiles').update({ team: dbTeam }).eq('steamid', prof.steamid);
          }
          if (prof?.discord_id) {
            await supabase.from('profiles').update({ team: dbTeam }).eq('discord_id', prof.discord_id);
          }
          if (cleanId && /^\d{15,20}$/.test(cleanId)) {
            await supabase.from('profiles').update({ team: dbTeam }).eq('steamid', cleanId);
          }
          if (cleanDiscord && /^\d{16,21}$/.test(cleanDiscord)) {
            await supabase.from('profiles').update({ team: dbTeam }).eq('discord_id', cleanDiscord);
          }
          if (isUuid(cleanId)) {
            await supabase.from('profiles').update({ team: dbTeam }).eq('id', cleanId);
          }
        } catch (profErr) {
          console.warn('[Admin] Failed to update profile team in profiles table:', profErr);
        }

        // B. Update user_event_teams for targetEventId
        if (targetEventId) {
          if (!dbTeam) {
            // Unassigned: remove from user_event_teams
            for (const k of candidateKeys) {
              await supabase
                .from('user_event_teams')
                .delete()
                .eq('steamid', k)
                .eq('event_id', targetEventId);
            }
          } else {
            // Atomic UPSERT on user_event_teams for all relevant candidate keys
            const keysToUpsert = Array.from(new Set([
              primarySteamId,
              prof?.steamid,
              cleanId,
              cleanDiscord,
              prof?.discord_id
            ].filter(Boolean).map(String)));

            for (const key of keysToUpsert) {
              try {
                await supabase
                  .from('user_event_teams')
                  .upsert({
                    steamid: key,
                    event_id: targetEventId,
                    team: dbTeam
                  }, { onConflict: 'steamid,event_id' });
              } catch (e) {
                console.warn('[Admin] user_event_teams upsert note:', e);
              }
            }
          }
        }

        // C. Synchronize user's screenshot submissions to reflect the newly assigned team
        try {
          const teamForSub = dbTeam || 'none';
          const subFilterParts = candidateKeys.map(k => `user_id.eq.${k}`).join(',');

          if (subFilterParts) {
            if (targetEventId) {
              await supabase
                .from('screenshot_submissions')
                .update({ user_team: teamForSub })
                .eq('event_id', targetEventId)
                .or(subFilterParts);
            }

            // Also update all screenshot submissions for this user (including untagged)
            await supabase
              .from('screenshot_submissions')
              .update({ user_team: teamForSub })
              .or(subFilterParts);
          }

          for (const k of candidateKeys) {
            await supabase
              .from('screenshot_submissions')
              .update({ user_team: teamForSub })
              .eq('user_id', k);
          }
        } catch (syncErr) {
          console.warn('[Admin] Failed to synchronize screenshot submissions on team change:', syncErr);
        }

        updatedRecords.push({ userId: id, steamid: primarySteamId, eventId: targetEventId, team: dbTeam });
      }

      // Synchronize event score snapshot only if targetEventId is the active event (never force-resync past events)
      if (targetEventId) {
        try {
          await ensureEventScoresSaved(supabase, targetEventId);
        } catch (snapErr) {
          console.warn('[Admin] Failed to refresh event snapshot on team change:', snapErr);
        }
      }

      console.log(`[Admin] Successfully updated team for ${rawIds.length} user(s). Records:`, updatedRecords);
      return res.status(200).json({
        success: true,
        count: updatedRecords.length,
        updated: updatedRecords.length === 1 ? updatedRecords[0] : updatedRecords
      });
    } catch (err: any) {
      console.error('[Admin] Internal Exception in update-user-team:', err);
      return res.status(500).json({ error: 'Internal server error', details: String(err) });
    }
  });

  app.post('/api/logout', (req, res) => {
    (req as any).logout(() => res.json({ success: true }));
  });

  async function handleSteamUserStats(req: express.Request, res: express.Response) {
    try {
      const rawUserId = req.headers['x-user-id'];
      const rawSteamId = req.headers['x-steam-id'];
      const appIdQuery = req.query.appId || req.query.steamAppId;
      const gameTitleQuery = req.query.gameTitle || req.query.title;

      let steamId = typeof rawSteamId === 'string' && /^\d{15,20}$/.test(rawSteamId.trim()) ? rawSteamId.trim() : null;
      let userId = typeof rawUserId === 'string' && rawUserId.trim() ? rawUserId.trim() : null;

      const supabase = getSupabase();

      if (!steamId && userId && supabase) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('steamid, owned_games')
          .or(buildProfileOrFilter(String(userId)))
          .maybeSingle();
        if (profile?.steamid) {
          steamId = profile.steamid;
        }
      }

      if (!steamId && (req as any).user) {
        const u = (req as any).user;
        steamId = u.steamid || u.steamId || u.steam_id || null;
      }

      if (!steamId) {
        return res.status(400).json({
          success: false,
          error: 'No Steam ID found for your account. Please log in with Steam or connect your Steam ID in profile settings.'
        });
      }

      let appId: number | null = appIdQuery && !isNaN(Number(appIdQuery)) ? Number(appIdQuery) : null;

      if (!appId && gameTitleQuery && supabase) {
        const { data: gameData } = await supabase
          .from('games')
          .select('steam_appid')
          .ilike('title', `%${String(gameTitleQuery).trim()}%`)
          .maybeSingle();

        if (gameData?.steam_appid) {
          appId = Number(gameData.steam_appid);
        }
      }

      if (!appId && gameTitleQuery) {
        try {
          const searchRes = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(String(gameTitleQuery))}&l=english&cc=US`);
          const searchData: any = await searchRes.json();
          if (searchData?.items?.length > 0) {
            appId = Number(searchData.items[0].id);
          }
        } catch (e) {
          // ignore
        }
      }

      const apiKey = process.env.STEAM_API_KEY;

      let hoursPlayed = 0;
      let achievementsEarned = 0;
      let totalAchievements = 0;
      let gameFoundInLibrary = false;
      let hasNoAchievements = false;

      let ownedGames: any[] = [];
      if (apiKey) {
        try {
          const ownedRes = await fetch(`https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/?key=${apiKey}&steamid=${steamId}&format=json&include_appinfo=1&include_played_free_games=1`);
          if (ownedRes.ok) {
            const ownedData: any = await ownedRes.json();
            ownedGames = ownedData.response?.games || [];
          }
        } catch (err) {
          console.error('[Steam Stats API] Owned games fetch error:', err);
        }
      }

      let matchedGame = appId ? ownedGames.find(g => Number(g.appid) === Number(appId)) : null;
      if (!matchedGame && gameTitleQuery && ownedGames.length > 0) {
        const targetTitle = String(gameTitleQuery).toLowerCase().trim();
        matchedGame = ownedGames.find(g => g.name && g.name.toLowerCase().trim() === targetTitle) ||
                      ownedGames.find(g => g.name && g.name.toLowerCase().includes(targetTitle));
        if (matchedGame && !appId) {
          appId = Number(matchedGame.appid);
        }
      }

      if (matchedGame) {
        gameFoundInLibrary = true;
        const playtimeMinutes = matchedGame.playtime_forever || 0;
        hoursPlayed = Math.round((playtimeMinutes / 60) * 10) / 10;
      }

      if (appId && apiKey) {
        try {
          const achRes = await fetch(`https://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v0001/?appid=${appId}&key=${apiKey}&steamid=${steamId}`);
          if (achRes.ok) {
            const achData: any = await achRes.json();
            if (achData.playerstats?.success) {
              const achList = achData.playerstats.achievements || [];
              totalAchievements = achList.length;
              achievementsEarned = achList.filter((a: any) => a.achieved === 1).length;
              if (totalAchievements === 0) {
                hasNoAchievements = true;
              }
            }
          }
        } catch (err) {
          console.error('[Steam Stats API] Achievements fetch error:', err);
        }
      }

      return res.json({
        success: true,
        steamId,
        appId,
        hoursPlayed,
        achievementsEarned,
        totalAchievements,
        hasNoAchievements,
        gameFoundInLibrary,
        message: gameFoundInLibrary 
          ? `Synced ${hoursPlayed} hrs and ${achievementsEarned}${totalAchievements > 0 ? '/' + totalAchievements : ''} achievements from Steam.`
          : `Game not found in user's Steam library (or profile is set to private). Defaulting to 0.`
      });

    } catch (err: any) {
      console.error('[Steam Stats API] Error:', err);
      return res.status(500).json({ success: false, error: err.message || 'Failed to sync Steam stats' });
    }
  }

  app.get('/api/submissions', async (req, res) => {
    const action = req.query.action;
    const isSteamStatsRequest = action !== 'previous-game-stats' && (action === 'steam-stats' || action === 'user-game-stats' || !!req.query.appId || !!req.query.steamAppId);
    if (isSteamStatsRequest) {
      return handleSteamUserStats(req, res);
    }

    const supabase = getSupabase();
    const currentUser = await getAuthUser(req, supabase);
    if (!currentUser) {
      return res.status(401).json({ error: 'Unauthorized: Please log in first.' });
    }

    if (action === 'previous-game-stats') {
      if (!supabase) return res.json({ found: false });
      try {
        const primaryId = String(currentUser.steamid || currentUser.id || currentUser.steam_id || currentUser.discord_id || '');
        const candidateIds = new Set<string>();
        if (primaryId) candidateIds.add(primaryId);
        if (currentUser.id) candidateIds.add(String(currentUser.id));
        if (currentUser.steamid) candidateIds.add(String(currentUser.steamid));
        if (currentUser.steam_id) candidateIds.add(String(currentUser.steam_id));
        if (currentUser.discord_id) {
          const cleanD = String(currentUser.discord_id).replace('discord_', '');
          candidateIds.add(cleanD);
          candidateIds.add(`discord_${cleanD}`);
        }

        if (primaryId) {
          const { data: pData } = await supabase
            .from('profiles')
            .select('id, steamid, discord_id')
            .or(buildProfileOrFilter(primaryId));
          (pData || []).forEach((p: any) => {
            if (p.id) candidateIds.add(String(p.id));
            if (p.steamid) candidateIds.add(String(p.steamid));
            if (p.discord_id) {
              const cleanD = String(p.discord_id).replace('discord_', '');
              candidateIds.add(cleanD);
              candidateIds.add(`discord_${cleanD}`);
            }
          });
        }

        const steamAppIdParam = req.query.steamAppId || req.query.steam_appid || req.query.appId;
        const gameIdParam = req.query.gameId || req.query.game_id;
        const gameTitleParam = String(req.query.gameTitle || req.query.title || '').trim();
        const excludeEventIdParam = String(req.query.excludeEventId || '').trim();

        const targetAppId = steamAppIdParam && !isNaN(Number(steamAppIdParam)) ? Number(steamAppIdParam) : null;
        const targetGameId = gameIdParam ? String(gameIdParam).trim() : '';
        const normalizeGameName = (name: string) =>
          String(name || '')
            .toLowerCase()
            .replace(/[™®©]/g, '')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
        const normalizedTargetTitle = normalizeGameName(gameTitleParam);

        const [{ data: activeEvt }, { data: allEvents }, { data: userSubs, error: subsErr }] = await Promise.all([
          supabase.from('events').select('id').eq('is_active', true).maybeSingle(),
          supabase.from('events').select('id, title, start_date, is_active'),
          supabase
            .from('submissions')
            .select('*')
            .in('user_id', Array.from(candidateIds))
            .order('created_at', { ascending: false })
        ]);

        if (subsErr) throw subsErr;

        const excludeEvtId = excludeEventIdParam || (activeEvt?.id ? String(activeEvt.id) : '');
        const eventMap = new Map<string, any>();
        (allEvents || []).forEach((e: any) => {
          if (e?.id) eventMap.set(String(e.id), e);
        });

        const matchingPastSub = (userSubs || []).find((s: any) => {
          if (!s) return false;
          if (excludeEvtId && s.event_id && String(s.event_id) === excludeEvtId) return false;
          const pLower = String(s.platform || '').toLowerCase();
          const gLower = String(s.game_name || '').toLowerCase();
          if (
            pLower.includes('screenshot') ||
            pLower.includes('bingo') ||
            pLower === 'system' ||
            gLower === 'screenshot points' ||
            gLower === 'bingo points' ||
            gLower === 'team award' ||
            gLower === 'event update'
          ) {
            return false;
          }

          const appMatch = targetAppId !== null && s.steam_appid && Number(s.steam_appid) === targetAppId;
          const gameIdMatch = Boolean(targetGameId && s.game_id && String(s.game_id) === targetGameId);
          const titleMatch = Boolean(normalizedTargetTitle && normalizeGameName(s.game_name) === normalizedTargetTitle);
          if (!appMatch && !gameIdMatch && !titleMatch) return false;

          const endingHours = s.hours_after !== undefined && s.hours_after !== null && Number(s.hours_after) > 0
            ? Number(s.hours_after)
            : Number(s.hours_during ?? s.hours_before ?? 0);
          const endingAch = s.achievements_after !== undefined && s.achievements_after !== null && Number(s.achievements_after) > 0
            ? Number(s.achievements_after)
            : (Number(s.achievements_before || 0) + Number(s.achievements_during || 0));

          return endingHours > 0 || endingAch > 0;
        });

        if (!matchingPastSub) {
          return res.json({ found: false });
        }

        const endingHours = matchingPastSub.hours_after !== undefined && matchingPastSub.hours_after !== null && Number(matchingPastSub.hours_after) > 0
          ? parseFloat(Number(matchingPastSub.hours_after).toFixed(1))
          : parseFloat(Number(matchingPastSub.hours_during ?? matchingPastSub.hours_before ?? 0).toFixed(1));
        const endingAchievements = matchingPastSub.achievements_after !== undefined && matchingPastSub.achievements_after !== null && Number(matchingPastSub.achievements_after) > 0
          ? Math.round(Number(matchingPastSub.achievements_after))
          : Math.round(Number(matchingPastSub.achievements_before || 0) + Number(matchingPastSub.achievements_during || 0));

        const matchedEvent = matchingPastSub.event_id ? eventMap.get(String(matchingPastSub.event_id)) : null;

        return res.json({
          found: true,
          submissionId: matchingPastSub.id,
          eventId: matchingPastSub.event_id || null,
          eventTitle: matchedEvent?.title || 'Previous Event',
          gameName: matchingPastSub.game_name,
          endingHours,
          endingAchievements,
          completionStatus: matchingPastSub.completion_status || 'unfinished',
          createdAt: matchingPastSub.created_at
        });
      } catch (err) {
        console.error('Failed to look up previous game stats:', err);
        return res.status(500).json({ error: 'Failed to look up previous game stats' });
      }
    }

    const { userId: targetUserId } = req.query;
    
    // Default to current user if no userId provided
    const primaryId = targetUserId ? String(targetUserId) : String(currentUser.steamid || currentUser.id || currentUser.steam_id || currentUser.discord_id || '');
    
    if (!supabase) return res.json([]);

    try {
      // Gather all associated candidate user IDs from profiles table
      let candidateIds = new Set<string>([primaryId]);
      if (currentUser.id) candidateIds.add(String(currentUser.id));
      if (currentUser.steamid) candidateIds.add(String(currentUser.steamid));
      if (currentUser.steam_id) candidateIds.add(String(currentUser.steam_id));
      if (currentUser.discord_id) {
        candidateIds.add(String(currentUser.discord_id));
        candidateIds.add(`discord_${currentUser.discord_id}`);
      }

      if (primaryId) {
        const { data: pData } = await supabase
          .from('profiles')
          .select('id, steamid, discord_id')
          .or(buildProfileOrFilter(primaryId));
        (pData || []).forEach((p: any) => {
          if (p.id) candidateIds.add(String(p.id));
          if (p.steamid) candidateIds.add(String(p.steamid));
          if (p.discord_id) {
            candidateIds.add(String(p.discord_id));
            candidateIds.add(`discord_${p.discord_id}`);
          }
        });
      }

      const idArray = Array.from(candidateIds);
      const filterParts = idArray.map(id => `user_id.eq.${id}`);

      const { data, error } = await supabase
        .from('submissions')
        .select('*')
        .or(filterParts.join(','))
        .order('created_at', { ascending: false });

      if (error) throw error;
      res.json(data || []);
    } catch (err) {
      console.error('Failed to fetch submissions:', err);
      res.status(500).json({ error: 'Failed to fetch submissions' });
    }
  });

  // --- ADD THIS HELPER FUNCTION ---
  async function translateIgdbToSteam(igdbId: string | number) {
    try {
      const token = await getIGDBToken();
      const response = await fetch('https://api.igdb.com/v4/external_games', {
        method: 'POST',
        headers: {
          'Client-ID': process.env.IGDB_CLIENT_ID!,
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'text/plain'
        },
        // Category 1 = Steam
        body: `fields uid; where game = ${igdbId} & category = 1; limit 1;`
      });

      if (!response.ok) return null;
      
      const data: any = await response.json();
      if (Array.isArray(data) && data.length > 0 && data[0].uid) {
        console.log(`[IGDB Translation] Translated IGDB ID ${igdbId} to Steam ID ${data[0].uid}`);
        return parseInt(data[0].uid);
      }
      return null;
    } catch (err) {
      console.error('[IGDB Translation] Failed to translate ID:', err);
      return null;
    }
  }

  // --- REPLACE YOUR EXISTING /api/submissions POST ROUTE WITH THIS ---
  app.post('/api/submissions', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    // Enforce active event and submission countdown lockout immediately
    const { data: activeEvent, error: eventError } = await supabase
      .from('events')
      .select('*')
      .eq('is_active', true)
      .maybeSingle();
    if (eventError) console.error('Error fetching active event:', eventError);

    if (!activeEvent) {
      return res.status(403).json({ error: 'No active competition event. Submissions are closed.' });
    }

    const now = Date.now();
    const endTime = activeEvent.end_date ? new Date(activeEvent.end_date).getTime() : 0;
    const isCountdownEnded = endTime > 0 && now >= endTime;
    const isLockedByDesc = activeEvent.description && (
      activeEvent.description.includes('<!--STATUS:SUBMISSIONS_CLOSED-->') ||
      activeEvent.description.includes('<!--STATUS:COMPLETED-->') ||
      activeEvent.description.includes('<!--SUBMISSIONS:CLOSED-->')
    );

    if (isCountdownEnded || isLockedByDesc || (activeEvent as any).is_submission_open === false) {
      return res.status(403).json({ error: 'Event countdown has ended. Submissions are automatically locked.' });
    }

    const currentUser = await getAuthUser(req, supabase);
    if (!currentUser) {
      return res.status(401).json({ error: 'Unauthorized: Please log in first.' });
    }

    const steamId = String(currentUser.steamid || currentUser.id || currentUser.steam_id || currentUser.discord_id || 'gamer');
    const { 
      gameId, 
      gameTitle,
      game_title,
      gameImage, 
      achievements, 
      hours, 
      achievementsBefore,
      hoursBefore,
      completionStatus,
      beatenPrevious,
      beaten_previous,
      notes,
      platform,
      steamAppId,
      steam_appid, // <-- Added the correct frontend variable name
      hltbId
    } = req.body;

    const finalBeatenPrevious = beatenPrevious || beaten_previous || 'no';

    try {
      // ---> THE MAGIC HAPPENS HERE <---
      // Check for either naming convention. If we ALREADY have a Steam ID, use it immediately!
      let finalSteamAppId = steam_appid || steamAppId; 
      
      // ONLY translate if the finalSteamAppId is still empty
      if (!finalSteamAppId && gameId) {
         finalSteamAppId = await translateIgdbToSteam(gameId);
      }

      // Sync the game to the games table first (using our translated or directly grabbed finalSteamAppId)
      const internalGameId = await getAndSyncGameData(supabase, gameTitle || game_title, gameId, gameImage, finalSteamAppId);
      // Server-side point calculation
      let serverMultiplier = 1.0;
      const numHours = parseFloat(hours) || 0;
      const hoursBeforeNum = parseFloat(hoursBefore) || 0;
      const adjustedPlayHours = Math.max(0, numHours - hoursBeforeNum);
      // New Math Logic: Short (1x), Medium (2x), Long (3x), Very Long (4x)
      if (adjustedPlayHours < 8) serverMultiplier = 1.0;
      else if (adjustedPlayHours < 15) serverMultiplier = 2.0;
      else if (adjustedPlayHours < 25) serverMultiplier = 3.0;
      else serverMultiplier = 4.0;

      let serverPoints = Math.round((parseInt(achievements) || 0) * serverMultiplier);
      
      const effectiveStatus = (completionStatus === 'beaten' && finalBeatenPrevious === 'yes') ? 'unfinished' : (completionStatus || 'unfinished');

      // Completion Bonus: +30 for 'completed', +15 for 'beaten' in games with achievements
      if (effectiveStatus === 'completed') {
        serverPoints += 30;
      } else if (effectiveStatus === 'beaten') {
        serverPoints += 15;
      }

      // Check if this is a game with no achievements
      const meta = parseNotesMeta(notes || '');
      if (meta.hasNoAchievements) {
        const numericGameId = toNumericGameId(internalGameId);
        const { data: syncedGame } = numericGameId !== null
          ? await supabase.from('games').select('hltb_main, hltb_extras').eq('id', numericGameId).maybeSingle()
          : { data: null };
        const gameHltbMain = syncedGame?.hltb_main || 0;
        const gameHltbExtras = syncedGame?.hltb_extras || 0;
        const levelVal = meta.level !== undefined ? meta.level : 2;
        const hoursBeforeNum = parseFloat(hoursBefore) || 0;
        const finalPlayTime = Math.max(0, numHours - hoursBeforeNum);
        serverPoints = calculateNonAchievementPoints(levelVal, finalPlayTime, gameHltbMain, gameHltbExtras, effectiveStatus);
      }

      // 1. Check for duplicate submission (same user, game, and event)
      let existingSubId: string | null = null;
      if (activeEvent) {
        const { data: existingSub } = await supabase
          .from('submissions')
          .select('id')
          .eq('user_id', steamId)
          .eq('game_id', internalGameId)
          .eq('event_id', activeEvent.id)
          .maybeSingle();

        if (existingSub) {
          existingSubId = existingSub.id;
        }
      }

      // Get the latest profile details to make sure they are saved on submission
      let { data: userProfile } = await supabase
        .from('profiles')
        .select('*')
        .eq('steamid', steamId)
        .maybeSingle();

      if (!userProfile) {
        const { data: altProfile } = await supabase
          .from('profiles')
          .select('*')
          .eq('discord_id', steamId.replace('discord_', ''))
          .maybeSingle();
        if (altProfile) userProfile = altProfile;
      }

      let displayAvatar = null;
      let displayName = null;
      if (userProfile) {
        if (userProfile.active_avatar === 'discord' && userProfile.discord_avatar) {
          displayAvatar = userProfile.discord_avatar;
        } else {
          displayAvatar = userProfile.steam_avatar || userProfile.discord_avatar;
        }
        displayName = userProfile.steam_name || userProfile.discord_name;
      }

      // Fallbacks to session info if profile query somehow failed or is empty
      if (!displayName) {
        displayName = currentUser.displayName || currentUser.steam_name || currentUser.discord_name || 'Member';
      }
      if (!displayAvatar) {
        displayAvatar = currentUser.steam_avatar || currentUser.discord_avatar || (currentUser.photos?.[0]?.value) || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=150&q=80';
      }

      const submissionData: any = {
        user_id: steamId,
        user_name: displayName,
        user_avatar: displayAvatar,
        game_id: internalGameId,
        game_name: gameTitle || game_title || "Unknown Game", 
        game_image: gameImage,
        achievements_during: achievements || 0,
        hours_during: hours || 0,
        achievements_before: achievementsBefore || 0,
        hours_before: hoursBefore || 0,
        multiplier: serverMultiplier,
        calculated_score: serverPoints,
        completion_status: completionStatus || 'beaten',
        beaten_previous: finalBeatenPrevious,
        platform: platform || 'Others',
        steam_appid: (finalSteamAppId && !isNaN(parseInt(String(finalSteamAppId)))) ? parseInt(String(finalSteamAppId)) : null,
        points: serverPoints, 
        notes: notes || '',
        status: 'pending',
        event_id: activeEvent?.id || null,
        created_at: new Date().toISOString()
      };

      if (existingSubId) {
        submissionData.rejection_reason = null;
        submissionData.verifier_id = null;
      }

      let data, error;
      if (existingSubId) {
        console.log(`[Submission] Existing submission found (${existingSubId}). Overwriting/updating instead of duplicating.`);
        const updateRes = await supabase
          .from('submissions')
          .update(submissionData)
          .eq('id', existingSubId)
          .select()
          .single();
        data = updateRes.data;
        error = updateRes.error;
      } else {
        console.log('Attempting submission insert:', submissionData);
        const insertRes = await supabase
          .from('submissions')
          .insert(submissionData)
          .select()
          .single();
        data = insertRes.data;
        error = insertRes.error;
      }

      if (error) {
        console.error('Supabase submission insert error:', error);
        return res.status(500).json({ error: error.message, details: error.details, hint: error.hint });
      }
      
      // Sync points to ensure profile is up to date (this might just set them to current verified total)
      await syncUserPoints(supabase, steamId);

      res.json(data);
    } catch (err) {
      console.error('Failed to create submission exception:', err);
      res.status(500).json({ error: 'Failed to create submission', details: String(err) });
    }
  });

  app.put('/api/submissions/:id', async (req, res) => {
    const supabase = getSupabase();
    const currentUser = await getAuthUser(req, supabase);
    if (!currentUser) {
      return res.status(401).json({ error: 'Unauthorized: Please log in first.' });
    }

    const { id } = req.params;
    const steamId = String(currentUser.steamid || currentUser.id || currentUser.steam_id || currentUser.discord_id || '');
    const { 
      achievements, 
      hours, 
      achievementsBefore,
      hoursBefore,
      completionStatus,
      beatenPrevious,
      beaten_previous,
      notes 
    } = req.body;

    const finalBeatenPrevious = beatenPrevious || beaten_previous || 'no';

    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      // 1. Verify ownership
      const { data: sub, error: fetchError } = await supabase
        .from('submissions')
        .select('*')
        .eq('id', id)
        .eq('user_id', steamId)
        .single();

      if (fetchError || !sub) {
        return res.status(404).json({ error: 'Submission not found or unauthorized' });
      }

      // Check if event submissions are locked
      if (sub.event_id) {
        const { data: subEvent } = await supabase
          .from('events')
          .select('id, is_active, end_date, description')
          .eq('id', sub.event_id)
          .maybeSingle();

        if (subEvent) {
          const now = Date.now();
          const endTime = subEvent.end_date ? new Date(subEvent.end_date).getTime() : 0;
          const isCountdownEnded = endTime > 0 && now >= endTime;
          const isLockedByDesc = subEvent.description && (
            subEvent.description.includes('<!--STATUS:SUBMISSIONS_CLOSED-->') ||
            subEvent.description.includes('<!--STATUS:COMPLETED-->') ||
            subEvent.description.includes('<!--SUBMISSIONS:CLOSED-->')
          );
          if (!subEvent.is_active || isCountdownEnded || isLockedByDesc) {
            return res.status(403).json({ error: 'Event countdown has ended. Submissions are locked and cannot be edited.' });
          }
        }
      }

      // 2. Recalculate points
      let serverMultiplier = 1.0;
      const numHours = parseFloat(hours) || 0;
      const hoursBeforeNum = parseFloat(hoursBefore) || 0;
      const adjustedPlayHours = Math.max(0, numHours - hoursBeforeNum);
      // Match multiplier logic: <8=1x, <15=2x, <25=3x, >=25=4x
      if (adjustedPlayHours < 8) serverMultiplier = 1.0;
      else if (adjustedPlayHours < 15) serverMultiplier = 2.0;
      else if (adjustedPlayHours < 25) serverMultiplier = 3.0;
      else serverMultiplier = 4.0;

      let serverPoints = Math.round((parseInt(achievements) || 0) * serverMultiplier);
      
      const effectiveStatus = (completionStatus === 'beaten' && finalBeatenPrevious === 'yes') ? 'unfinished' : (completionStatus || 'unfinished');

      if (effectiveStatus === 'completed') {
        serverPoints += 30;
      } else if (effectiveStatus === 'beaten') {
        serverPoints += 15;
      }

      // Check if this is a game with no achievements
      const meta = parseNotesMeta(notes || '');
      if (meta.hasNoAchievements) {
        const numericGameId = toNumericGameId(sub.game_id);
        const { data: syncedGame } = numericGameId !== null
          ? await supabase.from('games').select('hltb_main, hltb_extras').eq('id', numericGameId).maybeSingle()
          : { data: null };
        const gameHltbMain = syncedGame?.hltb_main || 0;
        const gameHltbExtras = syncedGame?.hltb_extras || 0;
        const levelVal = meta.level !== undefined ? meta.level : 2;
        const hoursBeforeNum = parseFloat(hoursBefore) || 0;
        const finalPlayTime = Math.max(0, numHours - hoursBeforeNum);
        serverPoints = calculateNonAchievementPoints(levelVal, finalPlayTime, gameHltbMain, gameHltbExtras, effectiveStatus);
      }

      // Get the latest profile details to make sure they are saved on update/revision too
      let { data: userProfile } = await supabase
        .from('profiles')
        .select('*')
        .eq('steamid', steamId)
        .maybeSingle();

      if (!userProfile) {
        const { data: altProfile } = await supabase
          .from('profiles')
          .select('*')
          .eq('discord_id', steamId.replace('discord_', ''))
          .maybeSingle();
        if (altProfile) userProfile = altProfile;
      }

      let displayAvatar = userProfile?.steam_avatar || userProfile?.discord_avatar || currentUser.steam_avatar || currentUser.discord_avatar || sub.user_avatar || '';
      if (userProfile?.active_avatar === 'discord' && userProfile?.discord_avatar) {
        displayAvatar = userProfile.discord_avatar;
      }

      let displayName = userProfile?.steam_name || userProfile?.discord_name || currentUser.displayName || currentUser.steam_name || currentUser.discord_name || sub.user_name || 'Member';

      const { data, error } = await supabase
        .from('submissions')
        .update({
          user_name: displayName || sub.user_name || 'Unknown User',
          user_avatar: displayAvatar || sub.user_avatar || '',
          achievements_during: achievements || 0,
          hours_during: hours || 0,
          achievements_before: achievementsBefore || 0,
          hours_before: hoursBefore || 0,
          multiplier: serverMultiplier,
          calculated_score: serverPoints,
          completion_status: completionStatus || sub.completion_status || 'beaten',
          beaten_previous: finalBeatenPrevious,
          points: serverPoints,
          notes: notes || '',
          status: 'pending', // Reset to pending for admin re-review
          rejection_reason: null, // Clear old rejection
          verifier_id: null
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      // Sync points since status has reset to pending
      await syncUserPoints(supabase, steamId);

      res.json(data);
    } catch (err) {
      console.error('Failed to update submission:', err);
      res.status(500).json({ error: 'Failed to update submission' });
    }
  });

  app.delete('/api/submissions/:id', async (req, res) => {
    const supabase = getSupabase();
    const currentUser = await getAuthUser(req, supabase);
    if (!currentUser) {
      return res.status(401).json({ error: 'Unauthorized: Please log in first.' });
    }

    const { id } = req.params;
    const steamId = String(currentUser.steamid || currentUser.id || currentUser.steam_id || currentUser.discord_id || '');
    
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      // Verify ownership
      const { data: sub, error: fetchError } = await supabase
        .from('submissions')
        .select('*')
        .eq('id', id)
        .eq('user_id', steamId)
        .single();

      if (fetchError || !sub) {
        return res.status(404).json({ error: 'Submission not found or unauthorized' });
      }

      if (sub.event_id) {
        await ensureEventWinnerSaved(supabase, sub.event_id);
        await ensureEventScoresSaved(supabase, sub.event_id);
      }

      const { error } = await supabase
        .from('submissions')
        .delete()
        .eq('id', id)
        .eq('user_id', steamId);

      if (error) throw error;
      
      // Sync points in case it was a verified submission (unlikely for user delete but safe)
      await syncUserPoints(supabase, steamId);

      res.json({ success: true });
    } catch (err) {
      console.error('Failed to delete submission:', err);
      res.status(500).json({ error: 'Failed to delete submission' });
    }
  });

  app.get('/api/admin/submissions', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      console.log('[Admin] Fetching all submissions enriched with teams...');
      
      // Fetch submissions (filtered by eventId if provided, paginated to avoid 1,000-row cutoff)
      const requestedEventId = req.query.eventId || req.query.event_id;
      const { data: submissions, error: subError } = await fetchAllRows((from, to) => {
        let q = supabase
          .from('submissions')
          .select('*')
          .order('created_at', { ascending: false });
        if (requestedEventId && requestedEventId !== 'all') {
          q = q.eq('event_id', String(requestedEventId));
        }
        return q.range(from, to);
      });

      if (subError) {
        console.error('[Admin] submissions fetch error:', subError);
        return res.status(500).json({ error: subError.message });
      }

      if (!submissions || submissions.length === 0) {
        console.log('[Admin] No submissions found.');
        return res.json([]);
      }

      // Separately fetch profiles and games metadata (integer game IDs only)
      const userIds = Array.from(new Set(submissions.map((s: any) => s.user_id).filter(Boolean)));
      const gameIds = Array.from(
        new Set(
          submissions
            .map((s: any) => toNumericGameId(s.game_id))
            .filter((n: number | null): n is number => n !== null)
        )
      );
      
      const [profileRes, gamesRes] = await Promise.all([
        supabase.from('profiles').select('steamid, discord_id, team, steam_name, steam_avatar, discord_name, discord_avatar, active_avatar'),
        gameIds.length > 0
          ? supabase.from('games').select('id, steam_appid, total_achievements, title, hltb_main, hltb_extras, hltb_completionist').in('id', gameIds)
          : { data: [] }
      ]);

      const allProfiles = profileRes.data || [];
      const profileMap: Record<string, any> = {};
      allProfiles.forEach((p: any) => {
        if (p.steamid) profileMap[String(p.steamid)] = p;
        if (p.discord_id) profileMap[String(p.discord_id)] = p;
      });

      const totalAchMap: Record<string, number> = {};
      const hltbMainMap: Record<string, number> = {};
      const hltbExtrasMap: Record<string, number> = {};
      const hltbCompMap: Record<string, number> = {};
      const gamesMap: Record<string, any> = {};

      (gamesRes.data || []).forEach((g: any) => {
        if (g.id) {
          gamesMap[String(g.id)] = g;
          totalAchMap[String(g.id)] = g.total_achievements || 0;
          hltbMainMap[String(g.id)] = g.hltb_main || 0;
          hltbExtrasMap[String(g.id)] = g.hltb_extras || 0;
          hltbCompMap[String(g.id)] = g.hltb_completionist || 0;
        }
        if (g.steam_appid) {
          const appStr = String(g.steam_appid);
          gamesMap[appStr] = g;
          totalAchMap[appStr] = g.total_achievements || 0;
          totalAchMap[`steam_${appStr}`] = g.total_achievements || 0;
        }
      });

      // Find Steam games in submissions that have 0 or unpopulated total achievements and fetch from Steam
      const pendingSteamAppIds = new Set<string>();
      submissions.forEach((s: any) => {
        const g = gamesMap[String(s.game_id || '')] || gamesMap[String(s.steam_appid || '')];
        const appId = s.steam_appid || g?.steam_appid || (String(s.game_id || '').startsWith('steam_') ? String(s.game_id).replace('steam_', '') : (/^\d+$/.test(String(s.game_id || '')) ? String(s.game_id) : null));
        const total = totalAchMap[String(s.game_id || '')] || (appId ? totalAchMap[String(appId)] : 0) || 0;
        if (appId && total === 0) {
          pendingSteamAppIds.add(String(appId));
        }
      });

      if (pendingSteamAppIds.size > 0) {
        // Resolve up to 12 missing Steam achievement schemas in parallel
        await Promise.all(
          Array.from(pendingSteamAppIds).slice(0, 12).map(async (appId) => {
            try {
              const count = await fetchSteamAchievementCount(appId);
              if (count > 0) {
                totalAchMap[appId] = count;
                totalAchMap[`steam_${appId}`] = count;

                // Update Supabase games table using integer columns only
                const numericAppId = Number(String(appId).replace(/^steam_/, ''));
                if (!Number.isNaN(numericAppId)) {
                  await supabase
                    .from('games')
                    .update({ total_achievements: count })
                    .or(`id.eq.${numericAppId},steam_appid.eq.${numericAppId}`);
                }
              }
            } catch (e: any) {
              console.warn(`[Admin] Failed to backfill achievements for app ${appId}:`, e?.message);
            }
          })
        );
      }

      const enriched = submissions.map((s: any) => {
        const uId = String(s.user_id || '');
        const p = profileMap[uId] || allProfiles.find((prof: any) => 
          String(prof.steamid) === uId || 
          String(prof.discord_id) === uId || 
          (uId.startsWith('discord_') && String(prof.discord_id) === uId.replace('discord_', ''))
        );
        
        let finalName = p?.steam_name || p?.discord_name || s.user_name;
        if (!finalName || finalName === 'Unknown User' || finalName === 'Steam User') {
          finalName = `Member (${uId.length > 8 ? uId.slice(-6) : uId})`;
        }

        let finalAvatar = '';
        if (p) {
          if (p.active_avatar === 'discord' && p.discord_avatar) {
            finalAvatar = p.discord_avatar;
          } else {
            finalAvatar = p.steam_avatar || p.discord_avatar || '';
          }
        }
        if (!finalAvatar) {
          finalAvatar = s.user_avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=150&q=80';
        }

        const g = gamesMap[String(s.game_id || '')] || gamesMap[String(s.steam_appid || '')];
        const resolvedSteamAppId = s.steam_appid || g?.steam_appid || (String(s.game_id || '').startsWith('steam_') ? parseInt(String(s.game_id).replace('steam_', '')) : (/^\d+$/.test(String(s.game_id || '')) ? parseInt(String(s.game_id)) : null));
        const totalAch = totalAchMap[String(s.game_id || '')] || (resolvedSteamAppId ? totalAchMap[String(resolvedSteamAppId)] : 0) || totalAchMap[`steam_${resolvedSteamAppId}`] || 0;

        return {
          ...s,
          user_name: finalName,
          user_avatar: finalAvatar,
          userTeam: p?.team || 'none',
          steam_appid: resolvedSteamAppId,
          totalAchievements: totalAch,
          total_achievements: totalAch,
          hltb_main: hltbMainMap[s.game_id] || 0,
          hltb_extras: hltbExtrasMap[s.game_id] || 0,
          hltb_completionist: hltbCompMap[s.game_id] || 0
        };
      });

      console.log(`[Admin] Successfully returning ${enriched.length} submissions with totalAchievements.`);
      res.json(enriched);
    } catch (err) {
      console.error('[Admin] Internal error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/admin/verify-submission', async (req, res) => {
    const { submissionId, status, points, rejectionReason } = req.body;
    const currentUser = (req as any).user;
    const steamId = String(currentUser?.id || currentUser?.steamid || currentUser?.steam_id || 'admin');
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      // 1. Get the submission to find out who submitted it
      const { data: sub, error: subError } = await supabase.from('submissions').select('*').eq('id', submissionId).maybeSingle();
      if (subError || !sub) return res.status(404).json({ error: 'Submission not found' });

      // 2. Build update object safely
      const updateData: any = {
        status,
        points: status === 'verified' ? points : 0,
        rejection_reason: status === 'rejected' ? rejectionReason : null,
        calculated_score: status === 'verified' ? points : 0
      };

      if (steamId) {
        updateData.verifier_id = steamId;
      }

      if (req.body.hours !== undefined && !isNaN(parseFloat(req.body.hours))) {
        updateData.hours_during = parseFloat(req.body.hours);
      }
      if (req.body.achievements !== undefined && !isNaN(parseInt(req.body.achievements))) {
        updateData.achievements_during = parseInt(req.body.achievements);
      }
      if (req.body.multiplier !== undefined && !isNaN(parseFloat(req.body.multiplier))) {
        updateData.multiplier = parseFloat(req.body.multiplier);
      }
      if (req.body.notes !== undefined) {
        updateData.notes = req.body.notes;
      }

      let { error: updateSubError } = await supabase.from('submissions').update(updateData).eq('id', submissionId);

      // If verifier_id column does not exist or fails DB schema check, retry without verifier_id
      if (updateSubError && (updateSubError.message?.includes('verifier_id') || updateSubError.code === 'PGRST204')) {
        delete updateData.verifier_id;
        const retry = await supabase.from('submissions').update(updateData).eq('id', submissionId);
        updateSubError = retry.error;
      }

      if (updateSubError) {
        console.error('[Verify Submission DB Error]:', updateSubError);
        return res.status(500).json({ error: updateSubError.message || 'Failed to update submission' });
      }

      // 3. Sync user points after verification update (safely caught)
      let newTotal = 0;
      try {
        newTotal = await syncUserPoints(supabase, sub.user_id);
      } catch (syncErr) {
        console.warn('[Sync User Points Warning]:', syncErr);
      }

      res.json({ success: true, pointsAwarded: points, newTotal });
    } catch (err: any) {
      console.error('Verify submission failed:', err);
      res.status(500).json({ error: err?.message || 'Failed to update submission' });
    }
  });

  app.post('/api/admin/edit-submission', async (req, res) => {
    const {
      submissionId,
      completion_status,
      beaten_previous,
      hasNoAchievements,
      level,
      platform,
      achievements_before,
      achievements_during,
      hours_before,
      hours_during,
      multiplier,
      points,
      status,
      rejectionReason,
      userNotes,
      adminEditNote
    } = req.body || {};

    if (!submissionId || typeof submissionId !== 'string') {
      return res.status(400).json({ error: 'Missing or invalid submissionId' });
    }

    const validCompletionStatuses = ['unfinished', 'beaten', 'completed', 'abandoned'];
    if (completion_status !== undefined && !validCompletionStatuses.includes(completion_status)) {
      return res.status(400).json({ error: 'Invalid completion_status' });
    }

    const validBeatenPrev = ['yes', 'no'];
    if (beaten_previous !== undefined && !validBeatenPrev.includes(beaten_previous)) {
      return res.status(400).json({ error: 'Invalid beaten_previous value' });
    }

    const validStatuses = ['pending', 'verified', 'rejected'];
    if (status !== undefined && !validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid submission status' });
    }

    const currentUser = (req as any).user;
    const editorId = String(currentUser?.steamid || currentUser?.steamId || currentUser?.id || 'admin');
    const editorName = String(
      currentUser?.steam_name ||
      currentUser?.discord_name ||
      currentUser?.displayName ||
      'Admin'
    ).slice(0, 80);

    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      const { data: sub, error: subError } = await supabase
        .from('submissions')
        .select('*')
        .eq('id', submissionId)
        .maybeSingle();

      if (subError || !sub) {
        return res.status(404).json({ error: 'Submission not found' });
      }

      const existingMeta = parseNotesMeta(sub.notes || '');
      const nextHasNoAch = hasNoAchievements !== undefined ? Boolean(hasNoAchievements) : existingMeta.hasNoAchievements;
      const parsedLevel = level !== undefined && level !== null ? Number(level) : existingMeta.level;
      const nextLevel = nextHasNoAch
        ? (parsedLevel === 0 || parsedLevel === 1 || parsedLevel === 2 ? parsedLevel : 2)
        : undefined;
      const nextUserNotes = typeof userNotes === 'string'
        ? userNotes.trim().slice(0, 2000)
        : existingMeta.userNotes;

      const nextEditNote = typeof adminEditNote === 'string'
        ? adminEditNote.trim().slice(0, 2000)
        : (existingMeta.adminEditNote || '');

      const nextEditedBy = nextEditNote ? editorName : undefined;
      const nextEditedAt = nextEditNote ? new Date().toISOString() : undefined;

      const serializedNotes = serializeNotesMeta(
        nextHasNoAch,
        nextLevel,
        nextUserNotes,
        existingMeta.adminName,
        existingMeta.adminId,
        nextEditNote,
        nextEditedBy,
        nextEditedAt
      );

      const finalStatus = status || sub.status || 'pending';
      const parsedAchBefore = achievements_before !== undefined && Number.isFinite(Number(achievements_before))
        ? Math.max(0, Math.round(Number(achievements_before)))
        : Number(sub.achievements_before || 0);
      const parsedAchDuring = achievements_during !== undefined && Number.isFinite(Number(achievements_during))
        ? Math.max(0, Math.round(Number(achievements_during)))
        : Number(sub.achievements_during || 0);
      const parsedHoursBefore = hours_before !== undefined && Number.isFinite(Number(hours_before))
        ? Math.max(0, parseFloat(Number(hours_before).toFixed(2)))
        : Number(sub.hours_before || 0);
      const parsedHoursDuring = hours_during !== undefined && Number.isFinite(Number(hours_during))
        ? Math.max(0, parseFloat(Number(hours_during).toFixed(2)))
        : Number(sub.hours_during || 0);

      const adjustedHours = Math.max(0, parsedHoursDuring - parsedHoursBefore);
      let computedMult = 1.0;
      if (adjustedHours < 8) computedMult = 1.0;
      else if (adjustedHours < 15) computedMult = 2.0;
      else if (adjustedHours < 25) computedMult = 3.0;
      else computedMult = 4.0;

      const finalMultiplier = multiplier !== undefined && Number.isFinite(Number(multiplier)) && Number(multiplier) > 0
        ? parseFloat(Number(multiplier).toFixed(2))
        : computedMult;

      const finalCompletionStatus = completion_status || sub.completion_status || 'unfinished';
      const finalBeatenPrev = beaten_previous || sub.beaten_previous || 'no';
      const finalPlatform = typeof platform === 'string' && platform.trim()
        ? platform.trim().slice(0, 60)
        : (sub.platform || 'Steam');

      const finalPoints = points !== undefined && Number.isFinite(Number(points))
        ? Math.max(0, Math.round(Number(points)))
        : Number(sub.points || sub.calculated_score || 0);

      const storedPoints = finalStatus === 'rejected' ? 0 : finalPoints;

      const updateData: any = {
        completion_status: finalCompletionStatus,
        beaten_previous: finalBeatenPrev,
        platform: finalPlatform,
        achievements_before: parsedAchBefore,
        achievements_during: parsedAchDuring,
        hours_before: parsedHoursBefore,
        hours_during: parsedHoursDuring,
        multiplier: finalMultiplier,
        points: storedPoints,
        calculated_score: storedPoints,
        status: finalStatus,
        rejection_reason: finalStatus === 'rejected'
          ? (typeof rejectionReason === 'string' ? rejectionReason.trim().slice(0, 1000) : (sub.rejection_reason || null))
          : null,
        notes: serializedNotes
      };

      if (editorId) {
        updateData.verifier_id = editorId;
      }

      let { data: updatedSub, error: updateError } = await supabase
        .from('submissions')
        .update(updateData)
        .eq('id', submissionId)
        .select('*')
        .maybeSingle();

      if (updateError && (updateError.message?.includes('verifier_id') || updateError.code === 'PGRST204')) {
        delete updateData.verifier_id;
        const retry = await supabase
          .from('submissions')
          .update(updateData)
          .eq('id', submissionId)
          .select('*')
          .maybeSingle();
        updatedSub = retry.data;
        updateError = retry.error;
      }

      if (updateError) {
        console.error('[Admin Edit Submission DB Error]:', updateError);
        return res.status(500).json({ error: updateError.message || 'Failed to update submission' });
      }

      let newTotal = 0;
      try {
        newTotal = await syncUserPoints(supabase, sub.user_id);
      } catch (syncErr) {
        console.warn('[Admin Edit Sync User Points Warning]:', syncErr);
      }

      res.json({
        success: true,
        submission: updatedSub || { ...sub, ...updateData },
        pointsAwarded: storedPoints,
        newTotal
      });
    } catch (err: any) {
      console.error('[Admin Edit Submission] Failed:', err);
      res.status(500).json({ error: err?.message || 'Failed to edit submission' });
    }
  });

  app.delete('/api/admin/submissions/:id', async (req, res) => {
    const { id } = req.params;
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {

      // 1. Get the submission to find out who submitted it (for point sync) and event_id
      const { data: sub, error: fetchError } = await supabase.from('submissions').select('user_id, event_id').eq('id', id).single();
      
      if (fetchError || !sub) {
        return res.status(404).json({ error: 'Submission not found' });
      }

      if (sub.event_id) {
        await ensureEventWinnerSaved(supabase, sub.event_id);
        await ensureEventScoresSaved(supabase, sub.event_id);
      }

      // 2. Delete the submission
      const { error: deleteError } = await supabase.from('submissions').delete().eq('id', id);
      if (deleteError) throw deleteError;

      // 3. Sync user points after deletion
      const newTotal = await syncUserPoints(supabase, sub.user_id);

      res.json({ success: true, newTotal });
    } catch (err) {
      console.error('Delete failed:', err);
      res.status(500).json({ error: 'Failed to delete submission' });
    }
  });

  // Mass Accept Submissions
  app.post('/api/admin/submissions/mass-accept', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    const currentUser = (req as any).user;
    const adminSteamId = String(currentUser?.id || currentUser?.steamid || currentUser?.steam_id || 'admin');
    const { submissionIds, ids: legacyIds, eventId, acceptAll } = req.body || {};
    const targetIds = submissionIds || legacyIds;

    try {
      let query = supabase.from('submissions').select('*').eq('status', 'pending');
      if (Array.isArray(targetIds) && targetIds.length > 0) {
        // Filter strictly to the provided submission IDs
        query = query.in('id', targetIds);
      } else if (eventId) {
        query = query.eq('event_id', eventId);
      } else if (acceptAll === true) {
        // Only accept all pending submissions if explicitly flagged
      } else {
        return res.status(400).json({ error: 'No submission IDs selected. Please select specific submissions to accept.' });
      }

      const { data: pendingSubs, error: fetchErr } = await query;
      if (fetchErr) throw fetchErr;

      if (!pendingSubs || pendingSubs.length === 0) {
        return res.json({ success: true, count: 0, message: 'No pending submissions found to accept.' });
      }

      const idsToAccept = pendingSubs.map((s: any) => s.id);
      const userIdsToSync = Array.from(new Set(pendingSubs.map((s: any) => s.user_id)));

      // Update all pending submissions to verified
      for (const sub of pendingSubs) {
        let pointsAwarded = Number(sub.points !== undefined && sub.points !== null && Number(sub.points) > 0 ? sub.points : (sub.calculated_score || 0));
        if (pointsAwarded <= 0) {
          pointsAwarded = computeSubmissionPoints(sub);
        }

        const updateData: any = {
          status: 'verified',
          points: pointsAwarded,
          calculated_score: pointsAwarded,
          rejection_reason: null,
          verifier_id: adminSteamId
        };

        let { error: updateSubError } = await supabase.from('submissions').update(updateData).eq('id', sub.id);

        if (updateSubError && (updateSubError.message?.includes('verifier_id') || updateSubError.code === 'PGRST204')) {
          delete updateData.verifier_id;
          const retry = await supabase.from('submissions').update(updateData).eq('id', sub.id);
          updateSubError = retry.error;
        }

        if (updateSubError) {
          console.error(`[Mass Accept Error] Failed to update submission ${sub.id}:`, updateSubError);
        }
      }

      // Re-sync user points for all affected users
      for (const uid of userIdsToSync) {
        if (uid) {
          try {
            await syncUserPoints(supabase, uid as string);
          } catch (syncErr) {
            console.warn(`[Mass Accept Sync Warning] User ${uid}:`, syncErr);
          }
        }
      }

      console.log(`[Admin] Mass accepted ${idsToAccept.length} submissions for ${userIdsToSync.length} users.`);
      res.json({ success: true, count: idsToAccept.length, affectedUsers: userIdsToSync.length });
    } catch (err) {
      console.error('Mass accept failed:', err);
      res.status(500).json({ error: 'Failed to mass accept submissions', details: String(err) });
    }
  });

  // Delete Submissions in Batch (by submission IDs or by event ID)
  app.post('/api/admin/submissions/delete-batch', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    const { submissionIds, eventId } = req.body;

    try {
      let query = supabase.from('submissions').select('id, user_id, event_id');
      if (Array.isArray(submissionIds) && submissionIds.length > 0) {
        query = query.in('id', submissionIds);
      } else if (eventId) {
        query = query.eq('event_id', eventId);
      } else {
        return res.status(400).json({ error: 'Must provide submissionIds array or eventId' });
      }

      const { data: targetSubs, error: fetchErr } = await query;
      if (fetchErr) throw fetchErr;

      if (!targetSubs || targetSubs.length === 0) {
        return res.json({ success: true, count: 0, message: 'No matching submissions found to delete.' });
      }

      // Lock in / preserve event winner badge info AND score totals BEFORE deleting any submissions!
      const affectedEventIds = Array.from(new Set(targetSubs.map((s: any) => s.event_id).filter(Boolean)));
      if (eventId && !affectedEventIds.includes(eventId)) {
        affectedEventIds.push(eventId);
      }
      for (const eid of affectedEventIds) {
        await ensureEventWinnerSaved(supabase, eid as string);
        await ensureEventScoresSaved(supabase, eid as string);
      }

      const idsToDelete = targetSubs.map((s: any) => s.id);
      const userIdsToSync = Array.from(new Set(targetSubs.map((s: any) => s.user_id)));

      // Perform deletion
      if (Array.isArray(submissionIds) && submissionIds.length > 0) {
        const { error: delErr } = await supabase.from('submissions').delete().in('id', idsToDelete);
        if (delErr) throw delErr;
      } else if (eventId) {
        const { error: delErr } = await supabase.from('submissions').delete().eq('event_id', eventId);
        if (delErr) throw delErr;
      }

      // Sync user points for affected users (points floor is preserved)
      for (const uid of userIdsToSync) {
        if (uid) await syncUserPoints(supabase, uid as string);
      }

      console.log(`[Admin] Batch deleted ${idsToDelete.length} submissions.`);
      res.json({ success: true, count: idsToDelete.length, affectedUsers: userIdsToSync.length });
    } catch (err) {
      console.error('Batch delete failed:', err);
      res.status(500).json({ error: 'Failed to batch delete submissions', details: String(err) });
    }
  });

  // Export Submissions as CSV
  app.get('/api/admin/submissions/export-csv', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      const { eventId, status } = req.query;

      // Ensure historical team relations are initialized
      await backfillEventTeams(supabase);

      const [submissionsRes, profilesRes, eventsRes, userEventTeamsRes] = await Promise.all([
        fetchAllRows((from, to) => {
          let subQuery = supabase.from('submissions').select('*').order('created_at', { ascending: false });
          if (eventId) subQuery = subQuery.eq('event_id', String(eventId));
          if (status && status !== 'all') subQuery = subQuery.eq('status', String(status));
          return subQuery.range(from, to);
        }),
        supabase.from('profiles').select('steamid, team, steam_name, discord_name'),
        supabase.from('events').select('id, title'),
        supabase.from('user_event_teams').select('steamid, event_id, team')
      ]);

      if (submissionsRes.error) throw submissionsRes.error;

      const submissions = submissionsRes.data || [];
      const profileMap: Record<string, any> = {};
      (profilesRes.data || []).forEach((p: any) => { profileMap[p.steamid] = p; });

      const eventMap: Record<string, string> = {};
      (eventsRes.data || []).forEach((e: any) => { eventMap[e.id] = e.title; });

      const uetMap = new Map<string, string>();
      (userEventTeamsRes?.data || []).forEach((uet: any) => {
        if (uet.steamid && uet.event_id && uet.team) {
          uetMap.set(`${uet.steamid}_${uet.event_id}`, uet.team);
        }
      });

      const headers = [
        'Submission ID',
        'Date',
        'User Name',
        'User ID',
        'Team',
        'Game Title',
        'Steam App ID',
        'Achievements During',
        'Hours During',
        'Hours Before',
        'Completion Status',
        'Points Awarded',
        'Multiplier',
        'Status',
        'Event Title',
        'Event ID',
        'Notes',
        'Verifier ID'
      ];

      const escapeCSV = (val: any) => {
        if (val === null || val === undefined) return '""';
        const str = String(val).replace(/"/g, '""');
        return `"${str}"`;
      };

      const rows = submissions.map((s: any) => {
        const p = profileMap[s.user_id];
        const userName = p?.steam_name || p?.discord_name || s.user_name || 'Unknown User';
        
        let team = 'none';
        if (s.user_id?.startsWith('team_pts_')) {
          team = s.user_id.replace('team_pts_', '');
        } else if (s.user_id && s.event_id && uetMap.has(`${s.user_id}_${s.event_id}`)) {
          team = uetMap.get(`${s.user_id}_${s.event_id}`) || 'none';
        } else if (p?.team) {
          team = p.team;
        }

        const eventTitle = eventMap[s.event_id] || 'Unknown/Default Event';

        return [
          escapeCSV(s.id),
          escapeCSV(new Date(s.created_at).toISOString()),
          escapeCSV(userName),
          escapeCSV(s.user_id),
          escapeCSV(team),
          escapeCSV(s.game_name),
          escapeCSV(s.steam_appid || ''),
          escapeCSV(s.achievements_during || 0),
          escapeCSV(s.hours_during || 0),
          escapeCSV(s.hours_before || 0),
          escapeCSV(s.completion_status || 'unfinished'),
          escapeCSV(s.points || 0),
          escapeCSV(s.multiplier || 1.0),
          escapeCSV(s.status),
          escapeCSV(eventTitle),
          escapeCSV(s.event_id || ''),
          escapeCSV(s.notes || ''),
          escapeCSV(s.verifier_id || '')
        ].join(',');
      });

      const csvContent = [headers.join(','), ...rows].join('\n');
      const filename = `submissions_export_${new Date().toISOString().slice(0, 10)}.csv`;

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.status(200).send(csvContent);
    } catch (err) {
      console.error('Export CSV failed:', err);
      res.status(500).json({ error: 'Failed to export CSV', details: String(err) });
    }
  });

  app.post('/api/admin/recalculate-all', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      // Find active event
      const { data: activeEvent, error: eventError } = await supabase
        .from('events')
        .select('id')
        .eq('is_active', true)
        .maybeSingle();

      if (eventError) {
        console.error('Error fetching active event:', eventError);
      }

      if (!activeEvent) {
        return res.json({ success: true, count: 0, usersSynced: 0, message: 'No active event found. Past events are preserved.' });
      }

      // 1. Fetch verified submissions for the current active event (paginated)
      const { data: subs, error: fetchError } = await fetchAllRows((from, to) =>
        supabase
          .from('submissions')
          .select('*')
          .eq('status', 'verified')
          .eq('event_id', activeEvent.id)
          .range(from, to)
      );
      if (fetchError) throw fetchError;

      console.log(`[Admin] Recalculating points for ${subs.length} submissions in active event ${activeEvent.id}...`);

      const gameIds = Array.from(
        new Set(
          subs
            .map((s: any) => toNumericGameId(s.game_id))
            .filter((n: number | null): n is number => n !== null)
        )
      );
      const { data: games } = gameIds.length > 0
        ? await supabase.from('games').select('id, hltb_main, hltb_extras').in('id', gameIds)
        : { data: [] };
      const gameMap: Record<string, any> = {};
      (games || []).forEach((g: any) => {
        gameMap[g.id] = g;
      });

      for (const sub of subs) {
        // Skip manual point adjustments so manual awards/deductions are preserved exactly
        if (
          sub.game_name === 'Screenshot Points' ||
          sub.game_name === 'Bingo Points' ||
          sub.game_name === 'Team Award' ||
          sub.platform === 'System' ||
          sub.platform === 'Screenshot Points' ||
          sub.platform === 'Bingo Points' ||
          sub.user_id?.startsWith('team_pts_')
        ) {
          continue;
        }

        // Redetermine multiplier based on CORRECTED math (1x, 2x, 3x, 4x)
        let multiplier = 1.0;
        const hours = Number(sub.hours_during || 0);
        const hoursBeforeNum = Number(sub.hours_before || 0);
        const adjustedPlayHours = Math.max(0, hours - hoursBeforeNum);
        if (adjustedPlayHours < 8) multiplier = 1.0;
        else if (adjustedPlayHours < 15) multiplier = 2.0;
        else if (adjustedPlayHours < 25) multiplier = 3.0;
        else multiplier = 4.0;

        let correctPoints = Math.round(Number(sub.achievements_during || 0) * multiplier);
        const subBeatenPrevious = sub.beaten_previous || 'no';
        const effectiveRecalcStatus = (sub.completion_status === 'beaten' && subBeatenPrevious === 'yes') 
          ? 'unfinished' 
          : (sub.completion_status || 'unfinished');

        if (effectiveRecalcStatus === 'completed') {
          correctPoints += 30;
        } else if (effectiveRecalcStatus === 'beaten') {
          correctPoints += 15;
        }
        
        const meta = parseNotesMeta(sub.notes || '');
        if (meta.hasNoAchievements) {
          const gameMeta = gameMap[sub.game_id] || { hltb_main: 0, hltb_extras: 0 };
          const levelVal = meta.level !== undefined ? meta.level : 2;
          const hoursBeforeNum = Number(sub.hours_before || 0);
          const finalPlayTime = Math.max(0, hours - hoursBeforeNum);
          correctPoints = calculateNonAchievementPoints(levelVal, finalPlayTime, gameMeta.hltb_main, gameMeta.hltb_extras, effectiveRecalcStatus);
        }
        
        console.log(`[Admin] Recalculating sub ${sub.id}: user=${sub.user_name}, hours=${hours}, achievements=${sub.achievements_during} -> multiplier=${multiplier}, points=${correctPoints}`);

        // Update the submission with corrected fields
        await supabase.from('submissions').update({ 
          points: correctPoints,
          multiplier: multiplier,
          calculated_score: correctPoints 
        }).eq('id', sub.id);
      }

      // 2. Fetch unique user IDs for the current active event's verified submissions to sync their points
      const { data: usersToSync } = await fetchAllRows((from, to) =>
        supabase
          .from('submissions')
          .select('user_id')
          .eq('status', 'verified')
          .eq('event_id', activeEvent.id)
          .range(from, to)
      );
      const uniqueUserIds = [...new Set(usersToSync?.map((s: any) => s.user_id) || [])];

      for (const uid of uniqueUserIds) {
        await syncUserPoints(supabase, uid as string);
      }

      res.json({ success: true, count: subs.length, usersSynced: uniqueUserIds.length });
    } catch (err) {
      console.error('Recalculate failed:', err);
      res.status(500).json({ error: 'Failed' });
    }
  });

  // Admin Backfill Route
  app.post('/api/admin/backfill-hltb', async (req: express.Request, res: express.Response) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase unavailable' });

    try {
      // 1. Get unique game IDs from SUBMISSIONS first (paginated, integer IDs only)
      const { data: submittedGames, error: subError } = await fetchAllRows((from, to) =>
        supabase
          .from('submissions')
          .select('game_id')
          .range(from, to)
      );
      
      if (subError) throw subError;
      
      const gameIds = Array.from(
        new Set(
          submittedGames
            .map((s: any) => toNumericGameId(s.game_id))
            .filter((n: number | null): n is number => n !== null)
        )
      );
      
      if (gameIds.length === 0) {
        return res.json({ message: 'No games submitted yet.', count: 0, updated: 0, remaining: 0, totalRemaining: 0 });
      }

      // 2. Find games from that list that are missing HLTB data (hltb_main is 0 or null)
      // We exclude -1 because that means "tried and failed"
      const { data: gamesToBackfill, error: fetchError, count } = await supabase
        .from('games')
        .select('*', { count: 'exact' })
        .in('id', gameIds)
        .or('hltb_main.eq.0,hltb_main.is.null')
        .order('updated_at', { ascending: true });

      if (fetchError) throw fetchError;
      if (!gamesToBackfill || gamesToBackfill.length === 0) {
        return res.json({ message: 'All submitted games already have HLTB data', count: 0, updated: 0, remaining: 0, totalRemaining: 0 });
      }

      console.log(`[Admin] Backfilling HLTB for batch. Games identified for backfill: ${count}`);
      
      const batchSize = 5; // Reduced batch size for stability
      const batch = gamesToBackfill.slice(0, batchSize);
      let processedCount = 0;
      let updatedCount = 0;

      for (const game of batch) {
        try {
          processedCount++;
          const data = await getHLTBData(game.title);
          
          const updateData: any = {
            updated_at: new Date().toISOString()
          };

          if (data && !data.notFound) {
            updateData.hltb_main = data.hltb_main || 0;
            updateData.hltb_extras = data.hltb_extras || 0;
            updateData.hltb_completionist = data.hltb_completionist || 0;
            hltbCache.set(game.title, data);
            updatedCount++;
          } else {
             // Mark as checked (-1) so we don't try again during syncs or backfills
             updateData.hltb_main = -1; 
          }

          await supabase.from('games').update(updateData).eq('id', game.id);
          // Small delay to be polite to HLTB/Bridge
          await new Promise(resolve => setTimeout(resolve, 800));
        } catch (err) {
          console.error(`[HLTB Backfill] Error for ${game.title}:`, err);
        }
      }

      res.json({ 
        message: `Processed ${processedCount} games.`,
        updated: updatedCount,
        processedCount: processedCount,
        remaining: Math.max(0, (count || 0) - processedCount),
        totalRemaining: (count || 0) - processedCount
      });
    } catch (err) {
      console.error('HLTB Backfill failed:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/admin/repair-submissions', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      // Find submissions missing either IDs
      const { data: subs, error: fetchError } = await supabase
        .from('submissions')
        .select('id, game_name, game_id')
        .or('steam_appid.is.null');

      if (fetchError) throw fetchError;
      if (!subs || subs.length === 0) return res.json({ success: true, updatedCount: 0 });

      console.log(`[Admin] Repairing ${subs.length} submissions with missing IDs...`);
      let updatedCount = 0;

      // Small batches to respect IGDB rate limits
      for (let i = 0; i < subs.length; i++) {
        const sub = subs[i];
        try {
          const token = await getIGDBToken();
          const response = await fetch('https://api.igdb.com/v4/games', {
            method: 'POST',
            headers: {
              'Client-ID': process.env.IGDB_CLIENT_ID!,
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'text/plain'
            },
            body: `search "${sub.game_name}"; fields name, external_games.category, external_games.uid, websites.url, websites.category; limit 5;`
          });

          const data: any = await response.json();
          if (Array.isArray(data) && data.length > 0) {
            // Find best match or use first
            const bestMatch = data.find((g: any) => g.name.toLowerCase() === sub.game_name.toLowerCase()) || data[0];
            
            let steamId = bestMatch.external_games?.find((eg: any) => eg.category === 1)?.uid;
            if (!steamId) {
              const steamWebsite = bestMatch.websites?.find((w: any) => w.category === 13 || w.url.includes('store.steampowered.com/app/'));
              if (steamWebsite) {
                const match = steamWebsite.url.match(/\/app\/(\d+)/);
                if (match) steamId = match[1];
              }
            }

            let hltbId = bestMatch.external_games?.find((eg: any) => eg.category === 14)?.uid;
            if (!hltbId) {
              const hltbUrl = bestMatch.websites?.find((w: any) => w.url.includes('howlongtobeat.com'))?.url;
              if (hltbUrl) {
                const match = hltbUrl.match(/(?:\/game\/|id=)(\d+)/);
                if (match) hltbId = match[1];
                else hltbId = hltbUrl.split('/').pop()?.split('-')[0];
              }
            }

            if (steamId) {
              await supabase.from('submissions').update({
                steam_appid: steamId || null
              }).eq('id', sub.id);
              updatedCount++;
            }
          }
          // Slight delay to be nice to IGDB
          await new Promise(resolve => setTimeout(resolve, 200));
        } catch (e) {
          console.warn(`[Admin] Repair failed for sub ${sub.id} (${sub.game_name}):`, e);
        }
      }

      res.json({ success: true, updatedCount });
    } catch (err) {
      console.error('[Admin] Global repair error:', err);
      res.status(500).json({ error: 'Repair failed' });
    }
  });

  app.delete('/api/admin/users/:steamId', async (req, res) => {
    const { steamId } = req.params;
    const currentUser = (req as any).user;
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      const adminSteamId = String(currentUser.id || currentUser.steamid || currentUser.steam_id);

      // Prevent self-deletion via this admin endpoint for safety
      if (adminSteamId === steamId) {
        return res.status(400).json({ error: 'Cannot delete your own admin account' });
      }

      console.log(`[Admin] Deleting user data for: ${steamId}`);

      // 1. Delete user submissions
      const { error: deleteSubsError } = await supabase
        .from('submissions')
        .delete()
        .eq('user_id', steamId);
      
      if (deleteSubsError) console.warn('Warning: Failed to delete some submissions during kick:', deleteSubsError);

      // 2. Delete the user profile
      const { error: deleteProfileError } = await supabase
        .from('profiles')
        .delete()
        .eq('steamid', steamId);

      if (deleteProfileError) throw deleteProfileError;

      res.json({ success: true });
    } catch (err) {
      console.error('Kick member failed:', err);
      res.status(500).json({ error: 'Failed to kick member' });
    }
  });

  app.post('/api/admin/update-user-role', async (req, res) => {
    const { targetSteamId, role } = req.body;
    const currentUser = (req as any).user;
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      const adminSteamId = currentUser.id || currentUser.steamid || currentUser.steam_id;

      // Prevent self-role changing to avoid locking oneself out
      if (adminSteamId === targetSteamId) {
        return res.status(400).json({ error: 'Cannot change your own role' });
      }

      const { data, error } = await supabase
        .from('profiles')
        .update({ role: role || 'member' })
        .eq('steamid', targetSteamId)
        .select()
        .single();

      if (error) throw error;
      res.json(data);
    } catch (err) {
      console.error('Update role failed:', err);
      res.status(500).json({ error: 'Failed to update user role' });
    }
  });

  let igdbToken: { access_token: string, expires_at: number } | null = null;

  async function getIGDBToken() {
    const clientID = process.env.IGDB_CLIENT_ID;
    const clientSecret = process.env.IGDB_CLIENT_SECRET;

    if (!clientID || !clientSecret) {
      throw new Error('IGDB credentials missing');
    }

    if (igdbToken && Date.now() < igdbToken.expires_at) {
      return igdbToken.access_token;
    }

    const response = await fetch(`https://id.twitch.tv/oauth2/token?client_id=${clientID}&client_secret=${clientSecret}&grant_type=client_credentials`, {
      method: 'POST'
    });

    const data: any = await response.json();
    if (!data.access_token) throw new Error('Failed to get IGDB token');

    igdbToken = {
      access_token: data.access_token,
      expires_at: Date.now() + (data.expires_in * 1000) - 60000 // 1 min buffer
    };

    return igdbToken.access_token;
  }

  // Event APIs
  app.get('/api/events', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.json([]);

    try {
      const { data: events, error } = await supabase
        .from('events')
        .select('*')
        .order('start_date', { ascending: true }); // Gather oldest to newest to allocate 1-based Event #s

      if (error) throw error;
      if (!events || events.length === 0) return res.json([]);

      // Gather user profile team allocations
      const { data: profiles } = await supabase.from('profiles').select('steamid, team');
      const profileTeamMap = new Map<string, string>();
      (profiles || []).forEach((p: any) => {
        if (p.steamid) profileTeamMap.set(p.steamid, p.team || 'none');
      });

      // Gather historical event team allocations
      let userEventTeamMap = new Map<string, string>();
      try {
        const { data: userEventTeams } = await supabase
          .from('user_event_teams')
          .select('steamid, event_id, team');
        (userEventTeams || []).forEach((uet: any) => {
          userEventTeamMap.set(`${uet.steamid}_${uet.event_id}`, uet.team);
        });
      } catch (uetErr) {
        console.warn('⚠️ user_event_teams table check failed inside /api/events endpoint, falling back to current profile teams.');
      }

      // Gather verified submissions only for inactive events that still lack a saved winner_team
      const eventIdsNeedingWinner = events
        .filter((ev: any) => !ev.is_active && !ev.winner_team && !(ev.description && ev.description.includes('<!--WINNER:')))
        .map((ev: any) => ev.id);

      const { data: verifiedSubs } = eventIdsNeedingWinner.length > 0
        ? await fetchAllRows((from, to) =>
            supabase
              .from('submissions')
              .select('event_id, user_id, points, calculated_score')
              .in('event_id', eventIdsNeedingWinner)
              .eq('status', 'verified')
              .range(from, to)
          )
        : { data: [] };

      const subsByEvent = new Map<string, any[]>();
      (verifiedSubs || []).forEach((sub: any) => {
        if (sub.event_id) {
          if (!subsByEvent.has(sub.event_id)) {
            subsByEvent.set(sub.event_id, []);
          }
          subsByEvent.get(sub.event_id)!.push(sub);
        }
      });

      const eventsWithWinners = events.map((event: any, index: number) => {
        const eventNum = index + 1;
        let winnerTeam: string | null = event.winner_team || null;

        if (!winnerTeam && event.description) {
          const match = event.description.match(/<!--WINNER:(.*?)-->/);
          if (match && match[1]) {
            winnerTeam = match[1];
          }
        }

        if (!event.is_active && !winnerTeam) {
          const teamPoints: Record<string, number> = { blue: 0, green: 0, purple: 0, red: 0 };
          const eventSubs = subsByEvent.get(event.id) || [];

          eventSubs.forEach((sub: any) => {
            if (sub.user_id === 'system_notification') return;

            let team: string | null = null;
            if (sub.user_id.startsWith('team_pts_')) {
              team = sub.user_id.substring('team_pts_'.length);
            } else {
              team = userEventTeamMap.get(`${sub.user_id}_${event.id}`) || profileTeamMap.get(sub.user_id) || null;
            }

            if (team && teamPoints[team] !== undefined) {
              const pts = Number(sub.points !== undefined && sub.points !== null ? sub.points : sub.calculated_score) || 0;
              teamPoints[team] += pts;
            }
          });

          // Find team with highest total points for this event
          let maxPoints = -1;
          let bestTeam: string | null = null;
          for (const team in teamPoints) {
            if (teamPoints[team] > maxPoints && teamPoints[team] > 0) {
              maxPoints = teamPoints[team];
              bestTeam = team;
            }
          }
          winnerTeam = bestTeam;

          if (winnerTeam) {
            const updatedDesc = event.description
              ? (event.description.includes('<!--WINNER:')
                  ? event.description.replace(/<!--WINNER:.*?-->/, `<!--WINNER:${winnerTeam}-->`)
                  : `${event.description}\n<!--WINNER:${winnerTeam}-->`)
              : `<!--WINNER:${winnerTeam}-->`;

            supabase
              .from('events')
              .update({ winner_team: winnerTeam, description: updatedDesc })
              .eq('id', event.id)
              .then(() => {});
          }
        }

        const votingMatch = event.description?.match(/<!--VOTING:(.*?)-->/);
        const votingTimestamp = votingMatch && votingMatch[1] ? Math.floor(new Date(votingMatch[1]).getTime() / 1000) : null;

        return {
          ...event,
          event_number: eventNum,
          winner_team: winnerTeam,
          start_timestamp: Math.floor(new Date(event.start_date).getTime() / 1000),
          end_timestamp: Math.floor(new Date(event.end_date).getTime() / 1000),
          voting_timestamp: votingTimestamp
        };
      });

      // Maintain latest events first descending order for UI
      eventsWithWinners.sort((a, b) => new Date(b.start_date).getTime() - new Date(a.start_date).getTime());

      res.json(eventsWithWinners);
    } catch (err) {
      console.error('Failed to fetch events:', err);
      res.status(500).json({ error: 'Failed to fetch events' });
    }
  });

  app.post('/api/admin/events', async (req, res) => {
    const { title, description, startDate, endDate, isActive, hideScores, winnerTeam } = req.body;
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      let finalDesc = (description || '').replace(/<!--WINNER:.*?-->/g, '').trim();
      if (winnerTeam && winnerTeam !== 'auto' && winnerTeam !== 'none') {
        finalDesc = `${finalDesc}\n<!--WINNER:${winnerTeam}-->`.trim();
      }

      const insertData: any = {
        title,
        description: finalDesc,
        start_date: startDate,
        end_date: endDate,
        is_active: isActive || false,
        hide_scores: hideScores || false,
        created_at: new Date().toISOString()
      };
      if (winnerTeam && winnerTeam !== 'auto' && winnerTeam !== 'none') {
        insertData.winner_team = winnerTeam;
      }

      const { data, error } = await supabase
        .from('events')
        .insert(insertData)
        .select()
        .single();

      if (error) throw error;

      if (isActive) {
        // Deactivate all OTHER events
        await supabase
          .from('events')
          .update({ is_active: false })
          .neq('id', data.id);
      }

      // Re-sync all users' points from verified submissions
      await resyncAllUsersPoints(supabase);

      res.json(data);
    } catch (err) {
      console.error('Failed to create event:', err);
      res.status(500).json({ error: 'Failed to create event' });
    }
  });

  app.put('/api/admin/events/:id', async (req, res) => {
    const { id } = req.params;
    const { title, description, startDate, endDate, isActive, hideScores, winnerTeam } = req.body;
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      let finalDesc = (description || '').replace(/<!--WINNER:.*?-->/g, '').trim();
      if (winnerTeam && winnerTeam !== 'auto' && winnerTeam !== 'none') {
        finalDesc = `${finalDesc}\n<!--WINNER:${winnerTeam}-->`.trim();
      }

      const updateData: any = {
        title,
        description: finalDesc,
        start_date: startDate,
        end_date: endDate,
        is_active: isActive,
        hide_scores: hideScores || false
      };

      if (winnerTeam !== undefined) {
        if (winnerTeam === 'auto' || winnerTeam === 'none' || !winnerTeam) {
          updateData.winner_team = null;
        } else {
          updateData.winner_team = winnerTeam;
        }
      }

      const { data, error } = await supabase
        .from('events')
        .update(updateData)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      if (isActive) {
        // Deactivate all OTHER events
        await supabase
          .from('events')
          .update({ is_active: false })
          .neq('id', id);
      }

      // Re-sync all users' points from verified submissions
      await resyncAllUsersPoints(supabase);

      res.json(data);
    } catch (err) {
      console.error('Failed to update event:', err);
      res.status(500).json({ error: 'Failed to update event' });
    }
  });

  app.post('/api/admin/close-event', async (req, res) => {
    const { id } = req.body;
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      // Snapshot all current member team allocations in user_event_teams for this event before closing
      await snapshotEventTeams(supabase, id);

      // Ensure winner team & event scores are permanently locked in before closing event
      await ensureEventWinnerSaved(supabase, id);
      await ensureEventScoresSaved(supabase, id);

      // 1. Mark event as inactive
      const { data: updatedEvent, error: eventError } = await supabase
        .from('events')
        .update({ is_active: false })
        .eq('id', id)
        .select()
        .single();

      if (eventError) throw eventError;

      // 1.5. Sync all users' points
      await resyncAllUsersPoints(supabase);

      // 2. Ensure general system_notification profile exists to satisfy FK constraint if present
      const { error: systemProfileError } = await supabase.from('profiles').upsert({
        steamid: 'system_notification',
        steam_name: 'System',
        team: null,
        points: 0,
        role: 'member'
      }, { onConflict: 'steamid' });

      if (systemProfileError) {
        console.error('Failed to upsert system_notification profile:', systemProfileError);
        throw systemProfileError;
      }

      // 3. Fetch default game id as fallback if needed for constraint
      const { data: game } = await supabase.from('games').select('id').limit(1).maybeSingle();
      const defaultGameId = game?.id || null;

      // 4. Insert system notification into submissions for all to pull
      const notificationMessage = "The event is now over! Thank you to everyone who participated and congratulations to the winning team! Stay tuned for the next event announcement.";
      const notificationData = {
        user_id: 'system_notification',
        user_name: 'Girls Who Game',
        user_avatar: 'https://64.media.tumblr.com/4cc7b39b35387b1cf8814cb69b4317de/9e872b03ce8fba32-13/s128x128u_c1/fa8978589ebd3c0d46250356d6a63ad428a76b80.png',
        game_id: defaultGameId,
        game_name: 'Event Update',
        game_image: 'https://64.media.tumblr.com/4cc7b39b35387b1cf8814cb69b4317de/9e872b03ce8fba32-13/s128x128u_c1/fa8978589ebd3c0d46250356d6a63ad428a76b80.png',
        achievements_during: 0,
        hours_during: 0,
        achievements_before: 0,
        hours_before: 0,
        multiplier: 1.0,
        calculated_score: 0,
        completion_status: 'completed',
        platform: 'System',
        points: 0,
        notes: notificationMessage,
        status: 'verified',
        event_id: id,
        created_at: new Date().toISOString()
      };

      const { error: subError } = await supabase
        .from('submissions')
        .insert(notificationData);

      if (subError) throw subError;

      res.json({ success: true, event: updatedEvent });
    } catch (err: any) {
      console.error('Failed to close event:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/admin/activity-log', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.json([]);
    try {
      const { data: allSubmissions, error } = await fetchAllRows((from, to) =>
        supabase
          .from('submissions')
          .select('*')
          .or('user_id.ilike.team_pts_%,game_name.ilike.%Points%,game_name.ilike.%Award%,platform.ilike.%Points%,platform.ilike.%Award%,notes.ilike.%adminId%')
          .order('created_at', { ascending: false })
          .range(from, to)
      );

      if (error) throw error;

      const allAdjustments = (allSubmissions || []).filter((sub: any) =>
        (sub.user_id && String(sub.user_id).startsWith('team_pts_')) ||
        (sub.game_name && (sub.game_name.includes('Points') || sub.game_name.includes('Award'))) ||
        (sub.platform && (sub.platform.includes('Points') || sub.platform.includes('Award'))) ||
        (sub.notes && sub.notes.includes('adminId'))
      );

      // Collect verifier IDs and user IDs to fetch profile info
      const profileIds = new Set<string>();
      (allAdjustments || []).forEach((sub: any) => {
        if (sub.verifier_id) profileIds.add(String(sub.verifier_id));
        if (sub.user_id && !sub.user_id.startsWith('team_pts_')) profileIds.add(String(sub.user_id));
        const meta = parseNotesMeta(sub.notes || '');
        if (meta.adminId) profileIds.add(String(meta.adminId));
      });

      const profileIdArr = Array.from(profileIds);
      let profileMap: Record<string, any> = {};
      if (profileIdArr.length > 0) {
        const { data: profiles } = await supabase
          .from('profiles')
          .select('steamid, id, discord_id, steam_name, discord_name, steam_avatar, discord_avatar, active_avatar, team, role');

        (profiles || []).forEach((p: any) => {
          let avatar = p.steam_avatar || p.discord_avatar || 'https://cdn-icons-png.flaticon.com/512/1471/1471391.png';
          if (p.active_avatar === 'discord' && p.discord_avatar) {
            avatar = p.discord_avatar;
          }
          const profObj = {
            name: p.steam_name || p.discord_name || 'Member',
            avatar,
            team: p.team,
            role: p.role
          };
          const keys = [p.steamid, p.id, p.discord_id, p.discord_id ? `discord_${p.discord_id}` : null].filter(Boolean);
          keys.forEach(k => {
            profileMap[String(k)] = profObj;
          });
        });
      }

      const activityLog = (allAdjustments || []).map((sub: any) => {
        const meta = parseNotesMeta(sub.notes || '');
        let adminId = meta.adminId || sub.verifier_id || null;
        let adminAvatar = 'https://cdn-icons-png.flaticon.com/512/1471/1471391.png';
        let resolvedProfileName = (adminId && profileMap[String(adminId)]) ? profileMap[String(adminId)].name : null;

        if (adminId && profileMap[String(adminId)]) {
          adminAvatar = profileMap[String(adminId)].avatar;
        }

        let adminName = meta.adminName;
        if (!adminName || adminName.toLowerCase() === 'admin' || adminName.toLowerCase() === 'administrator') {
          adminName = resolvedProfileName || (sub.admin_name && !sub.admin_name.toLowerCase().includes('admin') ? sub.admin_name : null) || 'Administrator';
        }

        const isTeamPts = String(sub.user_id).startsWith('team_pts_');
        const userProfile = profileMap[String(sub.user_id)];
        const targetUserName = isTeamPts 
          ? `${String(sub.user_id).replace('team_pts_', '').toUpperCase()} TEAM`
          : (userProfile?.name || (sub.user_name && sub.user_name !== 'Team Adjustment' && sub.user_name !== 'admin' && sub.user_name !== 'administrator' ? sub.user_name : null) || 'Member');

        return {
          id: sub.id,
          user_id: sub.user_id,
          user_name: targetUserName,
          user_avatar: sub.user_avatar || (userProfile?.avatar) || 'https://cdn-icons-png.flaticon.com/512/1471/1471391.png',
          user_team: userProfile?.team || (isTeamPts ? String(sub.user_id).replace('team_pts_', '') : 'none'),
          game_name: sub.game_name,
          platform: sub.platform,
          points: Number(sub.points !== undefined && sub.points !== null ? sub.points : sub.calculated_score) || 0,
          notes: meta.userNotes,
          raw_notes: sub.notes,
          created_at: sub.created_at,
          event_id: sub.event_id,
          admin_name: adminName,
          admin_id: adminId,
          admin_avatar: adminAvatar
        };
      });

      res.json(activityLog);
    } catch (err: any) {
      console.error('Failed to fetch activity log:', err);
      res.status(500).json({ error: 'Failed to fetch activity log' });
    }
  });

  // Cleanup endpoint: purge or archive audit logs older than specified days (default 90 days)
  app.post(['/api/admin/activity-log/cleanup', '/api/admin/audit-logs/cleanup'], async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    try {
      const days = Number(req.body.days) || 90;
      const cutoffDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

      // Find matching audit log adjustment submissions older than cutoffDate
      const { data: oldLogs, error: findError } = await supabase
        .from('submissions')
        .select('id, user_id, event_id, game_name, platform, points, calculated_score')
        .or('user_id.like.team_pts_%,game_name.eq.Screenshot Points,game_name.eq.Bingo Points,game_name.eq.Team Award,platform.eq.Screenshot Points,platform.eq.Bingo Points')
        .lt('created_at', cutoffDate);

      if (findError) throw findError;

      if (!oldLogs || oldLogs.length === 0) {
        return res.json({
          success: true,
          purgedCount: 0,
          cutoffDate,
          days,
          message: `No audit log records found older than ${days} days.`
        });
      }

      // Preserve event scores and winner info before deleting
      const affectedEventIds = Array.from(new Set(oldLogs.map((l: any) => l.event_id).filter(Boolean)));
      for (const eid of affectedEventIds) {
        await ensureEventWinnerSaved(supabase, eid as string);
        await ensureEventScoresSaved(supabase, eid as string);
      }

      const logIds = oldLogs.map((l: any) => l.id);
      const affectedUserIds = Array.from(new Set(oldLogs.map((l: any) => l.user_id).filter((uid: string) => uid && !uid.startsWith('team_pts_'))));

      // Delete the old logs from submissions
      const { error: deleteError } = await supabase
        .from('submissions')
        .delete()
        .in('id', logIds);

      if (deleteError) throw deleteError;

      // Resync points for all affected users
      for (const uid of affectedUserIds) {
        await syncUserPoints(supabase, uid as string);
      }

      console.log(`[Admin] Purged ${logIds.length} audit logs older than ${days} days (cutoff: ${cutoffDate})`);

      res.json({
        success: true,
        purgedCount: logIds.length,
        cutoffDate,
        days,
        message: `Successfully purged ${logIds.length} audit log entries older than ${days} days (${new Date(cutoffDate).toLocaleDateString()}).`
      });
    } catch (err: any) {
      console.error('Audit log cleanup error:', err);
      res.status(500).json({ error: err.message || 'Failed to cleanup audit logs' });
    }
  });

  app.get('/api/team-adjustments', async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.json([]);
    try {
      const requestedEventId = req.query.eventId || req.query.event_id;
      let targetEventId = requestedEventId ? String(requestedEventId).trim() : null;

      if (!targetEventId && req.query.all !== 'true') {
        let { data: activeEvent } = await supabase
          .from('events')
          .select('id')
          .eq('is_active', true)
          .maybeSingle();
        targetEventId = activeEvent?.id || null;
      }

      const [subsRes, teamAdjRes] = await Promise.all([
        fetchAllRows((from, to) => {
          let subsQ = supabase
            .from('submissions')
            .select('*')
            .or('user_id.ilike.team_pts_%,game_name.eq.Screenshot Points,game_name.eq.Bingo Points,game_name.eq.Team Award,game_name.ilike.Screenshot Contest%,game_name.ilike.Bingo Contest%,game_name.ilike.%Screenshot Submission%,game_name.ilike.%Bingo Submission%,platform.eq.Screenshot Points,platform.eq.Bingo Points,platform.eq.Screenshot Event,platform.eq.Bingo Event,platform.eq.System')
            .order('created_at', { ascending: false });
          if (targetEventId && req.query.all !== 'true') {
            subsQ = subsQ.eq('event_id', targetEventId);
          }
          return subsQ.range(from, to);
        }),
        fetchAllRows((from, to) => {
          let teamAdjQ = supabase.from('team_adjustments').select('*').order('created_at', { ascending: false });
          if (targetEventId && req.query.all !== 'true') {
            teamAdjQ = teamAdjQ.eq('event_id', targetEventId);
          }
          return teamAdjQ.range(from, to);
        })
      ]);

      const rawSubs = subsRes.data || [];
      const rawTeamAdj = teamAdjRes.data || [];

      const filteredSubs = rawSubs.filter((sub: any) =>
        (sub.user_id && String(sub.user_id).startsWith('team_pts_')) ||
        (sub.game_name && (
          sub.game_name === 'Screenshot Points' ||
          sub.game_name === 'Bingo Points' ||
          sub.game_name === 'Team Award' ||
          sub.game_name.startsWith('Screenshot Contest') ||
          sub.game_name.startsWith('Bingo Contest') ||
          sub.game_name.includes('Screenshot Contest Submission') ||
          sub.game_name.includes('Screenshot Submission') ||
          sub.game_name.includes('Bingo Contest Submission') ||
          sub.game_name.includes('Bingo Submission')
        )) ||
        (sub.platform && (
          sub.platform === 'Screenshot Points' ||
          sub.platform === 'Bingo Points' ||
          sub.platform === 'Screenshot Event' ||
          sub.platform === 'Bingo Event' ||
          sub.platform === 'System'
        ))
      );

      const combined = [...filteredSubs, ...rawTeamAdj];
      const map = new Map();
      for (const item of combined) {
        if (item && item.id && !map.has(String(item.id))) {
          map.set(String(item.id), item);
        }
      }

      res.json(Array.from(map.values()));
    } catch (err) {
      console.error('Failed to fetch team adjustments:', err);
      res.json([]);
    }
  });

  app.post(['/api/admin/team-adjustments', '/api/team-adjustments'], adminOnly, async (req, res) => {
    const currentAdmin = (req as any).user;
    let adminId = (req.body.adminId && req.body.adminId !== 'admin')
      ? String(req.body.adminId)
      : (currentAdmin ? String(currentAdmin.steamid || currentAdmin.steamId || currentAdmin.id || currentAdmin._json?.steamid || 'admin') : 'admin');
    
    let adminName = req.body.adminName || (currentAdmin ? (currentAdmin.steam_name || currentAdmin.steamName || currentAdmin.displayName || currentAdmin._json?.personaname || currentAdmin.discord_name || currentAdmin.username || 'Admin') : 'Admin');

    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Database unavailable' });

    // Look up true profile name from profiles table for admin
    if (adminId && adminId !== 'admin') {
      try {
        const { data: adminProfile } = await supabase.from('profiles').select('steam_name, discord_name').eq('steamid', adminId).maybeSingle();
        if (adminProfile) {
          adminName = adminProfile.steam_name || adminProfile.discord_name || adminName;
        }
      } catch (e) {
        console.warn('Failed to fetch admin profile for team adjustment:', e);
      }
    }

    const { team, points, notes, userId, userIds, adjustmentType, eventId, event_id } = req.body;

    try {
      // Detect active event dynamically or use explicitly provided eventId
      let activeEventId = eventId || event_id || null;
      if (!activeEventId) {
        const { data: activeEvent } = await supabase.from('events').select('id').eq('is_active', true).maybeSingle();
        activeEventId = activeEvent?.id || null;
      }

      const targetUserIds = Array.isArray(userIds) ? userIds : (userId ? [userId] : []);
      const formattedNotes = serializeNotesMeta(false, undefined, notes || '', adminName, adminId);

      if (targetUserIds.length > 0) {
        // Fetch all user profiles for these userIds
        const { data: userProfiles, error: profileErr } = await supabase
          .from('profiles')
          .select('*')
          .or(targetUserIds.map((id: string) => buildProfileOrFilter(id)).join(','));

        if (profileErr || !userProfiles || userProfiles.length === 0) {
          return res.status(404).json({ error: 'No user profiles found for the selected members' });
        }

        const { data: game } = await supabase.from('games').select('id').limit(1).maybeSingle();
        const defaultGameId = game?.id || null;

        const adjType = adjustmentType === 'bingo' ? 'Bingo Points' : 'Screenshot Points';
        const imgUrl = adjustmentType === 'bingo' 
          ? 'https://cdn-icons-png.flaticon.com/512/5815/5815809.png' 
          : 'https://i.ibb.co/gZPKx2qh/gwg-extra-points.png';

        const numPoints = Math.round(Number(points) || 0);

        const adjustmentsArray = userProfiles.map(userProfile => {
          const uName = userProfile.steam_name || userProfile.discord_name || 'Member';
          let uAvatar = userProfile.steam_avatar || userProfile.discord_avatar || 'https://cdn-icons-png.flaticon.com/512/1471/1471391.png';
          if (userProfile.active_avatar === 'discord' && userProfile.discord_avatar) {
            uAvatar = userProfile.discord_avatar;
          }
          return {
            user_id: userProfile.steamid || userProfile.id || `discord_${userProfile.discord_id}`,
            user_name: uName,
            user_avatar: uAvatar,
            game_id: defaultGameId,
            game_name: adjType,
            game_image: imgUrl,
            achievements_during: 0,
            hours_during: 0,
            achievements_before: 0,
            hours_before: 0,
            multiplier: 1.0,
            calculated_score: numPoints,
            completion_status: 'unfinished',
            platform: adjType,
            points: numPoints,
            notes: formattedNotes,
            status: 'verified',
            verifier_id: adminId,
            event_id: activeEventId,
            created_at: new Date().toISOString()
          };
        });

        const { data, error } = await supabase
          .from('submissions')
          .insert(adjustmentsArray)
          .select();

        if (error) throw error;

        // Sync points for all targeted users
        for (const uid of targetUserIds) {
          await syncUserPoints(supabase, uid);
        }

        res.json(data);
      } else {
        const dummySteamId = `team_pts_${team}`;
        const { error: teamProfileError } = await supabase.from('profiles').upsert({
          steamid: dummySteamId,
          steam_name: `Team ${team.toUpperCase()} Adjustments`,
          team: null,
          points: 0
        }, { onConflict: 'steamid' });

        if (teamProfileError) {
          console.error('Failed to upsert team profile:', teamProfileError);
          throw teamProfileError;
        }

        const { data: game } = await supabase.from('games').select('id').limit(1).maybeSingle();
        const defaultGameId = game?.id || null;

        const numPoints = Math.round(Number(points) || 0);

        const adjustmentData = {
          user_id: dummySteamId,
          user_name: `Team ${team.toUpperCase()}`,
          user_avatar: 'https://cdn-icons-png.flaticon.com/512/1471/1471391.png',
          game_id: defaultGameId,
          game_name: 'Team Award',
          game_image: 'https://cdn-icons-png.flaticon.com/512/1471/1471391.png',
          achievements_during: 0,
          hours_during: 0,
          achievements_before: 0,
          hours_before: 0,
          multiplier: 1.0,
          calculated_score: numPoints,
          completion_status: 'unfinished',
          platform: 'System',
          points: numPoints,
          notes: formattedNotes,
          status: 'verified',
          verifier_id: adminId,
          event_id: activeEventId,
          created_at: new Date().toISOString()
        };

        const { data, error } = await supabase
          .from('submissions')
          .insert(adjustmentData)
          .select()
          .single();

        if (error) throw error;

        await syncUserPoints(supabase, dummySteamId);

        res.json(data);
      }
    } catch (err: any) {
      console.error('Failed to add team points:', err);
      res.status(500).json({ error: err.message });
    }
  });


  // Steam game details proxy with achievements
  app.get('/api/steam/game/:appId', async (req, res) => {
    const rawAppId = req.params.appId;
    const cleanedAppId = String(rawAppId).replace(/^steam_/, '').trim();
    const numericAppId = Number(cleanedAppId);
    if (!cleanedAppId || Number.isNaN(numericAppId)) {
      return res.status(400).json({ error: 'Invalid Steam App ID' });
    }
    try {
      const response = await fetch(`https://store.steampowered.com/api/appdetails?appids=${numericAppId}`);
      const data: any = await response.json();
      
      if (data[String(numericAppId)]?.success) {
        const details = data[String(numericAppId)].data;
        const totalAchievements = typeof details.achievements?.total === 'number' ? details.achievements.total : 0;
        
        // Cache total_achievements in Supabase games table asynchronously (integer columns only)
        const supabase = getSupabase();
        if (supabase && totalAchievements > 0 && !Number.isNaN(numericAppId)) {
          supabase
            .from('games')
            .update({ total_achievements: totalAchievements })
            .or(`id.eq.${numericAppId},steam_appid.eq.${numericAppId}`)
            .then(() => {})
            .catch((e: any) => console.warn('[Steam Proxy] Supabase games update error:', e?.message));
        }

        res.json({
          id: String(numericAppId),
          title: details.name,
          image: details.header_image,
          totalAchievements: totalAchievements
        });
      } else {
        res.status(404).json({ error: 'Game not found' });
      }
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch steam data' });
    }
  });

  // Sync user hours and achievements for a specific game on Steam
  app.get('/api/steam/user-game-stats', async (req, res) => {
    try {
      const rawUserId = req.headers['x-user-id'];
      const rawSteamId = req.headers['x-steam-id'];
      const appIdQuery = req.query.appId || req.query.steamAppId;
      const gameTitleQuery = req.query.gameTitle || req.query.title;

      let steamId = typeof rawSteamId === 'string' && /^\d{15,20}$/.test(rawSteamId.trim()) ? rawSteamId.trim() : null;
      let userId = typeof rawUserId === 'string' && rawUserId.trim() ? rawUserId.trim() : null;

      const supabase = getSupabase();

      // Look up user profile if steamId not sent in header
      if (!steamId && userId && supabase) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('steamid, owned_games')
          .or(buildProfileOrFilter(String(userId)))
          .maybeSingle();
        if (profile?.steamid) {
          steamId = profile.steamid;
        }
      }

      if (!steamId && (req as any).user) {
        const u = (req as any).user;
        steamId = u.steamid || u.steamId || u.steam_id || null;
      }

      if (!steamId) {
        return res.status(400).json({
          success: false,
          error: 'No Steam ID found for your account. Please log in with Steam or connect your Steam ID in profile settings.'
        });
      }

      let appId: number | null = appIdQuery && !isNaN(Number(appIdQuery)) ? Number(appIdQuery) : null;

      if (!appId && gameTitleQuery && supabase) {
        const { data: gameData } = await supabase
          .from('games')
          .select('steam_appid')
          .ilike('title', `%${String(gameTitleQuery).trim()}%`)
          .maybeSingle();

        if (gameData?.steam_appid) {
          appId = Number(gameData.steam_appid);
        }
      }

      if (!appId && gameTitleQuery) {
        try {
          const searchRes = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(String(gameTitleQuery))}&l=english&cc=US`);
          const searchData: any = await searchRes.json();
          if (searchData?.items?.length > 0) {
            appId = Number(searchData.items[0].id);
          }
        } catch (e) {
          // ignore
        }
      }

      const apiKey = process.env.STEAM_API_KEY;

      let hoursPlayed = 0;
      let achievementsEarned = 0;
      let totalAchievements = 0;
      let gameFoundInLibrary = false;
      let hasNoAchievements = false;

      let ownedGames: any[] = [];
      if (apiKey) {
        try {
          const ownedRes = await fetch(`https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/?key=${apiKey}&steamid=${steamId}&format=json&include_appinfo=1&include_played_free_games=1`);
          if (ownedRes.ok) {
            const ownedData: any = await ownedRes.json();
            ownedGames = ownedData.response?.games || [];
          }
        } catch (err) {
          console.error('[Steam Stats API] Owned games fetch error:', err);
        }
      }

      let matchedGame = appId ? ownedGames.find(g => Number(g.appid) === Number(appId)) : null;
      if (!matchedGame && gameTitleQuery && ownedGames.length > 0) {
        const targetTitle = String(gameTitleQuery).toLowerCase().trim();
        matchedGame = ownedGames.find(g => g.name && g.name.toLowerCase().trim() === targetTitle) ||
                      ownedGames.find(g => g.name && g.name.toLowerCase().includes(targetTitle));
        if (matchedGame && !appId) {
          appId = Number(matchedGame.appid);
        }
      }

      if (matchedGame) {
        gameFoundInLibrary = true;
        const playtimeMinutes = matchedGame.playtime_forever || 0;
        hoursPlayed = Math.round((playtimeMinutes / 60) * 10) / 10;
      }

      if (appId && apiKey) {
        try {
          const achRes = await fetch(`https://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v0001/?appid=${appId}&key=${apiKey}&steamid=${steamId}`);
          if (achRes.ok) {
            const achData: any = await achRes.json();
            if (achData.playerstats?.success) {
              const achList = achData.playerstats.achievements || [];
              totalAchievements = achList.length;
              achievementsEarned = achList.filter((a: any) => a.achieved === 1).length;
              if (totalAchievements === 0) {
                hasNoAchievements = true;
              }
            }
          }
        } catch (err) {
          console.error('[Steam Stats API] Achievements fetch error:', err);
        }
      }

      return res.json({
        success: true,
        steamId,
        appId,
        hoursPlayed,
        achievementsEarned,
        totalAchievements,
        hasNoAchievements,
        gameFoundInLibrary,
        message: gameFoundInLibrary 
          ? `Synced ${hoursPlayed} hrs and ${achievementsEarned}${totalAchievements > 0 ? '/' + totalAchievements : ''} achievements from Steam.`
          : `Game not found in user's Steam library (or profile is set to private). Defaulting to 0.`
      });

    } catch (err: any) {
      console.error('[Steam Stats API] Error:', err);
      return res.status(500).json({ success: false, error: err.message || 'Failed to sync Steam stats' });
    }
  });




  // Removed duplicate leaderboard route


  // Vite middleware in development; Static assets in production
  if (process.env.NODE_ENV !== 'production' && !process.env.RENDER) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // In production (Render, Cloud Run, standalone), serve compiled static files from dist
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*all', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  return { app, PORT, ENV_PORT };
}

// Start standalone server
createServer().then(({ app, PORT, ENV_PORT }) => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on port ${PORT}`);
  });

  if (ENV_PORT && ENV_PORT !== PORT) {
    try {
      app.listen(ENV_PORT, '0.0.0.0', () => {
        console.log(`Secondary listener on port ${ENV_PORT}`);
      });
    } catch (e) {
      console.warn(`Could not start secondary listener on port ${ENV_PORT}:`, e);
    }
  }
}).catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

export default createServer;

