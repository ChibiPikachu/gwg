import type { Request as VercelRequest, Response as VercelResponse } from 'express';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
const supabase = createClient(supabaseUrl, supabaseKey);

function isUuid(val: string): boolean {
  if (!val || typeof val !== 'string') return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

function buildProfileOrFilter(key: string): string {
  if (!key) return 'steamid.eq.none';
  const cleanDiscordId = key.startsWith('discord_') ? key.replace('discord_', '') : key;
  const prefixedDiscordId = `discord_${cleanDiscordId}`;
  if (isUuid(key)) {
    return `id.eq.${key},steamid.eq.${key},discord_id.eq.${key},discord_id.eq.${cleanDiscordId}`;
  }
  return `steamid.eq.${key},steamid.eq.${prefixedDiscordId},discord_id.eq.${key},discord_id.eq.${cleanDiscordId}`;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Extract ID if provided in query or URL parameter
  const rawId = Array.isArray(req.query.id) ? req.query.id[0] : req.query.id;
  const strId = typeof rawId === 'string' ? rawId.trim() : '';
  const id = strId && strId !== 'undefined' && strId !== 'null'
    ? (!isNaN(Number(strId)) ? Number(strId) : strId)
    : null;

  // 1. Handle POST: Create a brand-new submission
  if (req.method === 'POST') {
    try {
      const body = req.body || {};
      const userId = req.headers['x-user-id'] || req.headers['x-steam-id'] || body.userId || body.user_id;

      if (!userId) {
        return res.status(401).json({ error: 'Unauthorized: Missing user ID' });
      }

      // Check for active competition event and enforce submission lockout
      const { data: activeEvent } = await supabase
        .from('events')
        .select('*')
        .eq('is_active', true)
        .maybeSingle();

      if (!activeEvent) {
        return res.status(403).json({
          error: 'No active competition event. Submissions are closed until the next event starts.'
        });
      }

      // Automatic submission lockout once countdown reaches zero
      const now = Date.now();
      const endTime = activeEvent.end_date ? new Date(activeEvent.end_date).getTime() : 0;
      const isCountdownEnded = endTime > 0 && now >= endTime;
      const isLockedByDesc = activeEvent.description && (
        activeEvent.description.includes('<!--STATUS:SUBMISSIONS_CLOSED-->') ||
        activeEvent.description.includes('<!--STATUS:COMPLETED-->') ||
        activeEvent.description.includes('<!--SUBMISSIONS:CLOSED-->')
      );

      if (isCountdownEnded || isLockedByDesc || (activeEvent as any).is_submission_open === false) {
        return res.status(403).json({
          error: 'Event countdown has ended. Submissions are automatically locked.'
        });
      }

      const targetEventId = body.eventId || body.event_id || activeEvent.id;

      const { data, error } = await supabase
        .from('submissions')
        .insert([
          {
            user_id: userId,
            event_id: targetEventId,
            game_id: body.gameId || body.game_id,
            game_name: body.gameTitle || body.game_name,
            game_image: body.gameImage || body.game_image,
            achievements_during: body.achievements || body.achievements_during,
            hours_during: body.hours || body.hours_during,
            achievements_before: body.achievementsBefore || body.achievements_before,
            hours_before: body.hoursBefore || body.hours_before,
            multiplier: body.multiplier,
            completion_status: body.completionStatus || body.completion_status,
            beaten_previous: body.beatenPrevious || body.beaten_previous,
            platform: body.platform,
            points: body.calculatedScore || body.points,
            calculated_score: body.calculatedScore || body.points || 0,
            notes: body.notes,
            steam_appid: body.steam_appid,
            status: 'pending'
          }
        ])
        .select();

      if (error) throw error;

      return res.status(201).json(data[0]);
    } catch (error: any) {
      console.error('Error creating submission:', error);
      return res.status(500).json({ error: error.message || 'Failed to create submission' });
    }
  }

  // 2. Handle GET: Fetch single submission by ID, list submissions, previous game stats, or sync Steam stats
  if (req.method === 'GET') {
    try {
      const action = req.query.action;

      // 2a. Historical lookup for repeat game submissions across past events
      if (action === 'previous-game-stats') {
        const rawUserId = (req.headers['x-user-id'] || req.headers['x-steam-id'] || req.query.userId || req.query.user_id) as string | undefined;
        if (!rawUserId || !String(rawUserId).trim()) {
          return res.status(401).json({ error: 'Unauthorized: Missing user ID' });
        }

        const primaryId = String(rawUserId).trim();
        const candidateIds = new Set<string>([primaryId]);
        const cleanPrimary = primaryId.startsWith('discord_') ? primaryId.replace('discord_', '') : primaryId;
        candidateIds.add(cleanPrimary);
        candidateIds.add(`discord_${cleanPrimary}`);

        const { data: profileRows } = await supabase
          .from('profiles')
          .select('id, steamid, discord_id')
          .or(buildProfileOrFilter(primaryId));

        (profileRows || []).forEach((p: any) => {
          if (p.id) candidateIds.add(String(p.id));
          if (p.steamid) candidateIds.add(String(p.steamid));
          if (p.discord_id) {
            const cleanD = String(p.discord_id).replace('discord_', '');
            candidateIds.add(cleanD);
            candidateIds.add(`discord_${cleanD}`);
          }
        });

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
          return res.status(200).json({ found: false });
        }

        const endingHours = matchingPastSub.hours_after !== undefined && matchingPastSub.hours_after !== null && Number(matchingPastSub.hours_after) > 0
          ? parseFloat(Number(matchingPastSub.hours_after).toFixed(1))
          : parseFloat(Number(matchingPastSub.hours_during ?? matchingPastSub.hours_before ?? 0).toFixed(1));
        const endingAchievements = matchingPastSub.achievements_after !== undefined && matchingPastSub.achievements_after !== null && Number(matchingPastSub.achievements_after) > 0
          ? Math.round(Number(matchingPastSub.achievements_after))
          : Math.round(Number(matchingPastSub.achievements_before || 0) + Number(matchingPastSub.achievements_during || 0));

        const matchedEvent = matchingPastSub.event_id ? eventMap.get(String(matchingPastSub.event_id)) : null;

        return res.status(200).json({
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
      }

      const isSteamStatsRequest = action === 'steam-stats' || action === 'user-game-stats' || (!!req.query.appId && id === null) || !!req.query.steamAppId;

      if (isSteamStatsRequest) {
        const rawUserId = req.headers['x-user-id'] as string | undefined;
        const rawSteamId = req.headers['x-steam-id'] as string | undefined;
        const appIdQuery = req.query.appId || req.query.steamAppId;
        const gameTitleQuery = req.query.gameTitle || req.query.title;

        let steamId = typeof rawSteamId === 'string' && /^\d{15,20}$/.test(rawSteamId.trim()) ? rawSteamId.trim() : null;
        let userId = typeof rawUserId === 'string' && rawUserId.trim() ? rawUserId.trim() : null;

        if (!steamId && userId && supabase) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('steamid')
            .or(buildProfileOrFilter(userId))
            .maybeSingle();
          if (profile?.steamid) {
            steamId = profile.steamid;
          }
        }

        if (!steamId && userId && /^\d{15,20}$/.test(userId.trim())) {
          steamId = userId.trim();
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

        return res.status(200).json({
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
      }

      if (id !== null) {
        const { data, error } = await supabase
          .from('submissions')
          .select('*')
          .eq('id', id)
          .single();

        if (error || !data) {
          return res.status(404).json({ error: 'Submission not found' });
        }
        return res.status(200).json(data);
      }

      const userId = (req.query.userId || req.query.user_id || req.headers['x-user-id'] || req.headers['x-steam-id']) as string | undefined;
      const eventIdParam = (req.query.eventId || req.query.event_id) as string | undefined;
      const includeAdjustments = req.query.includeAdjustments === 'true' || req.query.includeBonus === 'true';

      let query = supabase.from('submissions').select('*').order('created_at', { ascending: false });
      if (userId) {
        const trimmedUid = String(userId).trim();
        const candidateIds = new Set<string>([trimmedUid]);
        const cleanUid = trimmedUid.startsWith('discord_') ? trimmedUid.replace('discord_', '') : trimmedUid;
        candidateIds.add(cleanUid);
        candidateIds.add(`discord_${cleanUid}`);

        const { data: profileRows } = await supabase
          .from('profiles')
          .select('id, steamid, discord_id')
          .or(buildProfileOrFilter(trimmedUid));

        (profileRows || []).forEach((p: any) => {
          if (p.id) candidateIds.add(String(p.id));
          if (p.steamid) candidateIds.add(String(p.steamid));
          if (p.discord_id) {
            const cleanD = String(p.discord_id).replace('discord_', '');
            candidateIds.add(cleanD);
            candidateIds.add(`discord_${cleanD}`);
          }
        });

        query = query.in('user_id', Array.from(candidateIds));
      }
      if (eventIdParam && eventIdParam !== 'all') {
        query = query.eq('event_id', eventIdParam);
      }

      const { data, error } = await query;
      if (error) throw error;

      if (includeAdjustments) {
        return res.status(200).json(data || []);
      }

      const nonScreenshotSubs = (data || []).filter((s: any) => {
        const platform = String(s.platform || '').toLowerCase();
        const gameName = String(s.game_name || '').toLowerCase();
        const notes = String(s.notes || '').toLowerCase();
        return !(platform.includes('screenshot') || gameName.includes('screenshot') || notes.includes('screenshotid'));
      });

      return res.status(200).json(nonScreenshotSubs);
    } catch (error: any) {
      return res.status(500).json({ error: error.message || 'Failed to fetch submissions' });
    }
  }

  // 3. Handle PUT: Update an existing submission by ID
  if (req.method === 'PUT') {
    if (id === null) {
      return res.status(400).json({ error: 'Valid submission ID is required for update' });
    }

    try {
      const body = req.body || {};

      // Check existing submission and event status
      const { data: existingSub } = await supabase
        .from('submissions')
        .select('id, event_id, user_id')
        .eq('id', id)
        .maybeSingle();

      if (!existingSub) {
        return res.status(404).json({ error: 'Submission not found' });
      }

      if (existingSub.event_id) {
        const { data: subEvent } = await supabase
          .from('events')
          .select('id, is_active, end_date, description')
          .eq('id', existingSub.event_id)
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
            return res.status(403).json({
              error: 'Event countdown has ended. Submissions are locked and cannot be edited.'
            });
          }
        }
      }

      const { data, error } = await supabase
        .from('submissions')
        .update({
          game_id: body.gameId || body.game_id,
          game_name: body.gameTitle || body.game_name,
          game_image: body.gameImage || body.game_image,
          achievements_during: body.achievements || body.achievements_during,
          hours_during: body.hours || body.hours_during,
          achievements_before: body.achievementsBefore || body.achievements_before,
          hours_before: body.hoursBefore || body.hours_before,
          multiplier: body.multiplier,
          completion_status: body.completionStatus || body.completion_status,
          beaten_previous: body.beatenPrevious || body.beaten_previous,
          platform: body.platform,
          points: body.calculatedScore || body.points,
          calculated_score: body.calculatedScore || body.points || 0,
          notes: body.notes,
          steam_appid: body.steam_appid,
          status: 'pending',
          rejection_reason: null,
          verifier_id: null
        })
        .eq('id', id)
        .select();

      if (error) throw error;

      if (!data || data.length === 0) {
        return res.status(404).json({ error: 'Submission not found' });
      }

      return res.status(200).json(data[0]);
    } catch (error: any) {
      console.error('Supabase PUT Error:', error);
      return res.status(500).json({ error: error.message || 'Failed to update submission' });
    }
  }

  // 4. Handle DELETE: Delete submission by ID
  if (req.method === 'DELETE') {
    if (id === null) {
      return res.status(400).json({ error: 'Valid submission ID is required for deletion' });
    }

    try {
      // Find user_id first so we can reconcile their profile points
      const { data: existingSub } = await supabase
        .from('submissions')
        .select('user_id')
        .eq('id', id)
        .maybeSingle();

      const { error } = await supabase
        .from('submissions')
        .delete()
        .eq('id', id);

      if (error) throw error;

      if (existingSub?.user_id) {
        try {
          const rawUid = String(existingSub.user_id).trim();
          const cleanUid = rawUid.startsWith('discord_') ? rawUid.replace('discord_', '') : rawUid;
          
          const { data: activeEvent } = await supabase
            .from('events')
            .select('id, description')
            .eq('is_active', true)
            .maybeSingle();

          const { data: userSubs } = await supabase
            .from('submissions')
            .select('points, calculated_score, game_name, status, event_id, platform')
            .or(`user_id.eq.${rawUid},user_id.eq.${cleanUid},user_id.eq.discord_${cleanUid}`);

          const { data: allScreenshots } = await supabase
            .from('screenshot_submissions')
            .select('id, user_id')
            .or(`user_id.eq.${rawUid},user_id.eq.${cleanUid},user_id.eq.discord_${cleanUid}`);

          const validScreenshotsCount = (allScreenshots || []).length;
          let screenshotPointsSeen = 0;
          let totalPts = 0;

          (userSubs || []).forEach((sub: any) => {
            const isVerified = sub.status === 'verified' || sub.status === 'approved' || !sub.status;
            if (!isVerified) return;
            if (activeEvent && sub.event_id && sub.event_id !== activeEvent.id) return;
            if (sub.game_name === 'Event Update' || String(sub.user_id).startsWith('team_pts_')) return;

            const isScreenshotPoint = sub.platform === 'Screenshot Event' || 
              (sub.game_name && sub.game_name.includes('Screenshot Contest Submission')) ||
              (sub.game_name && sub.game_name.includes('Screenshot Submission'));

            if (isScreenshotPoint) {
              if (screenshotPointsSeen >= validScreenshotsCount) return;
              screenshotPointsSeen++;
            }

            const pts = Math.round(Number(sub.points !== undefined && sub.points !== null ? sub.points : sub.calculated_score) || 0);
            totalPts += pts;
          });

          // Fetch adjustments
          const { data: adjustments } = await supabase
            .from('team_adjustments')
            .select('points')
            .or(`user_id.eq.${rawUid},user_id.eq.${cleanUid},user_id.eq.discord_${cleanUid}`);

          (adjustments || []).forEach((adj: any) => {
            totalPts += Math.round(Number(adj.points) || 0);
          });

          await supabase
            .from('profiles')
            .update({ points: totalPts })
            .or(`steamid.eq.${rawUid},steamid.eq.${cleanUid},discord_id.eq.${rawUid},discord_id.eq.${cleanUid},id.eq.${cleanUid},id.eq.${rawUid}`);

          if (activeEvent?.id && activeEvent?.description) {
            try {
              let savedScores: any = null;
              const match = activeEvent.description.match(/<!--EVENT_SCORES:(.*?)-->/s);
              if (match && match[1]) {
                savedScores = JSON.parse(match[1]);
              }
              if (savedScores && savedScores.userScores) {
                savedScores.userScores[rawUid] = totalPts;
                savedScores.userScores[cleanUid] = totalPts;
                const newSnapStr = `<!--EVENT_SCORES:${JSON.stringify(savedScores)}-->`;
                const updatedDesc = activeEvent.description.replace(/<!--EVENT_SCORES:.*?-->/s, newSnapStr);
                await supabase.from('events').update({ description: updatedDesc }).eq('id', activeEvent.id);
              }
            } catch (snapErr) {
              console.warn('Post-deletion event scores update warning:', snapErr);
            }
          }
        } catch (syncErr) {
          console.warn('Post-deletion profile points sync warning:', syncErr);
        }
      }

      return res.status(200).json({ success: true, message: 'Submission deleted' });
    } catch (error: any) {
      return res.status(500).json({ error: error.message || 'Failed to delete submission' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
