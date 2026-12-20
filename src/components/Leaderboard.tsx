import React from 'react';
import { Trophy, Medal, Users, Shield, Bell, Loader2, History, Calendar, Award, Sparkles, Star, ChevronRight, Search, X, Filter, RotateCw, RefreshCw, CheckCircle, Settings, Eye, EyeOff } from 'lucide-react';
import { Team, TEAM_COLORS } from '@/types';
import { cn, parseEventNumber } from '@/lib/utils';
import { useAuth } from '@/components/AuthProvider';
import { supabase, isSupabaseConfigured, fetchAllRows } from '@/lib/supabase';
import { parseNotesMeta } from '@/components/AdminPanel';

export default function Leaderboard({ onViewProfile }: { onViewProfile?: (id: string) => void }) {
  const { theme, user } = useAuth();
  const isAdmin = user?.isAdmin || user?.role === 'admin' || user?.role === 'admins';
  
  // Tabs: 'current' | 'previous'
  const [activeTab, setActiveTab] = React.useState<'current' | 'previous'>('current');
  const [showMobileAdminMenu, setShowMobileAdminMenu] = React.useState(false);
  const [showPrevMobileAdminMenu, setShowPrevMobileAdminMenu] = React.useState(false);
  const mobileAdminMenuRef = React.useRef<HTMLDivElement>(null);
  const prevMobileAdminMenuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (mobileAdminMenuRef.current && !mobileAdminMenuRef.current.contains(e.target as Node)) {
        setShowMobileAdminMenu(false);
      }
      if (prevMobileAdminMenuRef.current && !prevMobileAdminMenuRef.current.contains(e.target as Node)) {
        setShowPrevMobileAdminMenu(false);
      }
    };
    if (showMobileAdminMenu || showPrevMobileAdminMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  }, [showMobileAdminMenu, showPrevMobileAdminMenu]);
  
  // Current Event state
  const [users, setUsers] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadingEvent, setLoadingEvent] = React.useState(true);
  const [activeEvent, setActiveEvent] = React.useState<any | null>(null);
  const [adjustments, setAdjustments] = React.useState<any[]>([]);

  // Search & Filter state for Current Event
  const [searchQuery, setSearchQuery] = React.useState('');
  const [teamFilter, setTeamFilter] = React.useState<string>('all');

  // Search & Filter state for Previous Events
  const [prevSearchQuery, setPrevSearchQuery] = React.useState('');
  const [prevTeamFilter, setPrevTeamFilter] = React.useState<string>('all');

  // Previous Events state
  const [events, setEvents] = React.useState<any[]>([]);
  const [selectedPreviousEventId, setSelectedPreviousEventId] = React.useState<string | null>(null);
  const [previousEventData, setPreviousEventData] = React.useState<any | null>(null);
  const [loadingPrevious, setLoadingPrevious] = React.useState(false);

  // Admin Resync state
  const [resyncingEventId, setResyncingEventId] = React.useState<string | null>(null);
  const [resyncSuccessMsg, setResyncSuccessMsg] = React.useState<string | null>(null);

  // Force Scores Modal State
  const [forceScoresModalOpen, setForceScoresModalOpen] = React.useState(false);
  const [forceModalEventId, setForceModalEventId] = React.useState<string | null>(null);
  const [forceModalEventTitle, setForceModalEventTitle] = React.useState<string>('');
  const [forceTeamTotals, setForceTeamTotals] = React.useState<Record<string, string | number>>({ blue: '0', green: '0', purple: '0', red: '0' });
  const [forceUserScores, setForceUserScores] = React.useState<Record<string, string | number>>({});
  const [forceWinnerTeam, setForceWinnerTeam] = React.useState<string>('auto');
  const [forceMemberDetails, setForceMemberDetails] = React.useState<any[]>([]);
  const [forceMemberSearch, setForceMemberSearch] = React.useState('');
  const [isSavingForcedScores, setIsSavingForcedScores] = React.useState(false);
  const [adminPopupMsg, setAdminPopupMsg] = React.useState<{ title: string; message: string } | null>(null);

  const getEventSnapshot = (evt: any) => {
    if (!evt) return null;
    if (evt.snapshot && typeof evt.snapshot === 'object') return evt.snapshot;
    if (!evt.description) return null;
    const match = evt.description.match(/<!--EVENT_SCORES:(.*?)-->/s);
    if (match && match[1]) {
      try {
        return JSON.parse(match[1]);
      } catch {
        return null;
      }
    }
    return null;
  };

  const handleResyncEventScores = async (eventId: string, title?: string) => {
    if (!eventId) return;
    setResyncingEventId(eventId);
    setResyncSuccessMsg(null);
    try {
      const userIdHeader = user?.steamId || user?.uid || user?.id || user?.discordId || '';
      const res = await fetch('/api/admin/resync-event-scores', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': userIdHeader,
          'x-steam-id': user?.steamId || '',
          'x-discord-id': user?.discordId || ''
        },
        body: JSON.stringify({ eventId })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to re-sync event scores');

      fetchPreviousEventLeaderboard(eventId);
      fetchUsers();
      fetchAdjustments();

      fetch('/api/events')
        .then(async r => {
          if (r.ok && r.headers.get('content-type')?.includes('application/json')) {
            return r.json();
          }
          return [];
        })
        .then(evts => {
          if (Array.isArray(evts)) {
            const uniqueMap = new Map();
            evts.forEach(e => { if (e?.id && !uniqueMap.has(e.id)) uniqueMap.set(e.id, e); });
            const allEvts = Array.from(uniqueMap.values());
            setEvents(allEvts);
            const active = allEvts.find((e: any) => e.is_active);
            if (active) setActiveEvent(active);
          }
        })
        .catch(() => {});

      setAdminPopupMsg({
        title: 'Scores Re-Synced Successfully',
        message: `Scores for ${title || 'Event'} have been recalculated from snapshot data & verified submissions. 0 user notifications were sent.`
      });
    } catch (err: any) {
      console.error('Failed to resync event scores:', err);
      alert(`Error re-syncing scores: ${err.message}`);
    } finally {
      setResyncingEventId(null);
    }
  };

  // Refs to decouple callbacks from rapid state updates and prevent re-render loops
  const eventsRef = React.useRef<any[]>([]);
  const usersRef = React.useRef<any[]>([]);
  eventsRef.current = events;
  usersRef.current = users;

  const buildPreviousEventDataFromSnapshot = React.useCallback((evt: any, allProfiles?: any[]) => {
    if (!evt) return null;
    const profiles = allProfiles || usersRef.current || [];
    const snapshot = getEventSnapshot(evt);
    
    const teamTotals: Record<string, number> = {
      blue: Number(snapshot?.teamTotals?.blue ?? 0),
      green: Number(snapshot?.teamTotals?.green ?? 0),
      purple: Number(snapshot?.teamTotals?.purple ?? 0),
      red: Number(snapshot?.teamTotals?.red ?? 0)
    };

    const profileMap = new Map<string, any>();
    profiles.forEach((p: any) => {
      if (p.steamid) profileMap.set(String(p.steamid), p);
      if (p.discord_id) {
        profileMap.set(String(p.discord_id), p);
        profileMap.set(`discord_${p.discord_id}`, p);
      }
      if (p.id) profileMap.set(String(p.id), p);
    });

    const userScores = snapshot?.userScores || {};
    const userTeams = snapshot?.userTeams || {};

    const allUserIds = new Set<string>([
      ...Object.keys(userScores),
      ...profiles.map((p: any) => String(p.steamid || p.discord_id || p.id || ''))
    ]);

    const processedUsers = new Set<string>();
    const topUsersList: any[] = [];

    allUserIds.forEach((uid) => {
      if (!uid) return;
      const cleanUid = uid.startsWith('discord_') ? uid.replace('discord_', '') : uid;
      const prof = profileMap.get(uid) || profileMap.get(cleanUid);
      const primaryId = prof?.steamid || prof?.discord_id || prof?.id || uid;

      if (processedUsers.has(primaryId)) return;
      processedUsers.add(primaryId);

      const candidateKeys = [
        uid,
        cleanUid,
        `discord_${cleanUid}`,
        prof?.steamid ? String(prof.steamid) : null,
        prof?.discord_id ? String(prof.discord_id) : null,
        prof?.discord_id ? `discord_${prof.discord_id}` : null,
        prof?.id ? String(prof.id) : null
      ].filter(Boolean) as string[];

      let userPoints = 0;
      for (const k of candidateKeys) {
        if (userScores[k] !== undefined && userScores[k] !== null) {
          const val = Number(userScores[k]) || 0;
          if (val > userPoints) userPoints = val;
        }
      }

      let userTeam = 'none';
      for (const k of candidateKeys) {
        if (userTeams[k] && userTeams[k] !== 'none') {
          userTeam = userTeams[k];
          break;
        }
      }

      if (prof || userPoints > 0 || userTeam !== 'none') {
        topUsersList.push({
          steamid: primaryId,
          steam_name: prof?.steam_name || prof?.discord_name || 'Member',
          steam_avatar: prof?.steam_avatar || prof?.discord_avatar || '',
          discord_name: prof?.discord_name || null,
          team: userTeam,
          points: userPoints,
          status: prof?.status || '',
          role: prof?.role || 'user'
        });
      }
    });

    // If team totals are all 0 but userScores has values, calculate team totals from user scores
    if (Object.values(teamTotals).every(v => v === 0) && Object.keys(userScores).length > 0) {
      topUsersList.forEach(u => {
        if (u.team && teamTotals[u.team] !== undefined) {
          teamTotals[u.team] += Number(u.points) || 0;
        }
      });
    }

    let winnerTeam: string | null = evt.winner_team || snapshot?.winnerTeam || null;
    if (!winnerTeam) {
      let maxPts = -1;
      for (const [t, pts] of Object.entries(teamTotals)) {
        if (pts > maxPts && pts > 0) {
          maxPts = pts;
          winnerTeam = t;
        }
      }
    }

    const teamStandings = (['blue', 'purple', 'green', 'red'] as const).map(team => {
      const memberCount = topUsersList.filter(u => u.team === team).length;
      return {
        team,
        points: teamTotals[team] || 0,
        members: memberCount,
        rank: 1
      };
    }).sort((a, b) => b.points - a.points).map((s, idx) => ({ ...s, rank: idx + 1 }));

    const topUsers = topUsersList.sort((a, b) => b.points - a.points).map((u, idx) => ({ ...u, rank: idx + 1 }));

    return {
      event: {
        id: evt.id,
        title: evt.title,
        is_active: evt.is_active,
        winner_team: winnerTeam,
        start_date: evt.start_date,
        end_date: evt.end_date,
        description: evt.description
      },
      standings: teamStandings,
      topUsers,
      totalParticipants: topUsers.length,
      adjustments: []
    };
  }, []);

  const openForceScoresModal = async (eventId: string, title: string) => {
    setForceModalEventId(eventId);
    setForceModalEventTitle(title);
    setForceScoresModalOpen(true);
    setForceMemberSearch('');

    const targetEvt = events.find((e: any) => e.id === eventId);
    const existingSnapshot = getEventSnapshot(targetEvt);

    // Initial prefill from existing snapshot if present
    if (existingSnapshot?.teamTotals) {
      const initTotals: Record<string, string | number> = {
        blue: String(existingSnapshot.teamTotals.blue ?? 0),
        green: String(existingSnapshot.teamTotals.green ?? 0),
        purple: String(existingSnapshot.teamTotals.purple ?? 0),
        red: String(existingSnapshot.teamTotals.red ?? 0)
      };
      setForceTeamTotals(initTotals);
    } else {
      setForceTeamTotals({ blue: '0', green: '0', purple: '0', red: '0' });
    }

    setForceWinnerTeam(targetEvt?.winner_team || existingSnapshot?.winnerTeam || 'auto');
    
    try {
      const res = await fetch(`/api/leaderboard/event/${eventId}`);
      if (res.ok) {
        const data = await res.json();
        const totals: Record<string, string | number> = { blue: '0', green: '0', purple: '0', red: '0' };
        if (data.standings && Array.isArray(data.standings)) {
          data.standings.forEach((s: any) => {
            if (s.team) totals[s.team] = String(s.points || 0);
          });
        }
        // Only override if standings has actual values or snapshot didn't exist
        if (Object.values(totals).some(v => Number(v) > 0) || !existingSnapshot?.teamTotals) {
          setForceTeamTotals(totals);
        }
        if (data.event?.winner_team) {
          setForceWinnerTeam(data.event.winner_team);
        }

        const uScores: Record<string, string | number> = {};
        const membersMap = new Map();
        (data.topUsers || []).forEach((u: any) => {
          const sid = String(u.steamid || u.steamId || u.discord_id || u.discordId || u.id || '');
          if (sid) {
            uScores[sid] = String(u.points || 0);
            const avatar = (u.active_avatar === 'discord' && u.discord_avatar) ? u.discord_avatar : (u.steam_avatar || u.discord_avatar || '');
            membersMap.set(sid, {
              ...u,
              steamid: sid,
              steam_avatar: avatar
            });
          }
        });

        // Merge any other roster users
        (users || []).forEach((u: any) => {
          const sid = String(u.steamid || u.steamId || u.discord_id || u.discordId || u.uid || u.id || '');
          if (sid && !membersMap.has(sid)) {
            const avatar = (u.active_avatar === 'discord' && u.discord_avatar) ? u.discord_avatar : (u.steam_avatar || u.discord_avatar || '');
            membersMap.set(sid, {
              steamid: sid,
              steam_name: u.steam_name || u.steamName || u.discord_name || 'Member',
              steam_avatar: avatar,
              team: u.team || 'none',
              points: 0
            });
            if (uScores[sid] === undefined) uScores[sid] = '0';
          }
        });

        setForceUserScores(uScores);
        setForceMemberDetails(Array.from(membersMap.values()));
      }
    } catch (err) {
      console.error('Failed to prefill force scores modal from API:', err);
    }
  };

  const handleSaveForcedScores = async () => {
    if (!forceModalEventId) return;
    setIsSavingForcedScores(true);
    try {
      const cleanedTeamTotals: Record<string, number> = {
        blue: Number(forceTeamTotals.blue) || 0,
        green: Number(forceTeamTotals.green) || 0,
        purple: Number(forceTeamTotals.purple) || 0,
        red: Number(forceTeamTotals.red) || 0
      };

      const cleanedUserScores: Record<string, number> = {};
      Object.entries(forceUserScores).forEach(([k, v]) => {
        if (v !== '' && v !== null && v !== undefined) {
          cleanedUserScores[k] = Number(v) || 0;
        }
      });

      let calculatedWinner = forceWinnerTeam === 'auto' ? undefined : forceWinnerTeam;
      if (!calculatedWinner) {
        let maxP = -1;
        for (const [t, p] of Object.entries(cleanedTeamTotals)) {
          if (p > maxP && p > 0) {
            maxP = p;
            calculatedWinner = t;
          }
        }
      }

      // Direct client-side Supabase write if available for instant durability
      if (isSupabaseConfigured && supabase) {
        try {
          const { data: currentEv } = await supabase
            .from('events')
            .select('*')
            .eq('id', forceModalEventId)
            .maybeSingle();

          if (currentEv) {
            let existingDesc = currentEv.description || '';
            const newSnapshot = {
              teamTotals: cleanedTeamTotals,
              userScores: cleanedUserScores,
              forcedByAdmin: true,
              forcedAt: new Date().toISOString(),
              winnerTeam: calculatedWinner || currentEv.winner_team
            };
            const snapshotStr = `<!--EVENT_SCORES:${JSON.stringify(newSnapshot)}-->`;
            let updatedDesc = existingDesc.includes('<!--EVENT_SCORES:')
              ? existingDesc.replace(/<!--EVENT_SCORES:.*?-->/s, snapshotStr)
              : (existingDesc ? `${existingDesc}\n${snapshotStr}` : snapshotStr);

            if (calculatedWinner) {
              const winnerStr = `<!--WINNER:${calculatedWinner}-->`;
              updatedDesc = updatedDesc.includes('<!--WINNER:')
                ? updatedDesc.replace(/<!--WINNER:.*?-->/, winnerStr)
                : `${updatedDesc}\n${winnerStr}`;
            }

            await supabase
              .from('events')
              .update({
                description: updatedDesc,
                winner_team: calculatedWinner || currentEv.winner_team
              })
              .eq('id', forceModalEventId);
          }
        } catch (clientErr) {
          console.warn('Client Supabase direct update exception in force scores:', clientErr);
        }
      }

      const userIdHeader = user?.steamId || user?.uid || user?.id || user?.discordId || '';
      const res = await fetch('/api/admin/force-event-scores', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': userIdHeader,
          'x-steam-id': user?.steamId || '',
          'x-discord-id': user?.discordId || ''
        },
        body: JSON.stringify({
          eventId: forceModalEventId,
          teamTotals: cleanedTeamTotals,
          userScores: cleanedUserScores,
          winnerTeam: calculatedWinner,
          userId: userIdHeader,
          adminId: userIdHeader
        })
      });

      let updatedSnapshotObj: any = null;
      if (res.ok) {
        const data = await res.json();
        updatedSnapshotObj = data.snapshot;
      }

      setForceScoresModalOpen(false);

      // Create synthetic updated event object for immediate UI responsiveness
      const targetEvtIndex = events.findIndex((e: any) => e.id === forceModalEventId);
      if (targetEvtIndex !== -1) {
        const updatedEvts = [...events];
        const oldEvt = updatedEvts[targetEvtIndex];
        const newSnap = updatedSnapshotObj || {
          teamTotals: cleanedTeamTotals,
          userScores: cleanedUserScores,
          forcedByAdmin: true,
          winnerTeam: calculatedWinner || oldEvt.winner_team
        };
        const updatedEvt = {
          ...oldEvt,
          winner_team: calculatedWinner || oldEvt.winner_team,
          snapshot: newSnap,
          description: oldEvt.description
            ? (oldEvt.description.includes('<!--EVENT_SCORES:')
                ? oldEvt.description.replace(/<!--EVENT_SCORES:.*?-->/s, `<!--EVENT_SCORES:${JSON.stringify(newSnap)}-->`)
                : `${oldEvt.description}\n<!--EVENT_SCORES:${JSON.stringify(newSnap)}-->`)
            : `<!--EVENT_SCORES:${JSON.stringify(newSnap)}-->`
        };
        updatedEvts[targetEvtIndex] = updatedEvt;
        setEvents(updatedEvts);

        // Update active view immediately
        const localData = buildPreviousEventDataFromSnapshot(updatedEvt);
        if (localData) {
          setPreviousEventData(localData);
        }
      }
      
      fetchPreviousEventLeaderboard(forceModalEventId);
      fetchUsers();
      fetchAdjustments();

      // Refetch events from backend to ensure consistent state
      fetch('/api/events')
        .then(async r => {
          if (r.ok && r.headers.get('content-type')?.includes('application/json')) {
            return r.json();
          }
          return [];
        })
        .then(evts => {
          if (Array.isArray(evts)) {
            const uniqueMap = new Map();
            evts.forEach(e => { if (e?.id && !uniqueMap.has(e.id)) uniqueMap.set(e.id, e); });
            const allEvts = Array.from(uniqueMap.values());
            setEvents(allEvts);
            const active = allEvts.find((e: any) => e.is_active);
            if (active) setActiveEvent(active);
            const targetEvt = allEvts.find((e: any) => e.id === forceModalEventId);
            if (targetEvt && !targetEvt.is_active) {
              fetchPreviousEventLeaderboard(targetEvt.id, allEvts);
            }
          }
        })
        .catch(() => {});

      setAdminPopupMsg({
        title: 'Scores Forced Successfully',
        message: `Scores for ${forceModalEventTitle || 'Event'} have been locked to exact forced values. 0 user notifications were sent.`
      });
    } catch (err: any) {
      console.error('Error forcing scores:', err);
      alert(`Failed to force scores: ${err.message}`);
    } finally {
      setIsSavingForcedScores(false);
    }
  };

  const fetchUsers = React.useCallback(async () => {
    try {
      const res = await fetch('/api/leaderboard/users');
      const contentType = res.headers.get('content-type');
      if (res.ok && contentType && contentType.includes('application/json')) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          setUsers(data);
          setLoading(false);
          return;
        }
      }
    } catch (err) {
      console.warn('Failed to fetch /api/leaderboard/users, attempting direct query fallback:', err);
    }

    if (isSupabaseConfigured && supabase) {
      try {
        const { data: profiles, error } = await supabase
          .from('profiles')
          .select('steamid, steam_name, steam_avatar, discord_id, discord_name, discord_avatar, active_avatar, team, status, points, role, id');

        if (error) throw error;

        // Fetch active event
        const { data: activeEvents } = await supabase
          .from('events')
          .select('*')
          .eq('is_active', true)
          .limit(1);

        const currentActive = activeEvents?.[0];

        // Fetch user event teams
        let uetMap = new Map<string, string>();
        if (currentActive?.id) {
          const { data: uets } = await supabase
            .from('user_event_teams')
            .select('steamid, team')
            .eq('event_id', currentActive.id);
          (uets || []).forEach((u: any) => {
            if (u.steamid && u.team && u.team !== 'none') {
              uetMap.set(String(u.steamid).trim(), u.team);
            }
          });
        }

        // Fetch verified submissions for the active event (filtered in DB & paginated)
        const { data: allSubs } = await fetchAllRows((from, to) => {
          let q = supabase!
            .from('submissions')
            .select('user_id, points, calculated_score, game_name, status, platform, event_id')
            .range(from, to);
          if (currentActive?.id) {
            q = q.eq('event_id', currentActive.id);
          }
          return q;
        });

        const { data: allScreenshots } = await supabase
          .from('screenshot_submissions')
          .select('user_id');

        const validScreenshotsCount: Record<string, number> = {};
        (allScreenshots || []).forEach((sc: any) => {
          const rawId = String(sc.user_id || '').trim();
          const cleanId = rawId.startsWith('discord_') ? rawId.replace('discord_', '') : rawId;
          validScreenshotsCount[cleanId] = (validScreenshotsCount[cleanId] || 0) + 1;
        });

        const profilePoints = new Map<string, number>();
        const screenshotPointsSeen: Record<string, number> = {};

        (allSubs || []).forEach((sub: any) => {
          if (!sub.user_id || sub.user_id === 'system_notification' || String(sub.user_id).startsWith('team_pts_')) return;
          if (sub.game_name === 'Event Update') return;
          const isVerified = sub.status === 'verified' || sub.status === 'approved' || !sub.status;
          if (!isVerified) return;
          if (currentActive && (!sub.event_id || String(sub.event_id) !== String(currentActive.id))) return;

          const rawId = String(sub.user_id || '').trim();
          const cleanId = rawId.startsWith('discord_') ? rawId.replace('discord_', '') : rawId;

          const isScreenshot = sub.platform === 'Screenshot Event' || 
            (sub.game_name && sub.game_name.includes('Screenshot Contest Submission')) ||
            (sub.game_name && sub.game_name.includes('Screenshot Submission'));

          if (isScreenshot) {
            const allowed = validScreenshotsCount[cleanId] || 0;
            const seen = screenshotPointsSeen[cleanId] || 0;
            if (seen >= allowed) return;
            screenshotPointsSeen[cleanId] = seen + 1;
          }

          const pts = Math.round(Number(sub.points !== undefined && sub.points !== null ? sub.points : sub.calculated_score) || 0);
          profilePoints.set(cleanId, (profilePoints.get(cleanId) || 0) + pts);
          profilePoints.set(rawId, (profilePoints.get(rawId) || 0) + pts);
        });

        // Fetch team adjustments for the active event (filtered in DB & paginated)
        const { data: adjs } = await fetchAllRows((from, to) => {
          let q = supabase!
            .from('team_adjustments')
            .select('user_id, points, event_id')
            .range(from, to);
          if (currentActive?.id) {
            q = q.eq('event_id', currentActive.id);
          }
          return q;
        });

        (adjs || []).forEach((adj: any) => {
          if (!adj.user_id || String(adj.user_id).startsWith('team_pts_')) return;
          if (currentActive && (!adj.event_id || String(adj.event_id) !== String(currentActive.id))) return;
          const pts = Math.round(Number(adj.points) || 0);
          const rawId = String(adj.user_id || '').trim();
          const cleanId = rawId.startsWith('discord_') ? rawId.replace('discord_', '') : rawId;
          profilePoints.set(cleanId, (profilePoints.get(cleanId) || 0) + pts);
          profilePoints.set(rawId, (profilePoints.get(rawId) || 0) + pts);
        });

        const transformed = (profiles || []).map((u: any) => {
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

          const candidatePoints = [
            sid ? profilePoints.get(sid) : undefined,
            did ? profilePoints.get(did) : undefined,
            cleanDid ? profilePoints.get(cleanDid) : undefined,
            cleanDid ? profilePoints.get(`discord_${cleanDid}`) : undefined,
            uid ? profilePoints.get(uid) : undefined
          ].filter((p): p is number => p !== undefined);

          // Zero-carryover: If user has no verified points in this active event, score is strictly 0
          const livePts = candidatePoints.length > 0 ? candidatePoints[0] : 0;

          return {
            ...u,
            team: effectiveTeam,
            steam_avatar: (u.active_avatar === 'discord' && u.discord_avatar) ? u.discord_avatar : (u.steam_avatar || u.discord_avatar || ''),
            points: livePts
          };
        }).filter((u: any) => (u.team && u.team !== 'none') || u.points > 0)
        .sort((a: any, b: any) => b.points - a.points);

        setUsers(transformed);
        setLoading(false);
        return;
      } catch (err) {
        console.warn('Direct Supabase fetch for users failed:', err);
      }
    }

    setLoading(false);
  }, []);

  const fetchAdjustments = React.useCallback(async () => {
    const actEvId = activeEvent?.id || events.find((e: any) => e.is_active)?.id;
    const url = actEvId ? `/api/team-adjustments?eventId=${actEvId}` : '/api/team-adjustments';
    fetch(url)
      .then(res => res.json())
      .then(data => {
        setAdjustments(Array.isArray(data) ? data : []);
      })
      .catch(err => {
        console.error('Failed to fetch team adjustments:', err);
      });
  }, [activeEvent?.id, events]);

  const fetchPreviousEventLeaderboard = React.useCallback(async (eventId: string, currentEventsList?: any[]) => {
    if (!eventId) return;
    setLoadingPrevious(true);
    const evtsList = currentEventsList || eventsRef.current;
    const targetEvt = evtsList.find((e: any) => e.id === eventId);

    // 1. Immediately compute and display local snapshot data if present so user sees instant accurate state
    const localData = targetEvt ? buildPreviousEventDataFromSnapshot(targetEvt, usersRef.current) : null;
    if (localData && (localData.standings.some((s: any) => s.points > 0) || localData.topUsers.length > 0)) {
      setPreviousEventData(localData);
    }

    try {
      const res = await fetch(`/api/leaderboard/event/${eventId}`);
      if (res.ok) {
        const data = await res.json();
        if (data && data.standings) {
          const apiPointsSum = (data.standings || []).reduce((acc: number, s: any) => acc + (Number(s.points) || 0), 0);
          const localPointsSum = (localData?.standings || []).reduce((acc: number, s: any) => acc + (Number(s.points) || 0), 0);

          let finalStandings = data.standings || [];
          let finalTopUsers = data.topUsers || [];
          let finalTotalParticipants = data.totalParticipants || finalTopUsers.length || 0;
          const finalWinner = data.event?.winner_team || localData?.event?.winner_team || targetEvt?.winner_team;

          // If local snapshot has higher/verified points (e.g. from forced scores or snapshot), preserve snapshot
          if (localPointsSum > apiPointsSum && localData?.standings) {
            finalStandings = localData.standings;
            if (localData.topUsers && localData.topUsers.length > 0) {
              finalTopUsers = localData.topUsers;
              finalTotalParticipants = localData.totalParticipants;
            }
          }

          const eventObj = {
            ...(targetEvt || {}),
            ...(data.event || {}),
            winner_team: finalWinner
          };

          setPreviousEventData({
            ...data,
            event: eventObj,
            standings: finalStandings,
            topUsers: finalTopUsers,
            totalParticipants: finalTotalParticipants,
            adjustments: data.adjustments || []
          });
          setLoadingPrevious(false);
          return;
        }
      }
    } catch (err) {
      console.warn('API fetch for previous event leaderboard failed:', err);
    }

    if (localData) {
      setPreviousEventData(localData);
      setLoadingPrevious(false);
      return;
    }

    // Safe default fallback
    setPreviousEventData({
      event: targetEvt || { id: eventId, title: 'Previous Event', is_active: false },
      standings: [
        { team: 'blue', points: 0, members: 0, rank: 1 },
        { team: 'purple', points: 0, members: 0, rank: 2 },
        { team: 'green', points: 0, members: 0, rank: 3 },
        { team: 'red', points: 0, members: 0, rank: 4 }
      ],
      topUsers: [],
      totalParticipants: 0,
      adjustments: []
    });
    setLoadingPrevious(false);
  }, [buildPreviousEventDataFromSnapshot]);

  React.useEffect(() => {
    fetchUsers();
    fetchAdjustments();

    // Fetch all events for active check & previous events list
    const loadEvents = async () => {
      if (isSupabaseConfigured && supabase) {
        try {
          const { data, error } = await supabase
            .from('events')
            .select('*')
            .order('start_date', { ascending: true });

          if (!error && data && Array.isArray(data)) {
            setEvents(data);
            const active = data.find((e: any) => e.is_active);
            setActiveEvent(active);

            const pastEvts = [...data.filter((e: any) => !e.is_active)].sort((a: any, b: any) => parseEventNumber(a) - parseEventNumber(b));
            if (pastEvts.length > 0) {
              const lastPast = pastEvts[pastEvts.length - 1];
              setSelectedPreviousEventId(lastPast.id);
            }
            setLoadingEvent(false);
            return;
          }
        } catch (err) {
          console.warn('Direct Supabase fetch for events failed:', err);
        }
      }

      fetch('/api/events')
        .then(async res => {
          if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
            return res.json();
          }
          return [];
        })
        .then(data => {
          const allEvts = Array.isArray(data) ? data : [];
          setEvents(allEvts);
          
          const active = allEvts.find((e: any) => e.is_active);
          setActiveEvent(active);

          const pastEvts = [...allEvts.filter((e: any) => !e.is_active)].sort((a: any, b: any) => parseEventNumber(a) - parseEventNumber(b));
          if (pastEvts.length > 0) {
            const lastPast = pastEvts[pastEvts.length - 1];
            setSelectedPreviousEventId(lastPast.id);
          }

          setLoadingEvent(false);
        })
        .catch(err => {
          console.warn('Failed to fetch events:', err);
          setLoadingEvent(false);
        });
    };

    loadEvents();

    const handleLeaderboardUpdate = () => {
      fetchUsers();
      fetchAdjustments();
      loadEvents();
    };

    window.addEventListener('leaderboard-updated', handleLeaderboardUpdate);

    if (!isSupabaseConfigured) {
      return () => {
        window.removeEventListener('leaderboard-updated', handleLeaderboardUpdate);
      };
    }

    // Subscribe to real-time updates for profiles, submissions, screenshot_submissions, adjustments, and events
    const channel = supabase
      .channel('leaderboard-realtime')
      .on('postgres_changes', { 
        event: '*', 
        schema: 'public', 
        table: 'profiles' 
      }, () => {
        fetchUsers();
      })
      .on('postgres_changes', { 
        event: '*', 
        schema: 'public', 
        table: 'submissions' 
      }, () => {
        fetchUsers();
        fetchAdjustments();
      })
      .on('postgres_changes', { 
        event: '*', 
        schema: 'public', 
        table: 'screenshot_submissions' 
      }, () => {
        fetchUsers();
        fetchAdjustments();
      })
      .on('postgres_changes', { 
        event: '*', 
        schema: 'public', 
        table: 'team_adjustments' 
      }, () => {
        fetchUsers();
        fetchAdjustments();
      })
      .on('postgres_changes', { 
        event: '*', 
        schema: 'public', 
        table: 'events' 
      }, () => {
        loadEvents();
        fetchUsers();
        fetchAdjustments();
      })
      .subscribe();

    return () => {
      window.removeEventListener('leaderboard-updated', handleLeaderboardUpdate);
      supabase.removeChannel(channel);
    };
  }, []); // Run once on component mount

  const isScoresHiddenByEvent = !!activeEvent?.hide_scores;
  const [adminShowScores, setAdminShowScores] = React.useState(() => {
    try {
      return localStorage.getItem('admin_show_hidden_scores') === 'true';
    } catch {
      return false;
    }
  });

  const handleToggleAdminShowScores = () => {
    setAdminShowScores(prev => {
      const next = !prev;
      try {
        localStorage.setItem('admin_show_hidden_scores', String(next));
      } catch {}
      return next;
    });
  };

  // If scores are hidden for members by event, but an admin toggles "show scores (admin only view)", reveal them to admin
  const hideScores = isScoresHiddenByEvent && !(isAdmin && adminShowScores);

  const activeEventSnapshot = React.useMemo(() => {
    return getEventSnapshot(activeEvent);
  }, [activeEvent]);

  const safeUsers = React.useMemo(() => {
    if (!Array.isArray(users)) return [];

    return users.map(u => {
      const uSteamId = String(u.steamid || u.steamId || '');
      const uDiscordId = String(u.discord_id || u.discordId || '');
      const uUid = String(u.uid || u.id || '');

      // Check if user has an explicit forced score in active event snapshot
      if (activeEventSnapshot?.forcedByAdmin && activeEventSnapshot?.userScores) {
        const candidateIds = [uSteamId, uDiscordId, `discord_${uDiscordId}`, uUid].filter(Boolean);
        for (const cid of candidateIds) {
          if (activeEventSnapshot.userScores[cid] !== undefined) {
            return {
              ...u,
              points: Number(activeEventSnapshot.userScores[cid]) || 0
            };
          }
        }
      }

      const userAdjs = (adjustments || []).filter(a => {
        const adjUserId = String(a.user_id || a.userId || '');
        if (adjUserId.startsWith('team_pts_')) return false;
        if (activeEvent?.id && a.event_id && String(a.event_id) !== String(activeEvent.id)) return false;
        return Boolean(
          (uSteamId && adjUserId === uSteamId) ||
          (uDiscordId && (adjUserId === uDiscordId || adjUserId === `discord_${uDiscordId}`)) ||
          (uUid && adjUserId === uUid)
        );
      });

      const adjPtsSum = userAdjs.reduce((sum, a) => sum + Number(a.points || a.calculated_score || 0), 0);
      const allSnapshotZeros = activeEventSnapshot?.teamTotals && Object.values(activeEventSnapshot.teamTotals).every(v => Number(v) === 0);
      const displayPoints = (allSnapshotZeros && adjPtsSum === 0) ? 0 : Math.max(Number(u.points || 0), adjPtsSum);

      return {
        ...u,
        points: displayPoints
      };
    }).sort((a, b) => {
      if (hideScores) {
        return (a.steam_name || '').localeCompare(b.steam_name || '');
      }
      return (Number(b.points) || 0) - (Number(a.points) || 0);
    });
  }, [users, adjustments, hideScores, activeEventSnapshot, activeEvent?.id]);

  const filteredUsers = React.useMemo(() => {
    return safeUsers.map((u, originalRankIndex) => ({ ...u, originalRank: originalRankIndex + 1 })).filter(u => {
      const matchesTeam = teamFilter === 'all' || u.team === teamFilter;
      const nameStr = (u.steam_name || u.steamName || '').toLowerCase();
      const discordStr = (u.discord_name || u.discordName || '').toLowerCase();
      const idStr = String(u.steamid || u.steamId || '').toLowerCase();
      const statusStr = (u.status || '').toLowerCase();
      const query = searchQuery.toLowerCase().trim();
      
      const matchesSearch = !query || 
        nameStr.includes(query) || 
        discordStr.includes(query) || 
        idStr.includes(query) || 
        statusStr.includes(query);

      return matchesTeam && matchesSearch;
    });
  }, [safeUsers, teamFilter, searchQuery]);

  const filteredPreviousUsers = React.useMemo(() => {
    if (!previousEventData?.topUsers) return [];
    return previousEventData.topUsers.filter((u: any) => {
      const matchesTeam = prevTeamFilter === 'all' || u.team === prevTeamFilter;
      const nameStr = (u.steam_name || '').toLowerCase();
      const discordStr = (u.discord_name || '').toLowerCase();
      const idStr = String(u.steamid || '').toLowerCase();
      const statusStr = (u.status || '').toLowerCase();
      const query = prevSearchQuery.toLowerCase().trim();

      const matchesSearch = !query || 
        nameStr.includes(query) || 
        discordStr.includes(query) || 
        idStr.includes(query) || 
        statusStr.includes(query);

      return matchesTeam && matchesSearch;
    });
  }, [previousEventData, prevTeamFilter, prevSearchQuery]);

  const getTeamAdjustmentPoints = (teamName: string) => {
    return adjustments
      .filter(a => {
        if (a.user_id !== `team_pts_${teamName}`) return false;
        if (activeEvent?.id && a.event_id && String(a.event_id) !== String(activeEvent.id)) return false;
        return true;
      })
      .reduce((acc, a) => acc + Number(a.points || 0), 0);
  };

  const standings = [
    {
      team: 'blue',
      points: (activeEventSnapshot?.teamTotals?.blue !== undefined && activeEventSnapshot?.teamTotals?.blue !== null)
        ? Number(activeEventSnapshot.teamTotals.blue)
        : safeUsers.filter(u => u.team === 'blue').reduce((acc, u) => acc + Number(u.points || 0), 0) + getTeamAdjustmentPoints('blue'),
      members: safeUsers.filter(u => u.team === 'blue').length,
      rank: 1
    },
    {
      team: 'purple',
      points: (activeEventSnapshot?.teamTotals?.purple !== undefined && activeEventSnapshot?.teamTotals?.purple !== null)
        ? Number(activeEventSnapshot.teamTotals.purple)
        : safeUsers.filter(u => u.team === 'purple').reduce((acc, u) => acc + Number(u.points || 0), 0) + getTeamAdjustmentPoints('purple'),
      members: safeUsers.filter(u => u.team === 'purple').length,
      rank: 2
    },
    {
      team: 'green',
      points: (activeEventSnapshot?.teamTotals?.green !== undefined && activeEventSnapshot?.teamTotals?.green !== null)
        ? Number(activeEventSnapshot.teamTotals.green)
        : safeUsers.filter(u => u.team === 'green').reduce((acc, u) => acc + Number(u.points || 0), 0) + getTeamAdjustmentPoints('green'),
      members: safeUsers.filter(u => u.team === 'green').length,
      rank: 3
    },
    {
      team: 'red',
      points: (activeEventSnapshot?.teamTotals?.red !== undefined && activeEventSnapshot?.teamTotals?.red !== null)
        ? Number(activeEventSnapshot.teamTotals.red)
        : safeUsers.filter(u => u.team === 'red').reduce((acc, u) => acc + Number(u.points || 0), 0) + getTeamAdjustmentPoints('red'),
      members: safeUsers.filter(u => u.team === 'red').length,
      rank: 4
    },
  ].sort((a, b) => hideScores ? a.team.localeCompare(b.team) : b.points - a.points).map((s, i) => ({ ...s, rank: i + 1 }));

  const previousEvents = React.useMemo(() => {
    const past = (events || []).filter((e: any) => !e.is_active);
    return [...past].sort((a, b) => parseEventNumber(a) - parseEventNumber(b));
  }, [events]);

  if (loading || loadingEvent) {
    return (
      <div className="p-8 text-center min-h-[60vh] flex flex-col items-center justify-center gap-3">
        <Loader2 className={cn("animate-spin", theme.text)} size={32} />
        <span className="text-sm opacity-50 font-medium tracking-wide">Loading standings and settings...</span>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-8 max-w-6xl mx-auto flex flex-col gap-6 md:gap-8">
      {/* Submenu Navigation Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b dark:border-white/10 border-black/10 pb-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2.5">
            <Trophy className={theme.text} size={28} />
            Leaderboards
          </h1>
          <p className="text-xs opacity-60 mt-1">View team standings and top user rankings.</p>
        </div>

        <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-zinc-900/90 p-1.5 rounded-2xl border dark:border-white/10 border-black/10 shrink-0 w-full sm:w-auto">
          <button
            onClick={() => setActiveTab('current')}
            className={cn(
              "flex-1 sm:flex-none px-5 py-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2",
              activeTab === 'current'
                ? cn("bg-white dark:bg-[#181818] shadow-md dark:shadow-none dark:text-white text-slate-900", theme.border)
                : "text-slate-500 dark:text-white/40 hover:text-slate-900 dark:hover:text-white"
            )}
          >
            <Trophy size={14} className={activeTab === 'current' ? theme.text : ''} />
            Current Event
            {activeEvent && (
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            )}
          </button>
          
          <button
            onClick={() => {
              setActiveTab('previous');
              if (previousEvents.length > 0) {
                const currentSelectedExists = previousEvents.some((e: any) => e.id === selectedPreviousEventId);
                const targetId = (currentSelectedExists && selectedPreviousEventId) ? selectedPreviousEventId : previousEvents[previousEvents.length - 1].id;
                setSelectedPreviousEventId(targetId);
                if (!previousEventData || previousEventData.event?.id !== targetId) {
                  fetchPreviousEventLeaderboard(targetId);
                }
              }
            }}
            className={cn(
              "flex-1 sm:flex-none px-5 py-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2",
              activeTab === 'previous'
                ? cn("bg-white dark:bg-[#181818] shadow-md dark:shadow-none dark:text-white text-slate-900", theme.border)
                : "text-slate-500 dark:text-white/40 hover:text-slate-900 dark:hover:text-white"
            )}
          >
            <History size={14} className={activeTab === 'previous' ? theme.text : ''} />
            Previous Events
            {previousEvents.length > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-sky-500/20 text-sky-400 border border-sky-500/30">
                {previousEvents.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* TAB 1: CURRENT EVENT LEADERBOARD */}
      {activeTab === 'current' && (
        <div className="flex flex-col gap-8 md:gap-12">
          <section>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-xl font-bold">Team Standings</h2>
                <p className="text-xs opacity-60">Real-time competition progress for active event.</p>
              </div>
              <div className="flex items-center gap-2">
                {activeEvent && isAdmin && (
                  <>
                    {/* Desktop direct action buttons */}
                    <div className="hidden sm:flex items-center gap-2">
                      {isScoresHiddenByEvent && (
                        <button
                          type="button"
                          onClick={handleToggleAdminShowScores}
                          className={cn(
                            "px-3 py-1.5 rounded-full text-xs font-bold border flex items-center gap-1.5 transition-all cursor-pointer",
                            adminShowScores
                              ? "bg-amber-500/20 text-amber-300 border-amber-500/50 shadow-sm shadow-amber-500/20 ring-1 ring-amber-500/30"
                              : "bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border-indigo-500/40"
                          )}
                          title="Toggle score visibility for admins"
                        >
                          {adminShowScores ? <Eye size={13} className="text-amber-400" /> : <EyeOff size={13} className="text-indigo-400" />}
                          <span>show scores (admin only view)</span>
                          <span className={cn(
                            "text-[9px] px-1.5 py-0.5 rounded font-black uppercase tracking-wider",
                            adminShowScores ? "bg-amber-500/30 text-amber-200" : "bg-indigo-500/30 text-indigo-200"
                          )}>
                            {adminShowScores ? 'ON' : 'OFF'}
                          </span>
                        </button>
                      )}
                      <button
                        onClick={() => handleResyncEventScores(activeEvent.id, activeEvent.title)}
                        disabled={resyncingEventId === activeEvent.id}
                        className="px-3 py-1.5 rounded-full text-xs font-bold bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 border border-sky-500/30 flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                        title="Re-sync current event scores from snapshot data & verified submissions"
                      >
                        <RotateCw size={13} className={cn(resyncingEventId === activeEvent.id && "animate-spin")} />
                        <span>{resyncingEventId === activeEvent.id ? 'Re-syncing...' : 'Re-sync Scores'}</span>
                      </button>
                      <button
                        onClick={() => openForceScoresModal(activeEvent.id, activeEvent.title)}
                        className={cn("px-3 py-1.5 rounded-full text-xs font-bold border flex items-center gap-1.5 transition-all cursor-pointer", theme.secondary, theme.text, theme.border)}
                        title="Force & lock exact score numbers for this event"
                      >
                        <Sparkles size={13} />
                        <span>Force Scores Mode</span>
                      </button>
                    </div>

                    {/* Mobile Admin Gear Button */}
                    <div className="sm:hidden relative" ref={mobileAdminMenuRef}>
                      <button
                        onClick={() => setShowMobileAdminMenu(!showMobileAdminMenu)}
                        className={cn(
                          "p-2 rounded-xl border transition-all cursor-pointer flex items-center justify-center shadow-sm",
                          showMobileAdminMenu
                            ? "bg-sky-500/20 text-sky-400 border-sky-500/40"
                            : "bg-black/5 dark:bg-white/5 border-black/10 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                        )}
                        title="Admin Leaderboard Tools"
                        aria-label="Admin Tools"
                      >
                        <Settings size={18} />
                      </button>

                      {showMobileAdminMenu && (
                        <div className="absolute right-0 top-full mt-2 w-64 p-2 rounded-2xl dark:bg-[#151515] bg-white border border-black/10 dark:border-white/10 shadow-2xl z-50 flex flex-col gap-1 animate-in fade-in zoom-in-95 duration-150">
                          <div className="px-3 py-1 text-[10px] font-black uppercase tracking-wider text-slate-400 dark:text-white/40 border-b border-black/5 dark:border-white/5">
                            Admin Tools
                          </div>
                          {isScoresHiddenByEvent && (
                            <button
                              type="button"
                              onClick={() => {
                                setShowMobileAdminMenu(false);
                                handleToggleAdminShowScores();
                              }}
                              className={cn(
                                "w-full text-left px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer",
                                adminShowScores
                                  ? "text-amber-300 bg-amber-500/10 hover:bg-amber-500/20"
                                  : "text-indigo-300 hover:bg-indigo-500/10"
                              )}
                            >
                              <div className="flex items-center gap-2">
                                {adminShowScores ? <Eye size={14} className="text-amber-400" /> : <EyeOff size={14} className="text-indigo-400" />}
                                <span>show scores (admin only view)</span>
                              </div>
                              <span className={cn(
                                "text-[9px] px-1.5 py-0.5 rounded font-black uppercase tracking-wider",
                                adminShowScores ? "bg-amber-500/30 text-amber-200" : "bg-indigo-500/30 text-indigo-200"
                              )}>
                                {adminShowScores ? 'ON' : 'OFF'}
                              </span>
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setShowMobileAdminMenu(false);
                              handleResyncEventScores(activeEvent.id, activeEvent.title);
                            }}
                            disabled={resyncingEventId === activeEvent.id}
                            className="w-full text-left px-3 py-2 rounded-xl text-xs font-bold text-sky-400 hover:bg-sky-500/10 flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <RotateCw size={14} className={cn(resyncingEventId === activeEvent.id && "animate-spin")} />
                            <span>{resyncingEventId === activeEvent.id ? 'Re-syncing...' : 'Resync Scores'}</span>
                          </button>
                          <button
                            onClick={() => {
                              setShowMobileAdminMenu(false);
                              openForceScoresModal(activeEvent.id, activeEvent.title);
                            }}
                            className={cn("w-full text-left px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer hover:bg-black/5 dark:hover:bg-white/5", theme.text)}
                          >
                            <Sparkles size={14} />
                            <span>Force Scores Mode</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}
                {activeEvent && (
                  <span className={cn("text-xs font-black px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-full border truncate max-w-[130px] sm:max-w-none", theme.bg + "/10", theme.border, theme.text)}>
                    {activeEvent.title}
                  </span>
                )}
              </div>
            </div>

            {resyncSuccessMsg && (
              <div className="mb-6 p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-bold flex items-center gap-2.5 shadow-sm animate-in fade-in">
                <CheckCircle size={18} className="shrink-0" />
                <span>{resyncSuccessMsg}</span>
              </div>
            )}

            {isScoresHiddenByEvent && !isAdmin && (
              <div className="mb-8 p-4 rounded-xl bg-indigo-500/10 border border-indigo-500/25 text-indigo-400 font-bold text-center text-sm tracking-wide shadow-sm animate-in fade-in">
                Leaderboard is hidden!
              </div>
            )}

            {isScoresHiddenByEvent && isAdmin && (
              <div className={cn(
                "mb-8 p-4 rounded-xl border font-bold flex flex-col sm:flex-row items-center justify-between gap-3 text-sm tracking-wide shadow-sm transition-all animate-in fade-in",
                adminShowScores
                  ? "bg-amber-500/10 border-amber-500/30 text-amber-300"
                  : "bg-indigo-500/10 border-indigo-500/25 text-indigo-400"
              )}>
                <div className="flex items-center gap-2.5">
                  {adminShowScores ? <Eye size={18} className="text-amber-400 shrink-0" /> : <EyeOff size={18} className="text-indigo-400 shrink-0" />}
                  <span>
                    {adminShowScores
                      ? "Leaderboard is hidden for regular members · Viewing via Admin Only View"
                      : "Leaderboard is currently hidden for members"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleToggleAdminShowScores}
                  className={cn(
                    "px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer shadow shrink-0",
                    adminShowScores
                      ? "bg-amber-500 hover:bg-amber-400 text-black shadow-amber-500/20"
                      : "bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/20"
                  )}
                >
                  {adminShowScores ? <EyeOff size={14} /> : <Eye size={14} />}
                  <span>show scores (admin only view)</span>
                  <span className={cn(
                    "text-[9px] px-1.5 py-0.5 rounded font-black",
                    adminShowScores ? "bg-black/20 text-black" : "bg-white/20 text-white"
                  )}>
                    {adminShowScores ? 'ON' : 'OFF'}
                  </span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
              {standings.map((s) => (
                <div 
                  key={s.team}
                  className={cn(
                    "p-5 md:p-6 rounded-2xl border dark:bg-[#111111] bg-white flex flex-col items-center justify-between gap-4 shadow-lg transition-all hover:scale-[1.01]",
                    TEAM_COLORS[s.team as Team].border
                  )}
                >
                  <div className="flex flex-col items-center gap-4 w-full">
                    <div className="w-10 h-10 md:w-12 md:h-12 flex items-center justify-center dark:bg-black/40 bg-slate-50 rounded-xl font-bold text-lg md:text-xl border border-black/5 dark:border-white/5 shrink-0">
                       {hideScores ? '—' : (s.rank === 1 ? '🥇' : s.rank === 2 ? '🥈' : s.rank === 3 ? '🥉' : s.rank)}
                    </div>
                    <div className="text-center">
                      <h3 className={cn("text-lg md:text-xl font-bold capitalize truncate", TEAM_COLORS[s.team as Team].primary)}>
                        Team {s.team}
                      </h3>
                      <div className="flex items-center justify-center gap-2 opacity-50 dark:text-white text-slate-500 text-xs mt-1">
                        <Users size={14} />
                        <span>{s.members} members</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col items-center w-full border-t dark:border-white/5 border-black/5 pt-4">
                    <span className="text-2xl md:text-3xl font-mono font-bold dark:text-white text-slate-800">
                      {hideScores ? '—' : s.points.toLocaleString()}
                    </span>
                    <span className="text-[9px] md:text-[10px] uppercase tracking-widest font-bold opacity-30 mt-1 dark:text-white text-slate-500">Total Points</span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
              <div>
                <h2 className="text-xl font-bold flex items-center gap-3">
                  <Trophy className={theme.text} size={24} />
                  All Members
                </h2>
                <p className="text-xs opacity-60 mt-0.5">Search and filter community members by name, handle, or team.</p>
              </div>

              {/* Search & Team Filter Bar */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative flex-1 sm:w-64 min-w-[200px]">
                  <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-40 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search player, tag, steamid..."
                    className={cn(
                      "w-full pl-9 pr-8 py-2 text-xs rounded-xl dark:bg-[#111111] bg-white border border-black/10 dark:border-white/10 focus:outline-none focus:ring-2 shadow-sm transition-all placeholder:opacity-40",
                      user?.team === 'blue' ? "focus:ring-sky-500/50" :
                      user?.team === 'green' ? "focus:ring-green-500/50" :
                      user?.team === 'red' ? "focus:ring-red-500/50" :
                      user?.team === 'purple' ? "focus:ring-purple-500/50" :
                      "focus:ring-slate-500/50"
                    )}
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-40 hover:opacity-100 transition-opacity p-0.5"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                {/* Team Selector Filter */}
                <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-900/80 p-1 rounded-xl border border-black/5 dark:border-white/5 text-[11px] font-bold">
                  {['all', 'blue', 'purple', 'green', 'red'].map((t) => (
                    <button
                      key={t}
                      onClick={() => setTeamFilter(t)}
                      className={cn(
                        "px-2.5 py-1 rounded-lg capitalize transition-all",
                        teamFilter === t
                          ? t === 'all'
                            ? "bg-white dark:bg-[#1e1e1e] shadow-sm text-slate-900 dark:text-white font-black"
                            : cn("shadow-sm font-black", TEAM_COLORS[t as Team]?.secondary, TEAM_COLORS[t as Team]?.primary, TEAM_COLORS[t as Team]?.border, "border")
                          : "opacity-50 hover:opacity-100"
                      )}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Members Counter */}
            {!loading && (
              <div className="mb-4 flex items-center justify-between text-[11px] font-bold opacity-50 px-1">
                <span>Showing {filteredUsers.length} of {safeUsers.length} members</span>
                {(searchQuery || teamFilter !== 'all') && (
                  <button
                    onClick={() => { setSearchQuery(''); setTeamFilter('all'); }}
                    className={cn("hover:underline flex items-center gap-1 font-bold", theme.text)}
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {loading ? (
                <div className="p-8 text-center opacity-30 col-span-2">Loading...</div>
              ) : filteredUsers.length === 0 ? (
                <div className="p-12 text-center col-span-2 border-2 border-dashed dark:border-white/5 border-black/5 rounded-2xl flex flex-col items-center justify-center gap-2">
                  <Search size={32} className="opacity-20" />
                  <p className="text-sm font-bold opacity-60">No members match your search or filter</p>
                  <p className="text-xs opacity-40">Try searching with a different username, Steam ID, or team faction.</p>
                </div>
              ) : (
                filteredUsers.map((u) => {
                  const uSteamId = String(u.steamid || u.steamId || '');
                  const uDiscordId = String(u.discord_id || u.discordId || '');
                  const uUid = String(u.uid || u.id || '');

                  const userAdjs = adjustments.filter(adj => {
                    const adjUserId = String(adj.user_id || adj.userId || '');
                    const isUserMatch = Boolean(
                      (uSteamId && adjUserId === uSteamId) ||
                      (uDiscordId && (adjUserId === uDiscordId || adjUserId === `discord_${uDiscordId}`)) ||
                      (uUid && adjUserId === uUid)
                    );
                    if (!isUserMatch) return false;

                    // Badges DO NOT carry over to new events!
                    // Only show if earned in the current active event:
                    if (!activeEvent || !activeEvent.id) return false;
                    if (adj.event_id) {
                      return String(adj.event_id) === String(activeEvent.id);
                    }
                    if (activeEvent.start_date && adj.created_at) {
                      const adjTime = new Date(adj.created_at).getTime();
                      const startTime = new Date(activeEvent.start_date).getTime();
                      const endTime = activeEvent.end_date ? new Date(activeEvent.end_date).getTime() : Infinity;
                      return adjTime >= startTime && adjTime <= endTime;
                    }
                    return false;
                  });

                  const hasScreenshotPoints = userAdjs.some(adj => {
                    const g = (adj.game_name || '').toLowerCase().trim();
                    const p = (adj.platform || '').toLowerCase().trim();
                    return g === 'screenshot points' || 
                           p === 'screenshot points' || 
                           g.startsWith('screenshot submission') || 
                           g.startsWith('screenshot contest') || 
                           p === 'screenshot event' ||
                           g.includes('screenshot submission') ||
                           g.includes('screenshot contest submission');
                  });

                  const hasBingoPoints = userAdjs.some(adj => {
                    const g = (adj.game_name || '').toLowerCase().trim();
                    const p = (adj.platform || '').toLowerCase().trim();
                    return g === 'bingo points' || 
                           p === 'bingo points' || 
                           g.startsWith('bingo contest') || 
                           p === 'bingo event' ||
                           g.includes('bingo submission') ||
                           g.includes('bingo contest submission');
                  });

                  return (
                    <div key={u.steamid} className="flex items-center gap-4 p-4 dark:bg-[#111111] bg-white rounded-2xl border border-black/5 dark:border-white/5 group hover:border-black/10 dark:hover:border-white/10 transition-all shadow-sm dark:shadow-none">
                      <div className="text-sm font-bold opacity-30 w-4 dark:text-white text-slate-500">
                        {hideScores ? '—' : u.originalRank}
                      </div>
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          onViewProfile?.(u.steamid || u.steamId || u.discord_id || u.id);
                        }}
                        title="View App Profile"
                        className={cn(
                          "w-12 h-12 rounded-full p-1 border-2 transition-transform hover:scale-110 active:scale-95 cursor-pointer outline-none focus:ring-2 shrink-0", 
                          `focus:${theme.ring}/50`,
                          u.team && u.team !== 'none' ? TEAM_COLORS[u.team as Team]?.border : 'border-white/10'
                        )}
                      >
                        <img src={u.steam_avatar} className="w-full h-full rounded-full object-cover" alt="" referrerPolicy="no-referrer" />
                      </button>
                      <div className="flex-1 overflow-hidden">
                        <div className="flex items-center gap-2 flex-wrap">
                           <a 
                            href={`https://steamcommunity.com/profiles/${u.steamid}`} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className={cn("font-bold truncate transition-colors relative z-10 hover:underline inline-block max-w-full", `hover:${theme.text}`)}
                           >
                            {u.steam_name}
                           </a>
                           {(u.role === 'admin' || u.role === 'admins') && <Shield size={12} className={theme.text} />}
                           {u.discord_name && (
                            <span className={cn("text-[10px] font-bold opacity-80 shrink-0", theme.text)}>@{u.discord_name}</span>
                           )}
                           {u.team && u.team !== 'none' && (
                             <span className={cn(
                               "text-[8px] md:text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0",
                               TEAM_COLORS[u.team as Team]?.secondary,
                               TEAM_COLORS[u.team as Team]?.primary,
                               TEAM_COLORS[u.team as Team]?.border
                             )}>
                                Team {u.team}
                             </span>
                           )}
                           {hasScreenshotPoints && (
                             <span className="text-[8px] md:text-[9px] font-black uppercase tracking-widest bg-emerald-500/10 text-emerald-400 px-2 py-0.5 rounded border border-emerald-500/20 shrink-0">
                               screenshot
                             </span>
                           )}
                           {hasBingoPoints && (
                             <span className="text-[8px] md:text-[9px] font-black uppercase tracking-widest bg-blue-500/10 text-blue-400 px-2 py-0.5 rounded border border-blue-500/20 shrink-0">
                               bingo
                             </span>
                           )}
                        </div>
                        <p className="text-xs opacity-50 italic truncate">"{u.status || 'Chasing achievements...'}"</p>
                      </div>
                      <div className="text-right">
                        <div className={cn(
                          "font-mono font-bold",
                          theme.text
                        )}>
                          {hideScores ? '—' : (u.points || 0)}
                        </div>
                        <div className="text-[10px] uppercase opacity-30 font-bold">Points</div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {adjustments.length > 0 && !hideScores && (
            <section className="mt-8 dark:bg-zinc-950/20 p-6 rounded-3xl border border-black/5 dark:border-white/5 bg-slate-50/50">
              <h2 className="text-xl font-bold mb-6 flex items-center gap-3 dark:text-white text-slate-800">
                <Bell className="text-indigo-400" size={24} />
                Team Point Adjustments log
              </h2>
              <div className="grid grid-cols-1 gap-3">
                {adjustments.map((adj) => {
                  const meta = parseNotesMeta(adj.notes || '');
                  const isUserAdj = !adj.user_id.startsWith('team_pts_');
                  const targetUser = isUserAdj ? users.find(u => {
                    const uSteamId = String(u.steamid || u.steamId || '');
                    const uDiscordId = String(u.discord_id || u.discordId || '');
                    const uUid = String(u.uid || u.id || '');
                    const adjUserId = String(adj.user_id || adj.userId || '');
                    return Boolean(
                      (uSteamId && adjUserId === uSteamId) ||
                      (uDiscordId && (adjUserId === uDiscordId || adjUserId === `discord_${uDiscordId}`)) ||
                      (uUid && adjUserId === uUid)
                    );
                  }) : null;
                  const userName = isUserAdj
                    ? (targetUser?.steam_name || targetUser?.discord_name || adj.user_name || 'Member')
                    : `Team ${adj.user_id.replace('team_pts_', '').toUpperCase()}`;
                  const teamName = isUserAdj ? (targetUser?.team || 'none') : adj.user_id.replace('team_pts_', '');
                  const cleanReason = meta.userNotes || (isUserAdj ? 'No description provided.' : (adj.notes && !adj.notes.startsWith('__META_START__') ? adj.notes : 'Bonus points awarded by Admin'));
                  const gName = (adj.game_name || '').toLowerCase().trim();
                  const pName = (adj.platform || '').toLowerCase().trim();
                  const isScreenshot = gName === 'screenshot points' || 
                                       pName === 'screenshot points' || 
                                       gName.startsWith('screenshot submission') || 
                                       gName.startsWith('screenshot contest') || 
                                       pName === 'screenshot event' ||
                                       gName.includes('screenshot submission') ||
                                       gName.includes('screenshot contest submission');
                  const isBingo = gName === 'bingo points' || 
                                  pName === 'bingo points' || 
                                  gName.startsWith('bingo contest') || 
                                  pName === 'bingo event' ||
                                  gName.includes('bingo submission') ||
                                  gName.includes('bingo contest submission');

                  return (
                    <div key={adj.id} className="p-4 rounded-xl dark:bg-[#111111] bg-white border border-black/5 dark:border-white/5 flex items-center justify-between gap-4 shadow-sm">
                      <div className="flex items-center gap-3">
                        <span className={cn(
                          "font-black tracking-widest text-[10px] uppercase px-2.5 py-1 rounded-lg border shrink-0",
                          TEAM_COLORS[teamName as Team]?.primary || "text-slate-500",
                          TEAM_COLORS[teamName as Team]?.border || "border-slate-500/10",
                          TEAM_COLORS[teamName as Team]?.secondary || "bg-slate-500/5"
                        )}>
                          Team {teamName}
                        </span>
                        <div>
                          <p className="text-sm dark:text-white/80 text-slate-700">
                            {isUserAdj ? (
                              <>
                                Awarded to <span className="font-bold underline underline-offset-2">{userName}</span>: {cleanReason}
                              </>
                            ) : (
                              cleanReason
                            )}
                          </p>
                          {isUserAdj && (
                            <div className="mt-1 flex items-center gap-2">
                              {isScreenshot && (
                                <span className="text-[8px] md:text-[9px] font-black uppercase tracking-widest bg-emerald-500/10 text-emerald-400 px-1.5 py-0.5 rounded border border-emerald-500/20 shrink-0">
                                  screenshot
                                </span>
                              )}
                              {isBingo && (
                                <span className="text-[8px] md:text-[9px] font-black uppercase tracking-widest bg-blue-500/10 text-blue-400 px-1.5 py-0.5 rounded border border-blue-500/20 shrink-0">
                                  bingo
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      <span className={cn(
                        "font-mono font-black text-sm shrink-0 px-3 py-1 rounded-lg",
                        adj.points >= 0 ? "text-emerald-500 bg-emerald-500/5 border border-emerald-500/10" : "text-red-500 bg-red-500/5 border border-red-500/10"
                      )}>
                        {adj.points >= 0 ? `+${adj.points}` : adj.points} pts
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: PREVIOUS EVENTS ARCHIVE */}
      {activeTab === 'previous' && (
        <div className="flex flex-col gap-6 md:gap-8">
          {previousEvents.length === 0 ? (
            <div className="p-12 text-center dark:bg-[#111111] bg-white rounded-3xl border border-dashed dark:border-white/10 border-black/10 flex flex-col items-center justify-center gap-3">
              <History size={40} className="opacity-30" />
              <h3 className="text-lg font-bold">No Previous Events Found</h3>
              <p className="text-xs opacity-50 max-w-md">
                Leaderboards and team standings from previous events will appear here once an event is completed.
              </p>
            </div>
          ) : (
            <>
              {/* Event selector tabs */}
              <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-thin scrollbar-thumb-rounded border-b dark:border-white/5 border-black/5">
                {previousEvents.map((evt, idx) => {
                  const isSelected = selectedPreviousEventId === evt.id;
                  const evtNumber = parseEventNumber(evt, idx);
                  return (
                    <button
                      key={evt.id}
                      onClick={() => {
                        setSelectedPreviousEventId(evt.id);
                        fetchPreviousEventLeaderboard(evt.id);
                      }}
                      className={cn(
                        "px-4 py-2.5 rounded-xl text-xs font-bold transition-all shrink-0 border flex items-center gap-2.5 cursor-pointer",
                        isSelected
                          ? "bg-slate-500/10 border-slate-500/30 text-slate-300 shadow-sm font-black"
                          : "dark:bg-zinc-900/50 bg-slate-100 border-transparent dark:text-white/50 text-slate-600 hover:dark:text-white hover:text-slate-900"
                      )}
                    >
                      <Calendar size={13} />
                      <span>Event #{evtNumber}</span>
                      {evt.winner_team && (
                        <span className={cn(
                          "text-[9px] font-black px-1.5 py-0.5 rounded uppercase tracking-wider",
                          TEAM_COLORS[evt.winner_team as Team]?.secondary || "bg-slate-500/20",
                          TEAM_COLORS[evt.winner_team as Team]?.primary || "text-slate-400"
                        )}>
                          🏆 {evt.winner_team}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Event Details & Standings */}
              {loadingPrevious ? (
                <div className="p-12 text-center flex flex-col items-center justify-center gap-3">
                  <Loader2 className={cn("animate-spin", theme.text)} size={28} />
                  <span className="text-xs opacity-50 font-medium">Loading event leaderboard archive...</span>
                </div>
              ) : !previousEventData ? (
                <div className="p-8 text-center opacity-40 font-bold text-xs uppercase tracking-wider">
                  Select a previous event to view its leaderboard.
                </div>
              ) : (
                <div className="flex flex-col gap-8 md:gap-10 animate-in fade-in duration-200">
                  {/* Event Overview Banner */}
                  <div className="p-6 md:p-8 rounded-3xl dark:bg-[#111111] bg-white border border-black/5 dark:border-white/10 shadow-lg flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
                    <div>
                      <div className="flex items-center gap-2 mb-2">
                        <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-purple-500/10 text-purple-400 border border-purple-500/20">
                          Archived Event Standings
                        </span>
                        {previousEventData.event?.winner_team && (
                          <span className={cn(
                            "px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border flex items-center gap-1",
                            TEAM_COLORS[previousEventData.event.winner_team as Team]?.secondary,
                            TEAM_COLORS[previousEventData.event.winner_team as Team]?.primary,
                            TEAM_COLORS[previousEventData.event.winner_team as Team]?.border
                          )}>
                            <Award size={12} />
                            Winner: Team {previousEventData.event.winner_team}
                          </span>
                        )}
                      </div>
                      <h2 className="text-2xl md:text-3xl font-black">{previousEventData.event?.title || 'Archived Event'}</h2>
                      <p className="text-xs opacity-50 mt-1">
                        Total Participants: <span className="font-bold dark:text-white text-slate-900">{previousEventData.totalParticipants || previousEventData.topUsers?.length || 0} users</span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      {isAdmin && previousEventData?.event && (
                        <>
                          {/* Desktop direct action buttons */}
                          <div className="hidden sm:flex items-center gap-3">
                            <button
                              onClick={() => handleResyncEventScores(previousEventData.event.id, previousEventData.event.title)}
                              disabled={resyncingEventId === previousEventData.event.id}
                              className="px-4 py-2.5 rounded-2xl text-xs font-black bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 border border-sky-500/30 flex items-center gap-2 transition-all disabled:opacity-50 cursor-pointer shadow-sm active:scale-95 shrink-0"
                              title="Re-sync and recalculate event scores from verified submissions and snapshots"
                            >
                              <RotateCw size={14} className={cn(resyncingEventId === previousEventData.event.id && "animate-spin")} />
                              <span>{resyncingEventId === previousEventData.event.id ? 'Re-syncing Scores...' : 'Re-sync Event Scores'}</span>
                            </button>
                            <button
                              onClick={() => openForceScoresModal(previousEventData.event.id, previousEventData.event.title)}
                              className={cn("px-4 py-2.5 rounded-2xl text-xs font-black border flex items-center gap-2 transition-all cursor-pointer shadow-sm active:scale-95 shrink-0", theme.secondary, theme.text, theme.border)}
                              title="Force exact score numbers for this event (Useful for Event #4)"
                            >
                              <Sparkles size={14} />
                              <span>Force Scores Mode</span>
                            </button>
                          </div>

                          {/* Mobile Admin Gear Button */}
                          <div className="sm:hidden relative" ref={prevMobileAdminMenuRef}>
                            <button
                              onClick={() => setShowPrevMobileAdminMenu(!showPrevMobileAdminMenu)}
                              className={cn(
                                "p-2.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-center shadow-sm",
                                showPrevMobileAdminMenu
                                  ? "bg-sky-500/20 text-sky-400 border-sky-500/40"
                                  : "bg-black/5 dark:bg-white/5 border-black/10 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                              )}
                              title="Admin Leaderboard Tools"
                              aria-label="Admin Tools"
                            >
                              <Settings size={20} />
                            </button>

                            {showPrevMobileAdminMenu && (
                              <div className="absolute right-0 top-full mt-2 w-52 p-2 rounded-2xl dark:bg-[#151515] bg-white border border-black/10 dark:border-white/10 shadow-2xl z-50 flex flex-col gap-1 animate-in fade-in zoom-in-95 duration-150">
                                <div className="px-3 py-1 text-[10px] font-black uppercase tracking-wider text-slate-400 dark:text-white/40 border-b border-black/5 dark:border-white/5">
                                  Admin Tools
                                </div>
                                <button
                                  onClick={() => {
                                    setShowPrevMobileAdminMenu(false);
                                    handleResyncEventScores(previousEventData.event.id, previousEventData.event.title);
                                  }}
                                  disabled={resyncingEventId === previousEventData.event.id}
                                  className="w-full text-left px-3 py-2 rounded-xl text-xs font-bold text-sky-400 hover:bg-sky-500/10 flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  <RotateCw size={14} className={cn(resyncingEventId === previousEventData.event.id && "animate-spin")} />
                                  <span>{resyncingEventId === previousEventData.event.id ? 'Re-syncing...' : 'Resync Scores'}</span>
                                </button>
                                <button
                                  onClick={() => {
                                    setShowPrevMobileAdminMenu(false);
                                    openForceScoresModal(previousEventData.event.id, previousEventData.event.title);
                                  }}
                                  className={cn("w-full text-left px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer hover:bg-black/5 dark:hover:bg-white/5", theme.text)}
                                >
                                  <Sparkles size={14} />
                                  <span>Force Scores Mode</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </>
                      )}

                      {previousEventData.event?.winner_team && (
                        <div className={cn(
                          "p-4 rounded-2xl border flex items-center gap-3 shrink-0",
                          TEAM_COLORS[previousEventData.event.winner_team as Team]?.secondary || "bg-slate-500/10",
                          TEAM_COLORS[previousEventData.event.winner_team as Team]?.border || "border-slate-500/20"
                        )}>
                          <div className={cn(
                            "w-10 h-10 rounded-xl flex items-center justify-center text-xl shrink-0",
                            TEAM_COLORS[previousEventData.event.winner_team as Team]?.secondary || "bg-slate-500/20"
                          )}>
                            🏆
                          </div>
                          <div>
                            <div className="text-[10px] font-black uppercase tracking-wider opacity-60">Event Champion</div>
                            <div className={cn("text-base font-black capitalize", TEAM_COLORS[previousEventData.event.winner_team as Team]?.primary)}>
                              Team {previousEventData.event.winner_team}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Team Standings Section */}
                  <section>
                    <div className="mb-6">
                      <h3 className="text-xl font-bold flex items-center gap-2">
                        <Users className={theme.text} size={22} />
                        Team Points (Previous Event)
                      </h3>
                      <p className="text-xs opacity-60 mt-0.5">Total points earned by each team during this event.</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
                      {(previousEventData.standings || []).map((s: any) => {
                        const isWinner = previousEventData.event?.winner_team === s.team;
                        const winnerBg = s.team === 'blue' ? 'bg-sky-500' : s.team === 'green' ? 'bg-green-500' : s.team === 'red' ? 'bg-red-500' : 'bg-purple-500';
                        const winnerRing = s.team === 'blue' ? 'ring-2 ring-sky-500/50 shadow-sky-500/10' : s.team === 'green' ? 'ring-2 ring-green-500/50 shadow-green-500/10' : s.team === 'red' ? 'ring-2 ring-red-500/50 shadow-red-500/10' : 'ring-2 ring-purple-500/50 shadow-purple-500/10';
                        return (
                          <div 
                            key={s.team}
                            className={cn(
                              "p-5 md:p-6 rounded-2xl border dark:bg-[#111111] bg-white flex flex-col items-center justify-between gap-4 shadow-md transition-all relative overflow-hidden",
                              TEAM_COLORS[s.team as Team]?.border || "border-black/5 dark:border-white/5",
                              isWinner && winnerRing
                            )}
                          >
                            {isWinner && (
                              <div className={cn("absolute top-0 right-0 text-black text-[9px] font-black uppercase px-2.5 py-0.5 rounded-bl-xl tracking-wider", winnerBg)}>
                                Winner
                              </div>
                            )}

                            <div className="flex flex-col items-center gap-3 w-full">
                              <div className="w-10 h-10 md:w-12 md:h-12 flex items-center justify-center dark:bg-black/40 bg-slate-50 rounded-xl font-bold text-lg md:text-xl border border-black/5 dark:border-white/5 shrink-0">
                                {s.rank === 1 ? '🥇' : s.rank === 2 ? '🥈' : s.rank === 3 ? '🥉' : s.rank}
                              </div>
                              <div className="text-center">
                                <h4 className={cn("text-lg md:text-xl font-bold capitalize truncate", TEAM_COLORS[s.team as Team]?.primary)}>
                                  Team {s.team}
                                </h4>
                                <div className="flex items-center justify-center gap-1.5 opacity-50 text-xs mt-0.5">
                                  <Users size={12} />
                                  <span>{s.members} members</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-col items-center w-full border-t dark:border-white/5 border-black/5 pt-4">
                              <span className="text-2xl md:text-3xl font-mono font-black dark:text-white text-slate-800">
                                {s.points.toLocaleString()}
                              </span>
                              <span className="text-[9px] uppercase tracking-widest font-bold opacity-40 mt-1 dark:text-white text-slate-500">
                                Total Points
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* All Event Users Section */}
                  <section>
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
                      <div>
                        <h3 className="text-xl font-bold flex items-center gap-2">
                          <Trophy className={theme.text} size={22} />
                          Event User Standings
                        </h3>
                        <p className="text-xs opacity-60 mt-0.5">Individual member standings in this archived event.</p>
                      </div>

                      {/* Search & Team Filter Bar */}
                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="relative flex-1 sm:w-64 min-w-[200px]">
                          <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 opacity-40 pointer-events-none" />
                          <input
                            type="text"
                            value={prevSearchQuery}
                            onChange={(e) => setPrevSearchQuery(e.target.value)}
                            placeholder="Search archived player..."
                            className={cn(
                              "w-full pl-9 pr-8 py-2 text-xs rounded-xl dark:bg-[#111111] bg-white border border-black/10 dark:border-white/10 focus:outline-none focus:ring-2 shadow-sm transition-all placeholder:opacity-40",
                              user?.team === 'blue' ? "focus:ring-sky-500/50" :
                              user?.team === 'green' ? "focus:ring-green-500/50" :
                              user?.team === 'red' ? "focus:ring-red-500/50" :
                              user?.team === 'purple' ? "focus:ring-purple-500/50" :
                              "focus:ring-slate-500/50"
                            )}
                          />
                          {prevSearchQuery && (
                            <button
                              onClick={() => setPrevSearchQuery('')}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-40 hover:opacity-100 transition-opacity p-0.5"
                            >
                              <X size={12} />
                            </button>
                          )}
                        </div>

                        {/* Team Selector Filter */}
                        <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-900/80 p-1 rounded-xl border border-black/5 dark:border-white/5 text-[11px] font-bold">
                          {['all', 'blue', 'purple', 'green', 'red'].map((t) => (
                            <button
                              key={t}
                              onClick={() => setPrevTeamFilter(t)}
                              className={cn(
                                "px-2.5 py-1 rounded-lg capitalize transition-all",
                                prevTeamFilter === t
                                  ? t === 'all'
                                    ? "bg-white dark:bg-[#1e1e1e] shadow-sm text-slate-900 dark:text-white font-black"
                                    : cn("shadow-sm font-black", TEAM_COLORS[t as Team]?.secondary, TEAM_COLORS[t as Team]?.primary, TEAM_COLORS[t as Team]?.border, "border")
                                  : "opacity-50 hover:opacity-100"
                              )}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Members Counter */}
                    {(previousEventData.topUsers || []).length > 0 && (
                      <div className="mb-4 flex items-center justify-between text-[11px] font-bold opacity-50 px-1">
                        <span>Showing {filteredPreviousUsers.length} of {(previousEventData.topUsers || []).length} members</span>
                        {(prevSearchQuery || prevTeamFilter !== 'all') && (
                          <button
                            onClick={() => { setPrevSearchQuery(''); setPrevTeamFilter('all'); }}
                            className={cn("hover:underline flex items-center gap-1 font-bold", theme.text)}
                          >
                            Reset Filters
                          </button>
                        )}
                      </div>
                    )}

                    {(previousEventData.topUsers || []).length === 0 ? (
                      <div className="p-12 text-center rounded-2xl border border-dashed border-black/10 dark:border-white/10 opacity-40 italic font-bold">
                        No user points logged for this event.
                      </div>
                    ) : filteredPreviousUsers.length === 0 ? (
                      <div className="p-12 text-center border-2 border-dashed dark:border-white/5 border-black/5 rounded-2xl flex flex-col items-center justify-center gap-2">
                        <Search size={32} className="opacity-20" />
                        <p className="text-sm font-bold opacity-60">No archived members match your filter</p>
                        <p className="text-xs opacity-40">Try searching with a different name or team.</p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {filteredPreviousUsers.map((u: any) => {
                          const isTop3 = u.rank <= 3;
                          return (
                            <div 
                              key={u.steamid} 
                              className={cn(
                                "flex items-center gap-4 p-4 dark:bg-[#111111] bg-white rounded-2xl border transition-all shadow-sm",
                                isTop3 
                                  ? cn(theme.border, theme.secondary) 
                                  : "border-black/5 dark:border-white/5 hover:border-black/10 dark:hover:border-white/10"
                              )}
                            >
                              {/* Rank badge */}
                              <div className="w-6 flex items-center justify-center shrink-0">
                                {u.rank === 1 ? (
                                  <span className="text-lg">🥇</span>
                                ) : u.rank === 2 ? (
                                  <span className="text-lg">🥈</span>
                                ) : u.rank === 3 ? (
                                  <span className="text-lg">🥉</span>
                                ) : (
                                  <span className="text-xs font-black opacity-40">{u.rank}</span>
                                )}
                              </div>

                              {/* Avatar */}
                              <button 
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onViewProfile?.(u.steamid || u.steamId || u.discord_id || u.id);
                                }}
                                title="View App Profile"
                                className={cn(
                                  "w-12 h-12 rounded-full p-0.5 border-2 transition-transform hover:scale-110 active:scale-95 cursor-pointer outline-none focus:ring-2 shrink-0", 
                                  `focus:${theme.ring}/50`,
                                  u.team && u.team !== 'none' ? TEAM_COLORS[u.team as Team]?.border || 'border-white/10' : 'border-white/10'
                                )}
                              >
                                <img src={u.steam_avatar} className="w-full h-full rounded-full object-cover" alt="" referrerPolicy="no-referrer" />
                              </button>

                              {/* Info */}
                              <div className="flex-1 overflow-hidden">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <a 
                                    href={`https://steamcommunity.com/profiles/${u.steamid}`} 
                                    target="_blank" 
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className={cn("font-bold truncate transition-colors relative z-10 hover:underline inline-block max-w-full text-sm", `hover:${theme.text}`)}
                                  >
                                    {u.steam_name}
                                  </a>
                                  {(u.role === 'admin' || u.role === 'admins') && <Shield size={12} className={theme.text} />}
                                  {u.discord_name && (
                                    <span className={cn("text-[10px] font-bold opacity-80 shrink-0", theme.text)}>@{u.discord_name}</span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 mt-0.5">
                                  {u.team && u.team !== 'none' && (
                                    <span className={cn(
                                      "text-[9px] font-black uppercase px-2 py-0.5 rounded border tracking-wider",
                                      TEAM_COLORS[u.team as Team]?.secondary,
                                      TEAM_COLORS[u.team as Team]?.primary,
                                      TEAM_COLORS[u.team as Team]?.border
                                    )}>
                                      Team {u.team}
                                    </span>
                                  )}
                                  {u.status && (
                                    <p className="text-[11px] opacity-40 italic truncate max-w-[150px]">"{u.status}"</p>
                                  )}
                                </div>
                              </div>

                              {/* Points */}
                              <div className="text-right shrink-0">
                                <div className={cn(
                                  "font-mono font-black text-base",
                                  theme.text
                                )}>
                                  {u.points.toLocaleString()}
                                </div>
                                <div className="text-[9px] uppercase opacity-40 font-bold">Event Pts</div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* Point Adjustments Log if available for this event */}
                  {previousEventData.adjustments && previousEventData.adjustments.length > 0 && (
                    <section className="dark:bg-zinc-950/20 p-6 rounded-3xl border border-black/5 dark:border-white/5 bg-slate-50/50">
                      <h3 className="text-lg font-bold mb-4 flex items-center gap-2">
                        <Bell className="text-indigo-400" size={20} />
                        Event Adjustments Log
                      </h3>
                      <div className="grid grid-cols-1 gap-2.5">
                        {previousEventData.adjustments.map((adj: any) => {
                          const meta = parseNotesMeta(adj.notes || '');
                          const teamName = adj.user_id?.startsWith('team_pts_') ? adj.user_id.replace('team_pts_', '') : 'none';
                          const cleanReason = meta.userNotes || (adj.notes && !adj.notes.startsWith('__META_START__') ? adj.notes : 'Bonus points awarded');
                          return (
                            <div key={adj.id} className="p-3.5 rounded-xl dark:bg-[#111111] bg-white border border-black/5 dark:border-white/5 flex items-center justify-between gap-4 text-xs">
                              <div className="flex items-center gap-2.5">
                                <span className={cn(
                                  "font-black text-[9px] uppercase px-2 py-0.5 rounded border shrink-0",
                                  TEAM_COLORS[teamName as Team]?.primary || "text-slate-500",
                                  TEAM_COLORS[teamName as Team]?.border || "border-slate-500/10",
                                  TEAM_COLORS[teamName as Team]?.secondary || "bg-slate-500/5"
                                )}>
                                  Team {teamName}
                                </span>
                                <span className="opacity-80">{cleanReason}</span>
                              </div>
                              <span className="font-mono font-bold text-emerald-500">
                                {adj.points >= 0 ? `+${adj.points}` : adj.points} pts
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Admin Notification Popup */}
      {adminPopupMsg && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-[#141414] border border-slate-500/30 rounded-3xl p-6 md:p-8 max-w-md w-full shadow-2xl text-center flex flex-col items-center gap-4 animate-in zoom-in-95 duration-150">
            <div className="w-14 h-14 rounded-2xl bg-slate-500/20 border border-slate-500/30 flex items-center justify-center text-slate-400 text-2xl">
              <Shield size={28} />
            </div>
            <div>
              <h3 className="text-xl font-black text-white">{adminPopupMsg.title}</h3>
              <p className="text-xs text-slate-300 mt-2 leading-relaxed">{adminPopupMsg.message}</p>
              <p className="text-[10px] text-emerald-400 font-bold uppercase tracking-wider mt-3 bg-emerald-500/10 py-1 px-3 rounded-full border border-emerald-500/20 inline-block">
                ✓ 0 User Notifications Sent
              </p>
            </div>
            <button
              onClick={() => setAdminPopupMsg(null)}
              className="w-full py-3 rounded-2xl bg-slate-500 hover:bg-slate-400 text-white font-black text-xs uppercase tracking-wider transition-all cursor-pointer mt-2 shadow-lg"
            >
              Acknowledge
            </button>
          </div>
        </div>
      )}

      {/* Force Scores Modal */}
      {forceScoresModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-[#121212] border border-slate-500/30 rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="p-6 border-b border-white/10 flex items-center justify-between bg-slate-500/10">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-slate-500/20 border border-slate-500/30 flex items-center justify-center text-slate-400">
                  <Sparkles size={20} />
                </div>
                <div>
                  <h3 className="text-lg font-black text-white">Force Scores Mode (Admin)</h3>
                  <p className="text-xs text-slate-300/80">
                    {forceModalEventTitle ? `Target: ${forceModalEventTitle}` : 'Override Scores'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setForceScoresModalOpen(false)}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 hover:text-white transition-all cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Content */}
            <div className="p-6 overflow-y-auto space-y-6 flex-1">
              <div className="p-4 rounded-2xl bg-slate-500/10 border border-slate-500/20 text-slate-300 text-xs leading-relaxed">
                <strong>Admin Override:</strong> Manually force exact team totals or member scores into event metadata. This allows locked scores for events where submissions were removed (e.g. Event #4). No user notifications will be generated.
              </div>

              {/* Team Totals Override */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-300">Team Totals Override</h4>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-white/50 font-bold uppercase tracking-wider">Champion:</span>
                    <select
                      value={forceWinnerTeam}
                      onChange={(e) => setForceWinnerTeam(e.target.value)}
                      className="bg-black/60 border border-white/10 text-white text-xs rounded-xl px-2.5 py-1 focus:outline-none focus:border-purple-500"
                    >
                      <option value="auto">Auto (Highest Score)</option>
                      <option value="blue">Team Blue 🔵</option>
                      <option value="purple">Team Purple 🟣</option>
                      <option value="green">Team Green 🟢</option>
                      <option value="red">Team Red 🔴</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {(['blue', 'purple', 'green', 'red'] as const).map(team => (
                    <div key={team} className="p-3 rounded-2xl bg-black/40 border border-white/10 space-y-1.5">
                      <span className={cn("text-[10px] font-black uppercase tracking-wider block", TEAM_COLORS[team]?.primary)}>
                        {team} Team
                      </span>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={forceTeamTotals[team] !== undefined && forceTeamTotals[team] !== null ? String(forceTeamTotals[team]) : ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === '' || /^\d+$/.test(val)) {
                            setForceTeamTotals(prev => ({ ...prev, [team]: val }));
                          }
                        }}
                        placeholder="0"
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-1.5 font-mono text-sm font-bold text-white focus:outline-none focus:border-purple-500"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Member Scores Override */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-300">Member Score Overrides (Optional)</h4>
                    <p className="text-[10px] text-white/40">Only necessary if you want individual member scores to show in the roster breakdown.</p>
                  </div>
                  <input
                    type="text"
                    placeholder="Filter member..."
                    value={forceMemberSearch}
                    onChange={(e) => setForceMemberSearch(e.target.value)}
                    className="px-3 py-1 text-xs bg-black/40 border border-white/10 rounded-xl text-white focus:outline-none focus:border-slate-500 w-44 shrink-0"
                  />
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {forceMemberDetails
                    .filter(m => (m.steam_name || m.discord_name || m.steamid || '').toLowerCase().includes(forceMemberSearch.toLowerCase()))
                    .map(m => (
                      <div key={m.steamid} className="p-3 rounded-xl bg-black/30 border border-white/5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img 
                            src={(m.steam_avatar && m.steam_avatar.startsWith('http')) ? m.steam_avatar : ((m.discord_avatar && m.discord_avatar.startsWith('http')) ? m.discord_avatar : 'https://avatars.githubusercontent.com/u/0')} 
                            className="w-8 h-8 rounded-full object-cover border border-white/10 shrink-0" 
                            referrerPolicy="no-referrer" 
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">{m.steam_name || m.discord_name || 'Member'}</p>
                            <p className="text-[10px] text-white/40 font-mono">Team: {m.team || 'none'}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[10px] uppercase text-white/40 font-bold">Pts:</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={forceUserScores[m.steamid] !== undefined && forceUserScores[m.steamid] !== null ? String(forceUserScores[m.steamid]) : ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '' || /^\d+$/.test(val)) {
                                setForceUserScores(prev => ({ ...prev, [m.steamid]: val }));
                              }
                            }}
                            placeholder="0"
                            className="w-24 bg-white/5 border border-white/10 rounded-xl px-2.5 py-1 font-mono text-xs font-bold text-slate-400 focus:outline-none focus:border-slate-500 text-right"
                          />
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-white/10 bg-black/40 flex items-center justify-end gap-3">
              <button
                onClick={() => setForceScoresModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-white/70 text-xs font-bold transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveForcedScores}
                disabled={isSavingForcedScores}
                className="px-5 py-2.5 rounded-xl bg-slate-500 hover:bg-slate-400 text-white font-black text-xs uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer shadow-lg disabled:opacity-50"
              >
                {isSavingForcedScores ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
                <span>Apply & Lock Forced Scores</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
