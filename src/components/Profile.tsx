import React, { useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { supabase, isSupabaseConfigured, buildProfileOrFilter } from '@/lib/supabase';
import { Shield, Trophy, Edit2, Check, ExternalLink, Gamepad2, History, Clock, CheckCircle2, AlertCircle, XCircle, Skull, Search, X, Filter, Bell, MessageSquare, Camera, Sparkles, Award } from 'lucide-react';
import { cn, parseEventNumber } from '@/lib/utils';
import { Team, TEAM_COLORS } from '@/types';

export { parseEventNumber };

const cleanAdjustmentDescription = (raw?: string | null): string => {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/__META_START__.*?__META_END__/g, '')
    .replace(/<!--META:.*?-->/g, '')
    .trim();
};

const isAdminBonusSubmission = (s: any): boolean => {
  if (!s) return false;
  const uid = String(s.user_id || '').trim();
  if (uid === 'system_notification' || uid.startsWith('team_pts_')) return false;
  const gName = String(s.game_name || '').toLowerCase().trim();
  const plat = String(s.platform || '').toLowerCase().trim();
  const notesStr = String(s.notes || '').toLowerCase();

  // Automated screenshot contest submission points belong to the contest photo bucket, not manual admin bonus adjustments
  if (notesStr.includes('screenshotid') || plat === 'screenshot event' || gName.includes('screenshot contest submission') || gName === 'screenshot submission') {
    return false;
  }

  return (
    gName === 'screenshot points' ||
    gName === 'bingo points' ||
    gName === 'admin adjustment' ||
    gName === 'team award' ||
    plat === 'screenshot points' ||
    plat === 'bingo points' ||
    plat === 'admin adjustment' ||
    plat === 'team adjustment' ||
    plat === 'system'
  );
};

const getEventSnapshot = (evt: any) => {
  if (!evt) return null;
  if (evt.snapshot && typeof evt.snapshot === 'object') return evt.snapshot;
  if (!evt.description) return null;
  const match = evt.description.match(/<!--EVENT_SCORES:(.*?)-->/);
  if (match && match[1]) {
    try {
      return JSON.parse(match[1]);
    } catch {
      return null;
    }
  }
  return null;
};

const getUserTeamForEvent = (evt: any, user: any): string => {
  if (!evt || !user) return 'none';
  // 1. Direct eventTeams mapping on user
  if (user.eventTeams && user.eventTeams[evt.id]) {
    return user.eventTeams[evt.id];
  }
  // 2. Parsed snapshot from event description
  const snapshot = getEventSnapshot(evt);
  if (snapshot?.userTeams) {
    const candidateIds = [user.steamId, user.uid, user.steamid, user.id, user.discordId, user.discord_id].filter(Boolean);
    for (const cid of candidateIds) {
      if (snapshot.userTeams[cid]) return snapshot.userTeams[cid];
      if (snapshot.userTeams[`discord_${cid}`]) return snapshot.userTeams[`discord_${cid}`];
      const clean = String(cid).replace('discord_', '');
      if (snapshot.userTeams[clean]) return snapshot.userTeams[clean];
    }
  }
  // 3. For active event, return user's current team
  if (evt.is_active || evt.isActive) {
    return user.team || 'none';
  }
  // For historical/past events, never fall back to live user.team
  return 'none';
};

const getWinnerTeamForEvent = (evt: any): string | null => {
  if (!evt) return null;
  if (evt.winner_team) return evt.winner_team;
  if (evt.winnerTeam) return evt.winnerTeam;
  if (evt.description) {
    const match = evt.description.match(/<!--WINNER:(.*?)-->/);
    if (match && match[1]) return match[1];
  }
  const snapshot = getEventSnapshot(evt);
  if (snapshot?.winnerTeam) return snapshot.winnerTeam;
  return null;
};

export const isScreenshotSubmission = (s: any) => {
  if (!s) return false;
  const platform = String(s.platform || '').toLowerCase();
  const gameName = String(s.game_name || '').toLowerCase();
  const notes = String(s.notes || '').toLowerCase();
  return (
    platform.includes('screenshot') ||
    gameName.includes('screenshot') ||
    notes.includes('screenshotid') ||
    Boolean(s.is_screenshot) ||
    Boolean(s.isScreenshot)
  );
};

