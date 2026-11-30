import React from 'react';
import { History, CheckCircle2, AlertCircle, Plus, Search, Loader2, XCircle, Clock, ChevronLeft, ChevronRight, Gamepad2 } from 'lucide-react';
import { Submission, TEAM_COLORS } from '@/types';
import { cn } from '@/lib/utils';
import { useAuth } from '@/components/AuthProvider';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';

export interface SubmissionNotesMeta {
  hasNoAchievements: boolean;
  level?: number;
  userNotes: string;
  adminName?: string;
  adminId?: string;
  adminEditNote?: string;
  adminEditedBy?: string;
  adminEditedAt?: string;
}

export function parseNotesMeta(notes: string): SubmissionNotesMeta {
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

export function serializeNotesMeta(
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

export function isScreenshotEntry(s: any): boolean {
  if (!s) return false;
  const platform = String(s.platform || '').toLowerCase().trim();
  const gameName = String(s.game_name || '').toLowerCase().trim();
  const notes = String(s.notes || '').toLowerCase();

  let hasScreenshotMeta = false;
  if (typeof s.notes === 'string' && s.notes.includes('__META_START__')) {
    const match = s.notes.match(/__META_START__(.*?)__META_END__/);
    if (match && match[1]) {
      try {
        const parsed = JSON.parse(match[1]);
        if (
          parsed?.screenshotId ||
          parsed?.screenshot_id ||
          parsed?.type === 'screenshot_approved'
        ) {
          hasScreenshotMeta = true;
        }
      } catch {
        // ignore JSON parse errors
      }
    }
  }

  return (
    hasScreenshotMeta ||
    platform.includes('screenshot') ||
    gameName === 'screenshot points' ||
    gameName === 'screenshot submission' ||
    gameName.startsWith('screenshot submission') ||
    gameName.startsWith('screenshot contest') ||
    gameName.includes('screenshot submission') ||
    gameName.includes('screenshot contest') ||
    notes.includes('screenshot_adjustment') ||
    notes.includes('"screenshotid"') ||
    notes.includes('screenshotid:') ||
    notes.includes('"screenshot_id"') ||
    notes.includes('screenshot_id:')
  );
}

export function calculateNonAchievementPoints(level: number, hoursPlayed: number, hltb: { hltb_main?: number, hltb_extras?: number }, completionStatus: string): number {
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

export default function MySubmissions() {
  const { user, theme } = useAuth();
  const [submissions, setSubmissions] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadingEvents, setLoadingEvents] = React.useState(true);
  const [hltbData, setHltbData] = React.useState<Record<string, any>>({});
  const [showForm, setShowForm] = React.useState(false);
  const [gameSearch, setGameSearch] = React.useState('');
  const [igdbIdSearch, setIgdbIdSearch] = React.useState('');
  const [steamAppIdSearch, setSteamAppIdSearch] = React.useState('');
  const [searching, setSearching] = React.useState(false);
  const [searchResults, setSearchResults] = React.useState<any[]>([]);
  const [searchError, setSearchError] = React.useState<string | null>(null);
  const [selectedGame, setSelectedGame] = React.useState<any | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [formData, setFormData] = React.useState({
    achievementsEarned: '',
    hoursPlayed: '',
    achievementsBefore: '0',
    hoursBefore: '0',
    completionStatus: 'unfinished' as any,
    beatenPrevious: 'no' as 'yes' | 'no',
    platform: 'Steam' as string,
    notes: '',
    hasNoAchievements: false,
    level: 2
  });
  const [submitting, setSubmitting] = React.useState(false);
  const [syncingSteam, setSyncingSteam] = React.useState(false);
  const [syncResult, setSyncResult] = React.useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [completionFilter, setCompletionFilter] = React.useState<'all' | 'pending' | 'rejected' | 'unfinished' | 'beaten' | 'completed' | 'abandoned'>('all');
  const [submissionsSearchQuery, setSubmissionsSearchQuery] = React.useState('');
  const [activeMobileCard, setActiveMobileCard] = React.useState<string | null>(null);

  const getAuthHeaders = React.useCallback(() => {
    const userIdHeader = user?.steamId || user?.steamid || user?.uid || user?.id || user?.discordId || user?.discord_id || '';
    return {
      'Content-Type': 'application/json',
      'x-user-id': userIdHeader,
      'x-steam-id': user?.steamId || user?.steamid || '',
      'x-discord-id': user?.discordId || user?.discord_id || '',
    };
  }, [user]);

  const [events, setEvents] = React.useState<any[]>([]);
  const [pastEventsPage, setPastEventsPage] = React.useState(1);
  const [cols, setCols] = React.useState(6);

  React.useEffect(() => {
    const getCols = () => {
      if (typeof window === 'undefined') return 6;
      if (window.innerWidth >= 1280) return 6; // xl: xl-grid-cols-6
      if (window.innerWidth >= 1024) return 5; // lg: lg-grid-cols-5
      if (window.innerWidth >= 768) return 4;  // md: md-grid-cols-4
      if (window.innerWidth >= 640) return 3;  // sm: sm-grid-cols-3
      return 2;                                // xs: xs-grid-cols-2
    };
    setCols(getCols());
    const handleResize = () => setCols(getCols());
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  React.useEffect(() => {
    const loadEvents = async () => {
      setLoadingEvents(true);

      if (isSupabaseConfigured && supabase) {
        try {
          const { data, error } = await supabase
            .from('events')
            .select('*')
            .order('start_date', { ascending: false });

          if (!error && Array.isArray(data)) {
            setEvents(data);
            setLoadingEvents(false);
            return;
          }
        } catch (e) {
          console.warn('Supabase fetch events error in MySubmissions:', e);
        }
      }

      try {
        const res = await fetch('/api/events');
        const contentType = res.headers.get('content-type');
        if (res.ok && contentType && contentType.includes('application/json')) {
          const data = await res.json();
          setEvents(Array.isArray(data) ? data : []);
        }
      } catch (err) {
        console.warn('Failed to fetch events in MySubmissions:', err);
      } finally {
        setLoadingEvents(false);
      }
    };

    loadEvents();
  }, []);

  React.useEffect(() => {
    setPastEventsPage(1);
  }, [submissionsSearchQuery, completionFilter]);

  const multiplierPreview = React.useMemo(() => {
    const totalHours = parseFloat(formData.hoursPlayed) || 0;
    const hoursBefore = parseFloat(formData.hoursBefore) || 0;
    const eventHours = Math.max(0, totalHours - hoursBefore);

    // New Math: Short (1x), Medium (2x), Long (3x), Very Long (4x)
    if (eventHours < 8) return 1.0;
    if (eventHours < 15) return 2.0;
    if (eventHours < 25) return 3.0;
    return 4.0;
  }, [formData.hoursPlayed, formData.hoursBefore]);

  const filteredSubmissions = React.useMemo(() => {
    const currentUserIdCandidates = [
      user?.steamId,
      user?.steamid,
      user?.id,
      user?.uid,
      user?.discordId,
      user?.discord_id,
      user?.discordId ? `discord_${user.discordId}` : null,
      user?.discord_id ? `discord_${user.discord_id}` : null
    ].filter(Boolean).map(String);

    // Filter out system notifications, screenshot submission entries, and team point adjustments from entries
    let result = submissions.filter(s => {
      if (!s) return false;
      const subUserId = String(s.user_id || '');
      if (subUserId === 'system_notification' || subUserId.startsWith('team_pts_')) return false;
      if (s.platform === 'System') return false;
      if (
        s.game_name === 'Event Update' || 
        s.game_name === 'Screenshot Points' || 
        s.game_name === 'Bingo Points' || 
        s.game_name === 'Team Award'
      ) return false;
      if (isScreenshotEntry(s)) return false;

      // Ensure submission belongs to the current user if candidate IDs exist
      if (currentUserIdCandidates.length > 0 && !currentUserIdCandidates.includes(subUserId)) {
        // If s was returned by user-scoped endpoint and has matching username, keep it
        if (!s.user_name || !user?.displayName || s.user_name.toLowerCase() !== user.displayName.toLowerCase()) {
          return false;
        }
      }
      return true;
    });

    if (completionFilter !== 'all') {
      if (completionFilter === 'pending') {
        result = result.filter(s => s.status === 'pending');
      } else if (completionFilter === 'rejected') {
        result = result.filter(s => s.status === 'rejected');
      } else {
        result = result.filter(s => s.completion_status === completionFilter);
      }
    }
    if (submissionsSearchQuery.trim()) {
      const q = submissionsSearchQuery.toLowerCase().trim();
      result = result.filter(s => s.game_name && s.game_name.toLowerCase().includes(q));
    }
    return result;
  }, [submissions, completionFilter, submissionsSearchQuery, user]);

  const activeEvent = React.useMemo(() => events.find(e => e.is_active), [events]);
  const isCountdownEnded = React.useMemo(() => {
    if (!activeEvent?.end_date) return false;
    return new Date(activeEvent.end_date).getTime() <= Date.now();
  }, [activeEvent]);

  const areSubmissionsLocked = React.useMemo(() => {
    if (!activeEvent) return true;
    if (isCountdownEnded) return true;
    if ((activeEvent as any).is_submission_open === false) return true;
    if ((activeEvent as any).status === 'SUBMISSIONS_CLOSED' || (activeEvent as any).status === 'COMPLETED') return true;
    if (activeEvent.description && (
      activeEvent.description.includes('<!--STATUS:SUBMISSIONS_CLOSED-->') ||
      activeEvent.description.includes('<!--STATUS:COMPLETED-->') ||
      activeEvent.description.includes('<!--SUBMISSIONS:CLOSED-->')
    )) return true;
    return false;
  }, [activeEvent, isCountdownEnded]);

  const currentEventSubmissions = React.useMemo(() => {
    const active = events.find(e => e.is_active);
    if (!active) {
      return [];
    }
    const startTime = active.start_date ? new Date(active.start_date).getTime() : 0;
    return filteredSubmissions.filter(sub => {
      // Submissions tagged with the active event ID
      if (sub.event_id && sub.event_id === active.id) return true;
      // If submission has another event_id, it strictly belongs to that past event
      if (sub.event_id && sub.event_id !== active.id) return false;
      // Pending submissions for active event
      if (sub.status === 'pending') return true;
      // Fallback for legacy submissions without event_id: check creation timestamp
      const subTime = new Date(sub.created_at || 0).getTime();
      if (startTime > 0 && subTime >= startTime) return true;
      return false;
    });
  }, [filteredSubmissions, events]);

  const pastEventSubmissions = React.useMemo(() => {
    const currentSet = new Set(currentEventSubmissions.map(s => s.id));
    return filteredSubmissions.filter(sub => !currentSet.has(sub.id));
  }, [filteredSubmissions, currentEventSubmissions]);

  const pastItemsPerPage = cols * 3;
  const totalPastPages = Math.ceil(pastEventSubmissions.length / pastItemsPerPage);
  const paginatedPastSubmissions = React.useMemo(() => {
    return pastEventSubmissions.slice(
      (pastEventsPage - 1) * pastItemsPerPage,
      pastEventsPage * pastItemsPerPage
    );
  }, [pastEventSubmissions, pastEventsPage, pastItemsPerPage]);

  const scorePreview = React.useMemo(() => {
    const isNoAchievements = formData.hasNoAchievements || formData.platform === 'Nintendo';
    const totalHours = parseFloat(formData.hoursPlayed) || 0;
    const hoursBefore = parseFloat(formData.hoursBefore) || 0;
    const finalHours = Math.max(0, totalHours - hoursBefore);

    const effectivePreviewStatus = (formData.completionStatus === 'beaten' && formData.beatenPrevious === 'yes') ? 'unfinished' : formData.completionStatus;

    if (isNoAchievements) {
      const gameTitle = selectedGame?.title || '';
      const hltb = hltbData[gameTitle] || { hltb_main: 0, hltb_extras: 0 };
      return calculateNonAchievementPoints(formData.level, finalHours, hltb, effectivePreviewStatus);
    }

    const totalAchievements = parseInt(formData.achievementsEarned) || 0;
    const achievementsBefore = parseInt(formData.achievementsBefore) || 0;
    const finalAchievements = Math.max(0, totalAchievements - achievementsBefore);

    let bonus = 0;
    if (effectivePreviewStatus === 'completed') {
      bonus = 30;
    } else if (effectivePreviewStatus === 'beaten') {
      bonus = 15;
    }
    return Math.round(finalAchievements * multiplierPreview) + bonus;
  }, [formData.hasNoAchievements, formData.platform, formData.level, formData.hoursPlayed, formData.hoursBefore, selectedGame, hltbData, formData.achievementsEarned, formData.achievementsBefore, multiplierPreview, formData.completionStatus, formData.beatenPrevious]);

  const fetchSubmissions = React.useCallback(async () => {
    const candidateIds = Array.from(new Set([
      user?.steamId,
      user?.steamid,
      user?.id,
      user?.uid,
      user?.discordId,
      user?.discord_id,
      user?.discordId ? `discord_${user.discordId}` : null,
      user?.discord_id ? `discord_${user.discord_id}` : null
    ].filter(Boolean))).map(String);

    if (isSupabaseConfigured && supabase && candidateIds.length > 0) {
      try {
        const filterStr = candidateIds.map(id => `user_id.eq.${id}`).join(',');
        const { data, error } = await supabase
          .from('submissions')
          .select('*')
          .or(filterStr)
          .order('created_at', { ascending: false });

        if (!error && Array.isArray(data) && data.length > 0) {
          setSubmissions(data.filter((s: any) => !isScreenshotEntry(s)));
          setLoading(false);
          return;
        }
      } catch (err) {
        console.warn('Direct Supabase fetch for my submissions failed:', err);
      }
    }

    try {
      const res = await fetch('/api/submissions', {
        headers: getAuthHeaders()
      });
      const contentType = res.headers.get('content-type');
      if (res.ok && contentType && contentType.includes('application/json')) {
        const data = await res.json();
        const subArray = Array.isArray(data) ? data : [];
        setSubmissions(subArray.filter((s: any) => !isScreenshotEntry(s)));
      }
    } catch (err) {
      console.warn('Failed to fetch submissions:', err);
    } finally {
      setLoading(false);
    }
  }, [user, getAuthHeaders]);

  React.useEffect(() => {
    fetchSubmissions();

    if (!isSupabaseConfigured || !supabase) return;

    const candidateIds = Array.from(new Set([
      user?.steamId,
      user?.steamid,
      user?.id,
      user?.uid,
      user?.discordId,
      user?.discord_id,
      user?.discordId ? `discord_${user.discordId}` : null,
      user?.discord_id ? `discord_${user.discord_id}` : null
    ].filter(Boolean))).map(String);

    if (candidateIds.length === 0) return;

    // Listen for changes to MY submissions
    const channel = supabase
      .channel(`my-submissions-${user?.steamId || user?.id || user?.uid || 'user'}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'submissions'
      }, (payload) => {
        const item = (payload.new || payload.old) as any;
        if (!item || !candidateIds.includes(String(item.user_id))) {
          return;
        }
        console.log('Real-time submission update:', payload);
        if (payload.eventType === 'INSERT') {
          const newSub = payload.new as Submission;
          if (isScreenshotEntry(newSub)) {
            return;
          }
          setSubmissions(prev => {
            if (prev.some(s => s.id === newSub.id)) return prev;
            return [newSub, ...prev];
          });
        } else if (payload.eventType === 'UPDATE') {
          const updatedSub = payload.new as Submission;
          if (isScreenshotEntry(updatedSub)) {
            setSubmissions(prev => prev.filter(s => s.id !== updatedSub.id));
            return;
          }
          setSubmissions(prev => prev.map(s => s.id === updatedSub.id ? updatedSub : s));
        } else if (payload.eventType === 'DELETE') {
          setSubmissions(prev => prev.filter(s => s.id !== (payload.old as any).id));
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchSubmissions, user]);

  // Debounced real-time search
  React.useEffect(() => {
    if (!gameSearch.trim() && !igdbIdSearch.trim() && !steamAppIdSearch.trim()) {
      setSearchResults([]);
      return;
    }

    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        let url = '';
        if (steamAppIdSearch.trim()) {
          url = `/api/games?steamAppId=${encodeURIComponent(steamAppIdSearch.trim())}`;
        } else if (igdbIdSearch.trim()) {
          url = `/api/games?igdbId=${encodeURIComponent(igdbIdSearch.trim())}`;
        } else {
          url = `/api/games?query=${encodeURIComponent(gameSearch.trim())}`;
        }

        const res = await fetch(url);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            setSearchResults(data);
            return;
          }
        }

        // Client-side Supabase fallback search
        const term = gameSearch.trim();
        const steamIdTerm = steamAppIdSearch.trim();
        if (steamIdTerm && isSupabaseConfigured && supabase) {
          try {
            const { data: dbGames } = await supabase
              .from('games')
              .select('*')
              .eq('steam_appid', parseInt(steamIdTerm, 10))
              .limit(5);

            if (dbGames && dbGames.length > 0) {
              setSearchResults(dbGames.map((g: any) => ({
                id: g.id,
                title: g.title,
                image: g.image_url || `https://cdn.cloudflare.steamstatic.com/steam/apps/${steamIdTerm}/header.jpg`,
                summary: g.summary || "Existing game in system.",
                steam_appid: g.steam_appid
              })));
              return;
            }
          } catch (e) {
            console.warn('Supabase fallback steamAppId search failed:', e);
          }
        } else if (term && isSupabaseConfigured && supabase) {
          try {
            const { data: dbGames } = await supabase
              .from('games')
              .select('*')
              .ilike('title', `%${term}%`)
              .limit(10);

            if (dbGames && dbGames.length > 0) {
              setSearchResults(dbGames.map((g: any) => ({
                id: g.id,
                title: g.title,
                image: g.image_url || 'https://via.placeholder.com/264x352?text=No+Cover',
                summary: g.summary || "Existing game in system.",
                steam_appid: g.steam_appid
              })));
              return;
            }
          } catch (e) {
            console.warn('Supabase fallback game search failed:', e);
          }
        }

        setSearchResults([]);
      } catch (err) {
        console.error('Search error:', err);
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 500); // 500ms debounce

    return () => clearTimeout(timer);
  }, [gameSearch, igdbIdSearch, steamAppIdSearch]);

  // Handle Escape key
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedGame) {
          setSelectedGame(null);
        } else if (showForm) {
          handleResetForm();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedGame, showForm]);

  const handleSearchGame = async () => {
    // This is now handled by the useEffect above
  };

  const [hltbInfo, setHltbInfo] = React.useState<any>(null);
  const [previousGameMatch, setPreviousGameMatch] = React.useState<{
    eventTitle: string;
    endingHours: number;
    endingAchievements: number;
    gameName: string;
    submissionId?: string;
  } | null>(null);
  const [previousStatsDismissed, setPreviousStatsDismissed] = React.useState(false);
  const [previousStatsLoadedMsg, setPreviousStatsLoadedMsg] = React.useState<string | null>(null);

  // Fetch HLTB and check previous event submissions when a game is selected
  React.useEffect(() => {
    setHltbInfo(null);
    setSyncResult(null);
    setPreviousGameMatch(null);
    setPreviousStatsDismissed(false);
    setPreviousStatsLoadedMsg(null);

    if (!selectedGame) return;

    fetch(`/api/hltb/${encodeURIComponent(selectedGame.title)}`)
      .then(async r => {
        if (r.ok && r.headers.get('content-type')?.includes('application/json')) {
          return r.json();
        }
        return null;
      })
      .then(data => {
        if (data) setHltbInfo(data);
      })
      .catch(() => {});

    // Only prompt to import previous event stats when creating a new submission (not editing an existing one)
    if (editingId) return;

    const normalizeTitle = (name: string) =>
      String(name || '')
        .toLowerCase()
        .replace(/[™®©]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

    const targetAppId = selectedGame.steam_appid || selectedGame.steamAppId
      ? Number(selectedGame.steam_appid || selectedGame.steamAppId)
      : (String(selectedGame.id || '').startsWith('steam_')
          ? Number(String(selectedGame.id).replace('steam_', ''))
          : null);
    const targetGameId = selectedGame.id ? String(selectedGame.id) : '';
    const targetNormTitle = normalizeTitle(selectedGame.title || '');
    const activeEvtId = activeEvent?.id ? String(activeEvent.id) : null;

    // 1. Check already-loaded user submissions across all past events (sorted newest first)
    const pastCandidates = (submissions || [])
      .filter((s: any) => {
        if (!s) return false;
        if (activeEvtId && s.event_id && String(s.event_id) === activeEvtId) return false;
        if (isScreenshotEntry(s)) return false;
        const pLower = String(s.platform || '').toLowerCase();
        const gLower = String(s.game_name || '').toLowerCase();
        if (
          pLower === 'system' ||
          pLower.includes('bingo') ||
          gLower === 'bingo points' ||
          gLower === 'screenshot points' ||
          gLower === 'team award' ||
          gLower === 'event update'
        ) {
          return false;
        }
        const appMatch = targetAppId && !isNaN(targetAppId) && s.steam_appid && Number(s.steam_appid) === targetAppId;
        const idMatch = Boolean(targetGameId && s.game_id && String(s.game_id) === targetGameId);
        const titleMatch = Boolean(targetNormTitle && normalizeTitle(s.game_name) === targetNormTitle);
        return appMatch || idMatch || titleMatch;
      })
      .sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

    const localMatch = pastCandidates.find((s: any) => {
      const hrs = s.hours_after !== undefined && s.hours_after !== null && Number(s.hours_after) > 0
        ? Number(s.hours_after)
        : Number(s.hours_during ?? s.hours_before ?? 0);
      const achs = s.achievements_after !== undefined && s.achievements_after !== null && Number(s.achievements_after) > 0
        ? Number(s.achievements_after)
        : (Number(s.achievements_before || 0) + Number(s.achievements_during || 0));
      return hrs > 0 || achs > 0;
    });

    if (localMatch) {
      const endingHours = localMatch.hours_after !== undefined && localMatch.hours_after !== null && Number(localMatch.hours_after) > 0
        ? parseFloat(Number(localMatch.hours_after).toFixed(1))
        : parseFloat(Number(localMatch.hours_during ?? localMatch.hours_before ?? 0).toFixed(1));
      const endingAchievements = localMatch.achievements_after !== undefined && localMatch.achievements_after !== null && Number(localMatch.achievements_after) > 0
        ? Math.round(Number(localMatch.achievements_after))
        : Math.round(Number(localMatch.achievements_before || 0) + Number(localMatch.achievements_during || 0));
      const matchedEvent = localMatch.event_id
        ? events.find((e: any) => String(e.id) === String(localMatch.event_id))
        : null;

      setPreviousGameMatch({
        eventTitle: matchedEvent?.title || 'Previous Event',
        endingHours,
        endingAchievements,
        gameName: localMatch.game_name || selectedGame.title,
        submissionId: localMatch.id
      });
      return;
    }

    // 2. Fallback: query backend historical lookup endpoint
    let cancelled = false;
    const params = new URLSearchParams();
    params.set('action', 'previous-game-stats');
    if (targetAppId && !isNaN(targetAppId)) params.set('steamAppId', String(targetAppId));
    if (targetGameId) params.set('gameId', targetGameId);
    if (selectedGame.title) params.set('gameTitle', selectedGame.title);
    if (activeEvtId) params.set('excludeEventId', activeEvtId);

    fetch(`/api/submissions?${params.toString()}`, { headers: getAuthHeaders() })
      .then(async (res) => {
        if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return null;
        return res.json();
      })
      .then((data) => {
        if (cancelled || !data?.found) return;
        if (Number(data.endingHours) > 0 || Number(data.endingAchievements) > 0) {
          setPreviousGameMatch({
            eventTitle: data.eventTitle || 'Previous Event',
            endingHours: Number(data.endingHours || 0),
            endingAchievements: Number(data.endingAchievements || 0),
            gameName: data.gameName || selectedGame.title,
            submissionId: data.submissionId
          });
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [selectedGame, editingId, submissions, events, activeEvent, getAuthHeaders]);

  const handleSyncSteamStats = async () => {
    if (!selectedGame) return;
    setSyncingSteam(true);
    setSyncResult(null);

    try {
      const appId = selectedGame.steam_appid || selectedGame.steamAppId || (String(selectedGame.id || '').startsWith('steam_') ? String(selectedGame.id).replace('steam_', '') : '');
      const gameTitle = selectedGame.title || '';

      const queryParams = new URLSearchParams();
      queryParams.set('action', 'steam-stats');
      if (appId) queryParams.set('appId', String(appId));
      if (gameTitle) queryParams.set('gameTitle', gameTitle);

      const res = await fetch(`/api/submissions?${queryParams.toString()}`, {
        headers: getAuthHeaders()
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        setSyncResult({
          type: 'error',
          message: data.error || 'Failed to sync Steam stats.'
        });
        return;
      }

      setFormData(prev => ({
        ...prev,
        hoursPlayed: String(data.hoursPlayed),
        achievementsEarned: String(data.achievementsEarned),
        hasNoAchievements: data.hasNoAchievements ? true : prev.hasNoAchievements
      }));

      setSyncResult({
        type: 'success',
        message: data.message || `Synced ${data.hoursPlayed} hrs and ${data.achievementsEarned} achievements from Steam!`
      });
    } catch (err: any) {
      setSyncResult({
        type: 'error',
        message: err.message || 'Error connecting to server.'
      });
    } finally {
      setSyncingSteam(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGame) return;

    const earned = parseInt(formData.achievementsEarned) || 0;
    const hours = parseFloat(formData.hoursPlayed) || 0;
    const achievementsBefore = parseInt(formData.achievementsBefore) || 0;
    const hoursBefore = parseFloat(formData.hoursBefore) || 0;

    const isNintendo = formData.platform === 'Nintendo';
    const hasNoAchievements = formData.hasNoAchievements === true;

    if (earned < 0 || achievementsBefore < 0) {
      alert("Achievements can't be negative.");
      return;
    }
    if (hours < 0 || hoursBefore < 0) {
      alert("Hours can't be negative.");
      return;
    }

    const finalEarned = Math.max(0, earned - achievementsBefore);
    const finalHours = parseFloat(Math.max(0, hours - hoursBefore).toFixed(1));
    const finalHoursBefore = parseFloat(hoursBefore.toFixed(1));

    if (finalEarned === 0 && !isNintendo && !hasNoAchievements) {
      if (hoursBefore <= 0 || achievementsBefore <= 0) {
        alert("Submitting games without new achievements earned during the event is ONLY allowed if both 'Hours Before' and 'Achievements Before' are greater than 0 (not 0).");
        return;
      }
    }
    if (finalHours <= 0) {
      alert("Playtime during the event must be greater than 0 hours.");
      return;
    }

    const isNoAchievements = formData.hasNoAchievements || formData.platform === 'Nintendo';
    const existingSubForNotes = editingId ? submissions.find(s => s.id === editingId) : null;
    const existingMeta = existingSubForNotes ? parseNotesMeta(existingSubForNotes.notes || '') : null;
    const serializedNotes = serializeNotesMeta(
      isNoAchievements,
      formData.level,
      formData.notes,
      existingMeta?.adminName,
      existingMeta?.adminId,
      existingMeta?.adminEditNote,
      existingMeta?.adminEditedBy,
      existingMeta?.adminEditedAt
    );

    if (areSubmissionsLocked) {
      alert('Submissions are locked for this event because the countdown has ended or submissions are closed.');
      return;
    }

    setSubmitting(true);
    try {
      const url = editingId ? `/api/submissions/${editingId}` : '/api/submissions';
      const method = editingId ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: getAuthHeaders(),
        body: JSON.stringify({
          eventId: activeEvent?.id,
          gameId: selectedGame.id,
          gameTitle: selectedGame.title,
          gameImage: selectedGame.image,
          achievements: finalEarned,
          hours: parseFloat(hours.toFixed(1)),
          achievementsBefore,
          hoursBefore: finalHoursBefore,
          multiplier: multiplierPreview,
          completionStatus: formData.completionStatus,
          beatenPrevious: formData.beatenPrevious,
          platform: formData.platform,
          calculatedScore: scorePreview,
          notes: serializedNotes,
          steam_appid: selectedGame.steam_appid || null
        })
      });

      if (res.ok) {
        handleResetForm();
        fetchSubmissions();
        window.dispatchEvent(new CustomEvent('leaderboard-updated'));
      } else {
        const data = await res.json().catch(() => ({}));
        console.error('Server submission error:', data);
        alert(`Submission failed: ${data.error || 'Unknown error'}`);
      }
    } catch (err) {
      console.error('Client submission exception:', err);
      alert('Failed to submit game. Check console for details.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEdit = (sub: any) => {
    // We always want to edit existing entries as per requirements
    setEditingId(sub.id);
    
    setSelectedGame({
      id: sub.game_id,
      title: sub.game_name,
      image: sub.game_name === 'Screenshot Points' || sub.game_name === 'Bingo Points' || sub.game_image?.includes('1471391') ? (sub.game_name === 'Bingo Points' ? 'https://cdn-icons-png.flaticon.com/512/5815/5815809.png' : 'https://i.ibb.co/gZPKx2qh/gwg-extra-points.png') : sub.game_image,
      steam_appid: sub.steam_appid || null
    });
    const meta = parseNotesMeta(sub.notes || '');
    setFormData({
      achievementsEarned: String(Number(sub.achievements_during || 0) + Number(sub.achievements_before || 0)),
      hoursPlayed: String(Number(sub.hours_during || 0).toFixed(1)),
      achievementsBefore: String(sub.achievements_before || 0),
      hoursBefore: String(sub.hours_before || 0),
      completionStatus: sub.completion_status || 'beaten',
      platform: sub.platform || 'Steam',
      notes: meta.userNotes,
      hasNoAchievements: meta.hasNoAchievements,
      level: meta.level !== undefined ? meta.level : 2,
      beatenPrevious: sub.beaten_previous || 'no'
    });
    setShowForm(true);
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Are you sure you want to delete this submission?')) return;

    if (isSupabaseConfigured && supabase) {
      try {
        const { error } = await supabase.from('submissions').delete().eq('id', id);
        if (!error) {
          setSubmissions(prev => prev.filter(s => s.id !== id));
          window.dispatchEvent(new CustomEvent('leaderboard-updated'));
          return;
        }
      } catch (err) {
        console.warn('Direct Supabase delete failed, falling back to API:', err);
      }
    }

    try {
      const res = await fetch(`/api/submissions/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      if (res.ok) {
        setSubmissions(prev => prev.filter(s => s.id !== id));
        window.dispatchEvent(new CustomEvent('leaderboard-updated'));
      } else {
        const data = await res.json();
        alert(`Delete failed: ${data.error}`);
      }
    } catch (err) {
      console.error('Delete error:', err);
      alert('Failed to delete submission');
    }
  };

  const handleResetForm = () => {
    setShowForm(false);
    setSelectedGame(null);
    setEditingId(null);
    setFormData({ 
      achievementsEarned: '', 
      hoursPlayed: '', 
      achievementsBefore: '0', 
      hoursBefore: '0', 
      completionStatus: 'unfinished',
      beatenPrevious: 'no',
      platform: 'Steam',
      notes: '',
      hasNoAchievements: false,
      level: 2
    });
    setSearchResults([]);
    setGameSearch('');
    setIgdbIdSearch('');
    setSteamAppIdSearch('');
  };

  return (
    <div className="p-4 md:p-8 max-w-6xl mx-auto">
      {areSubmissionsLocked && activeEvent && (
        <div className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-300 flex items-center gap-3">
          <Clock className="w-5 h-5 flex-shrink-0 text-amber-400" />
          <div>
            <p className="font-semibold text-sm">Submissions Locked</p>
            <p className="text-xs opacity-80">
              The event countdown has ended. Submissions and edits are automatically locked until the next competition event starts.
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-6 mb-12">
        <div>
          <h1 className="text-2xl font-bold mb-2 dark:text-white text-slate-900">Welcome!</h1>
          <p className="opacity-60 dark:text-white text-slate-600">Ready to add your games?</p>
        </div>
        <button 
          onClick={() => {
            if (areSubmissionsLocked) {
              alert(
                !activeEvent
                  ? "There is no active event. Submissions are closed."
                  : "The event countdown has ended. Submissions are locked."
              );
              return;
            }
            setShowForm(true);
          }}
          disabled={areSubmissionsLocked}
          className={cn(
            "w-full sm:w-auto text-white px-6 py-3 rounded-xl font-bold transition-all flex items-center justify-center gap-2",
            areSubmissionsLocked
              ? "bg-slate-700/60 text-slate-400 border border-slate-600 cursor-not-allowed shadow-none"
              : cn(theme.bg, theme.glow)
          )}
        >
          <Plus size={20} />
          {areSubmissionsLocked
            ? !activeEvent
              ? "Submissions Closed (No Event)"
              : "Submissions Locked (Event Ended)"
            : "Submit Game"}
        </button>
      </div>

      {showForm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-start md:items-center justify-center p-4 overflow-y-auto">
          <div className={cn(
            "dark:bg-[#151515] bg-white border rounded-3xl w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in duration-200 my-auto",
            theme.glow
          )}>
            <div className="p-4 sm:p-8">
              <div className="flex justify-between items-start mb-8">
                <div>
                  <h2 className="text-2xl font-bold dark:text-white text-slate-900">New Submission</h2>
                  <p className="text-sm opacity-50 mt-1 dark:text-white text-slate-500">Submit your progress for the current event</p>
                </div>
                <button onClick={handleResetForm} className="text-slate-400 dark:text-white/20 hover:text-slate-900 dark:hover:text-white transition-colors">
                  <Plus className="rotate-45" size={24} />
                </button>
              </div>

              {!selectedGame ? (
                <div className="space-y-6">
                  <div className="space-y-4">
                    <label className="text-xs uppercase font-bold opacity-30 tracking-widest dark:text-white text-slate-500">Search Game</label>
                    
                    {/* Game Name Search Box */}
                    <div className="relative group w-full">
                      <Search className={cn(
                        "absolute left-4 top-1/2 -translate-y-1/2 transition-colors",
                        searching && !igdbIdSearch.trim() && !steamAppIdSearch.trim() ? theme.text : `text-slate-300 dark:text-white/20 group-focus-within:${theme.text}`
                      )} size={18} />
                      <input 
                        type="text"
                        placeholder="Start typing a game title..."
                        className={cn("w-full dark:bg-white/5 bg-slate-50 border dark:border-white/5 border-slate-200 rounded-xl py-4 pl-12 pr-4 focus:outline-none transition-all font-sans text-sm dark:text-white text-slate-900", `focus:${theme.border}/50`)}
                        value={gameSearch}
                        onChange={(e) => {
                          setGameSearch(e.target.value);
                          if (e.target.value.trim()) {
                            setIgdbIdSearch('');
                            setSteamAppIdSearch('');
                          }
                        }}
                      />
                      {searching && !igdbIdSearch.trim() && !steamAppIdSearch.trim() && (
                        <div className="absolute right-4 top-1/2 -translate-y-1/2">
                          <Loader2 className={cn("animate-spin", theme.text)} size={18} />
                        </div>
                      )}
                    </div>

                    {/* Separator / Divider */}
                    <div className="flex items-center py-2">
                      <div className="flex-1 border-t border-slate-200 dark:border-white/5"></div>
                      <span className="px-3 text-[10px] uppercase tracking-wider opacity-30 dark:text-white text-slate-500 font-bold">or</span>
                      <div className="flex-1 border-t border-slate-200 dark:border-white/5"></div>
                    </div>

                    {/* STEAM BOX and IGDB BOX layout side-by-side */}
                    <div className="grid grid-cols-2 gap-4">
                      {/* STEAM BOX */}
                      <div className="relative group">
                        <input 
                          type="text"
                          placeholder="Steam App ID"
                          className={cn("w-full text-center dark:bg-white/5 bg-slate-50 border dark:border-white/5 border-slate-200 rounded-xl py-4 px-4 focus:outline-none transition-all font-sans text-sm dark:text-white text-slate-900", `focus:${theme.border}/50`)}
                          value={steamAppIdSearch}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const urlMatch = raw.match(/\/app\/(\d+)/);
                            const val = urlMatch ? urlMatch[1] : raw.replace(/\D/g, '');
                            setSteamAppIdSearch(val);
                            if (val.trim()) {
                              setGameSearch('');
                              setIgdbIdSearch('');
                            }
                          }}
                        />
                        {searching && steamAppIdSearch.trim() && (
                          <div className="absolute right-4 top-1/2 -translate-y-1/2">
                            <Loader2 className={cn("animate-spin", theme.text)} size={14} />
                          </div>
                        )}
                      </div>

                      {/* IGDB BOX */}
                      <div className="relative group">
                        <input 
                          type="text"
                          placeholder="IGDB ID"
                          className={cn("w-full text-center dark:bg-white/5 bg-slate-50 border dark:border-white/5 border-slate-200 rounded-xl py-4 px-4 focus:outline-none transition-all font-sans text-sm dark:text-white text-slate-900", `focus:${theme.border}/50`)}
                          value={igdbIdSearch}
                          onChange={(e) => {
                            const val = e.target.value.replace(/\D/g, '');
                            setIgdbIdSearch(val);
                            if (val.trim()) {
                              setGameSearch('');
                              setSteamAppIdSearch('');
                            }
                          }}
                        />
                        {searching && igdbIdSearch.trim() && (
                          <div className="absolute right-4 top-1/2 -translate-y-1/2">
                            <Loader2 className={cn("animate-spin", theme.text)} size={14} />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {searchError && (
                    <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-xl text-center text-red-400 text-xs font-bold flex items-center justify-center gap-2">
                      <XCircle size={16} />
                      {searchError}
                    </div>
                  )}

                  {searchResults.length > 0 && (
                    <div className="space-y-2 animate-in slide-in-from-top-2 duration-200">
                      <div className="text-[10px] uppercase font-bold opacity-30 px-1 dark:text-white text-slate-500">Suggestions</div>
                      <div className="max-h-[350px] overflow-y-auto space-y-2 pr-2 custom-scrollbar">
                        {searchResults.map((game) => (
                          <button
                            key={game.id}
                            onClick={() => {
                              setSelectedGame(game);
                            }}
                            type="button"
                            className="w-full flex gap-4 p-3 dark:bg-white/5 bg-slate-50 hover:dark:bg-white/10 hover:bg-slate-100 border dark:border-white/5 border-slate-200 rounded-xl transition-all text-left items-center group"
                          >
                            <img src={game.image} className="w-16 h-20 object-cover rounded-lg shadow-lg group-hover:scale-105 transition-transform" alt="" referrerPolicy="no-referrer" />
                            <div className="flex-1 min-w-0">
                              <h4 className={cn("font-bold text-sm transition-colors truncate dark:text-white text-slate-800", `group-hover:${theme.text}`)}>{game.title}</h4>
                              {game.summary && <p className="text-[10px] opacity-40 line-clamp-2 mt-1 dark:text-white text-slate-500">{game.summary}</p>}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {!searching && (gameSearch.trim() || steamAppIdSearch.trim() || igdbIdSearch.trim()) && searchResults.length === 0 && (
                    <div className="text-center py-8 opacity-30 text-sm italic">
                      No games found matching "{steamAppIdSearch.trim() || igdbIdSearch.trim() || gameSearch.trim()}"
                    </div>
                  )}
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-6">
                  <div className="flex gap-4 p-4 dark:bg-white/5 bg-slate-50 rounded-2xl border dark:border-white/5 border-slate-200">
                    <img src={selectedGame.image} className="w-24 h-14 object-cover rounded-lg" alt="" />
                    <div className="flex-1">
                      <h3 className="font-bold dark:text-white text-slate-900">{selectedGame.title}</h3>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-1">
                        <button 
                          type="button"
                          onClick={() => setSelectedGame(null)}
                          className={cn("text-[10px] uppercase font-bold hover:underline", theme.text)}
                        >
                          Change Game
                        </button>
                        {selectedGame.steam_appid && (
                           <a 
                             href={`https://store.steampowered.com/app/${selectedGame.steam_appid}`} 
                             target="_blank" 
                             rel="noopener noreferrer"
                             className="flex items-center gap-1.5 text-[10px] font-bold dark:text-white/40 text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                           >
                             <img src="https://upload.wikimedia.org/wikipedia/commons/8/83/Steam_icon_logo.svg" className="w-3.5 h-3.5 filter invert opacity-60" alt="" />
                             Steam
                           </a>
                        )}
                        {hltbInfo && !hltbInfo.notFound && (
                          <div className="flex items-center gap-2 text-[10px] font-bold text-slate-400">
                             <span className="text-purple-400/80">Main: {hltbInfo.hltb_main}h</span>
                             <span className="opacity-20">|</span>
                             <span className="text-purple-400/80">Comp: {hltbInfo.hltb_completionist}h</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Previous Event Submission Auto-Fill Prompt */}
                  {!editingId && previousGameMatch && !previousStatsDismissed && (
                    <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3 animate-in fade-in slide-in-from-top-2 duration-200">
                      <div className="flex items-start gap-2.5">
                        <History size={18} className="text-amber-500 dark:text-amber-400 shrink-0 mt-0.5" />
                        <p className="text-xs font-bold leading-relaxed dark:text-amber-200 text-amber-900">
                          Game found as previous event submission (Event: <span className="underline">{previousGameMatch.eventTitle}</span> — <span className="font-mono">{previousGameMatch.endingHours} hrs</span>, <span className="font-mono">{previousGameMatch.endingAchievements} achievements</span>). Do you wish to load the hours and achievements?
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pl-6">
                        <button
                          type="button"
                          onClick={() => {
                            setFormData(prev => ({
                              ...prev,
                              hoursBefore: String(previousGameMatch.endingHours),
                              achievementsBefore: String(previousGameMatch.endingAchievements)
                            }));
                            setPreviousStatsLoadedMsg(
                              `Loaded ${previousGameMatch.endingHours} hrs and ${previousGameMatch.endingAchievements} achievements from ${previousGameMatch.eventTitle} into Starting (Before) fields.`
                            );
                            setPreviousStatsDismissed(true);
                          }}
                          className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-black text-xs transition-all shadow-sm cursor-pointer"
                        >
                          Yes, Load Stats
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviousStatsDismissed(true)}
                          className="px-3.5 py-1.5 rounded-xl dark:bg-white/10 bg-black/5 hover:dark:bg-white/15 hover:bg-black/10 dark:text-white/80 text-slate-700 font-bold text-xs transition-all cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}

                  {previousStatsLoadedMsg && (
                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 text-xs font-bold flex items-center gap-2 animate-in fade-in duration-200">
                      <CheckCircle2 size={15} className="shrink-0" />
                      <span>{previousStatsLoadedMsg}</span>
                    </div>
                  )}

                    <div className="grid grid-cols-2 gap-x-4 gap-y-6">
                    <div className="col-span-2 space-y-2">
                       <label className="text-xs font-bold opacity-40 dark:text-white text-slate-500">Platform</label>
                       <select 
                         className={cn("w-full dark:bg-[#111] bg-slate-50 border dark:border-white/5 border-slate-200 rounded-xl p-3 focus:outline-none dark:text-white text-slate-900", `focus:${theme.border}/50`)}
                         value={formData.platform}
                         onChange={(e) => {
                           const val = e.target.value;
                           const isNintendo = val === 'Nintendo';
                           setFormData(prev => ({
                             ...prev,
                             platform: val,
                             hasNoAchievements: isNintendo ? true : prev.hasNoAchievements,
                             achievementsEarned: isNintendo ? '0' : prev.achievementsEarned === '0' ? '' : prev.achievementsEarned
                           }));
                         }}
                       >
                         {['Steam', 'Epic Games', 'Nintendo', 'Xbox', 'PlayStation', 'GoG', 'Others'].map(p => (
                           <option key={p} value={p}>{p}</option>
                         ))}
                       </select>

                       {formData.platform === 'Steam' && (
                         <div className="pt-1 space-y-2">
                           <button
                             type="button"
                             onClick={handleSyncSteamStats}
                             disabled={syncingSteam}
                             className={cn(
                               "w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold border transition-all cursor-pointer shadow-sm",
                               "dark:bg-sky-500/10 bg-sky-50 text-sky-600 dark:text-sky-400 border-sky-500/20 hover:bg-sky-500/20 dark:hover:bg-sky-500/20",
                               syncingSteam && "opacity-60 cursor-not-allowed"
                             )}
                           >
                             {syncingSteam ? (
                               <Loader2 className="w-4 h-4 animate-spin" />
                             ) : (
                               <img src="https://upload.wikimedia.org/wikipedia/commons/8/83/Steam_icon_logo.svg" className="w-3.5 h-3.5 filter invert opacity-80" alt="" />
                             )}
                             <span>{syncingSteam ? "Checking Steam Stats..." : "Sync time and achievements"}</span>
                           </button>

                           {syncResult && (
                             <div className={cn(
                               "text-xs font-bold p-3 rounded-xl border flex items-center gap-2 animate-in fade-in duration-200",
                               syncResult.type === 'success'
                                 ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/20"
                                 : "bg-red-500/10 text-red-400 border-red-500/20"
                             )}>
                               {syncResult.type === 'success' ? <CheckCircle2 size={16} className="shrink-0" /> : <XCircle size={16} className="shrink-0" />}
                               <span>{syncResult.message}</span>
                             </div>
                           )}
                         </div>
                       )}
                    </div>

                    <div className="space-y-2 col-span-2">
                       <label className="text-xs font-bold opacity-40 dark:text-white text-slate-500">Completion Status</label>
                       <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                         {(['unfinished', 'beaten', 'completed', 'abandoned'] as const).map((s) => (
                           <button
                            key={s}
                            type="button"
                            onClick={() => setFormData({...formData, completionStatus: s})}
                            className={cn(
                              "py-2 px-1 text-[10px] font-bold uppercase rounded-lg border transition-all truncate",
                              formData.completionStatus === s 
                                ? `${theme.bg} text-white ${theme.border}` 
                                : "dark:bg-white/5 bg-slate-50 border-black/5 dark:border-white/5 opacity-40 hover:opacity-100"
                            )}
                           >
                             {s}
                           </button>
                         ))}
                       </div>
                       
                       {(formData.completionStatus === 'beaten' || formData.completionStatus === 'completed') && (
                         <div className="mt-3 p-3 dark:bg-white/5 bg-slate-50 rounded-xl border border-black/5 dark:border-white/5 space-y-2">
                           <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                             <span className="text-[10px] font-bold dark:text-slate-300 text-slate-600">
                               Beaten during previous event?
                             </span>
                             <div className="flex gap-2">
                               {(['no', 'yes'] as const).map((opt) => (
                                 <button
                                   key={opt}
                                   type="button"
                                   onClick={() => setFormData({...formData, beatenPrevious: opt})}
                                   className={cn(
                                     "px-3 py-1 text-[10px] font-bold uppercase rounded-md border transition-all",
                                     formData.beatenPrevious === opt
                                       ? `${theme.bg} text-white ${theme.border}`
                                       : "bg-transparent border-black/10 dark:border-white/10 opacity-60 hover:opacity-100"
                                   )}
                                 >
                                   {opt}
                                 </button>
                               ))}
                             </div>
                           </div>
                           
                           {formData.completionStatus === 'beaten' && formData.beatenPrevious === 'no' && (
                             <div className="text-[10px] text-emerald-400 font-bold flex items-center gap-1 mt-0.5">
                               <CheckCircle2 size={10} /> +15 Beaten Bonus Applied
                             </div>
                           )}
                           {formData.completionStatus === 'beaten' && formData.beatenPrevious === 'yes' && (
                             <div className="text-[10px] text-amber-400 font-bold flex items-center gap-1 mt-0.5 leading-tight">
                               ⚠️ No Beaten Bonus; treated as "unfinished" status for scoring.
                             </div>
                           )}
                           {formData.completionStatus === 'completed' && (
                             <div className="text-[10px] text-emerald-400 font-bold flex items-center gap-1 mt-0.5">
                               <CheckCircle2 size={10} /> +30 Completion Bonus Applied
                             </div>
                           )}
                         </div>
                       )}
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-bold opacity-40 dark:text-white text-slate-500">Achievements Earned (Total)</label>
                      <input 
                        required
                        type="number"
                        placeholder="0"
                        className={cn("w-full dark:bg-white/5 bg-slate-50 border dark:border-white/5 border-slate-200 rounded-xl p-3 focus:outline-none dark:text-white text-slate-900", `focus:${theme.border}/50`)}
                        value={formData.achievementsEarned}
                        onChange={(e) => setFormData({...formData, achievementsEarned: e.target.value})}
                      />
                      {!(formData.hasNoAchievements || formData.platform === 'Nintendo') && (() => {
                        const total = parseInt(formData.achievementsEarned) || 0;
                        const before = parseInt(formData.achievementsBefore) || 0;
                        const hoursB = parseFloat(formData.hoursBefore) || 0;
                        const finalEarned = Math.max(0, total - before);
                        const isZeroAchAllowed = before > 0 && hoursB > 0;
                        return (
                          <div className={cn("text-[10px] font-bold mt-1 shrink-0 flex items-center justify-between flex-wrap gap-1", finalEarned > 0 ? "text-emerald-500" : (isZeroAchAllowed ? "text-amber-500" : "text-slate-400 opacity-60"))}>
                            <span>Achievements unlocked during event: <span className="font-mono text-xs">{finalEarned}</span></span>
                            {finalEarned === 0 && (
                              <span className={cn("text-[9px] px-1.5 py-0.5 rounded border uppercase tracking-wider", isZeroAchAllowed ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/20" : "bg-amber-500/10 text-amber-500 border-amber-500/20")}>
                                {isZeroAchAllowed ? "✓ 0 Achievements Allowed (Hours & Ach Before > 0)" : "Requires Hours & Ach Before > 0"}
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                    <div className="space-y-2">
                      <label className="text-xs font-bold opacity-40 dark:text-white text-slate-500">Hours Played (Total)</label>
                      <input 
                        required
                        type="number"
                        step="0.1"
                        placeholder="0.0"
                        className={cn("w-full dark:bg-white/5 bg-slate-50 border dark:border-white/5 border-slate-200 rounded-xl p-3 focus:outline-none dark:text-white text-slate-900", `focus:${theme.border}/50`)}
                        value={formData.hoursPlayed}
                        onChange={(e) => setFormData({...formData, hoursPlayed: e.target.value})}
                      />
                      {(() => {
                        const total = parseFloat(formData.hoursPlayed) || 0;
                        const before = parseFloat(formData.hoursBefore) || 0;
                        const finalHours = Math.max(0, total - before);
                        return (
                          <div className={cn("text-[10px] font-bold mt-1 shrink-0", finalHours > 0 ? "text-emerald-500" : "text-slate-400 opacity-60")}>
                            Playtime during event: <span className="font-mono text-xs">{finalHours.toFixed(1)} hrs</span>
                          </div>
                        );
                      })()}
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-bold opacity-40 tracking-tighter dark:text-white text-slate-500">Achievements (Before)</label>
                      <input 
                        required
                        type="number"
                        placeholder="0"
                        className={cn("w-full dark:bg-white/5 bg-slate-50 border dark:border-white/5 border-slate-200 rounded-xl p-3 focus:outline-none dark:text-white text-slate-900", `focus:${theme.border}/50`)}
                        value={formData.achievementsBefore}
                        onChange={(e) => setFormData({...formData, achievementsBefore: e.target.value})}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-xs font-bold opacity-40 tracking-tighter dark:text-white text-slate-500">Hours (Before)</label>
                      <input 
                        required
                        type="number"
                        step="0.1"
                        placeholder="0.0"
                        className={cn("w-full dark:bg-white/5 bg-slate-50 border dark:border-white/5 border-slate-200 rounded-xl p-3 focus:outline-none dark:text-white text-slate-900", `focus:${theme.border}/50`)}
                        value={formData.hoursBefore}
                        onChange={(e) => setFormData({...formData, hoursBefore: e.target.value})}
                      />
                    </div>

                    <div className="col-span-2 flex items-center gap-2 bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/5 rounded-xl p-3">
                      <input
                        type="checkbox"
                        id="hasNoAchievements"
                        checked={formData.hasNoAchievements || formData.platform === 'Nintendo'}
                        disabled={formData.platform === 'Nintendo'}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setFormData(prev => ({
                            ...prev,
                            hasNoAchievements: checked,
                            achievementsEarned: checked ? '0' : prev.achievementsEarned === '0' ? '' : prev.achievementsEarned
                          }));
                        }}
                        className="w-4 h-4 rounded border-slate-300 dark:border-white/10 text-blue-600 focus:ring-blue-500 dark:bg-black/30 cursor-pointer"
                      />
                      <label htmlFor="hasNoAchievements" className="text-xs font-bold dark:text-white/80 text-slate-700 select-none cursor-pointer">
                        Game has no achievements or is on Nintendo.
                      </label>
                    </div>

                    {(formData.hasNoAchievements || formData.platform === 'Nintendo') && (() => {
                      const hp = parseFloat(formData.hoursPlayed) || 0;
                      const hb = parseFloat(formData.hoursBefore) || 0;
                      const fh = Math.max(0, hp - hb);
                      const gTitle = selectedGame?.title || '';
                      const hVal = hltbData[gTitle] || { hltb_main: 0, hltb_extras: 0 };
                      const s0 = calculateNonAchievementPoints(0, fh, hVal, formData.completionStatus);
                      const s1 = calculateNonAchievementPoints(1, fh, hVal, formData.completionStatus);
                      const s2 = calculateNonAchievementPoints(2, fh, hVal, formData.completionStatus);

                      return (
                        <div className={cn("col-span-2 space-y-3 border rounded-xl p-4", theme.secondary, theme.border)}>
                          <label className={cn("text-xs font-bold uppercase tracking-wider block font-sans", theme.text)}>No Achievements Category</label>
                          <div className="grid grid-cols-3 gap-2">
                            <div className="dark:bg-black/30 bg-white/50 border border-slate-200 dark:border-white/5 rounded-lg p-2.5 text-center">
                              <span className="block text-[9px] uppercase tracking-wider text-slate-500 dark:text-white/40">Level 0 (x0.1)</span>
                              <span className="text-xs sm:text-sm font-black dark:text-white text-slate-800">{s0} pts</span>
                            </div>
                            <div className="dark:bg-black/30 bg-white/50 border border-slate-200 dark:border-white/5 rounded-lg p-2.5 text-center">
                              <span className="block text-[9px] uppercase tracking-wider text-slate-500 dark:text-white/40">Level 1 (x0.4)</span>
                              <span className="text-xs sm:text-sm font-black dark:text-white text-slate-800">{s1} pts</span>
                            </div>
                            <div className={cn("border rounded-lg p-2.5 text-center", theme.secondary, theme.border)}>
                              <span className={cn("block text-[9px] uppercase tracking-wider font-bold", theme.text)}>Level 2 (Full)</span>
                              <span className={cn("text-xs sm:text-sm font-black", theme.text)}>{s2} pts</span>
                            </div>
                          </div>
                          <p className="text-[10px] dark:text-white/40 text-slate-500 italic leading-normal">
                            Level 0 gives 10% base points (no completion bonus). Level 1 gives 40% base points (no completion bonus). Level 2 gives 100% base points + 20 pts completion bonus (if completed). The final level is set by admins. Remember to send all required proof on Discord, and link the message in the notes!
                          </p>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="p-4 dark:bg-white/5 bg-slate-50 rounded-2xl border dark:border-white/5 border-slate-200 flex items-center justify-between">
                    <div className="flex flex-col">
                      <span className="text-[10px] uppercase font-bold opacity-30 dark:text-white text-slate-500">
                        {(formData.hasNoAchievements || formData.platform === 'Nintendo') ? "Award Category" : "Multiplier"}
                      </span>
                      <span className={cn("text-lg font-black", theme.text)}>
                        {(formData.hasNoAchievements || formData.platform === 'Nintendo') ? (
                          formData.level === 0 ? "Level 0 (x0.1 HLTB)" : formData.level === 1 ? "Level 1 (x0.4 Time)" : "Level 2 (Full Bracketed)"
                        ) : (
                          `${multiplierPreview.toFixed(1)}x`
                        )}
                      </span>
                    </div>
                    <div className="flex flex-col items-end">
                      <span className="text-[10px] uppercase font-bold opacity-30 dark:text-white text-slate-500">Score Preview</span>
                      <span className={cn("text-2xl font-black", theme.text)}>{scorePreview} <span className="text-xs opacity-50 font-sans">PTS</span></span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-bold opacity-40 dark:text-white text-slate-500">Proof Link / Notes (Optional)</label>
                    <textarea 
                      placeholder="Any links to screenshots or other notes such as 'played on Epic' or 'will update later'..."
                      className={cn("w-full dark:bg-white/5 bg-slate-50 border dark:border-white/5 border-slate-200 rounded-xl p-4 focus:outline-none min-h-[100px] resize-none dark:text-white text-slate-900", `focus:${theme.border}/50`)}
                      value={formData.notes}
                      onChange={(e) => setFormData({...formData, notes: e.target.value})}
                    />
                  </div>

                  <button 
                    disabled={submitting}
                    className={cn("w-full py-4 text-white rounded-xl font-bold transition-all disabled:opacity-50", theme.bg, theme.glow)}
                  >
                    {submitting ? <Loader2 className="animate-spin mx-auto" size={24} /> : 'Submit Progress'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Submissions List */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 mb-8">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 w-full lg:w-auto mt-4 sm:mt-0">
          <h2 className="text-xl font-bold shrink-0">My submissions</h2>
          
          {/* Submissions Search Bar */}
          <div className="relative w-full sm:w-[240px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-white/30" size={14} />
            <input
              type="text"
              placeholder="Search my games..."
              value={submissionsSearchQuery}
              onChange={(e) => setSubmissionsSearchQuery(e.target.value)}
              className={cn(
                "w-full dark:bg-white/5 bg-slate-50 border dark:border-white/5 border-slate-200 rounded-xl py-2 pl-9 pr-8 focus:outline-none transition-all font-sans text-xs dark:text-white text-slate-900",
                `focus:${theme.border}/50`
              )}
            />
            {submissionsSearchQuery && (
              <button
                onClick={() => setSubmissionsSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-white/30 hover:dark:text-white hover:text-slate-900 transition-colors"
                title="Clear Search"
              >
                <Plus className="rotate-45" size={14} />
              </button>
            )}
          </div>
        </div>
        
        <div className="flex flex-wrap items-center gap-2">
          {(['all', 'pending', 'rejected', 'unfinished', 'beaten', 'completed', 'abandoned'] as const).map((status) => (
            <button
              key={status}
              onClick={() => setCompletionFilter(status)}
              className={cn(
                "px-4 py-1.5 rounded-lg text-[10px] font-bold uppercase transition-all border",
                completionFilter === status 
                  ? theme.bg + " text-white " + theme.border
                  : "dark:bg-white/5 bg-black/5 dark:text-white/40 text-slate-500 hover:dark:text-white hover:text-slate-900 border-transparent"
              )}
            >
              {status}
            </button>
          ))}
        </div>
      </div>
      
      {loading || loadingEvents ? (
        <div className="text-center py-24 opacity-30 animate-pulse dark:text-white text-slate-400">Loading submissions...</div>
      ) : submissions.length === 0 ? (
        <div className="text-center py-24 border-2 border-dashed dark:border-white/5 border-slate-200 rounded-3xl">
          <History size={48} className="mx-auto text-slate-300 dark:text-white/10 mb-4" />
          <p className="opacity-40 font-medium dark:text-white text-slate-800">No submissions yet.</p>
          <p className="text-sm opacity-20 mt-1 dark:text-white text-slate-600">Your game progress will appear here once submitted.</p>
        </div>
      ) : (
        <div className="mb-12">
          <h3 className="text-xs uppercase tracking-widest font-bold opacity-30 mb-6 dark:text-white text-slate-500">Current event</h3>
          
          {currentEventSubmissions.length === 0 ? (
            <div className="text-center py-12 dark:bg-white/5 bg-black/5 rounded-2xl border border-dashed dark:border-white/10 border-slate-200">
               <p className="text-xs font-bold uppercase tracking-widest opacity-30 dark:text-white text-slate-500">Nothing to see here...</p>
               <p className="text-[10px] opacity-20 mt-1 dark:text-white text-slate-600 italic">No entries match the selected filter</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-6">
              {currentEventSubmissions.map((sub) => (
                <div 
                  key={sub.id} 
                  className="flex flex-col gap-3 group cursor-pointer lg:cursor-default"
                  onClick={() => setActiveMobileCard(activeMobileCard === sub.id ? null : sub.id)}
                >
                  <div className={cn(
                    "aspect-[3/4] dark:bg-[#111111] bg-white rounded-xl overflow-hidden border relative shadow-xl transition-all duration-300",
                    "dark:border-white/5 border-slate-200",
                    theme.glow,
                    "group-hover:shadow-[0_0_25px_-5px_rgba(0,0,0,0.2)]"
                  )}>
                    <img 
                      src={sub.game_name === 'Screenshot Points' || sub.game_name === 'Bingo Points' || sub.game_image?.includes('1471391') ? (sub.game_name === 'Bingo Points' ? 'https://cdn-icons-png.flaticon.com/512/5815/5815809.png' : 'https://i.ibb.co/gZPKx2qh/gwg-extra-points.png') : sub.game_image} 
                      alt={sub.game_name} 
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" 
                      referrerPolicy="no-referrer"
                    />
                    
                    {/* The Click/Hover Overlay */}
                    <div className={cn(
                      "absolute inset-0 bg-black/70 transition-opacity flex flex-col items-center justify-center p-2 sm:p-4 gap-2 sm:gap-4",
                      activeMobileCard === sub.id 
                        ? "opacity-100 pointer-events-auto" 
                        : "opacity-0 pointer-events-none lg:group-hover:opacity-100 lg:group-hover:pointer-events-auto"
                    )}>
                      <div className="flex flex-col items-center gap-0.5 sm:gap-1">
                        <div className="flex items-center gap-1 sm:gap-2 text-[10px] sm:text-xs font-bold text-white">
                          🏆 {sub.achievements_during}
                        </div>
                        <div className="flex items-center gap-1 sm:gap-2 text-[10px] sm:text-xs font-bold text-white">
                          🕒 {Math.max(0, Number(sub.hours_during || 0) - Number(sub.hours_before || 0)).toFixed(1)}h
                        </div>
                      </div>
                      
                      <div className="flex flex-col gap-1.5 sm:gap-2 w-full max-w-[120px] px-2 sm:px-0">
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            handleEdit(sub);
                          }}
                          className="w-full bg-white/20 hover:bg-white/30 text-white rounded-md sm:rounded-lg py-1.5 sm:py-2 font-bold text-[9px] sm:text-[10px] uppercase transition-all"
                        >
                          Edit
                        </button>
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDelete(sub.id);
                          }}
                          className="w-full bg-red-500/20 hover:bg-red-500/40 text-red-500 hover:text-white rounded-md sm:rounded-lg py-1.5 sm:py-2 font-bold text-[9px] sm:text-[10px] uppercase transition-all border border-red-500/20"
                        >
                          Delete
                        </button>
                      </div>

                      <div className="text-[8px] sm:text-[10px] opacity-60 font-bold text-white mt-1 sm:mt-0">
                        {new Date(sub.created_at).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                  
                  {/* Card Title and Details */}
                  <div className="flex flex-col gap-2 px-1">
                    <div className="flex items-center gap-2">
                      <h4 className="font-bold text-sm truncate dark:text-white text-slate-800 capitalize flex-1">{sub.game_name}</h4>
                    </div>
                    <div className="flex items-center gap-2">
                      {sub.status === 'verified' ? (
                        <>
                          <CheckCircle2 size={14} className="text-emerald-400" />
                          <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-tighter">Submission accepted</span>
                        </>
                      ) : sub.status === 'rejected' ? (
                        <>
                          <XCircle size={14} className="text-red-400" />
                          <span className="text-[10px] font-bold text-red-500 uppercase tracking-tighter">Submission rejected</span>
                        </>
                      ) : (
                        <>
                          <Clock size={14} className="text-amber-400" />
                          <span className="text-[10px] font-bold text-amber-500 uppercase tracking-tighter">Pending review</span>
                        </>
                      )}
                    </div>
                    {sub.completion_status && (
                      <div className="flex flex-wrap gap-1 items-center mt-0.5">
                        <span className={cn(
                          "text-[8px] font-extrabold uppercase px-1.5 py-0.5 rounded border leading-none",
                          sub.completion_status === 'completed' ? "bg-purple-500/10 text-purple-400 border-purple-500/20" :
                          sub.completion_status === 'beaten' ? "bg-blue-500/10 text-blue-400 border-blue-500/20" :
                          sub.completion_status === 'abandoned' ? "bg-slate-500/10 text-slate-400 border-slate-500/20" :
                          "bg-white/5 text-white/40 border-white/10"
                        )}>
                          {sub.completion_status}
                        </span>
                        {sub.beaten_previous === 'yes' && (
                          <span className="text-[8px] font-extrabold uppercase px-1.5 py-0.5 rounded border leading-none bg-amber-500/10 text-amber-500 border-amber-500/20">
                            Prev Beaten
                          </span>
                        )}
                      </div>
                    )}
                    {sub.status === 'rejected' && sub.rejection_reason && (
                      <div className="p-2 bg-red-500/5 border border-red-500/10 rounded-lg text-[9px] text-red-300 leading-tight italic">
                        <span className="font-bold uppercase opacity-50 block mb-1">Reason:</span>
                        {sub.rejection_reason}
                      </div>
                    )}
                    {(() => {
                      const subMeta = parseNotesMeta(sub.notes || '');
                      if (!subMeta.adminEditNote) return null;
                      return (
                        <div className="p-2 bg-amber-500/10 border border-amber-500/20 rounded-lg text-[9px] dark:text-amber-200 text-amber-900 leading-tight" title={subMeta.adminEditNote}>
                          <span className="font-bold uppercase text-amber-500 dark:text-amber-400 block mb-0.5">
                            Admin Edit{subMeta.adminEditedBy ? ` (${subMeta.adminEditedBy})` : ''}:
                          </span>
                          <span className="line-clamp-3 break-words">{subMeta.adminEditNote}</span>
                        </div>
                      );
                    })()}
                    {sub.status === 'verified' && (
                      <div className="text-[9px] font-bold opacity-40">
                        Awarded {sub.points || 0} PTS
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-12">
        <h3 className="text-xs uppercase tracking-widest font-bold opacity-30 mb-6 dark:text-white text-slate-500">Past events</h3>
        {pastEventSubmissions.length === 0 ? (
          <div className="text-center py-12 dark:bg-white/5 bg-slate-50 rounded-2xl border border-dashed dark:border-white/5 border-black/5">
            <p className="text-xs font-bold uppercase tracking-widest opacity-30 dark:text-white text-slate-500">Nothing to see here...</p>
            <p className="text-[10px] opacity-20 mt-1 dark:text-white text-slate-600 italic">No past event entries found</p>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-6 animate-in fade-in duration-300">
              {paginatedPastSubmissions.map((sub) => (
                <div 
                  key={sub.id}
                  className="group relative flex flex-col rounded-2xl overflow-hidden border border-black/5 dark:border-white/5 bg-[#111111] hover:border-blue-500/40 hover:shadow-lg transition-all duration-300 transform hover:-translate-y-1 min-w-0"
                  onClick={() => setActiveMobileCard(activeMobileCard === sub.id ? null : sub.id)}
                >
                  <div className="aspect-[3/4] relative w-full overflow-hidden bg-black/40">
                    {sub.game_image ? (
                      <img 
                        src={sub.game_name === 'Screenshot Points' || sub.game_name === 'Bingo Points' || sub.game_image?.includes('1471391') ? (sub.game_name === 'Bingo Points' ? 'https://cdn-icons-png.flaticon.com/512/5815/5815809.png' : 'https://i.ibb.co/gZPKx2qh/gwg-extra-points.png') : sub.game_image} 
                        alt={sub.game_name} 
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" 
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center opacity-30 gap-2">
                        <Gamepad2 size={36} />
                        <span className="text-[10px] text-center px-1 truncate w-full font-bold">{sub.game_name}</span>
                      </div>
                    )}

                    <div className={cn(
                      "absolute inset-0 bg-black/80 transition-opacity flex flex-col items-center justify-center p-2 gap-2 z-10",
                      activeMobileCard === sub.id 
                        ? "opacity-100 pointer-events-auto" 
                        : "opacity-0 pointer-events-none lg:group-hover:opacity-100 lg:group-hover:pointer-events-auto"
                    )}>
                      <div className="flex flex-col items-center gap-0.5">
                        <div className="flex items-center gap-1 text-[10px] font-bold text-white">
                          🏆 {sub.achievements_during} Ach
                        </div>
                        <div className="flex items-center gap-1 text-[10px] font-bold text-white">
                          🕒 {Math.max(0, Number(sub.hours_during || 0) - Number(sub.hours_before || 0)).toFixed(1)}h Played
                        </div>
                      </div>
                      
                      <div className="flex flex-col gap-1 w-full max-w-[100px] px-1">
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            handleEdit(sub);
                          }}
                          className="w-full bg-white/20 hover:bg-white/30 text-white rounded-md py-1 font-bold text-[9px] uppercase transition-all"
                        >
                          Edit
                        </button>
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDelete(sub.id);
                          }}
                          className="w-full bg-red-500/20 hover:bg-red-500/40 text-red-500 hover:text-white rounded-md py-1 font-bold text-[9px] uppercase transition-all border border-red-500/20"
                        >
                          Delete
                        </button>
                      </div>

                      <div className="text-[8px] opacity-60 font-bold text-white mt-1">
                        {new Date(sub.created_at).toLocaleDateString()}
                      </div>
                    </div>
                  </div>

                  <div className="p-3.5 flex flex-col gap-1.5 min-w-0 bg-white/5">
                    <h3 className="font-bold text-sm dark:text-white text-slate-800 truncate capitalize" title={sub.game_name}>
                      {sub.game_name}
                    </h3>

                    <div className="flex items-center gap-2">
                      {sub.status === 'verified' ? (
                        <>
                          <CheckCircle2 size={12} className="text-emerald-400 shrink-0" />
                          <span className="text-[9px] font-extrabold text-emerald-400 uppercase tracking-tighter truncate">Accepted</span>
                        </>
                      ) : sub.status === 'rejected' ? (
                        <>
                          <XCircle size={12} className="text-red-400 shrink-0" />
                          <span className="text-[9px] font-extrabold text-red-500 uppercase tracking-tighter truncate">Rejected</span>
                        </>
                      ) : (
                        <>
                          <Clock size={12} className="text-amber-400 shrink-0" />
                          <span className="text-[9px] font-extrabold text-amber-500 uppercase tracking-tighter truncate">Pending</span>
                        </>
                      )}
                    </div>
                    {sub.completion_status && (
                      <div className="flex flex-wrap gap-1 items-center mt-0.5">
                        <span className={cn(
                          "text-[8px] font-extrabold uppercase px-1.5 py-0.5 rounded border leading-none",
                          sub.completion_status === 'completed' ? "bg-sky-500/10 text-sky-400 border-sky-500/20" :
                          sub.completion_status === 'beaten' ? "bg-green-500/10 text-green-400 border-green-500/20" :
                          sub.completion_status === 'abandoned' ? "bg-red-500/10 text-red-400 border-red-500/20" :
                          "bg-white/5 text-white/40 border-white/10"
                        )}>
                          {sub.completion_status}
                        </span>
                        {sub.beaten_previous === 'yes' && (
                          <span className="text-[8px] font-extrabold uppercase px-1.5 py-0.5 rounded border leading-none bg-amber-500/10 text-amber-500 border-amber-500/20">
                            Prev Beaten
                          </span>
                        )}
                      </div>
                    )}
                    {sub.status === 'rejected' && sub.rejection_reason && (
                      <div className="p-2 bg-red-500/5 border border-red-500/10 rounded-lg text-[9px] text-red-300 leading-tight italic truncate" title={sub.rejection_reason}>
                        <span className="font-bold uppercase opacity-50 block mb-0.5">Reason:</span>
                        {sub.rejection_reason}
                      </div>
                    )}
                    {(() => {
                      const subMeta = parseNotesMeta(sub.notes || '');
                      if (!subMeta.adminEditNote) return null;
                      return (
                        <div className="p-2 bg-amber-500/10 border border-amber-500/20 rounded-lg text-[9px] dark:text-amber-200 text-amber-900 leading-tight" title={subMeta.adminEditNote}>
                          <span className="font-bold uppercase text-amber-500 dark:text-amber-400 block mb-0.5">
                            Admin Edit{subMeta.adminEditedBy ? ` (${subMeta.adminEditedBy})` : ''}:
                          </span>
                          <span className="line-clamp-2 break-words">{subMeta.adminEditNote}</span>
                        </div>
                      );
                    })()}
                    {sub.status === 'verified' && (
                      <div className="text-[9px] font-extrabold opacity-40 uppercase tracking-tighter">
                        Awarded {sub.points || 0} PTS
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {totalPastPages > 1 && (
              <div className="flex items-center justify-center gap-4 mt-4">
                <button
                  disabled={pastEventsPage === 1}
                  onClick={() => setPastEventsPage(prev => prev - 1)}
                  className="p-2 rounded-xl bg-white/5 border border-white/5 disabled:opacity-20 hover:bg-white/10 transition-all"
                  title="Previous Page"
                >
                  <ChevronLeft size={20} />
                </button>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold opacity-60">Page</span>
                  <span className={cn("text-sm font-bold", theme.text)}>{pastEventsPage}</span>
                  <span className="text-sm font-bold opacity-60">of {totalPastPages}</span>
                </div>
                <button
                  disabled={pastEventsPage === totalPastPages}
                  onClick={() => setPastEventsPage(prev => prev + 1)}
                  className="p-2 rounded-xl bg-white/5 border border-white/5 disabled:opacity-20 hover:bg-white/10 transition-all"
                  title="Next Page"
                >
                  <ChevronRight size={20} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}