export default function Profile({ steamId }: { steamId?: string }) {
  const { user: currentUser, theme, syncWithDiscord, loginWithSteam, loginWithDiscord, updateProfile } = useAuth();

  const isOwnProfile = !steamId || steamId === currentUser?.uid || steamId === currentUser?.steamId;

  const [targetUser, setTargetUser] = useState<any>(isOwnProfile ? currentUser : null);
  const [loading, setLoading] = useState<boolean>(!isOwnProfile ? true : !currentUser);
  const [isEditing, setIsEditing] = useState(false);
  const [status, setStatus] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [submissions, setSubmissions] = useState<any[]>([]);
  const [userAdjustments, setUserAdjustments] = useState<any[]>([]);
  const [loadingSubmissions, setLoadingSubmissions] = useState(true);
  const [events, setEvents] = useState<any[]>([]);
  const [showSurvivorTooltip, setShowSurvivorTooltip] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState<string>('all');
  const [hoveredBadgeEventId, setHoveredBadgeEventId] = useState<string | null>(null);

  const [submissionSearchQuery, setSubmissionSearchQuery] = useState('');
  const [submissionStatusFilter, setSubmissionStatusFilter] = useState<'all' | 'verified' | 'pending' | 'rejected'>('all');

  const [activeAvatar, setActiveAvatar] = useState('steam');
  const [updatingAvatar, setUpdatingAvatar] = useState(false);

  const [screenshotContestSubs, setScreenshotContestSubs] = useState<any[]>([]);
  const [screenshotContestEvent, setScreenshotContestEvent] = useState<any>(null);

  const hasDiscord = !!targetUser?.discordId;
  const hasRealSteam = targetUser?.steamId && !String(targetUser.steamId).startsWith('discord_');
  const hasBoth = hasDiscord && hasRealSteam;

  const handleAvatarPreferenceChange = async (preference: 'steam' | 'discord') => {
    setUpdatingAvatar(true);
    try {
      const res = await fetch('/api/profile/avatar-preference', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preference })
      });
      if (res.ok) {
        setActiveAvatar(preference);
        // Optimistically update targetUser's avatar option in views
        setTargetUser((prev: any) => ({
          ...prev,
          active_avatar: preference,
          steamAvatar: preference === 'steam' ? (prev.steam_avatar || prev.steamAvatar) : (prev.discord_avatar || prev.discordAvatar)
        }));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setUpdatingAvatar(false);
    }
  };

  const sortedEvents = React.useMemo(() => {
    return (events || []).slice().sort((a, b) => {
      const numA = parseEventNumber(a);
      const numB = parseEventNumber(b);
      if (numA !== numB) return numB - numA;
      const timeA = new Date(a.start_date || a.created_at || 0).getTime();
      const timeB = new Date(b.start_date || b.created_at || 0).getTime();
      return timeB - timeA;
    });
  }, [events]);

  const currentEvent = React.useMemo(() => {
    return (events || []).find((e: any) => Boolean(e.is_active) || Boolean(e.isActive) || String(e.is_active) === 'true') || sortedEvents[0] || null;
  }, [events, sortedEvents]);

  const activeEvent = currentEvent;
  const hideScores = !!activeEvent?.hide_scores;
  const hideUserScores = hideScores && !isOwnProfile;

  const displayedEvent = React.useMemo(() => {
    if (selectedEventId !== 'all') {
      const found = (events || []).find((e: any) => e.id === selectedEventId);
      if (found) return found;
    }
    return currentEvent;
  }, [selectedEventId, events, currentEvent]);

  const userGameSubmissions = React.useMemo(() => {
    const candidateOwnerIds = isOwnProfile
      ? [currentUser?.steamId, currentUser?.uid, currentUser?.discordId, currentUser?.discordId ? `discord_${currentUser.discordId}` : null, currentUser?.id].filter(Boolean).map(String)
      : [steamId, targetUser?.steamId, targetUser?.discordId, targetUser?.discordId ? `discord_${targetUser.discordId}` : null, targetUser?.id, targetUser?.uid].filter(Boolean).map(String);

    const baseSubs = (submissions || []).filter((s: any) => {
      const sUid = String(s.user_id || s.steamid || '').trim();
      const isOwner = candidateOwnerIds.length === 0 || candidateOwnerIds.some(cid => {
        const cStr = String(cid).trim();
        const cClean = cStr.startsWith('discord_') ? cStr.replace('discord_', '') : cStr;
        const sClean = sUid.startsWith('discord_') ? sUid.replace('discord_', '') : sUid;
        return sUid === cStr || sClean === cClean;
      });
      return (
        isOwner &&
        !isAdminBonusSubmission(s) &&
        s.game_name !== 'Event Update' &&
        s.game_name !== 'Bingo Points' &&
        s.game_name !== 'Team Award' &&
        s.platform !== 'System' &&
        s.user_id !== 'system_notification' &&
        !String(s.user_id || '').startsWith('team_pts_')
      );
    });

    const regularGameSubs = baseSubs.filter((s: any) => !isScreenshotSubmission(s));
    const screenshotPointSubsFromDb = baseSubs.filter((s: any) => isScreenshotSubmission(s));

    const allRelevantEvents = [...events];
    if (activeEvent && !allRelevantEvents.some((e: any) => e.id === activeEvent.id)) {
      allRelevantEvents.push(activeEvent);
    }
    if (screenshotContestEvent && !allRelevantEvents.some((e: any) => e.id === screenshotContestEvent.id)) {
      allRelevantEvents.push(screenshotContestEvent);
    }

    const defaultEvtId = screenshotContestEvent?.id || activeEvent?.id || (sortedEvents[0]?.id) || 'screenshot_default';
    const eventScreenshotMap = new Map<string, { points: number; createdAt: string }>();

    const ptsPerContestScreenshot = Number(screenshotContestEvent?.submission_points || 40);
    screenshotContestSubs.forEach((ss: any) => {
      const evtId = ss.event_id || defaultEvtId;
      const pts = Number(ss.points || ptsPerContestScreenshot);
      const curr = eventScreenshotMap.get(evtId) || { points: 0, createdAt: ss.created_at || new Date().toISOString() };
      curr.points += pts;
      eventScreenshotMap.set(evtId, curr);
    });

    screenshotPointSubsFromDb.forEach((s: any) => {
      const isApproved = s.status === 'verified' || s.status === 'approved' || (!s.status && Number(s.points) > 0);
      if (!isApproved) return;

      const matchesContestSub = screenshotContestSubs.some(ss => s.notes && s.notes.includes(String(ss.id)));
      if (matchesContestSub) return;

      const evtId = s.event_id || defaultEvtId;
      const pts = Number(s.points !== undefined && s.points !== null ? s.points : s.calculated_score) || 0;
      const curr = eventScreenshotMap.get(evtId) || { points: 0, createdAt: s.created_at || new Date().toISOString() };
      curr.points += pts;
      eventScreenshotMap.set(evtId, curr);
    });

    const consolidatedScreenshotSubs: any[] = [];
    eventScreenshotMap.forEach((val, evtId) => {
      if (val.points > 0) {
        consolidatedScreenshotSubs.push({
          id: `screenshot_pts_${evtId}`,
          user_id: candidateOwnerIds[0] || 'user',
          game_name: 'Screenshot Points',
          platform: 'Screenshot Event',
          event_id: evtId,
          status: 'verified',
          is_screenshot: true,
          points: val.points,
          calculated_score: val.points,
          created_at: val.createdAt
        });
      }
    });

    return [...regularGameSubs, ...consolidatedScreenshotSubs];
  }, [submissions, isOwnProfile, currentUser, steamId, targetUser, screenshotContestSubs, screenshotContestEvent, activeEvent, events, sortedEvents]);

  const userBonusAdjustments = React.useMemo(() => {
    const candidateOwnerIds = isOwnProfile
      ? [currentUser?.steamId, currentUser?.uid, currentUser?.discordId, currentUser?.discordId ? `discord_${currentUser.discordId}` : null, currentUser?.id].filter(Boolean).map(String)
      : [steamId, targetUser?.steamId, targetUser?.steamid, targetUser?.discordId, targetUser?.discord_id, targetUser?.discordId ? `discord_${targetUser.discordId}` : null, targetUser?.discord_id ? `discord_${targetUser.discord_id}` : null, targetUser?.id, targetUser?.uid].filter(Boolean).map(String);

    const matchesOwnerId = (rawUid: any) => {
      const sUid = String(rawUid || '').trim();
      if (!sUid || sUid === 'system_notification' || sUid.startsWith('team_pts_')) return false;
      if (candidateOwnerIds.length === 0) return true;
      const sClean = sUid.startsWith('discord_') ? sUid.replace('discord_', '') : sUid;
      return candidateOwnerIds.some(cid => {
        const cStr = String(cid).trim();
        const cClean = cStr.startsWith('discord_') ? cStr.replace('discord_', '') : cStr;
        return sUid === cStr || sClean === cClean;
      });
    };

    const bonusItems: Array<{
      id: string;
      badgeLabel: string;
      badgeCategory: 'screenshot' | 'bingo' | 'team' | 'admin';
      description: string;
      points: number;
      event_id: string | null;
      event_number?: number;
      created_at: string;
    }> = [];

    (submissions || []).forEach((s: any) => {
      if (!matchesOwnerId(s.user_id || s.steamid)) return;
      if (!isAdminBonusSubmission(s)) return;
      const isVerified = s.status === 'verified' || s.status === 'approved' || !s.status;
      if (!isVerified) return;

      const pts = Math.round(Number(s.points !== undefined && s.points !== null ? s.points : s.calculated_score) || 0);
      const gLower = String(s.game_name || '').toLowerCase();
      const pLower = String(s.platform || '').toLowerCase();

      let badgeLabel = 'Admin Adjustment';
      let badgeCategory: 'screenshot' | 'bingo' | 'team' | 'admin' = 'admin';
      if (gLower.includes('screenshot') || pLower.includes('screenshot')) {
        badgeLabel = 'Screenshot Submission Bonus';
        badgeCategory = 'screenshot';
      } else if (gLower.includes('bingo') || pLower.includes('bingo')) {
        badgeLabel = 'Bingo Points';
        badgeCategory = 'bingo';
      } else if (gLower.includes('team award') || pLower.includes('team')) {
        badgeLabel = 'Team Award';
        badgeCategory = 'team';
      }

      const desc = cleanAdjustmentDescription(s.notes || s.reason) || 'Admin Bonus Adjustment';

      bonusItems.push({
        id: String(s.id),
        badgeLabel,
        badgeCategory,
        description: desc,
        points: pts,
        event_id: s.event_id ? String(s.event_id) : null,
        event_number: s.event_number ? Number(s.event_number) : undefined,
        created_at: s.created_at || new Date().toISOString()
      });
    });

    (userAdjustments || []).forEach((a: any) => {
      if (!matchesOwnerId(a.user_id || a.userId)) return;
      const pts = Math.round(Number(a.points !== undefined && a.points !== null ? a.points : a.calculated_score) || 0);
      const typeStr = String(a.type || a.adjustment_type || a.game_name || a.platform || '').toLowerCase();
      const desc = cleanAdjustmentDescription(a.reason || a.notes) || 'Admin Bonus Adjustment';
      const evtId = a.event_id ? String(a.event_id) : null;
      const createdAt = a.created_at || new Date().toISOString();

      // Deduplicate if the same bonus adjustment was inserted into both submissions and team_adjustments
      const isDup = bonusItems.some((existing) => {
        if (existing.id === String(a.id)) return true;
        const samePts = existing.points === pts;
        const sameEvt = String(existing.event_id || '') === String(evtId || '');
        const sameDesc = existing.description.toLowerCase() === desc.toLowerCase();
        const timeDiff = Math.abs(new Date(existing.created_at).getTime() - new Date(createdAt).getTime());
        return samePts && sameEvt && sameDesc && timeDiff < 15000;
      });
      if (isDup) return;

      let badgeLabel = 'Admin Adjustment';
      let badgeCategory: 'screenshot' | 'bingo' | 'team' | 'admin' = 'admin';
      if (typeStr.includes('screenshot')) {
        badgeLabel = 'Screenshot Submission Bonus';
        badgeCategory = 'screenshot';
      } else if (typeStr.includes('bingo')) {
        badgeLabel = 'Bingo Points';
        badgeCategory = 'bingo';
      } else if (typeStr.includes('team')) {
        badgeLabel = 'Team Award';
        badgeCategory = 'team';
      }

      bonusItems.push({
        id: String(a.id || `adj_${bonusItems.length}`),
        badgeLabel,
        badgeCategory,
        description: desc,
        points: pts,
        event_id: evtId,
        event_number: a.event_number ? Number(a.event_number) : undefined,
        created_at: createdAt
      });
    });

    bonusItems.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
    return bonusItems;
  }, [submissions, userAdjustments, isOwnProfile, currentUser, steamId, targetUser]);

  const filteredBonusAdjustments = React.useMemo(() => {
    if (selectedEventId === 'all') return userBonusAdjustments;
    const targetEvt = (events || []).find((e: any) => e.id === selectedEventId);
    const targetEvtNum = targetEvt ? parseEventNumber(targetEvt) : null;
    return userBonusAdjustments.filter((adj) => {
      if (adj.event_id) {
        if (String(adj.event_id) === String(selectedEventId)) return true;
        const adjEvt = events.find((e: any) => String(e.id) === String(adj.event_id));
        if (adjEvt && targetEvtNum && parseEventNumber(adjEvt) === targetEvtNum) return true;
        return false;
      }
      if (adj.event_number && targetEvtNum) {
        return Number(adj.event_number) === targetEvtNum;
      }
      return Boolean(targetEvt?.is_active || targetEvt?.isActive);
    });
  }, [userBonusAdjustments, selectedEventId, events]);

  const filteredSubmissions = React.useMemo(() => {
    return userGameSubmissions.filter((s: any) => {
      const matchesEvent = selectedEventId === 'all' || s.event_id === selectedEventId;
      const matchesStatus = submissionStatusFilter === 'all' || s.status === submissionStatusFilter;
      const query = submissionSearchQuery.toLowerCase().trim();
      const matchesSearch = !query || 
        (s.game_name || '').toLowerCase().includes(query) || 
        (s.platform || '').toLowerCase().includes(query) ||
        (s.completion_status || '').toLowerCase().includes(query) ||
        (isScreenshotSubmission(s) && 'screenshot points'.includes(query));

      return matchesEvent && matchesStatus && matchesSearch;
    });
  }, [userGameSubmissions, selectedEventId, submissionStatusFilter, submissionSearchQuery]);

  React.useEffect(() => {
    const loadEvents = async () => {
      try {
        const res = await fetch('/api/events');
        const contentType = res.headers.get('content-type');
        if (res.ok && contentType && contentType.includes('application/json')) {
          const data = await res.json();
          if (Array.isArray(data) && data.length > 0) {
            setEvents(data);
            return;
          }
        }
      } catch (err) {
        console.warn('Failed to fetch /api/events in profile:', err);
      }

      if (isSupabaseConfigured && supabase) {
        try {
          const { data, error } = await supabase
            .from('events')
            .select('*')
            .order('start_date', { ascending: true });

          if (!error && Array.isArray(data)) {
            const formatted = data.map((evt: any, idx: number) => ({
              ...evt,
              event_number: parseEventNumber(evt, idx)
            }));
            setEvents(formatted);
            return;
          }
        } catch (e) {
          console.warn('Supabase fetch events error in profile:', e);
        }
      }
    };

    loadEvents();
  }, []);

  React.useEffect(() => {
    const fetchSubmissions = async () => {
      const primaryId = isOwnProfile
        ? (steamId || currentUser?.uid || currentUser?.steamId)
        : (steamId || targetUser?.steamId || targetUser?.id || targetUser?.uid);
      if (!primaryId) return;

      const candidateIds = isOwnProfile
        ? Array.from(new Set([
            primaryId,
            steamId,
            currentUser?.steamId,
            currentUser?.uid,
            currentUser?.discordId,
            currentUser?.discordId ? `discord_${currentUser.discordId}` : null,
            currentUser?.id
          ].filter(Boolean))) as string[]
        : Array.from(new Set([
            primaryId,
            steamId,
            targetUser?.id,
            targetUser?.uid,
            targetUser?.steamId,
            targetUser?.steamid,
            targetUser?.discordId,
            targetUser?.discord_id,
            targetUser?.discordId ? `discord_${targetUser.discordId}` : null,
            targetUser?.discord_id ? `discord_${targetUser.discord_id}` : null
          ].filter(Boolean))) as string[];

      setLoadingSubmissions(true);

      if (isSupabaseConfigured && supabase) {
        try {
          const filterParts = candidateIds.map(id => `user_id.eq.${id}`);
          if (filterParts.length > 0) {
            const { data, error } = await supabase
              .from('submissions')
              .select('*')
              .or(filterParts.join(','));

            if (!error && Array.isArray(data)) {
              setSubmissions(data);
            }
          }
        } catch (e) {
          console.warn('Supabase fetch user submissions error in profile:', e);
        }

        try {
          const adjFilterParts = candidateIds.map(id => `user_id.eq.${id}`);
          if (adjFilterParts.length > 0) {
            const { data: adjData } = await supabase
              .from('team_adjustments')
              .select('*')
              .or(adjFilterParts.join(','));

            if (Array.isArray(adjData)) {
              setUserAdjustments(adjData);
            }
          }
        } catch (e) {
          console.warn('Supabase fetch team_adjustments error in profile:', e);
        }

        setLoadingSubmissions(false);
        return;
      }

      try {
        const headers: Record<string, string> = {};
        if (currentUser?.steamId) headers['x-steam-id'] = currentUser.steamId;
        if (currentUser?.discordId) headers['x-discord-id'] = currentUser.discordId;
        if (currentUser?.uid) headers['x-user-id'] = currentUser.uid;

        const [subRes, adjRes] = await Promise.all([
          fetch(`/api/submissions?userId=${encodeURIComponent(primaryId)}&includeAdjustments=true`, { headers }),
          fetch('/api/team-adjustments?all=true', { headers }).catch(() => null)
        ]);

        const contentType = subRes.headers.get('content-type');
        if (subRes.ok && contentType && contentType.includes('application/json')) {
          const data = await subRes.json();
          setSubmissions(Array.isArray(data) ? data : []);
        }

        if (adjRes && adjRes.ok && adjRes.headers.get('content-type')?.includes('application/json')) {
          const adjData = await adjRes.json();
          if (Array.isArray(adjData)) {
            setUserAdjustments(adjData);
          }
        }
      } catch (err) {
        console.warn('Failed to fetch submissions:', err);
      } finally {
        setLoadingSubmissions(false);
      }
    };

    fetchSubmissions();
  }, [steamId, isOwnProfile, currentUser?.uid, currentUser?.steamId, currentUser?.discordId, targetUser?.steamId, targetUser?.discordId, targetUser?.id, targetUser?.discord_id, targetUser?.points]);

  // Screenshot Submissions Fetcher for Profile Points
  React.useEffect(() => {
    const fetchScreenshotData = async () => {
      const primaryId = steamId || currentUser?.uid;
      if (!primaryId) return;

      try {
        const sRes = await fetch('/api/screenshots');
        if (sRes.ok) {
          const sData = await sRes.json();
          setScreenshotContestEvent(sData.event || null);
          const allScreenshots = sData.submissions || [];
          const candidateOwnerIds = isOwnProfile
            ? [currentUser?.steamId, currentUser?.uid, currentUser?.discordId, currentUser?.discordId ? `discord_${currentUser.discordId}` : null, currentUser?.id].filter(Boolean).map(String)
            : [steamId, targetUser?.steamId, targetUser?.discordId, targetUser?.discordId ? `discord_${targetUser.discordId}` : null, targetUser?.id, targetUser?.uid].filter(Boolean).map(String);

          const userApprovedScreenshots = allScreenshots.filter((s: any) => {
            const sUid = String(s.user_id || '').trim();
            const sClean = sUid.startsWith('discord_') ? sUid.replace('discord_', '') : sUid;
            const isOwner = candidateOwnerIds.some(cid => {
              const cStr = String(cid).trim();
              const cClean = cStr.startsWith('discord_') ? cStr.replace('discord_', '') : cStr;
              return sUid === cStr || sClean === cClean;
            });
            return isOwner && (s.status === 'approved' || String(s.caption || '').includes('"status":"approved"'));
          });
          setScreenshotContestSubs(userApprovedScreenshots);
        }
      } catch (err) {
        console.warn('Failed to fetch screenshot contest data in profile:', err);
      }
    };

    fetchScreenshotData();

    if (isSupabaseConfigured && supabase) {
      const channel = supabase
        .channel('realtime-screenshot-profile-sync')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'screenshot_submissions' }, () => {
          fetchScreenshotData();
        })
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    }
  }, [steamId, currentUser?.uid, currentUser?.steamId, currentUser?.discordId, targetUser?.steamId, targetUser?.discordId, targetUser?.id, isOwnProfile]);

  React.useEffect(() => {
    if (isOwnProfile) {
      if (currentUser) {
        setTargetUser(currentUser);
        setLoading(false);
      }
    } else {
      setLoading(true);
      const fetchUserProfile = async () => {
        if (isSupabaseConfigured && supabase && steamId) {
          try {
            const { data: profileList, error } = await supabase
              .from('profiles')
              .select('*')
              .or(buildProfileOrFilter(steamId))
              .limit(1);

            const profile = profileList?.[0];
            if (profile && !error) {
              const isAdmin = profile.role === 'admin' || profile.role === 'admins' || profile.role === 'owner' || profile.is_admin === true || profile.isAdmin === true;
              
              // Also query user_event_teams to resolve active event team and eventTeams map
              let userEventTeamsMap: Record<string, string> = {};
              try {
                const candIds = [
                  profile.steamid,
                  profile.discord_id,
                  profile.discord_id ? String(profile.discord_id).replace('discord_', '') : null,
                  profile.discord_id ? `discord_${String(profile.discord_id).replace('discord_', '')}` : null,
                  profile.id,
                  steamId
                ].filter(Boolean).map(String);

                const filterOr = candIds.map(id => `steamid.eq.${id}`).join(',');
                const { data: uetData } = await supabase
                  .from('user_event_teams')
                  .select('event_id, team')
                  .or(filterOr);

                (uetData || []).forEach((row: any) => {
                  if (row.event_id && row.team) {
                    userEventTeamsMap[row.event_id] = row.team;
                  }
                });
              } catch (uetErr) {
                console.warn('Failed to load user_event_teams in profile:', uetErr);
              }

              const activeEvtTeam = activeEvent?.id ? userEventTeamsMap[activeEvent.id] : null;
              const resolvedTeam = (profile.team && profile.team !== 'none')
                ? profile.team
                : (activeEvtTeam || 'none');

              const formattedUser = {
                uid: String(profile.steamid || profile.id || steamId),
                steamId: String(profile.steamid || profile.id || steamId),
                steamName: profile.steam_name || profile.display_name || profile.discord_name || 'Gamer',
                steamAvatar: (profile.active_avatar === 'discord' && profile.discord_avatar)
                  ? profile.discord_avatar
                  : (profile.steam_avatar || profile.discord_avatar || 'https://avatars.akamai.steamstatic.com/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg'),
                team: resolvedTeam,
                isAdmin: Boolean(isAdmin),
                role: profile.role || (isAdmin ? 'admin' : 'member'),
                status: profile.status || 'Ready for Event',
                points: Number(profile.points) || 0,
                discordId: profile.discord_id,
                discordName: profile.discord_name,
                discordAvatar: profile.discord_avatar,
                createdAt: profile.created_at,
                eventTeams: userEventTeamsMap,
                needs_registration: profile.needs_registration || false
              };
              setTargetUser(formattedUser);
              setLoading(false);
              return;
            }
          } catch (e) {
            console.warn('Supabase fetch target profile error:', e);
          }
        }

        fetch(`/api/users/${steamId}`)
          .then(async res => {
            if (!res.ok) {
              const errData = await res.json().catch(() => ({}));
              throw new Error(errData.error || 'Failed to fetch user');
            }
            return res.json();
          })
          .then(data => {
            setTargetUser({
              ...data,
              team: data.team || 'none',
              points: Number(data.points) || 0
            });
            setLoading(false);
          })
          .catch(err => {
            console.error('Failed to fetch user:', err);
            setTargetUser({ error: err.message || 'Failed to load user profile' });
            setLoading(false);
          });
      };

      fetchUserProfile();
    }
  }, [steamId, currentUser, isOwnProfile, activeEvent?.id]);

  // Listen for team changes dispatched across the app (e.g. from AdminPanel team sorting)
  React.useEffect(() => {
    const handleTeamUpdate = (e: any) => {
      const detail = e?.detail;
      const targetIds: string[] = detail
        ? (Array.isArray(detail.targetSteamIds)
            ? detail.targetSteamIds.map(String)
            : (detail.targetSteamId ? [String(detail.targetSteamId)] : []))
        : [];

      const candidateOwnerIds = [
        steamId,
        targetUser?.steamId,
        targetUser?.discordId,
        targetUser?.id,
        targetUser?.uid,
        currentUser?.steamId,
        currentUser?.uid,
        currentUser?.discordId
      ].filter(Boolean).map(String);

      const matchesTarget = targetIds.length === 0 || candidateOwnerIds.some(cid => {
        const clean = cid.replace('discord_', '');
        return targetIds.some(tid => {
          const targetClean = tid.replace('discord_', '');
          return cid === tid || clean === targetClean;
        });
      });

      if (matchesTarget && detail?.team) {
        const nextTeam = detail.team === 'none' ? 'none' : detail.team;
        setTargetUser((prev: any) => prev ? {
          ...prev,
          team: nextTeam,
          eventTeams: detail.eventId ? { ...(prev.eventTeams || {}), [detail.eventId]: nextTeam } : prev.eventTeams
        } : prev);
      }
    };

    window.addEventListener('team-updated', handleTeamUpdate as any);
    window.addEventListener('leaderboard-updated', handleTeamUpdate as any);
    return () => {
      window.removeEventListener('team-updated', handleTeamUpdate as any);
      window.removeEventListener('leaderboard-updated', handleTeamUpdate as any);
    };
  }, [steamId, isOwnProfile, targetUser?.steamId, targetUser?.discordId, currentUser?.steamId, currentUser?.uid]);

  React.useEffect(() => {
    if (targetUser && !targetUser.error) {
      setStatus(targetUser.status || '');
      setDisplayName(targetUser.steamName || '');
      setActiveAvatar(targetUser.active_avatar || 'steam');
    }
  }, [targetUser?.uid, targetUser?.status, targetUser?.steamName, targetUser?.active_avatar]);

  const effectiveUserTeam = (targetUser?.team && targetUser.team !== 'none')
    ? targetUser.team
    : (activeEvent?.id && targetUser?.eventTeams?.[activeEvent.id]) || 'none';

  const colors = TEAM_COLORS[(effectiveUserTeam || 'none') as Team] || TEAM_COLORS['none'] || TEAM_COLORS['blue'];
  const logoColor = effectiveUserTeam === 'blue' ? 'bg-blue-accent' : 
                    effectiveUserTeam === 'green' ? 'bg-green-accent' : 
                    effectiveUserTeam === 'purple' ? 'bg-purple-accent' : 
                    effectiveUserTeam === 'red' ? 'bg-red-accent' : 'bg-white/10';

  const teamAccent = (() => {
    switch (effectiveUserTeam) {
      case 'blue':
        return {
          pill: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/25',
          iconBox: 'bg-sky-500/10 text-sky-500 dark:text-sky-400 border-sky-500/20',
          hoverBorder: 'hover:border-sky-500/30',
          pointsBadge: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/30',
          text: 'text-sky-400',
          ring: 'focus:ring-sky-500/50',
          activePill: 'bg-sky-500 text-black font-black shadow-sm',
        };
      case 'green':
        return {
          pill: 'bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/25',
          iconBox: 'bg-green-500/10 text-green-500 dark:text-green-400 border-green-500/20',
          hoverBorder: 'hover:border-green-500/30',
          pointsBadge: 'bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/30',
          text: 'text-green-400',
          ring: 'focus:ring-green-500/50',
          activePill: 'bg-green-500 text-black font-black shadow-sm',
        };
      case 'purple':
        return {
          pill: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/25',
          iconBox: 'bg-purple-500/10 text-purple-500 dark:text-purple-400 border-purple-500/20',
          hoverBorder: 'hover:border-purple-500/30',
          pointsBadge: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/30',
          text: 'text-purple-400',
          ring: 'focus:ring-purple-500/50',
          activePill: 'bg-purple-500 text-white font-black shadow-sm',
        };
      case 'red':
        return {
          pill: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/25',
          iconBox: 'bg-red-500/10 text-red-500 dark:text-red-400 border-red-500/20',
          hoverBorder: 'hover:border-red-500/30',
          pointsBadge: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30',
          text: 'text-red-400',
          ring: 'focus:ring-red-500/50',
          activePill: 'bg-red-500 text-white font-black shadow-sm',
        };
      default:
        return {
          pill: 'bg-slate-500/10 dark:bg-white/10 text-slate-700 dark:text-white/80 border-black/10 dark:border-white/20',
          iconBox: 'bg-slate-500/10 dark:bg-white/10 text-slate-700 dark:text-white/80 border-black/10 dark:border-white/20',
          hoverBorder: 'hover:border-black/20 dark:hover:border-white/30',
          pointsBadge: 'bg-slate-50 dark:bg-zinc-900 border-black/10 dark:border-white/15 dark:text-white text-slate-800',
          text: 'text-slate-700 dark:text-white',
          ring: 'focus:ring-white/40',
          activePill: 'bg-slate-800 dark:bg-white text-white dark:text-zinc-950 font-black shadow-sm',
        };
    }
  })();

  const hasSurvivedMigration = (() => {
    if (!targetUser) return false;
    const timestamp = targetUser.createdAt || targetUser.created_at;
    if (!timestamp) return true; // Legacy user logged in before May 30, 2026.
    const date = new Date(timestamp);
    return date.getTime() < new Date('2026-05-30T00:00:00Z').getTime();
  })();

  const getTeamBadgeClasses = (team: string) => {
    switch (team) {
      case 'blue':
        return 'bg-blue-accent/10 text-blue-accent border-blue-accent/30';
      case 'green':
        return 'bg-green-accent/10 text-green-accent border-green-accent/30';
      case 'purple':
        return 'bg-purple-accent/10 text-purple-accent border-purple-accent/30';
      case 'red':
        return 'bg-red-accent/10 text-red-accent border-red-accent/30';
      default:
        return 'bg-white/10 text-white/80 border-white/20';
    }
  };

  const displayedPoints = React.useMemo(() => {
    if (!targetUser) return 0;

    const candidateOwnerIds = isOwnProfile
      ? Array.from(new Set([
          currentUser?.steamId,
          currentUser?.uid,
          currentUser?.discordId,
          currentUser?.discordId ? `discord_${currentUser.discordId}` : null,
          currentUser?.id
        ].filter(Boolean))) as string[]
      : Array.from(new Set([
          steamId,
          targetUser?.id,
          targetUser?.uid,
          targetUser?.steamId,
          targetUser?.steamid,
          targetUser?.discordId,
          targetUser?.discord_id,
          targetUser?.discordId ? `discord_${targetUser.discordId}` : null,
          targetUser?.discord_id ? `discord_${targetUser.discord_id}` : null
        ].filter(Boolean))) as string[];

    const isAllEvents = selectedEventId === 'all';
    const targetEvt = displayedEvent;

    // Check if targetEvt is a past/ended event with locked snapshot scores
    if (!isAllEvents && targetEvt && !targetEvt.is_active && !targetEvt.isActive) {
      const snapshot = getEventSnapshot(targetEvt);
      if (snapshot?.userScores) {
        for (const cid of candidateOwnerIds) {
          if (snapshot.userScores[cid] !== undefined) {
            return Number(snapshot.userScores[cid]) || 0;
          }
          const clean = String(cid).replace('discord_', '');
          if (snapshot.userScores[clean] !== undefined) {
            return Number(snapshot.userScores[clean]) || 0;
          }
        }
        if (snapshot.forcedByAdmin) {
          return 0;
        }
      }
    }

    const eventSubmissions = (userGameSubmissions || []).filter((s: any) => {
      const isVerified = s.status === 'verified' || s.status === 'approved' || (!s.status && (Number(s.points) > 0 || Number(s.calculated_score) > 0));
      if (!isVerified) return false;

      if (isAllEvents) return true;
      if (!targetEvt) return true;

      const targetEvtNum = parseEventNumber(targetEvt);
      const subEvtNum = s.event_number ? Number(s.event_number) : (s.event_id ? parseEventNumber(events.find((e: any) => e.id === s.event_id)) : null);

      const matchesEvent = s.event_id 
        ? (s.event_id === targetEvt.id || String(s.event_id) === String(targetEvt.id) || (subEvtNum && subEvtNum === targetEvtNum))
        : (s.event_number ? Number(s.event_number) === targetEvtNum : Boolean(targetEvt.is_active));

      return matchesEvent;
    });

    const sumFromSubmissions = eventSubmissions.reduce((acc: number, s: any) => {
      const pts = Number(s.points !== undefined && s.points !== null ? s.points : (s.calculated_score || s.score || 0)) || 0;
      return acc + pts;
    }, 0);

    const eventAdjustments = (userBonusAdjustments || []).filter((a: any) => {
      if (isAllEvents) return true;
      if (!targetEvt) return true;

      const targetEvtNum = parseEventNumber(targetEvt);
      const adjEvt = a.event_id ? events.find((e: any) => String(e.id) === String(a.event_id)) : null;
      const matchesEvent = a.event_id
        ? (a.event_id === targetEvt.id || String(a.event_id) === String(targetEvt.id) || (adjEvt && parseEventNumber(adjEvt) === targetEvtNum))
        : (a.event_number ? Number(a.event_number) === targetEvtNum : Boolean(targetEvt.is_active));
      return matchesEvent;
    });

    const sumFromAdjustments = eventAdjustments.reduce((acc: number, a: any) => {
      return acc + (Number(a.points || 0));
    }, 0);

    const calculatedTotal = sumFromSubmissions + sumFromAdjustments;

    if (isAllEvents) {
      // In all events view, sum active submissions/adjustments plus historical event snapshots
      let snapshotPointsTotal = 0;
      const pastEvents = (events || []).filter((e: any) => !e.is_active && !e.isActive);
      for (const pastEvt of pastEvents) {
        const snap = getEventSnapshot(pastEvt);
        if (snap?.userScores) {
          for (const cid of candidateOwnerIds) {
            if (snap.userScores[cid] !== undefined) {
              snapshotPointsTotal += Number(snap.userScores[cid]) || 0;
              break;
            }
            const clean = String(cid).replace('discord_', '');
            if (snap.userScores[clean] !== undefined) {
              snapshotPointsTotal += Number(snap.userScores[clean]) || 0;
              break;
            }
          }
        }
      }

      if (calculatedTotal > 0 || snapshotPointsTotal > 0) {
        return Math.max(calculatedTotal, calculatedTotal + snapshotPointsTotal);
      }
    }

    if (calculatedTotal === 0 && (!targetEvt || targetEvt.is_active || targetEvt.isActive)) {
      return 0;
    }

    return calculatedTotal;
  }, [displayedEvent, selectedEventId, userGameSubmissions, userBonusAdjustments, isOwnProfile, currentUser, steamId, targetUser, events]);

  const handleSave = async () => {
    if (!isOwnProfile) return;
    setIsSaving(true);
    const success = await updateProfile({ displayName, status });
    setIsSaving(false);
    if (success) {
      setIsEditing(false);
      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), 3000);
    }
  };

  const handleCancel = () => {
    if (targetUser && !targetUser.error) {
      setStatus(targetUser.status || '');
      setDisplayName(targetUser.steamName || '');
    }
    setIsEditing(false);
  };

  if (loading) {
    return (
      <div className="p-20 flex justify-center">
        <div className={cn("w-12 h-12 border-4 border-t-transparent rounded-full animate-spin", theme.border)}></div>
      </div>
    );
  }

  if (!targetUser || targetUser.error) {
    return (
      <div className="p-20 text-center text-white/50 font-bold flex flex-col items-center justify-center gap-4">
        <div className="text-red-500/80 animate-pulse">
          <Shield size={48} />
        </div>
        <span>{targetUser?.error || 'User profile not found'}</span>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-8 max-w-4xl mx-auto flex flex-col gap-12">
      <section className="flex flex-col md:flex-row gap-8 items-center md:items-start text-center md:text-left">
        <div className={cn("w-32 h-32 rounded-full border-4 p-1 relative shadow-2xl shrink-0", colors.border)}>
           <img 
            src={targetUser.steamAvatar || targetUser.discordAvatar || 'https://via.placeholder.com/150'} 
            alt={targetUser.steamName} 
            className="w-full h-full rounded-full object-cover" 
            referrerPolicy="no-referrer"
          />
           {targetUser.isAdmin && (
             <div className={cn("absolute -bottom-2 -right-2 text-white p-1.5 rounded-full shadow-lg", logoColor)} title="Admin">
               <Shield size={16} />
             </div>
           )}
        </div>

        <div className="flex-1 flex flex-col gap-4 overflow-visible">
           <div>
              {isEditing && isOwnProfile ? (
                 <div className="flex flex-col gap-1 mb-2">
                   <span className="text-[10px] uppercase font-bold opacity-30">Display Name</span>
                   <input 
                     type="text" 
                     className={cn("text-3xl font-bold bg-white/5 border rounded-lg px-4 py-1 focus:outline-none w-full md:w-auto transition-all", colors.border)}
                     value={displayName}
                     onChange={(e) => setDisplayName(e.target.value)}
                   />
                 </div>
              ) : (
                <div className="group flex items-center justify-center md:justify-start gap-4">
                  <h1 className="text-3xl font-bold truncate">{targetUser.steamName}</h1>
                  {isOwnProfile && (
                    <button 
                      onClick={() => setIsEditing(true)}
                      className={cn("opacity-0 group-hover:opacity-100 p-1.5 hover:bg-white/5 rounded-full transition-all", colors.primary)}
                    >
                      <Edit2 size={16} />
                    </button>
                  )}
                </div>
              )}

              {/* Accolades & Badges */}
              {(hasSurvivedMigration || (events.length > 0 && events.some(e => {
                if (e.is_active || e.isActive) return false;
                const winner = getWinnerTeamForEvent(e);
                if (!winner || winner === 'none') return false;
                const userTeam = getUserTeamForEvent(e, targetUser);
                return userTeam === winner;
              }))) && (
                <div className="flex flex-wrap justify-center md:justify-start gap-2 mt-2 mb-1 animate-in fade-in duration-300">
                  {hasSurvivedMigration && (
                    <div 
                      className="relative group/tooltip flex items-center justify-center"
                      onMouseEnter={() => setShowSurvivorTooltip(true)}
                      onMouseLeave={() => setShowSurvivorTooltip(false)}
                    >
                      <button
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setShowSurvivorTooltip(!showSurvivorTooltip);
                        }}
                        className="flex items-center justify-center p-1.5 rounded-full bg-orange-500/10 text-orange-400 border border-orange-500/20 text-xs font-semibold select-none cursor-pointer hover:bg-orange-500/20 transition-all active:scale-95 duration-150"
                        title="I survived the migration horrors!"
                      >
                        <Skull size={12} />
                      </button>
                      {showSurvivorTooltip && (
                        <div className="absolute bottom-full mb-2 z-[9999] bg-slate-900 border border-white/10 text-white text-[11px] px-2.5 py-1 rounded-lg shadow-xl whitespace-nowrap animate-in fade-in slide-in-from-bottom-1 duration-150 font-bold pointer-events-none">
                          I survived the migration horrors!
                        </div>
                      )}
                    </div>
                  )}

                  {events
                    .filter(e => {
                      if (e.is_active || e.isActive) return false;
                      const winner = getWinnerTeamForEvent(e);
                      if (!winner || winner === 'none') return false;
                      const userTeam = getUserTeamForEvent(e, targetUser);
                      return userTeam === winner;
                    })
                    .map(e => {
                      const winner = getWinnerTeamForEvent(e);
                      const userTeam = getUserTeamForEvent(e, targetUser);
                      const evtNum = parseEventNumber(e);
                      return (
                        <div
                          key={e.id}
                          className="relative group/badge-tooltip"
                          onMouseEnter={() => setHoveredBadgeEventId(e.id)}
                          onMouseLeave={() => setHoveredBadgeEventId(null)}
                        >
                          <span
                            className={cn(
                              "flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-bold uppercase tracking-wider select-none cursor-help transition-all duration-150 hover:scale-[1.02]",
                              getTeamBadgeClasses(winner)
                            )}
                          >
                            <Trophy size={11} className={cn(
                              winner === 'blue' ? "text-sky-400" :
                              winner === 'green' ? "text-green-400" :
                              winner === 'purple' ? "text-purple-400" :
                              winner === 'red' ? "text-red-400" : teamAccent.text
                            )} />
                            <span>Event #{evtNum} Winner</span>
                          </span>
                          
                          {hoveredBadgeEventId === e.id && (
                            <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 z-[9999] bg-zinc-950 border border-white/10 text-white p-3 rounded-xl shadow-2xl min-w-[240px] max-w-[280px] pointer-events-none animate-in fade-in slide-in-from-bottom-2 duration-150">
                              <div className={cn(
                                "text-xs font-black uppercase tracking-widest mb-1 select-none",
                                winner === 'blue' ? "text-sky-400" :
                                winner === 'green' ? "text-green-400" :
                                winner === 'purple' ? "text-purple-400" :
                                winner === 'red' ? "text-red-400" : teamAccent.text
                              )}>
                                Event #{evtNum} Details
                              </div>
                              <div className="text-sm font-bold text-white leading-tight mb-1 select-none">
                                {e.title || `Event #${evtNum}`}
                              </div>
                              {e.description && (
                                <p className="text-[11px] text-zinc-300 leading-normal line-clamp-3 select-none italic font-medium">
                                  {e.description.replace(/<!--.*?-->/gs, '').trim()}
                                </p>
                              )}
                              <div className="mt-2 pt-1.5 border-t border-white/5 flex items-center justify-between text-[10px] text-zinc-400 font-bold select-none">
                                <span>Winner Team:</span>
                                <span className={cn(
                                  "uppercase tracking-wider font-extrabold",
                                  winner === 'blue' ? "text-sky-400" :
                                  winner === 'green' ? "text-green-400" :
                                  winner === 'purple' ? "text-purple-400" :
                                  winner === 'red' ? "text-red-400" : teamAccent.text
                                )}>{winner}</span>
                              </div>
                              <div className="flex items-center justify-between text-[10px] text-zinc-400 font-bold select-none mt-0.5">
                                <span>User's Team:</span>
                                <span className="uppercase tracking-wider text-emerald-400">{userTeam || 'none'}</span>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              )}

              <div className="flex flex-wrap justify-center md:justify-start gap-3 mt-2">
                 <a 
                    href={`https://steamcommunity.com/profiles/${targetUser.steamId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 opacity-60 hover:opacity-100 transition-opacity text-sm bg-black/20 px-3 py-1 rounded-full border border-white/5"
                 >
                    <img src="https://upload.wikimedia.org/wikipedia/commons/8/83/Steam_icon_logo.svg" className="w-4 h-4 object-contain invert grayscale" alt="Steam" />
                    <span>View Steam Profile</span>
                 </a>
                 {targetUser.discordName && (
                   <div className={cn("flex items-center gap-2 opacity-60 text-sm px-3 py-1 rounded-full border", theme.secondary, theme.border)}>
                      <img 
                        src="https://cdn.simpleicons.org/discord/5865F2" 
                        className="w-3.5 h-3.5" 
                        alt="" 
                      />
                      <span>{targetUser.discordName}</span>
                   </div>
                 )}
              </div>
           </div>

           <div className="flex flex-col gap-2 relative max-w-xl">
              <span className="text-[10px] uppercase font-bold opacity-30">Status Message</span>
              <div className="flex items-center gap-3 group">
                {isEditing && isOwnProfile ? (
                  <div className="flex-1 flex flex-col gap-4">
                    <input 
                      type="text" 
                      className={cn("flex-1 bg-white/5 border rounded-lg px-4 py-2 focus:outline-none transition-all", colors.border)}
                      value={status}
                      placeholder="What's on your mind?"
                      onChange={(e) => setStatus(e.target.value)}
                    />
                    <div className="flex gap-3 justify-center md:justify-start">
                      <button 
                        onClick={handleSave}
                        disabled={isSaving}
                        className="px-6 py-2 bg-emerald-500 text-white rounded-lg hover:bg-emerald-600 transition-all font-bold text-sm flex items-center gap-2 disabled:opacity-50"
                      >
                        {isSaving ? <span className="animate-spin text-xs">●</span> : <Check size={18} />}
                        Save Changes
                      </button>
                      <button 
                        onClick={handleCancel}
                        disabled={isSaving}
                        className="px-6 py-2 bg-white/5 text-white/60 rounded-lg hover:bg-white/10 transition-all font-bold text-sm"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="text-lg opacity-80 italic">"{targetUser.status || 'No status set'}"</p>
                    {isOwnProfile && (
                      <button 
                        onClick={() => setIsEditing(true)}
                        className="opacity-0 group-hover:opacity-100 p-2 hover:bg-white/5 rounded-full transition-all"
                      >
                        <Edit2 size={14} />
                      </button>
                    )}
                  </>
                )}
              </div>
           </div>

           {showSuccess && (
             <div className="text-emerald-400 text-sm font-bold flex items-center gap-2 animate-bounce justify-center md:justify-start">
               <Check size={14} /> Profile updated successfully!
             </div>
           )}
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
         <div className="p-8 dark:bg-[#111111] bg-white rounded-2xl border border-black/5 dark:border-white/5 flex flex-col items-center gap-4 text-center shadow-xl">
            <Trophy size={32} className={colors.primary} />
            <div>
               <span className="text-4xl font-mono font-bold block dark:text-white text-slate-800">
                 {hideUserScores ? '—' : (Number(displayedPoints) || 0).toLocaleString()}
               </span>
               <span className="text-[10px] uppercase font-bold opacity-30 dark:text-white text-slate-500">
                 Points Earned {selectedEventId === 'all' ? '(All Events)' : displayedEvent ? (displayedEvent.is_active || displayedEvent.isActive ? `(Active Event #${parseEventNumber(displayedEvent)})` : `(Event #${parseEventNumber(displayedEvent)})`) : '(Active Event)'}
               </span>
            </div>
         </div>

         <div className={cn("p-10 rounded-2xl border flex flex-col items-center gap-2 text-center shadow-xl dark:bg-[#111111] bg-white overflow-hidden relative", colors.border)}>
            <div className={cn("absolute inset-0 opacity-5", colors.secondary)} />
            <span className="text-[11px] uppercase font-black opacity-30 tracking-[0.2em] relative z-10 dark:text-white text-slate-400">Team</span>
            <div className="flex flex-col items-center relative z-10">
               <span className={cn("text-4xl md:text-6xl font-black block uppercase tracking-tighter leading-none mb-1", colors.primary)}>
                 {effectiveUserTeam || 'None'}
               </span>
               <span className={cn("text-[12px] font-bold opacity-40 uppercase tracking-[0.1em]", effectiveUserTeam === 'none' ? 'dark:text-white text-slate-500' : 'text-white/50')}>
                  {(effectiveUserTeam || 'None')} team best team!
               </span>
            </div>
         </div>

          <div className="p-8 dark:bg-[#111111] bg-white rounded-2xl border border-black/5 dark:border-white/5 flex flex-col gap-6 text-center shadow-xl">
            <h3 className="text-xs uppercase tracking-widest font-bold opacity-40 dark:text-white text-slate-500">Connections</h3>
            
            <div className="flex flex-col gap-4 w-full">
              {/* Steam Connection Status */}
              <div className="flex items-center justify-between p-3 rounded-xl bg-black/5 dark:bg-white/5 border border-white/5 gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img src="https://upload.wikimedia.org/wikipedia/commons/8/83/Steam_icon_logo.svg" className="w-5 h-5 shrink-0 filter invert opacity-80" alt="Steam" />
                  <div className="text-left min-w-0">
                    <div className="text-xs font-bold leading-none">Steam Account</div>
                    {targetUser?.steamId && !String(targetUser.steamId).startsWith('discord_') ? (
                      <div className="text-[10px] opacity-50 truncate max-w-[120px] leading-none mt-1">
                        {targetUser.steamName || 'Linked'}
                      </div>
                    ) : (
                      <div className="text-[10px] text-zinc-500 leading-none mt-1">Not Linked</div>
                    )}
                  </div>
                </div>
                
                {targetUser?.steamId && !String(targetUser.steamId).startsWith('discord_') ? (
                  <span className="text-xs font-bold text-emerald-400 flex items-center gap-1 shrink-0">
                    <CheckCircle2 size={14} /> Linked
                  </span>
                ) : (
                  isOwnProfile && (
                    <button 
                      onClick={loginWithSteam} 
                      className="bg-[#1b2838] border border-white/10 hover:border-white/20 hover:bg-[#203044] text-white px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all active:scale-95 cursor-pointer flex items-center gap-1.5 shrink-0"
                    >
                      <img src="https://upload.wikimedia.org/wikipedia/commons/8/83/Steam_icon_logo.svg" className="w-3.5 h-3.5 filter invert" alt="Steam" />
                      Add Steam
                    </button>
                  )
                )}
              </div>

              {/* Discord Connection Status */}
              <div className="flex items-center justify-between p-3 rounded-xl bg-black/5 dark:bg-white/5 border border-white/5 gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img src="https://cdn.simpleicons.org/discord/5865F2" className="w-5 h-5 shrink-0" alt="Discord" />
                  <div className="text-left min-w-0">
                    <div className="text-xs font-bold leading-none">Discord Account</div>
                    {targetUser.discordId ? (
                      <div className="text-[10px] opacity-50 truncate max-w-[120px] leading-none mt-1">
                        {targetUser.discordName || 'Linked'}
                      </div>
                    ) : (
                      <div className="text-[10px] text-zinc-500 leading-none mt-1">Not Linked</div>
                    )}
                  </div>
                </div>

                {targetUser.discordId ? (
                  <span className="text-xs font-bold text-emerald-400 flex items-center gap-1 shrink-0">
                    <CheckCircle2 size={14} /> Linked
                  </span>
                ) : (
                  isOwnProfile && (
                    <button 
                      onClick={syncWithDiscord}
                      className="bg-[#5865F2] hover:bg-[#4752C4] text-white px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all active:scale-95 cursor-pointer shrink-0"
                    >
                      Sync Discord
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Active Avatar Selector - Only visible to owners with both accounts linked */}
            {hasBoth && isOwnProfile && (
              <div className="pt-2 border-t border-black/5 dark:border-white/5 text-left w-full">
                <span className="text-[10px] uppercase font-bold opacity-30 block mb-2 dark:text-white text-slate-500">
                  Avatar Preference
                </span>
                <div className="grid grid-cols-2 gap-2 bg-black/10 dark:bg-white/5 p-1 rounded-xl">
                  <button
                    onClick={() => handleAvatarPreferenceChange('steam')}
                    disabled={updatingAvatar}
                    className={cn(
                      "py-1.5 rounded-lg text-xs font-bold transition-all uppercase tracking-tight flex items-center justify-center gap-1.5 cursor-pointer",
                      activeAvatar === 'steam' 
                        ? "bg-[#1b2838] text-white shadow" 
                        : "text-slate-400 hover:text-slate-200"
                    )}
                  >
                    Steam
                  </button>
                  <button
                    onClick={() => handleAvatarPreferenceChange('discord')}
                    disabled={updatingAvatar}
                    className={cn(
                      "py-1.5 rounded-lg text-xs font-bold transition-all uppercase tracking-tight flex items-center justify-center gap-1.5 cursor-pointer",
                      activeAvatar === 'discord'
                        ? "bg-[#5865F2] text-white shadow shadow-[#5865F2]/25" 
                        : "text-slate-400 hover:text-slate-200"
                    )}
                  >
                    Discord
                  </button>
                </div>
              </div>
            )}
          </div>
      </div>

      {/* Bonus Points & Adjustments Section */}
      {!loadingSubmissions && filteredBonusAdjustments.length > 0 && (
        <section className="flex flex-col gap-4 animate-in fade-in duration-300">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <div className={cn("p-2 rounded-lg border", teamAccent.iconBox)}>
                <Award size={20} />
              </div>
              <div>
                <h2 className="text-xl md:text-2xl font-bold dark:text-white text-slate-800 leading-tight">
                  Bonus Points and Adjustments
                </h2>
                <p className="text-[11px] opacity-50 dark:text-white text-slate-500">
                  Bonus points awarded by admins, or adjustments to your score.
                </p>
              </div>
            </div>
            <div className={cn("px-3 py-1.5 rounded-xl border font-mono font-black text-xs uppercase tracking-wider", teamAccent.pill)}>
              {hideUserScores
                ? '— pts'
                : `${filteredBonusAdjustments.reduce((sum, a) => sum + a.points, 0) >= 0 ? '+' : ''}${filteredBonusAdjustments.reduce((sum, a) => sum + a.points, 0)} pts total`}
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            {filteredBonusAdjustments.map((adj) => {
              const adjEvent = adj.event_id ? events.find((e: any) => String(e.id) === String(adj.event_id)) : null;
              const isPositive = adj.points >= 0;

              return (
                <div
                  key={adj.id}
                  className={cn("p-4 dark:bg-[#111111] bg-white rounded-xl border border-black/5 dark:border-white/10 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm", teamAccent.hoverBorder)}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div
                      className={cn(
                        "w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border",
                        adj.badgeCategory === 'team'
                          ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                          : teamAccent.iconBox
                      )}
                    >
                      {adj.badgeCategory === 'screenshot' ? (
                        <Camera size={18} />
                      ) : adj.badgeCategory === 'bingo' ? (
                        <Sparkles size={18} />
                      ) : (
                        <Award size={18} />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            "px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border",
                            adj.badgeCategory === 'team'
                              ? "bg-emerald-500/10 text-emerald-500 dark:text-emerald-400 border-emerald-500/20"
                              : teamAccent.pill
                          )}
                        >
                          {adj.badgeLabel}
                        </span>

                        {adjEvent && (
                          <span className={cn("px-2 py-0.5 rounded-full border font-extrabold tracking-wider text-[9px] uppercase", teamAccent.pill)}>
                            {adjEvent.title || `Event #${parseEventNumber(adjEvent)}`}
                          </span>
                        )}

                        {adj.created_at && (
                          <span className="text-[10px] opacity-45 font-mono dark:text-white text-slate-600">
                            {new Date(adj.created_at).toLocaleDateString(undefined, {
                              year: 'numeric',
                              month: 'short',
                              day: 'numeric'
                            })}
                          </span>
                        )}
                      </div>

                      <p className="text-sm font-semibold dark:text-white/90 text-slate-800 break-words leading-snug">
                        {adj.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-end shrink-0 pt-2 sm:pt-0 border-t sm:border-0 border-black/5 dark:border-white/5">
                    <div
                      className={cn(
                        "px-3.5 py-1.5 rounded-xl text-xs font-mono font-black border uppercase tracking-wider shadow-inner text-center min-w-[78px]",
                        isPositive
                          ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25"
                          : "bg-red-500/10 text-red-500 dark:text-red-400 border-red-500/25"
                      )}
                    >
                      {hideUserScores ? '—' : `${isPositive ? '+' : ''}${adj.points} pts`}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Submissions Section */}
      <section className="flex flex-col gap-6">
        <div className="flex items-center gap-3">
          <div className={cn("p-2 rounded-lg bg-white/5", colors.primary)}>
            <History size={20} />
          </div>
          <h2 className="text-2xl font-bold dark:text-white text-slate-800">Event Submissions</h2>
        </div>

        {loadingSubmissions ? (
          <div className="flex justify-center p-12">
            <div className={cn("w-8 h-8 border-2 border-t-transparent rounded-full animate-spin", theme.border)}></div>
          </div>
        ) : (submissions.length === 0 && userGameSubmissions.length === 0) ? (
          <div className="p-12 text-center rounded-2xl border border-dashed border-black/10 dark:border-white/10 opacity-35 italic font-bold">
            No event submissions found for this user.
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {/* Horizontal event-submissions tabs scroll */}
            <div className="flex items-center gap-2 overflow-x-auto pb-2 border-b dark:border-white/5 border-black/5 scrollbar-thin scrollbar-thumb-rounded">
              <button
                type="button"
                onClick={() => setSelectedEventId('all')}
                className={cn(
                  "px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all duration-150 shrink-0 border flex items-center gap-2",
                  selectedEventId === 'all'
                    ? "dark:bg-white dark:text-zinc-950 bg-slate-900 text-white border-transparent shadow-md"
                    : "dark:bg-white/5 bg-slate-50 hover:dark:bg-white/10 hover:bg-slate-100 dark:border-white/5 border-black/5 dark:text-white/60 text-slate-600"
                )}
              >
                <History size={13} />
                <span>All Events</span>
                <span className={cn(
                  "px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none",
                  selectedEventId === 'all'
                    ? "dark:bg-black/10 bg-white/20 dark:text-zinc-950 text-white"
                    : "dark:bg-white/10 bg-slate-200/50 dark:text-white text-slate-500"
                )}>
                  {userGameSubmissions.length}
                </span>
              </button>

              {sortedEvents.map((evt) => {
                const count = userGameSubmissions.filter((s: any) => s.event_id === evt.id).length;
                const isActiveTab = selectedEventId === evt.id;

                return (
                  <button
                    key={evt.id}
                    type="button"
                    onClick={() => setSelectedEventId(evt.id)}
                    className={cn(
                      "px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all duration-150 shrink-0 border flex items-center gap-2",
                      isActiveTab
                        ? "dark:bg-white dark:text-zinc-950 bg-slate-900 text-white border-transparent shadow-md"
                        : "dark:bg-white/5 bg-slate-50 hover:dark:bg-white/10 hover:bg-slate-100 dark:border-white/5 border-black/5 dark:text-white/60 text-slate-600"
                    )}
                  >
                    {evt.is_active ? (
                      <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                      </span>
                    ) : (
                      <Trophy size={13} className={cn(
                        isActiveTab ? teamAccent.text : "text-slate-400"
                      )} />
                    )}
                    <span>Event #{parseEventNumber(evt)}</span>
                    <span className={cn(
                      "px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none",
                      isActiveTab
                        ? "dark:bg-black/10 bg-white/20 dark:text-zinc-950 text-white"
                        : "dark:bg-white/10 bg-slate-200/50 dark:text-white text-slate-500"
                    )}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Search and Status Filter controls */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-black/5 dark:bg-white/5 p-3 rounded-2xl border border-black/5 dark:border-white/5">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-40 pointer-events-none" />
                <input
                  type="text"
                  value={submissionSearchQuery}
                  onChange={(e) => setSubmissionSearchQuery(e.target.value)}
                  placeholder="Search event submissions or platform..."
                  className={cn(
                    "w-full pl-9 pr-8 py-2 text-xs rounded-xl dark:bg-[#111111] bg-white border border-black/10 dark:border-white/10 focus:outline-none focus:ring-2 shadow-sm transition-all placeholder:opacity-40",
                    teamAccent.ring
                  )}
                />
                {submissionSearchQuery && (
                  <button
                    onClick={() => setSubmissionSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-40 hover:opacity-100 transition-opacity p-0.5"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              {/* Status Filter Pills */}
              <div className="flex items-center gap-1 bg-white/50 dark:bg-black/40 p-1 rounded-xl border border-black/5 dark:border-white/5 text-[11px] font-bold shrink-0">
                {(['all', 'verified', 'pending', 'rejected'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setSubmissionStatusFilter(st)}
                    className={cn(
                      "px-2.5 py-1 rounded-lg capitalize transition-all",
                      submissionStatusFilter === st
                        ? teamAccent.activePill
                        : "opacity-60 hover:opacity-100"
                    )}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Filtered submissions grid */}
            {filteredSubmissions.length === 0 ? (
              <div className="p-12 text-center rounded-2xl border border-dashed border-black/10 dark:border-white/10 dark:text-white/40 text-slate-400 opacity-60 italic font-bold text-xs uppercase tracking-wider flex flex-col items-center justify-center gap-2">
                <Search size={28} className="opacity-40" />
                <span>No submissions match your search or filter</span>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {filteredSubmissions.map((sub: any) => {
                  const subEvent = events.find((e: any) => e.id === sub.event_id);
                  const isScreenshot = isScreenshotSubmission(sub);

                  if (isScreenshot) {
                    return (
                      <div 
                        key={sub.id} 
                        className="group p-3 sm:py-2.5 sm:px-4 dark:bg-[#111111] bg-white rounded-xl border border-black/5 dark:border-white/5 hover:border-black/10 dark:hover:border-white/10 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 shadow-sm"
                      >
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <h3 className="font-bold text-sm md:text-base dark:text-white text-slate-800 leading-snug">
                            Screenshot Points
                          </h3>
                          {selectedEventId === 'all' && subEvent && (
                            <span className={cn("px-2 py-0.5 rounded-full border font-extrabold tracking-wider text-[9px] uppercase shrink-0", teamAccent.pill)}>
                              Event #{parseEventNumber(subEvent)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pt-1 sm:pt-0 border-t border-black/5 dark:border-white/5 sm:border-0">
                          <span className="px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-500 dark:text-emerald-400 border border-emerald-500/20 uppercase font-black tracking-wider text-[9px] flex items-center gap-1 shadow-sm">
                            <CheckCircle2 size={10} /> Approved
                          </span>
                          <div className={cn("px-3 py-1.5 rounded-xl text-xs font-mono font-black border uppercase tracking-wider shadow-inner text-center shrink-0 min-w-[70px]", teamAccent.pointsBadge)}>
                            +{hideUserScores ? '—' : (sub.points || 0)} pts
                          </div>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div 
                      key={sub.id} 
                      className="group p-4 dark:bg-[#111111] bg-white rounded-xl border border-black/5 dark:border-white/5 hover:border-black/10 dark:hover:border-white/10 transition-all flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm"
                    >
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-16 rounded overflow-hidden bg-white/5 shrink-0 border border-black/10 dark:border-white/5 relative shadow-sm">
                          {sub.game_image ? (
                            <img 
                              src={sub.game_name === 'Screenshot Points' || sub.game_name === 'Bingo Points' || sub.game_image?.includes('1471391') ? (sub.game_name === 'Bingo Points' ? 'https://cdn-icons-png.flaticon.com/512/5815/5815809.png' : 'https://i.ibb.co/gZPKx2qh/gwg-extra-points.png') : sub.game_image} 
                              alt={sub.game_name} 
                              className="w-full h-full object-cover" 
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center opacity-20 bg-slate-200 dark:bg-white/5">
                              <Gamepad2 size={24} />
                            </div>
                          )}
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-bold text-base dark:text-white text-slate-800 leading-snug">{sub.game_name}</h3>
                            {sub.steam_appid && (
                              <a 
                                href={`https://store.steampowered.com/app/${sub.steam_appid}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1 hover:bg-black/5 dark:hover:bg-white/5 rounded text-blue-400 opacity-60 hover:opacity-100 transition-all"
                                title="View on Steam"
                              >
                                <ExternalLink size={13} />
                              </a>
                            )}
                          </div>
                          
                          {/* Stats and metadata rows */}
                          <div className="flex flex-wrap items-center gap-2 text-[10px] opacity-80">
                            <span className="px-2 py-0.5 rounded-full dark:bg-white/5 bg-slate-100 border dark:border-white/5 border-black/5 uppercase font-extrabold tracking-wider text-[9px] dark:text-white/60 text-slate-500">
                              {sub.platform}
                            </span>

                            {selectedEventId === 'all' && subEvent && (
                              <span className={cn("px-2 py-0.5 rounded-full border font-extrabold tracking-wider text-[9px] uppercase", teamAccent.pill)}>
                                Event #{parseEventNumber(subEvent)}
                              </span>
                            )}

                            {sub.hours_during !== undefined && sub.hours_during !== null && (
                              <span className="px-2 py-0.5 rounded-full dark:bg-white/5 bg-slate-100 border dark:border-white/5 border-black/5 font-extrabold tracking-wider text-[9px] dark:text-white/60 text-slate-500 flex items-center gap-1">
                                🕒 {Math.max(0, Number(sub.hours_during || 0) - Number(sub.hours_before || 0)).toFixed(1)}h
                              </span>
                            )}

                            {sub.platform === 'Steam' && sub.achievements_during !== undefined && sub.achievements_during !== null && (
                              <span className="px-2 py-0.5 rounded-full dark:bg-white/5 bg-slate-100 border dark:border-white/5 border-black/5 font-extrabold tracking-wider text-[9px] dark:text-white/60 text-slate-500 flex items-center gap-1">
                                🏆 {sub.achievements_during} Ach
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Right-aligned verification status and points cards */}
                      <div className="flex items-center justify-between md:justify-end gap-3.5 flex-wrap shrink-0">
                        {/* Tags container */}
                        <div className="flex items-center gap-1.5">
                          {sub.status === 'pending' && (
                            <span className={cn("px-2 py-1 rounded-full border uppercase font-black tracking-wider text-[9px] flex items-center gap-1 shadow-sm", teamAccent.pill)}>
                              <Clock size={10} className="animate-pulse" /> Pending
                            </span>
                          )}
                          {sub.status === 'verified' && (
                            <span className="px-2 py-1 rounded-full bg-emerald-500/10 text-emerald-500 dark:text-emerald-400 border border-emerald-500/20 uppercase font-black tracking-wider text-[9px] flex items-center gap-1 shadow-sm">
                              <CheckCircle2 size={10} /> Verified
                            </span>
                          )}
                          {sub.status === 'rejected' && (
                            <span 
                              className="px-2 py-1 rounded-full bg-red-500/10 text-red-500 dark:text-red-400 border border-red-500/20 uppercase font-black tracking-wider text-[9px] flex items-center gap-1 shadow-sm cursor-help" 
                              title={sub.rejection_reason || 'Rejected (no reason provided)'}
                            >
                              <XCircle size={10} /> Rejected
                            </span>
                          )}

                          <span className={cn("px-2 py-1 rounded-full border uppercase font-black tracking-wider text-[9px] shadow-sm", teamAccent.pill)}>
                            {sub.completion_status || 'Beaten'}
                          </span>
                        </div>

                        {/* Points pill dynamically themed to user's team */}
                        {sub.status === 'verified' && (
                          <div className={cn("px-3 py-1.5 rounded-xl text-xs font-mono font-black border uppercase tracking-wider shadow-inner text-center shrink-0 min-w-[70px]", teamAccent.pointsBadge)}>
                            +{hideUserScores ? '—' : (sub.points || 0)} pts
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
