import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Camera, Image as ImageIcon, Upload, Eye, EyeOff, Heart, MessageSquare, 
  Sparkles, Trophy, ShieldCheck, Filter, Star, CheckCircle, AlertCircle, 
  Trash2, Edit2, Edit3, Lock, Settings, RefreshCw, Send, Plus, X, Layers,
  ChevronLeft, ChevronRight, Maximize2, Minimize2, Users, BarChart3, UserCheck, Search, ListFilter,
  Clock, XCircle, Check, LayoutGrid, List, Calendar, ChevronDown, ExternalLink,
  Archive, Medal, CheckSquare, Square
} from 'lucide-react';
import { useAuth } from '@/components/AuthProvider';
import { TEAM_COLORS, Team } from '@/types';
import { cn } from '@/lib/utils';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { motion, AnimatePresence } from 'motion/react';
import SteamgiftsMarkdown from './SteamgiftsMarkdown';
import SteamgiftsMarkdownEditor from './SteamgiftsMarkdownEditor';
import ScreenshotThemeArchive from './ScreenshotThemeArchive';

interface ScreenshotSubmission {
  id: string;
  event_id: string;
  user_id: string;
  user_name: string;
  user_avatar: string;
  user_team: Team;
  image_url: string;
  caption: string;
  game_name: string;
  is_spoiler: boolean;
  is_selected: boolean;
  status?: 'pending' | 'approved' | 'rejected' | 'verified';
  approved_by?: string | null;
  approved_at?: string | null;
  created_at: string;
}

interface ScreenshotVote {
  id: string;
  event_id: string;
  user_id: string;
  submission_id: string;
  created_at: string;
}

interface ScreenshotComment {
  id: string;
  submission_id: string;
  user_id: string;
  user_name: string;
  user_avatar: string;
  content: string;
  is_edited?: boolean;
  edited_at?: string | null;
  created_at: string;
}

interface ScreenshotEvent {
  id: string;
  title: string;
  description: string;
  status: 'draft' | 'submissions_open' | 'voting_active' | 'concluded';
  is_admin_only: boolean;
  is_voting_active?: boolean;
  max_submissions_per_user: number;
  submission_points?: number;
  created_at: string;
}

const TEAM_HOVER_BORDERS: Record<string, string> = {
  blue: 'hover:border-sky-500 hover:shadow-sky-500/20',
  green: 'hover:border-green-500 hover:shadow-green-500/20',
  purple: 'hover:border-purple-500 hover:shadow-purple-500/20',
  red: 'hover:border-red-500 hover:shadow-red-500/20',
  none: 'hover:border-slate-400 hover:shadow-slate-500/20'
};

const TEAM_SOLID_BUTTON: Record<string, string> = {
  blue: 'bg-sky-600 hover:bg-sky-500 text-white shadow-lg shadow-sky-500/25 border border-sky-500',
  green: 'bg-green-600 hover:bg-green-500 text-white shadow-lg shadow-green-500/25 border border-green-500',
  purple: 'bg-purple-600 hover:bg-purple-500 text-white shadow-lg shadow-purple-500/25 border border-purple-500',
  red: 'bg-red-600 hover:bg-red-500 text-white shadow-lg shadow-red-500/25 border border-red-500',
  none: 'bg-slate-700 hover:bg-slate-600 text-white shadow-lg shadow-slate-500/25 border border-slate-600'
};

const TEAM_ACTIVE_TAB: Record<string, string> = {
  blue: 'bg-sky-500/20 text-sky-300 border border-sky-500/30 shadow-sm',
  green: 'bg-green-500/20 text-green-300 border border-green-500/30 shadow-sm',
  purple: 'bg-purple-500/20 text-purple-300 border border-purple-500/30 shadow-sm',
  red: 'bg-red-500/20 text-red-300 border border-red-500/30 shadow-sm',
  none: 'bg-slate-500/20 text-slate-300 border border-slate-500/30 shadow-sm'
};

const TEAM_SUBTLE_BUTTON: Record<string, string> = {
  blue: 'bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 border border-sky-500/30',
  green: 'bg-green-600/20 hover:bg-green-600/30 text-green-300 border border-green-500/30',
  purple: 'bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border border-purple-500/30',
  red: 'bg-red-600/20 hover:bg-red-600/30 text-red-300 border border-red-500/30',
  none: 'bg-slate-600/20 hover:bg-slate-600/30 text-slate-300 border border-slate-500/30'
};

const TEAM_FOCUS_BORDER: Record<string, string> = {
  blue: 'focus:border-sky-500/50',
  green: 'focus:border-green-500/50',
  purple: 'focus:border-purple-500/50',
  red: 'focus:border-red-500/50',
  none: 'focus:border-white/30'
};

const TEAM_TEXT_ACCENT: Record<string, string> = {
  blue: 'text-sky-400',
  green: 'text-green-400',
  purple: 'text-purple-400',
  red: 'text-red-400',
  none: 'text-slate-400'
};

const TEAM_BG_ACCENT: Record<string, string> = {
  blue: 'bg-sky-500/10 border-sky-500/20 text-sky-400',
  green: 'bg-green-500/10 border-green-500/20 text-green-400',
  purple: 'bg-purple-500/10 border-purple-500/20 text-purple-400',
  red: 'bg-red-500/10 border-red-500/20 text-red-400',
  none: 'bg-slate-500/10 border-slate-500/20 text-slate-400'
};

const TEAM_CARD_STYLES: Record<string, {
  cardBg: string;
  cardBorder: string;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
  iconBg: string;
  iconBorder: string;
  iconText: string;
  inputBorder: string;
  inputFocus: string;
  btnPrimary: string;
  btnSubtle: string;
}> = {
  blue: {
    cardBg: 'from-sky-500/[0.08] via-black/20 to-sky-500/[0.02] dark:from-sky-500/[0.08] dark:to-transparent',
    cardBorder: 'border-sky-500/30',
    badgeBg: 'bg-sky-500/20',
    badgeBorder: 'border-sky-500/40',
    badgeText: 'text-sky-300',
    iconBg: 'bg-sky-500/20',
    iconBorder: 'border-sky-500/30',
    iconText: 'text-sky-400',
    inputBorder: 'border-sky-500/30 focus:border-sky-400',
    inputFocus: 'focus:border-sky-400 focus:ring-1 focus:ring-sky-500/30',
    btnPrimary: 'bg-sky-600 hover:bg-sky-500 text-white shadow-lg shadow-sky-500/25 border border-sky-500',
    btnSubtle: 'bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 border border-sky-500/40'
  },
  green: {
    cardBg: 'from-green-500/[0.08] via-black/20 to-green-500/[0.02] dark:from-green-500/[0.08] dark:to-transparent',
    cardBorder: 'border-green-500/30',
    badgeBg: 'bg-green-500/20',
    badgeBorder: 'border-green-500/40',
    badgeText: 'text-green-300',
    iconBg: 'bg-green-500/20',
    iconBorder: 'border-green-500/30',
    iconText: 'text-green-400',
    inputBorder: 'border-green-500/30 focus:border-green-400',
    inputFocus: 'focus:border-green-400 focus:ring-1 focus:ring-green-500/30',
    btnPrimary: 'bg-green-600 hover:bg-green-500 text-white shadow-lg shadow-green-500/25 border border-green-500',
    btnSubtle: 'bg-green-500/20 hover:bg-green-500/30 text-green-300 border border-green-500/40'
  },
  purple: {
    cardBg: 'from-purple-500/[0.08] via-black/20 to-purple-500/[0.02] dark:from-purple-500/[0.08] dark:to-transparent',
    cardBorder: 'border-purple-500/30',
    badgeBg: 'bg-purple-500/20',
    badgeBorder: 'border-purple-500/40',
    badgeText: 'text-purple-300',
    iconBg: 'bg-purple-500/20',
    iconBorder: 'border-purple-500/30',
    iconText: 'text-purple-400',
    inputBorder: 'border-purple-500/30 focus:border-purple-400',
    inputFocus: 'focus:border-purple-400 focus:ring-1 focus:ring-purple-500/30',
    btnPrimary: 'bg-purple-600 hover:bg-purple-500 text-white shadow-lg shadow-purple-500/25 border border-purple-500',
    btnSubtle: 'bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40'
  },
  red: {
    cardBg: 'from-red-500/[0.08] via-black/20 to-red-500/[0.02] dark:from-red-500/[0.08] dark:to-transparent',
    cardBorder: 'border-red-500/30',
    badgeBg: 'bg-red-500/20',
    badgeBorder: 'border-red-500/40',
    badgeText: 'text-red-300',
    iconBg: 'bg-red-500/20',
    iconBorder: 'border-red-500/30',
    iconText: 'text-red-400',
    inputBorder: 'border-red-500/30 focus:border-red-400',
    inputFocus: 'focus:border-red-400 focus:ring-1 focus:ring-red-500/30',
    btnPrimary: 'bg-red-600 hover:bg-red-500 text-white shadow-lg shadow-red-500/25 border border-red-500',
    btnSubtle: 'bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-500/40'
  },
  none: {
    cardBg: 'from-slate-500/[0.08] via-black/20 to-slate-500/[0.02] dark:from-slate-500/[0.08] dark:to-transparent',
    cardBorder: 'border-slate-500/30',
    badgeBg: 'bg-slate-500/20',
    badgeBorder: 'border-slate-500/40',
    badgeText: 'text-slate-300',
    iconBg: 'bg-slate-500/20',
    iconBorder: 'border-slate-500/30',
    iconText: 'text-slate-400',
    inputBorder: 'border-slate-500/30 focus:border-slate-400',
    inputFocus: 'focus:border-slate-400 focus:ring-1 focus:ring-slate-500/30',
    btnPrimary: 'bg-slate-700 hover:bg-slate-600 text-white shadow-lg shadow-slate-500/25 border border-slate-600',
    btnSubtle: 'bg-slate-500/20 hover:bg-slate-500/30 text-slate-300 border border-slate-500/40'
  }
};

export const isExternalLinkImage = (url: string | null | undefined): boolean => {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return false;
  return /^https?:\/\//i.test(trimmed);
};

export const normalizeEmbedImageUrl = (url: string | null | undefined): string => {
  if (!url) return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;

  // Imgur page URL: https://imgur.com/ABC1234 -> https://i.imgur.com/ABC1234.png
  const imgurMatch = trimmed.match(/^https?:\/\/(?:www\.)?imgur\.com\/([a-zA-Z0-9]+)$/);
  if (imgurMatch && !['a', 'gallery', 'signin', 'upload'].includes(imgurMatch[1])) {
    return `https://i.imgur.com/${imgurMatch[1]}.png`;
  }

  // Gyazo page URL: https://gyazo.com/1234567890abcdef -> https://i.gyazo.com/1234567890abcdef.png
  const gyazoMatch = trimmed.match(/^https?:\/\/gyazo\.com\/([a-zA-Z0-9]+)$/);
  if (gyazoMatch) {
    return `https://i.gyazo.com/${gyazoMatch[1]}.png`;
  }

  return trimmed;
};

export default function ScreenshotContest({ 
  onViewProfile,
  initialSubmissionId,
  targetSubmission
}: { 
  onViewProfile?: (steamId: string) => void;
  initialSubmissionId?: string | null;
  targetSubmission?: { id: string; key: number; metadata?: any } | null;
}) {
  const { user, theme } = useAuth();
  const currentUserId = user?.steamId || user?.discordId || user?.uid || '';
  const userTeam = user?.team || 'none';
  const hoverBorderClass = TEAM_HOVER_BORDERS[userTeam] || TEAM_HOVER_BORDERS['none'];
  const teamSolidBtn = TEAM_SOLID_BUTTON[userTeam] || TEAM_SOLID_BUTTON['none'];
  const teamActiveTab = TEAM_ACTIVE_TAB[userTeam] || TEAM_ACTIVE_TAB['none'];
  const teamSubtleBtn = TEAM_SUBTLE_BUTTON[userTeam] || TEAM_SUBTLE_BUTTON['none'];
  const teamFocusBorder = TEAM_FOCUS_BORDER[userTeam] || TEAM_FOCUS_BORDER['none'];
  const teamTextAccent = TEAM_TEXT_ACCENT[userTeam] || TEAM_TEXT_ACCENT['none'];
  const teamBgAccent = TEAM_BG_ACCENT[userTeam] || TEAM_BG_ACCENT['none'];
  const userTeamColors = TEAM_COLORS[userTeam as Team] || TEAM_COLORS['none'];
  const currentTeamStyle = TEAM_CARD_STYLES[userTeam] || TEAM_CARD_STYLES['none'];

  const [event, setEvent] = useState<ScreenshotEvent | null>(null);
  const [allScreenshotEvents, setAllScreenshotEvents] = useState<any[]>([]);
  // Competition Events state (linked with Events component)
  const [competitionEvents, setCompetitionEvents] = useState<any[]>([]);
  const [activeCompetitionEvent, setActiveCompetitionEvent] = useState<any | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string>('active'); // 'active' | 'all' | specific event id

  const hasActiveEvent = Boolean(activeCompetitionEvent);
  const isCountdownEnded = Boolean(
    activeCompetitionEvent?.end_date && 
    new Date(activeCompetitionEvent.end_date).getTime() <= Date.now()
  );
  const isVotingActive = event?.status === 'voting_active' || Boolean(event?.is_voting_active);
  const areSubmissionsAllowed = hasActiveEvent && !isCountdownEnded && !isVotingActive && event?.status !== 'concluded';

  const [submissions, setSubmissions] = useState<ScreenshotSubmission[]>([]);
  const [votes, setVotes] = useState<ScreenshotVote[]>([]);
  const [comments, setComments] = useState<ScreenshotComment[]>([]);
  const [loading, setLoading] = useState(true);

  // Check if a submission belongs to the current user (handles steamId, discordId, and uid variations)
  const isUserSubmission = (subUserId: string | undefined | null): boolean => {
    if (!subUserId || !user) return false;
    const rawSub = String(subUserId).trim();
    const cleanSub = rawSub.replace(/^discord_/, '');
    const cleanCurrent = String(currentUserId).replace(/^discord_/, '');
    return Boolean(
      rawSub === currentUserId ||
      cleanSub === cleanCurrent ||
      (user?.steamId && (rawSub === user.steamId || cleanSub === user.steamId)) ||
      (user?.discordId && (rawSub === user.discordId || cleanSub === user.discordId)) ||
      (user?.uid && (rawSub === user.uid || cleanSub === user.uid))
    );
  };

  // Filter and view state
  const [activeTab, setActiveTab] = useState<'all' | 'voting' | 'mine' | 'rejected' | 'archive'>('all');
  const prevVotingActiveRef = useRef(false);
  const hasManuallySelectedTabRef = useRef(false);

  // Default to "For Voting" whenever the voting period is active
  useEffect(() => {
    const hasDeepLink = Boolean(targetSubmission?.id || initialSubmissionId);
    if (isVotingActive && !prevVotingActiveRef.current) {
      if (!hasDeepLink && activeTab !== 'archive') {
        setActiveTab('voting');
        hasManuallySelectedTabRef.current = false;
      }
    } else if (!isVotingActive && prevVotingActiveRef.current) {
      if (!hasManuallySelectedTabRef.current && activeTab === 'voting') {
        setActiveTab('all');
      }
    }
    prevVotingActiveRef.current = isVotingActive;
  }, [isVotingActive, targetSubmission, initialSubmissionId, activeTab]);

  const handleSelectTab = (tab: 'all' | 'voting' | 'mine' | 'rejected' | 'archive') => {
    hasManuallySelectedTabRef.current = true;
    setActiveTab(tab);
  };

  const [viewMode, setViewMode] = useState<'gallery' | 'list'>(() => {
    const saved = localStorage.getItem('screenshot_view_mode');
    return saved === 'list' ? 'list' : 'gallery';
  });
  const [searchGame, setSearchGame] = useState('');
  const [adminStatusFilter, setAdminStatusFilter] = useState<'all' | 'approved' | 'pending' | 'rejected'>('all');
  const [isDragging, setIsDragging] = useState(false);
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({});

  // Pagination state (15, 30, 45, or 60 items per page with localStorage persistence)
  const [pageSize, setPageSize] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('screenshot_page_size');
      if (saved && [15, 30, 45, 60].includes(Number(saved))) {
        return Number(saved);
      }
    }
    return 30;
  });
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Lightbox state
  const [lightboxSubId, setLightboxSubId] = useState<string | null>(null);
  const [lightboxMobileView, setLightboxMobileView] = useState<'split' | 'image-only'>('split');

  // Admin settings state (with local storage persistence)
  const [editSubmissionPoints, setEditSubmissionPoints] = useState<number>(() => {
    const saved = localStorage.getItem('admin_screenshot_submission_points');
    return saved && !isNaN(Number(saved)) ? Number(saved) : 20;
  });

  // Submission Modal state
  const [isSubmitModalOpen, setIsSubmitModalOpen] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string>('');
  const [imageUrlInput, setImageUrlInput] = useState<string>('');
  const [gameNameInput, setGameNameInput] = useState<string>('');
  const [captionInput, setCaptionInput] = useState<string>('');
  const [isSpoilerInput, setIsSpoilerInput] = useState<boolean>(false);
  const [isSelectedInput, setIsSelectedInput] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // Comment Modal state
  const [activeCommentSubId, setActiveCommentSubId] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [commenting, setCommenting] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState('');
  const [isSavingComment, setIsSavingComment] = useState(false);

  // Edit Modal state (allows users and admins to edit screenshot link, game title, caption, spoiler)
  const [editingSub, setEditingSub] = useState<ScreenshotSubmission | null>(null);
  const [editCaption, setEditCaption] = useState('');
  const [editGameName, setEditGameName] = useState('');
  const [editImageUrl, setEditImageUrl] = useState('');
  const [editImageFile, setEditImageFile] = useState<File | null>(null);
  const [editImagePreview, setEditImagePreview] = useState('');
  const [editIsSpoiler, setEditIsSpoiler] = useState(false);
  const [editStatus, setEditStatus] = useState<'pending' | 'approved' | 'rejected'>('approved');
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Track external image loading errors gracefully to show an interactive fallback card
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const handleImageError = (subId: string) => {
    setBrokenImages(prev => ({ ...prev, [subId]: true }));
  };

  // Single Voting Entry replacement confirmation modal
  const [replaceVotingModal, setReplaceVotingModal] = useState<{
    isOpen: boolean;
    type: 'upload' | 'set_voting';
    targetSubId?: string;
    existingSub: ScreenshotSubmission;
    targetGameName?: string;
  } | null>(null);

  // Notice modal for voting status and rules
  const [votingNotice, setVotingNotice] = useState<{ title: string; message: string } | null>(null);

  // Admin tally result modal
  const [tallyResults, setTallyResults] = useState<any[] | null>(null);
  const [isTallying, setIsTallying] = useState(false);

  // User submission counts breakdown modal and user filter
  const [adminUserModalOpen, setAdminUserModalOpen] = useState(false);
  const [adminFilterUserId, setAdminFilterUserId] = useState<string | null>(null);
  const [userSearchTerm, setUserSearchTerm] = useState('');
  const gallerySectionRef = useRef<HTMLDivElement | null>(null);

  const handleClearUserFilter = () => {
    setAdminFilterUserId(null);
    if (isVotingActive && !hasManuallySelectedTabRef.current) {
      setActiveTab('voting');
    }
  };

  const handleFilterByUser = (userId: string, options?: { toggle?: boolean; showAllEvents?: boolean }) => {
    if (!userId) return;
    if (options?.toggle && adminFilterUserId === userId) {
      handleClearUserFilter();
      return;
    }
    setAdminFilterUserId(userId);
    if (options?.showAllEvents) {
      setSelectedEventId('all');
    }
    if (activeTab === 'mine' || activeTab === 'archive' || activeTab === 'voting') {
      setActiveTab('all');
    }
    setLightboxSubId(null);
    setTimeout(() => {
      gallerySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
  };

  // Event Theme Description state (toggleable for all users, editable for admins)
  const [showThemeDescription, setShowThemeDescription] = useState<boolean>(false);
  const [isEditingTheme, setIsEditingTheme] = useState<boolean>(false);
  const [editThemeText, setEditThemeText] = useState<string>('');
  const [isSavingTheme, setIsSavingTheme] = useState<boolean>(false);
  const [themeSaveError, setThemeSaveError] = useState<string | null>(null);
  const [showThemeToast, setShowThemeToast] = useState<boolean>(false);

  // Bulk Selection and Operations state for Admins
  const [selectedSubIds, setSelectedSubIds] = useState<string[]>([]);
  const [isBulkSelectActive, setIsBulkSelectActive] = useState<boolean>(false);
  const [bulkEditModalOpen, setBulkEditModalOpen] = useState<boolean>(false);
  const [bulkProcessing, setBulkProcessing] = useState<boolean>(false);
  const [bulkFeedbackToast, setBulkFeedbackToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Bulk Edit Form state
  const [bulkEditStatus, setBulkEditStatus] = useState<'keep' | 'approved' | 'pending' | 'rejected'>('keep');
  const [bulkEditGameNameMode, setBulkEditGameNameMode] = useState<'keep' | 'set'>('keep');
  const [bulkEditGameName, setBulkEditGameName] = useState<string>('');
  const [bulkEditSpoilerMode, setBulkEditSpoilerMode] = useState<'keep' | 'mark' | 'unmark'>('keep');
  const [bulkEditCaptionMode, setBulkEditCaptionMode] = useState<'keep' | 'replace' | 'append' | 'prepend'>('keep');
  const [bulkEditCaptionText, setBulkEditCaptionText] = useState<string>('');

  const cleanThemeDescription = useMemo(() => {
    if (!event?.description) return '';
    return event.description.replace(/<!--SUBMISSION_POINTS:\d+-->/g, '').trim();
  }, [event?.description]);

  // Mobile-specific states
  const [mobileAdminMenuSubId, setMobileAdminMenuSubId] = useState<string | null>(null);
  const [isMobileImageOnly, setIsMobileImageOnly] = useState(false);

  // Close mobile admin modal on Escape key
  useEffect(() => {
    if (!mobileAdminMenuSubId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileAdminMenuSubId(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileAdminMenuSubId]);

  const safeParseResponse = async (res: Response) => {
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        return await res.json();
      } catch (e) {}
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return { error: text?.slice(0, 300) || `Server responded with status ${res.status}` };
    }
  };

  const fetchData = async (showLoading: boolean = false) => {
    if (showLoading) setLoading(true);
    try {
      const res = await fetch('/api/screenshots');
      if (res.ok) {
        const data = await safeParseResponse(res);
        setEvent(data.event || null);
        if (data.events && Array.isArray(data.events)) {
          setCompetitionEvents(data.events);
          const actEvt = data.events.find((e: any) => e.is_active);
          setActiveCompetitionEvent(actEvt || data.activeEvent || null);
        } else if (data.activeEvent !== undefined) {
          setActiveCompetitionEvent(data.activeEvent);
        }
        if (data.event?.submission_points !== undefined && data.event?.submission_points !== null) {
          const pts = Number(data.event.submission_points);
          setEditSubmissionPoints(pts);
          localStorage.setItem('admin_screenshot_submission_points', String(pts));
        }
        setSubmissions(data.submissions || []);
        setVotes(data.votes || []);
        setComments(data.comments || []);
        if (data.screenshotEvents && Array.isArray(data.screenshotEvents)) {
          setAllScreenshotEvents(data.screenshotEvents);
        }
      }

      // Also ensure competition events are synchronized from /api/events
      try {
        const evRes = await fetch('/api/events');
        if (evRes.ok) {
          const evData = await safeParseResponse(evRes);
          if (Array.isArray(evData)) {
            setCompetitionEvents(evData);
            const actEvt = evData.find((e: any) => e.is_active);
            setActiveCompetitionEvent(actEvt || null);
          }
        }
      } catch (e) {}
    } catch (err) {
      console.error('Failed to load screenshot event data:', err);
    } finally {
      if (showLoading) setLoading(false);
    }
  };

  useEffect(() => {
    fetchData(true);

    const handleEventUpdate = () => {
      fetchData(false);
    };

    const handleTeamUpdate = (e: any) => {
      const detail = e?.detail;
      if (detail && detail.team) {
        const newTeam = detail.team === 'none' ? 'none' : detail.team;
        const targetIds: string[] = Array.isArray(detail.targetSteamIds)
          ? detail.targetSteamIds.map(String)
          : (detail.targetSteamId ? [String(detail.targetSteamId)] : []);

        if (targetIds.length > 0) {
          const cleanTargets = targetIds.map(t => t.replace('discord_', ''));
          setSubmissions(prev => prev.map(s => {
            const sUid = String(s.user_id || '').trim();
            const cleanSUid = sUid.replace('discord_', '');
            const matches = targetIds.includes(sUid) || cleanTargets.includes(cleanSUid);
            if (matches) {
              return { ...s, user_team: newTeam as Team };
            }
            return s;
          }));
        }
      }
      fetchData(false);
    };

    window.addEventListener('active-event-updated', handleEventUpdate);
    window.addEventListener('leaderboard-updated', handleEventUpdate);
    window.addEventListener('team-updated', handleTeamUpdate as any);

    const channel = isSupabaseConfigured && supabase
      ? supabase
          .channel('realtime-screenshots-contest')
          .on('postgres_changes', { event: '*', schema: 'public', table: 'screenshot_submissions' }, (payload) => {
            if (payload.eventType === 'UPDATE' && payload.new) {
              const updated = payload.new as any;
              setSubmissions(prev => prev.map(s => s.id === updated.id ? { ...s, user_team: updated.user_team || s.user_team } : s));
            } else {
              fetchData(false);
            }
          })
          .subscribe()
      : null;

    return () => {
      window.removeEventListener('active-event-updated', handleEventUpdate);
      window.removeEventListener('leaderboard-updated', handleEventUpdate);
      window.removeEventListener('team-updated', handleTeamUpdate as any);
      if (channel) {
        supabase?.removeChannel(channel);
      }
    };
  }, []);

  useEffect(() => {
    const targetId = targetSubmission?.id || initialSubmissionId;
    if (targetId) {
      const strId = String(targetId);
      setLightboxSubId(strId);
      setActiveTab('all');
      setSearchGame('');
      setAdminFilterUserId(null);
    }
  }, [targetSubmission, initialSubmissionId]);

  useEffect(() => {
    const targetId = targetSubmission?.id || initialSubmissionId;
    if (targetId && submissions.length > 0) {
      const strId = String(targetId);
      const cleanId = strId.replace(/^approved_sub_/, '').replace(/^sub_/, '');
      const match = submissions.find(s => 
        String(s.id) === strId || 
        String(s.id) === cleanId ||
        (s.image_url && targetSubmission?.metadata?.image_url && s.image_url === targetSubmission.metadata.image_url)
      );
      if (match) {
        setLightboxSubId(String(match.id));
      }
    }
  }, [targetSubmission, initialSubmissionId, submissions]);

  // Event scoped submissions (based on selectedEventId filter)
  const eventScopedSubmissions = useMemo(() => {
    if (selectedEventId === 'all') {
      return submissions;
    }
    if (selectedEventId === 'active') {
      if (!activeCompetitionEvent) {
        return submissions;
      }
      return submissions.filter(s => {
        if (s.event_id && s.event_id === activeCompetitionEvent.id) return true;
        // Fallback for untagged / initial screenshot event
        if (!s.event_id || s.event_id === 'evt_screenshot_01') {
          return true;
        }
        return false;
      });
    }
    return submissions.filter(s => 
      s.event_id === selectedEventId || 
      (s.event_id === 'evt_screenshot_01' && selectedEventId === activeCompetitionEvent?.id)
    );
  }, [submissions, selectedEventId, activeCompetitionEvent]);

  // List of past competition events (excluding currently active event)
  const pastEvents = useMemo(() => {
    return competitionEvents.filter(e => !e.is_active && e.id !== activeCompetitionEvent?.id);
  }, [competitionEvents, activeCompetitionEvent]);

  // Whether user is currently viewing a specific past event
  const isViewingPastEvent = useMemo(() => {
    if (selectedEventId === 'all' || selectedEventId === 'active') return false;
    return selectedEventId !== activeCompetitionEvent?.id;
  }, [selectedEventId, activeCompetitionEvent]);

  // Calculate user submissions count for currently selected event scope
  const mySubmissions = useMemo(() => {
    if (!currentUserId) return [];
    return eventScopedSubmissions.filter(s => isUserSubmission(s.user_id));
  }, [eventScopedSubmissions, currentUserId, user]);

interface UserSubmissionStat {
  userId: string;
  name: string;
  avatar: string;
  team: Team;
  count: number;
  selectedCount: number;
  lastSubmitted: string;
  games: string[];
}

  // Calculate per-user submission counts and stats for admin view and user indicators
  const userSubmissionCounts = useMemo<Record<string, UserSubmissionStat>>(() => {
    const map: Record<string, UserSubmissionStat> = {};

    eventScopedSubmissions.forEach(s => {
      const uid = s.user_id;
      if (!map[uid]) {
        map[uid] = {
          userId: uid,
          name: s.user_name || 'Member',
          avatar: s.user_avatar || '',
          team: s.user_team || 'none',
          count: 0,
          selectedCount: 0,
          lastSubmitted: s.created_at,
          games: []
        };
      }
      map[uid].count += 1;
      if (s.is_selected) map[uid].selectedCount += 1;
      if (s.game_name && !map[uid].games.includes(s.game_name)) {
        map[uid].games.push(s.game_name);
      }
      if (new Date(s.created_at) > new Date(map[uid].lastSubmitted)) {
        map[uid].lastSubmitted = s.created_at;
      }
    });

    return map;
  }, [eventScopedSubmissions]);

  const userSubmissionsList = useMemo<UserSubmissionStat[]>(() => {
    const list: UserSubmissionStat[] = Object.values(userSubmissionCounts);
    return list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [userSubmissionCounts]);

  const filteredUserList = useMemo<UserSubmissionStat[]>(() => {
    if (!userSearchTerm.trim()) return userSubmissionsList;
    const q = userSearchTerm.toLowerCase();
    return userSubmissionsList.filter(u => 
      u.name.toLowerCase().includes(q) || 
      u.team.toLowerCase().includes(q) ||
      u.games.some(g => g.toLowerCase().includes(q))
    );
  }, [userSubmissionsList, userSearchTerm]);

  // Vote map
  const voteCounts = useMemo(() => {
    const map: Record<string, number> = {};
    votes.forEach(v => {
      map[v.submission_id] = (map[v.submission_id] || 0) + 1;
    });
    return map;
  }, [votes]);

  // My voted submissions IDs
  const myVotedSubIds = useMemo(() => {
    if (!currentUserId) return new Set<string>();
    return new Set(votes.filter(v => v.user_id === currentUserId).map(v => v.submission_id));
  }, [votes, currentUserId]);

  // Mindful image helper: Avoids corrupting screenshots via canvas/GPU texture race conditions
  const processImageFile = async (file: File): Promise<string> => {
    // 1. If file is reasonably sized (<= 2MB), keep original data URL pristine with zero compression/canvas risk
    if (file.size <= 2 * 1024 * 1024) {
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve((e.target?.result as string) || '');
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
      });
    }

    // 2. For larger files (> 2MB), carefully resize/compress while preventing texture decode glitches
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        const rawResult = (e.target?.result as string) || '';
        try {
          let bitmapWidth = 0;
          let bitmapHeight = 0;
          let imageSource: ImageBitmap | HTMLImageElement | null = null;

          // Prefer createImageBitmap: performs background decoding without onload race conditions
          if (typeof createImageBitmap === 'function') {
            try {
              const bmp = await createImageBitmap(file);
              bitmapWidth = bmp.width;
              bitmapHeight = bmp.height;
              imageSource = bmp;
            } catch {
              // fallback to HTMLImageElement
            }
          }

          if (!imageSource) {
            const img = new Image();
            await new Promise<void>((imgResolve, imgReject) => {
              img.onload = () => imgResolve();
              img.onerror = () => imgReject(new Error('Image failed to load'));
              img.src = rawResult;
            });
            // Ensure bitmap is fully decoded in hardware buffer before canvas drawing (prevents Firefox striped noise)
            if ('decode' in img) {
              try {
                await img.decode();
              } catch {
                // Ignore decode error if onload already succeeded
              }
            }
            bitmapWidth = img.naturalWidth || img.width;
            bitmapHeight = img.naturalHeight || img.height;
            imageSource = img;
          }

          if (!bitmapWidth || !bitmapHeight) {
            return resolve(rawResult);
          }

          const maxDim = 1920;
          let targetWidth = bitmapWidth;
          let targetHeight = bitmapHeight;

          if (targetWidth > maxDim || targetHeight > maxDim) {
            if (targetWidth > targetHeight) {
              targetHeight = Math.round((targetHeight * maxDim) / targetWidth);
              targetWidth = maxDim;
            } else {
              targetWidth = Math.round((targetWidth * maxDim) / targetHeight);
              targetHeight = maxDim;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = targetWidth;
          canvas.height = targetHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: false });
          if (!ctx) {
            return resolve(rawResult);
          }

          // Fill clean neutral solid background to avoid uninitialized framebuffer memory / alpha corruption
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, targetWidth, targetHeight);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          ctx.drawImage(imageSource, 0, 0, targetWidth, targetHeight);

          // Close ImageBitmap if applicable to free memory
          if ('close' in imageSource && typeof (imageSource as any).close === 'function') {
            (imageSource as any).close();
          }

          // Use high quality JPEG (0.88)
          const compressed = canvas.toDataURL('image/jpeg', 0.88);

          // Sanity check: must be a valid non-empty JPEG data URL
          if (compressed && compressed.startsWith('data:image/jpeg;base64,') && compressed.length > 1000) {
            resolve(compressed.length < rawResult.length ? compressed : rawResult);
          } else {
            resolve(rawResult);
          }
        } catch (err) {
          console.warn('Image processing fallback triggered:', err);
          resolve(rawResult);
        }
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  };

  // Handle file select or drag
  const handleFileChange = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setSubmitError('Please upload a valid image file (PNG, JPG, WEBP)');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setSubmitError('File size must be under 15MB');
      return;
    }
    setImageFile(file);
    setSubmitError('');
    try {
      const processed = await processImageFile(file);
      setImagePreview(processed);
    } catch {
      const reader = new FileReader();
      reader.onloadend = () => {
        setImagePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      handleFileChange(file);
    }
  };

  // Find current user's existing voting entry if any within current event scope
  const userExistingVotingEntry = useMemo(() => {
    if (!currentUserId) return null;
    const cleanCurrent = String(currentUserId).replace('discord_', '');
    const targetScope = selectedEventId === 'all'
      ? (activeCompetitionEvent ? submissions.filter(s => s.event_id === activeCompetitionEvent.id) : submissions)
      : eventScopedSubmissions;
    return targetScope.find(s => {
      const rawSubUid = String(s.user_id || '').trim();
      const cleanSubUid = rawSubUid.replace('discord_', '');
      return (rawSubUid === currentUserId || cleanSubUid === cleanCurrent) && s.is_selected;
    }) || null;
  }, [submissions, eventScopedSubmissions, selectedEventId, activeCompetitionEvent, currentUserId]);

  const openSubmitModal = () => {
    if (!areSubmissionsAllowed) {
      if (!hasActiveEvent) {
        setVotingNotice({
          title: "Submissions Closed",
          message: "Screenshot submissions are tied to competition events. There is no active event currently in the Events tab; submissions will open automatically once a new event begins!"
        });
        return;
      }
      if (isCountdownEnded) {
        setVotingNotice({
          title: "Submissions Locked (Event Ended)",
          message: "The competition event countdown has ended. Screenshot submissions are automatically locked until the next event starts."
        });
        return;
      }
      if (isVotingActive) {
        setVotingNotice({
          title: "Submissions Closed (Voting Active)",
          message: "The voting period is currently active! Screenshot submissions are closed while votes are being cast for contestants. Submissions will reopen when the next event begins."
        });
        return;
      }
      if (event?.status === 'concluded') {
        setVotingNotice({
          title: "Submissions Concluded",
          message: "This event's screenshot submission has concluded. Submissions will reopen when the next competition event begins!"
        });
        return;
      }
    }

    setImageFile(null);
    setImagePreview('');
    setImageUrlInput('');
    setCaptionInput('');
    setGameNameInput('');
    setIsSpoilerInput(false);
    setIsSelectedInput(false);
    setSubmitError('');
    setIsSubmitModalOpen(true);
  };

  // Execute Submit Screenshot
  const executeSubmitSubmission = async (forceSelectedVoting?: boolean) => {
    if (isCountdownEnded) {
      setSubmitError('The event countdown has ended. Screenshot submissions are locked.');
      return;
    }
    const finalUrl = imagePreview || imageUrlInput;
    if (!finalUrl) {
      setSubmitError('Please select an image file or provide an image URL');
      return;
    }
    if (!gameNameInput.trim()) {
      setSubmitError('Please enter the name of the game');
      return;
    }

    const effectiveSelected = forceSelectedVoting !== undefined ? forceSelectedVoting : isSelectedInput;

    setSubmitting(true);
    setSubmitError('');

    try {
      const res = await fetch('/api/screenshots?action=submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: currentUserId,
          userName: user?.steamName || user?.discordName || 'Contestant',
          userAvatar: user?.steamAvatar || user?.discordAvatar || '',
          userTeam: user?.team || 'none',
          imageUrl: finalUrl,
          caption: captionInput.trim(),
          gameName: gameNameInput.trim(),
          isSpoiler: isSpoilerInput,
          isSelected: effectiveSelected
        })
      });

      const data = await safeParseResponse(res);
      if (!res.ok) {
        setSubmitError(data.error || `Failed to submit screenshot (HTTP ${res.status})`);
      } else {
        setIsSubmitModalOpen(false);
        setImageFile(null);
        setImagePreview('');
        setImageUrlInput('');
        setCaptionInput('');
        setGameNameInput('');
        setIsSpoilerInput(false);
        setIsSelectedInput(false);
        fetchData();
      }
    } catch (err: any) {
      setSubmitError(err.message || 'Error uploading screenshot');
    } finally {
      setSubmitting(false);
    }
  };

  // Submit Screenshot Form Handler with Single Voting Entry Check
  const handleCreateSubmission = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalUrl = imagePreview || imageUrlInput;
    if (!finalUrl) {
      setSubmitError('Please select an image file or provide an image URL');
      return;
    }
    if (!gameNameInput.trim()) {
      setSubmitError('Please enter the name of the game');
      return;
    }

    // Single Voting Entry Guarantee: If user marked this as for voting and already has an entry marked, confirm first
    if (isSelectedInput && userExistingVotingEntry) {
      setReplaceVotingModal({
        isOpen: true,
        type: 'upload',
        existingSub: userExistingVotingEntry,
        targetGameName: gameNameInput.trim()
      });
      return;
    }

    await executeSubmitSubmission();
  };

  // Execute Toggle "Set for Voting"
  const executeSetForVoting = async (subId: string) => {
    const currentSub = submissions.find(s => s.id === subId);
    const willSelect = currentSub ? !currentSub.is_selected : true;
    const cleanCurrent = String(currentUserId).replace('discord_', '');

    // Optimistically update: only at most ONE submission by this user can be selected
    setSubmissions(prev => prev.map(s => {
      const rawSubUid = String(s.user_id || '').trim();
      const cleanSubUid = rawSubUid.replace('discord_', '');
      const isMine = rawSubUid === currentUserId || cleanSubUid === cleanCurrent;
      if (isMine) {
        return { ...s, is_selected: (s.id === subId && willSelect) };
      }
      return s;
    }));

    try {
      const res = await fetch('/api/screenshots?action=select-voting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionId: subId,
          userId: currentUserId
        })
      });
      if (res.ok) {
        fetchData();
      } else {
        fetchData();
      }
    } catch (err) {
      console.error('Failed to set for voting:', err);
      fetchData();
    }
  };

  // Toggle "Set for Voting" with Single Voting Entry Replacement Check
  const handleSetForVoting = (subId: string) => {
    const currentSub = submissions.find(s => s.id === subId);
    const willSelect = currentSub ? !currentSub.is_selected : true;

    // If user is un-marking the current entry, no conflict/replacement prompt needed
    if (!willSelect) {
      executeSetForVoting(subId);
      return;
    }

    // Check if user already has another submission marked as for voting
    const cleanCurrent = String(currentUserId).replace('discord_', '');
    const existingVotingEntry = submissions.find(s => {
      const rawSubUid = String(s.user_id || '').trim();
      const cleanSubUid = rawSubUid.replace('discord_', '');
      return (rawSubUid === currentUserId || cleanSubUid === cleanCurrent) && s.is_selected && s.id !== subId;
    });

    if (existingVotingEntry) {
      setReplaceVotingModal({
        isOpen: true,
        type: 'set_voting',
        targetSubId: subId,
        existingSub: existingVotingEntry,
        targetGameName: currentSub?.game_name || 'this screenshot'
      });
      return;
    }

    executeSetForVoting(subId);
  };

  // Vote for Screenshot
  const handleVote = async (sub: ScreenshotSubmission) => {
    // Only entries marked as For Voting can be voted on
    if (!sub.is_selected) {
      return;
    }

    const isVotingActive = event?.status === 'voting_active' || Boolean(event?.is_voting_active);
    if (!isVotingActive) {
      setVotingNotice({
        title: "Voting is closed right now",
        message: "Please wait for the Voting Period to be active to vote for your favorite entries!"
      });
      return;
    }

    const rawSubUid = String(sub.user_id || '').trim();
    const cleanSubUid = rawSubUid.replace('discord_', '');
    const cleanCurrent = String(currentUserId).replace('discord_', '');
    const isMine = (
      rawSubUid === currentUserId ||
      cleanSubUid === cleanCurrent ||
      (user?.uid && (rawSubUid === String(user.uid).trim() || cleanSubUid === String(user.uid).replace('discord_', '').trim())) ||
      (user?.steamId && (rawSubUid === String(user.steamId).trim() || cleanSubUid === String(user.steamId).trim())) ||
      (user?.discordId && (cleanSubUid === String(user.discordId).trim() || rawSubUid === `discord_${user.discordId}`))
    );

    if (isMine) {
      setVotingNotice({
        title: "You can't vote for yourself, silly!",
        message: "You can't vote for yourself, silly!"
      });
      return;
    }

    // OPTIMISTIC UPDATE: Instant feedback without refreshing list or scroll jumping
    const hadVoted = myVotedSubIds.has(sub.id);
    const prevVotes = [...votes];

    if (hadVoted) {
      setVotes(prev => prev.filter(v => !(v.submission_id === sub.id && (
        String(v.user_id) === String(currentUserId) ||
        (user?.steamId && String(v.user_id) === String(user.steamId)) ||
        (user?.discordId && (String(v.user_id) === String(user.discordId) || String(v.user_id) === `discord_${user.discordId}`)) ||
        (user?.uid && String(v.user_id) === String(user.uid))
      ))));
    } else {
      const newVote: ScreenshotVote = {
        id: `opt_${Date.now()}`,
        event_id: sub.event_id || event?.id || '',
        user_id: currentUserId,
        submission_id: sub.id,
        created_at: new Date().toISOString()
      };
      setVotes(prev => [...prev, newVote]);
    }

    try {
      const res = await fetch('/api/screenshots?action=vote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionId: sub.id,
          userId: currentUserId,
          eventStatus: event?.status
        })
      });
      const data = await safeParseResponse(res);
      if (!res.ok) {
        // Revert on error
        setVotes(prevVotes);
        if (data.title || data.error?.includes('Voting is closed') || data.error?.includes('active')) {
          setVotingNotice({
            title: data.title || "Voting is closed right now",
            message: data.error || "Please wait for the Voting Period to be active to vote for your favorite entries!"
          });
        } else if (data.error?.includes('yourself') || data.error?.includes('silly')) {
          setVotingNotice({
            title: "You can't vote for yourself, silly!",
            message: "You can't vote for yourself, silly!"
          });
        } else {
          setVotingNotice({
            title: "Voting Notice",
            message: data.error || "You can't vote yet!"
          });
        }
      } else {
        // Vote was already applied optimistically! Do NOT call fetchData() which refetches all submissions
        // and resets scroll position on mobile and desktop.
      }
    } catch (err) {
      console.error('Failed to vote:', err);
      setVotes(prevVotes);
    }
  };

  // Submit comment
  const handleAddComment = async (eOrSubId?: React.FormEvent | string) => {
    if (eOrSubId && typeof eOrSubId === 'object' && 'preventDefault' in eOrSubId) {
      eOrSubId.preventDefault();
    }
    const targetSubId = typeof eOrSubId === 'string' ? eOrSubId : activeCommentSubId;
    if (!targetSubId || !commentText.trim()) return;

    setCommenting(true);
    try {
      const res = await fetch('/api/screenshots?action=comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionId: targetSubId,
          userId: currentUserId,
          userName: user?.steamName || user?.discordName || 'Member',
          userAvatar: user?.steamAvatar || user?.discordAvatar || '',
          content: commentText.trim()
        })
      });

      if (res.ok) {
        setCommentText('');
        fetchData();
      }
    } catch (err) {
      console.error('Failed to comment:', err);
    } finally {
      setCommenting(false);
    }
  };

  // Helper to check comment edit/delete permission
  const canModifyComment = (commentUserId: string) => {
    if (user?.isAdmin) return true;
    if (!currentUserId || !commentUserId) return false;
    const rawCurrent = String(currentUserId).trim();
    const cleanCurrent = rawCurrent.replace('discord_', '');
    const rawCmt = String(commentUserId).trim();
    const cleanCmt = rawCmt.replace('discord_', '');
    return Boolean(cleanCurrent && (cleanCurrent === cleanCmt || rawCurrent === rawCmt));
  };

  const handleStartEditComment = (comment: ScreenshotComment) => {
    setEditingCommentId(comment.id);
    setEditingCommentText(comment.content);
  };

  const handleCancelEditComment = () => {
    setEditingCommentId(null);
    setEditingCommentText('');
  };

  const handleSaveEditComment = async (commentId: string) => {
    if (!editingCommentText.trim() || isSavingComment) return;
    setIsSavingComment(true);
    try {
      const res = await fetch('/api/screenshots?action=edit-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commentId,
          userId: currentUserId,
          content: editingCommentText.trim(),
          isAdmin: user?.isAdmin
        })
      });
      const data = await res.json();
      if (res.ok && data.comment) {
        setComments(prev => prev.map(c => c.id === commentId ? {
          ...c,
          content: data.comment.content,
          is_edited: true,
          edited_at: data.comment.edited_at || new Date().toISOString()
        } : c));
        setEditingCommentId(null);
        setEditingCommentText('');
      } else {
        alert(data.error || 'Failed to edit comment');
      }
    } catch (err) {
      console.error('Failed to edit comment:', err);
    } finally {
      setIsSavingComment(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!window.confirm('Delete this comment?')) return;
    try {
      const res = await fetch('/api/screenshots?action=delete-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commentId,
          userId: currentUserId,
          isAdmin: user?.isAdmin
        })
      });
      const data = await res.json();
      if (res.ok) {
        setComments(prev => prev.filter(c => c.id !== commentId));
        if (editingCommentId === commentId) {
          setEditingCommentId(null);
          setEditingCommentText('');
        }
      } else {
        alert(data.error || 'Failed to delete comment');
      }
    } catch (err) {
      console.error('Failed to delete comment:', err);
    }
  };

  // Admin Actions
  const handleAdminUpdatePoints = async (points: number) => {
    const validatedPoints = Math.max(0, Number(points));
    setEditSubmissionPoints(validatedPoints);
    localStorage.setItem('admin_screenshot_submission_points', String(validatedPoints));
    setEvent(prev => prev ? { ...prev, submission_points: validatedPoints } : prev);
    try {
      const res = await fetch('/api/screenshots?action=admin-event-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submissionPoints: validatedPoints })
      });
      if (res.ok) {
        const data = await safeParseResponse(res);
        if (data.event) {
          setEvent(data.event);
          if (data.event.submission_points !== undefined && data.event.submission_points !== null) {
            const pts = Number(data.event.submission_points);
            setEditSubmissionPoints(pts);
            localStorage.setItem('admin_screenshot_submission_points', String(pts));
          }
        }
      }
    } catch (err) {
      console.error('Failed to update submission points:', err);
    }
  };

  const handleAdminToggleVoting = async () => {
    try {
      const res = await fetch('/api/screenshots?action=admin-toggle-voting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submissionPoints: editSubmissionPoints })
      });
      if (res.ok) fetchData();
    } catch (err) {
      console.error('Failed to toggle voting period:', err);
    }
  };

  const handleAdminUpdateStatus = async (newStatus: string) => {
    // Optimistically update local state so phase selector doesn't snap back
    setEvent(prev => prev ? {
      ...prev,
      status: newStatus as any,
      is_voting_active: newStatus === 'voting_active'
    } : {
      id: 'default-evt',
      title: 'Screenshot Submission',
      description: '',
      max_submissions_per_user: 10,
      created_at: new Date().toISOString(),
      status: newStatus as any,
      submission_points: editSubmissionPoints,
      is_admin_only: false,
      is_voting_active: newStatus === 'voting_active'
    });

    try {
      const res = await fetch('/api/screenshots?action=admin-event-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus, submissionPoints: editSubmissionPoints })
      });
      if (res.ok) {
        const data = await safeParseResponse(res);
        if (data.event) {
          setEvent(data.event);
        } else {
          fetchData();
        }
      }
    } catch (err) {
      console.error('Failed to update event status:', err);
    }
  };

  const handleAdminUpdateDescription = async (newDescription: string) => {
    setIsSavingTheme(true);
    setThemeSaveError(null);
    const cleanDesc = newDescription.trim();

    // Optimistically update event
    setEvent(prev => prev ? {
      ...prev,
      description: cleanDesc ? `${cleanDesc} <!--SUBMISSION_POINTS:${editSubmissionPoints}-->` : `<!--SUBMISSION_POINTS:${editSubmissionPoints}-->`
    } : prev);

    try {
      const res = await fetch('/api/screenshots?action=admin-update-description', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: activeCompetitionEvent?.id || event?.id,
          description: cleanDesc,
          submissionPoints: editSubmissionPoints
        })
      });

      if (res.ok) {
        const data = await safeParseResponse(res);
        if (data?.event) {
          setEvent(data.event);
        }
        setIsEditingTheme(false);
        setShowThemeToast(true);
        setTimeout(() => setShowThemeToast(false), 3500);
      } else {
        const errData = await safeParseResponse(res);
        setThemeSaveError(errData?.error || 'Failed to save description');
      }
    } catch (err: any) {
      console.error('Failed to update theme description:', err);
      setThemeSaveError(err?.message || 'Error saving description');
    } finally {
      setIsSavingTheme(false);
    }
  };

  const handleAdminToggleSpoiler = async (sub: ScreenshotSubmission) => {
    try {
      const res = await fetch('/api/screenshots?action=admin-update-submission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionId: sub.id,
          caption: sub.caption,
          gameName: sub.game_name,
          isSpoiler: !sub.is_spoiler
        })
      });
      if (res.ok) fetchData();
    } catch (err) {
      console.error('Failed to toggle spoiler:', err);
    }
  };

  const handleAdminSetStatus = async (subId: string, newStatus: 'approved' | 'pending' | 'rejected') => {
    const adminName = user?.steamName || user?.discordName || 'Admin';
    // Optimistic local update
    setSubmissions(prev => prev.map(s => s.id === subId ? {
      ...s,
      status: newStatus,
      approved_by: newStatus === 'approved' ? adminName : (newStatus === 'pending' ? null : s.approved_by),
      approved_at: newStatus === 'approved' ? new Date().toISOString() : (newStatus === 'pending' ? null : s.approved_at)
    } : s));
    try {
      const res = await fetch('/api/screenshots?action=admin-set-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submissionId: subId, status: newStatus, adminName })
      });
      if (res.ok) {
        fetchData();
        window.dispatchEvent(new Event('leaderboard-updated'));
        window.dispatchEvent(new Event('active-event-updated'));
      }
    } catch (err) {
      console.error('Failed to update submission status:', err);
    }
  };

  const handleDeleteSubmission = async (subId: string) => {
    if (!confirm('Are you sure you want to delete this screenshot submission? This will also remove any points awarded.')) return;
    try {
      const res = await fetch('/api/screenshots?action=delete-submission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionId: subId,
          userId: currentUserId,
          isAdmin: user?.isAdmin
        })
      });
      if (res.ok) {
        setSubmissions(prev => prev.filter(s => s.id !== subId));
        if (lightboxSubId === subId) setLightboxSubId(null);
        if (mobileAdminMenuSubId === subId) setMobileAdminMenuSubId(null);
        fetchData();
        // Dispatch custom event to notify other components (e.g. Leaderboard)
        window.dispatchEvent(new Event('leaderboard-updated'));
      } else {
        const d = await res.json().catch(() => ({}));
        alert(`Failed to delete submission: ${d.error || 'Unknown error'}`);
      }
    } catch (err) {
      console.error('Failed to delete submission:', err);
    }
  };

  const handleAdminDelete = (subId: string) => handleDeleteSubmission(subId);

  const openEditSubmissionModal = (sub: ScreenshotSubmission) => {
    setEditingSub(sub);
    setEditCaption(sub.caption || '');
    setEditGameName(sub.game_name || '');
    setEditImageUrl(sub.image_url || '');
    setEditImagePreview(sub.image_url || '');
    setEditImageFile(null);
    setEditIsSpoiler(Boolean(sub.is_spoiler));
    setEditStatus((sub.status as any) || 'approved');
    setEditError(null);
  };

  const handleEditFileChange = (file: File) => {
    if (file.size > 8 * 1024 * 1024) {
      setEditError('Image file size must be less than 8MB');
      return;
    }
    setEditImageFile(file);
    const reader = new FileReader();
    reader.onload = (e) => {
      const result = e.target?.result as string;
      setEditImagePreview(result);
      setEditImageUrl(result);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveEditSubmission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSub) return;

    const finalUrl = (editImagePreview || editImageUrl).trim();
    if (!finalUrl) {
      setEditError('Please provide an image URL link or choose an image file');
      return;
    }
    if (!editGameName.trim()) {
      setEditError('Please enter the name of the game');
      return;
    }

    setIsSavingEdit(true);
    setEditError(null);

    const adminName = user?.steamName || user?.discordName || 'Admin';

    try {
      const endpoint = user?.isAdmin
        ? '/api/screenshots?action=admin-update-submission'
        : '/api/screenshots?action=update-submission';

      const payload: any = {
        submissionId: editingSub.id,
        imageUrl: finalUrl,
        gameName: editGameName.trim(),
        caption: editCaption.trim(),
        isSpoiler: editIsSpoiler,
        userId: currentUserId,
        isAdmin: Boolean(user?.isAdmin)
      };

      if (user?.isAdmin) {
        payload.status = editStatus;
        payload.adminName = adminName;
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await safeParseResponse(res);
      if (!res.ok) {
        setEditError(data.error || 'Failed to update submission');
      } else {
        // Clear broken image record if previously broken
        setBrokenImages(prev => {
          const next = { ...prev };
          delete next[editingSub.id];
          return next;
        });

        // Optimistic local update
        setSubmissions(prev => prev.map(s => {
          if (s.id !== editingSub.id) return s;
          return {
            ...s,
            image_url: finalUrl,
            game_name: editGameName.trim(),
            caption: editCaption.trim(),
            is_spoiler: editIsSpoiler,
            status: user?.isAdmin ? editStatus : s.status
          };
        }));

        setEditingSub(null);
        setBulkFeedbackToast({
          type: 'success',
          message: 'Screenshot submission updated successfully!'
        });
        setTimeout(() => setBulkFeedbackToast(null), 4000);
        fetchData();
        window.dispatchEvent(new Event('leaderboard-updated'));
      }
    } catch (err: any) {
      console.error('Failed to edit submission:', err);
      setEditError(err.message || 'Error updating submission');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleAdminSaveEdit = handleSaveEditSubmission;

  // --- ADMIN BULK SELECTION and OPERATIONS ---
  const handleToggleSelectSub = (subId: string) => {
    setSelectedSubIds(prev => {
      const exists = prev.includes(subId);
      if (exists) {
        const next = prev.filter(id => id !== subId);
        if (next.length === 0) setIsBulkSelectActive(false);
        return next;
      } else {
        setIsBulkSelectActive(true);
        return [...prev, subId];
      }
    });
  };

  const handleSelectAllVisible = () => {
    const allIds = filteredSubmissions.map(s => s.id);
    setSelectedSubIds(allIds);
    setIsBulkSelectActive(true);
  };

  const handleClearSelection = () => {
    setSelectedSubIds([]);
    setIsBulkSelectActive(false);
  };

  const handleBulkApprove = async () => {
    if (selectedSubIds.length === 0) return;
    const adminName = user?.steamName || user?.discordName || 'Admin';
    const count = selectedSubIds.length;
    setBulkProcessing(true);

    // Optimistic local update
    setSubmissions(prev => prev.map(s => selectedSubIds.includes(s.id) ? {
      ...s,
      status: 'approved',
      approved_by: adminName,
      approved_at: new Date().toISOString()
    } : s));

    try {
      const res = await fetch('/api/screenshots?action=admin-bulk-set-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionIds: selectedSubIds,
          status: 'approved',
          adminName
        })
      });
      if (res.ok) {
        setSelectedSubIds([]);
        setIsBulkSelectActive(false);
        setBulkFeedbackToast({ type: 'success', message: `Successfully approved ${count} screenshot${count > 1 ? 's' : ''}!` });
        setTimeout(() => setBulkFeedbackToast(null), 4000);
        fetchData();
        window.dispatchEvent(new Event('leaderboard-updated'));
        window.dispatchEvent(new Event('active-event-updated'));
      } else {
        const d = await safeParseResponse(res);
        setBulkFeedbackToast({ type: 'error', message: `Bulk approve failed: ${d.error || 'Server error'}` });
        setTimeout(() => setBulkFeedbackToast(null), 4000);
      }
    } catch (err) {
      console.error('Failed to bulk approve:', err);
      setBulkFeedbackToast({ type: 'error', message: 'Failed to bulk approve submissions.' });
      setTimeout(() => setBulkFeedbackToast(null), 4000);
    } finally {
      setBulkProcessing(false);
    }
  };

  const handleBulkReject = async () => {
    if (selectedSubIds.length === 0) return;
    const count = selectedSubIds.length;
    if (!confirm(`Are you sure you want to reject ${count} screenshot submission${count > 1 ? 's' : ''}? This will remove awarded points and any voting entries.`)) {
      return;
    }
    const adminName = user?.steamName || user?.discordName || 'Admin';
    setBulkProcessing(true);

    // Optimistic local update
    setSubmissions(prev => prev.map(s => selectedSubIds.includes(s.id) ? {
      ...s,
      status: 'rejected',
      is_selected: false,
      approved_by: adminName,
      approved_at: new Date().toISOString()
    } : s));

    try {
      const res = await fetch('/api/screenshots?action=admin-bulk-set-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionIds: selectedSubIds,
          status: 'rejected',
          adminName
        })
      });
      if (res.ok) {
        setSelectedSubIds([]);
        setIsBulkSelectActive(false);
        setBulkFeedbackToast({ type: 'success', message: `Successfully rejected ${count} screenshot${count > 1 ? 's' : ''}.` });
        setTimeout(() => setBulkFeedbackToast(null), 4000);
        fetchData();
        window.dispatchEvent(new Event('leaderboard-updated'));
      } else {
        const d = await safeParseResponse(res);
        setBulkFeedbackToast({ type: 'error', message: `Bulk reject failed: ${d.error || 'Server error'}` });
        setTimeout(() => setBulkFeedbackToast(null), 4000);
      }
    } catch (err) {
      console.error('Failed to bulk reject:', err);
      setBulkFeedbackToast({ type: 'error', message: 'Failed to bulk reject submissions.' });
      setTimeout(() => setBulkFeedbackToast(null), 4000);
    } finally {
      setBulkProcessing(false);
    }
  };

  const handleOpenBulkEdit = () => {
    if (selectedSubIds.length === 0) return;
    setBulkEditStatus('keep');
    setBulkEditGameNameMode('keep');
    setBulkEditGameName('');
    setBulkEditSpoilerMode('keep');
    setBulkEditCaptionMode('keep');
    setBulkEditCaptionText('');
    setBulkEditModalOpen(true);
  };

  const handleSaveBulkEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedSubIds.length === 0) return;
    const adminName = user?.steamName || user?.discordName || 'Admin';
    const count = selectedSubIds.length;
    setBulkProcessing(true);

    const payload: any = {
      submissionIds: selectedSubIds,
      adminName
    };

    if (bulkEditStatus !== 'keep') {
      payload.status = bulkEditStatus;
    }
    if (bulkEditGameNameMode === 'set' && bulkEditGameName.trim()) {
      payload.gameName = bulkEditGameName.trim();
    }
    if (bulkEditSpoilerMode === 'mark') {
      payload.isSpoiler = true;
    } else if (bulkEditSpoilerMode === 'unmark') {
      payload.isSpoiler = false;
    }
    if (bulkEditCaptionMode !== 'keep') {
      payload.captionMode = bulkEditCaptionMode;
      payload.captionText = bulkEditCaptionText;
    }

    try {
      const res = await fetch('/api/screenshots?action=admin-bulk-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        setBulkEditModalOpen(false);
        setSelectedSubIds([]);
        setIsBulkSelectActive(false);
        setBulkFeedbackToast({ type: 'success', message: `Successfully updated ${count} screenshot${count > 1 ? 's' : ''}!` });
        setTimeout(() => setBulkFeedbackToast(null), 4000);
        fetchData();
        window.dispatchEvent(new Event('leaderboard-updated'));
        window.dispatchEvent(new Event('active-event-updated'));
      } else {
        const d = await safeParseResponse(res);
        setBulkFeedbackToast({ type: 'error', message: `Bulk edit failed: ${d.error || 'Server error'}` });
        setTimeout(() => setBulkFeedbackToast(null), 4000);
      }
    } catch (err) {
      console.error('Failed to bulk edit:', err);
      setBulkFeedbackToast({ type: 'error', message: 'Failed to update screenshots.' });
      setTimeout(() => setBulkFeedbackToast(null), 4000);
    } finally {
      setBulkProcessing(false);
    }
  };

  const handleAdminTallyPoints = async () => {
    if (!confirm('Calculate top 5 voted screenshots and award +50, +40, +30, +20, +10 points to winning teams?')) return;
    setIsTallying(true);
    try {
      const res = await fetch('/api/screenshots?action=admin-tally-points', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          adminName: user?.steamName || 'Admin',
          adminId: currentUserId
        })
      });
      const data = await safeParseResponse(res);
      if (res.ok && data.awardedResults) {
        setTallyResults(data.awardedResults);
        fetchData();
      }
    } catch (err) {
      console.error('Failed to tally points:', err);
    } finally {
      setIsTallying(false);
    }
  };

  // Featured Approved Screenshots for top showcase within selected event scope
  // During the voting period, only highlight voting entries
  const featuredSubmissions = useMemo(() => {
    const approved = eventScopedSubmissions.filter(s => (s.status === 'approved' || s.status === 'verified'));
    if (isVotingActive) {
      return approved.filter(s => s.is_selected).slice(0, 6);
    }
    return approved.slice(0, 6);
  }, [eventScopedSubmissions, isVotingActive]);

  // Status counts for admin filtering within current event scope
  const statusCounts = useMemo(() => {
    let pool = eventScopedSubmissions;
    if (adminFilterUserId) {
      pool = pool.filter(s => s.user_id === adminFilterUserId);
    }
    if (activeTab === 'voting') {
      pool = pool.filter(s => s.is_selected);
    } else if (activeTab === 'mine') {
      pool = pool.filter(s => isUserSubmission(s.user_id));
    }

    const approved = pool.filter(s => s.status === 'approved' || s.status === 'verified').length;
    const pending = pool.filter(s => s.status === 'pending' || !s.status).length;
    const rejected = pool.filter(s => s.status === 'rejected').length;
    const all = approved + pending;

    return { all, approved, pending, rejected, total: pool.length };
  }, [eventScopedSubmissions, adminFilterUserId, activeTab, currentUserId, user]);

  // Filtered Submissions list
  const filteredSubmissions = useMemo(() => {
    return eventScopedSubmissions.filter(sub => {
      // Regular non-admin users must NEVER see rejected submissions anywhere
      if (!user?.isAdmin && sub.status === 'rejected') {
        return false;
      }

      // Admin Status Filter (Approved, Pending, Rejected, or All)
      if (user?.isAdmin) {
        if (adminStatusFilter === 'approved') {
          if (sub.status !== 'approved' && sub.status !== 'verified') return false;
        } else if (adminStatusFilter === 'pending') {
          if (sub.status !== 'pending' && sub.status) return false;
        } else if (adminStatusFilter === 'rejected') {
          if (sub.status !== 'rejected') return false;
        } else {
          // adminStatusFilter === 'all'
          if (activeTab === 'rejected') {
            if (sub.status !== 'rejected') return false;
          } else {
            // In general view, hide rejected unless specifically filtering for rejected
            if (sub.status === 'rejected') return false;
          }
        }
      } else {
        if (sub.status === 'rejected') return false;
        if (activeTab === 'rejected') return false;
      }

      if (adminFilterUserId && String(sub.user_id) !== String(adminFilterUserId)) return false;
      if (activeTab === 'voting' && !sub.is_selected) return false;
      if (activeTab === 'mine' && !isUserSubmission(sub.user_id)) return false;
      if (searchGame.trim()) {
        const query = searchGame.toLowerCase();
        const gName = (sub.game_name || '').toLowerCase();
        const cap = (sub.caption || '').toLowerCase();
        const uName = (sub.user_name || '').toLowerCase();
        return gName.includes(query) || cap.includes(query) || uName.includes(query);
      }
      return true;
    });
  }, [eventScopedSubmissions, activeTab, currentUserId, searchGame, adminFilterUserId, user?.isAdmin, adminStatusFilter]);

  // Reset pagination to page 1 whenever filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [activeTab, searchGame, adminStatusFilter, adminFilterUserId, selectedEventId, pageSize]);

  // Pagination calculation
  const totalPages = Math.max(1, Math.ceil(filteredSubmissions.length / pageSize));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedSubmissions = useMemo(() => {
    const start = (safeCurrentPage - 1) * pageSize;
    return filteredSubmissions.slice(start, start + pageSize);
  }, [filteredSubmissions, safeCurrentPage, pageSize]);

  // Lightbox Navigation Handlers
  const handlePrevLightbox = () => {
    if (!lightboxSubId || filteredSubmissions.length === 0) return;
    const currentIndex = filteredSubmissions.findIndex(s => s.id === lightboxSubId);
    const prevIndex = (currentIndex - 1 + filteredSubmissions.length) % filteredSubmissions.length;
    setLightboxSubId(filteredSubmissions[prevIndex].id);
  };

  const handleNextLightbox = () => {
    if (!lightboxSubId || filteredSubmissions.length === 0) return;
    const currentIndex = filteredSubmissions.findIndex(s => s.id === lightboxSubId);
    const nextIndex = (currentIndex + 1) % filteredSubmissions.length;
    setLightboxSubId(filteredSubmissions[nextIndex].id);
  };

  useEffect(() => {
    if (!lightboxSubId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxSubId(null);
      if (e.key === 'ArrowLeft') handlePrevLightbox();
      if (e.key === 'ArrowRight') handleNextLightbox();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxSubId, filteredSubmissions]);

  const activeCommentsForSub = useMemo(() => {
    if (!activeCommentSubId) return [];
    return comments.filter(c => c.submission_id === activeCommentSubId);
  }, [comments, activeCommentSubId]);

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto space-y-8">
      {/* Admin Early Access Lock Notice and Settings Box */}
      {user?.isAdmin && (
        <div className="bg-slate-500/10 border border-slate-500/30 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-slate-500/20 text-slate-400 rounded-xl">
              <Lock size={20} />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-400 flex items-center gap-2">
                Admin Controls and Event Settings
              </p>
              <p className="text-xs text-slate-200/70">
                Manage event phase, voting window, and global screenshot points.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
            {/* Global Screenshot Points Setting Box */}
            <div className="flex items-center gap-1.5 bg-black/40 border border-slate-500/30 rounded-xl px-3 py-1 text-xs text-white">
              <span className="font-bold text-slate-300">Screenshot points:</span>
              <input
                type="number"
                min="0"
                max="500"
                value={editSubmissionPoints}
                onChange={(e) => setEditSubmissionPoints(Number(e.target.value))}
                onBlur={() => handleAdminUpdatePoints(editSubmissionPoints)}
                className="w-14 bg-white/10 border border-white/20 rounded-lg px-1.5 py-0.5 text-center font-black text-slate-400 focus:outline-none focus:border-slate-400"
              />
              <button
                onClick={() => handleAdminUpdatePoints(editSubmissionPoints)}
                className="bg-slate-700 hover:bg-slate-600 text-white font-extrabold text-[10px] uppercase px-2 py-1 rounded-lg transition-colors cursor-pointer border border-slate-600"
              >
                Save
              </button>
            </div>

            {/* Admin User Submissions Count Overview Button */}
            <button
              onClick={() => setAdminUserModalOpen(true)}
              className="bg-slate-500/20 hover:bg-slate-500/30 text-slate-300 border border-slate-500/40 font-bold text-xs px-3.5 py-1.5 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-md active:scale-95"
            >
              <Users size={14} />
              User Submissions ({userSubmissionsList.length})
            </button>

            {/* Admin event themes and Description Shortcut */}
            <button
              onClick={() => {
                setShowThemeDescription(true);
                setIsEditingTheme(true);
                setEditThemeText(cleanThemeDescription);
              }}
              className={cn(
                "border font-bold text-xs px-3.5 py-1.5 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-md active:scale-95",
                currentTeamStyle.btnSubtle
              )}
            >
              <Sparkles size={14} className={currentTeamStyle.iconText} />
              Theme and Description
            </button>

            <button
              onClick={handleAdminToggleVoting}
              className={cn(
                "font-bold text-xs px-3.5 py-1.5 rounded-xl transition-all flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer border",
                (event?.status === 'voting_active' || event?.is_voting_active)
                  ? "bg-slate-700 text-white border-slate-600 hover:bg-slate-600"
                  : teamSolidBtn
              )}
            >
              <Star size={14} className={(event?.status === 'voting_active' || event?.is_voting_active) ? "fill-white text-white" : ""} />
              {(event?.status === 'voting_active' || event?.is_voting_active) ? "Voting Period: Active (Click to Pause)" : "Toggle Voting Period"}
            </button>
            <select
              value={event?.status || 'submissions_open'}
              onChange={(e) => handleAdminUpdateStatus(e.target.value)}
              className="bg-black/40 border border-slate-500/30 rounded-xl px-3 py-1.5 text-xs font-bold text-white focus:outline-none cursor-pointer hover:border-slate-400 transition-colors"
            >
              <option value="draft">Phase: Draft</option>
              <option value="submissions_open">Phase: Submissions Open</option>
              <option value="voting_active">Phase: Voting Active</option>
              <option value="concluded">Phase: Concluded</option>
            </select>
            <button
              onClick={handleAdminTallyPoints}
              disabled={isTallying}
              className="bg-emerald-500 hover:bg-emerald-600 text-black font-black text-xs px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer"
            >
              <Trophy size={14} />
              {isTallying ? 'Calculating...' : 'Tally and Award Points'}
            </button>
          </div>
        </div>
      )}

      {/* Active user filter banner is rendered directly above the submissions gallery */}

      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-3xl dark:bg-[#111111] bg-white border border-black/5 dark:border-white/10 p-6 md:p-10 shadow-xl">
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="flex items-center gap-3 flex-wrap">
              <span className={cn("border text-[10px] font-black uppercase tracking-widest px-3 py-1 rounded-full flex items-center gap-1.5", teamBgAccent)}>
                <Camera size={12} /> Screenshot Submission
              </span>
              <span className={cn(
                "text-[10px] font-black uppercase tracking-widest px-3 py-1 rounded-full border flex items-center gap-1.5 shadow-sm",
                !hasActiveEvent ? "bg-amber-500/10 text-amber-400 border-amber-500/30" :
                isVotingActive ? "bg-purple-500/10 text-purple-400 border-purple-500/30" :
                event?.status === 'concluded' ? "bg-slate-500/10 text-slate-400 border-slate-500/30" :
                "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
              )}>
                {!hasActiveEvent ? (
                  <>
                    <Lock size={11} className="text-amber-400" />
                    Submissions Closed (Waiting for Next Event)
                  </>
                ) : isVotingActive ? (
                  <>
                    <Star size={11} className="text-purple-400" />
                    Voting Period Active (Submissions Paused)
                  </>
                ) : event?.status === 'concluded' ? (
                  <>
                    <Trophy size={11} className="text-slate-400" />
                    Submissions Concluded
                  </>
                ) : (
                  <>
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                    </span>
                    Submissions Open ({activeCompetitionEvent?.title || 'Current Event'})
                  </>
                )}
              </span>
            </div>

            <h1 className="text-2xl md:text-4xl font-black tracking-tight dark:text-white text-slate-900">
              {event?.title || 'Screenshot Submissions'}
            </h1>
            <p className="text-sm dark:text-white/60 text-slate-600 leading-relaxed">
              Submit up to 10 screenshots. Every submission is worth <strong className="text-emerald-400">+{event?.submission_points ?? editSubmissionPoints ?? 20} points</strong> for your team! Select <b>one</b> screenshot as your Voting Entry when the Voting Period starts. Screenshots taken during and before the event are allowed.
            </p>
          </div>

          <div className="flex flex-col items-stretch sm:items-end gap-2.5 w-full sm:w-auto shrink-0">
            <button
              onClick={openSubmitModal}
              title={
                !hasActiveEvent
                  ? "Screenshot submissions are tied to competition events. There is no active event currently in the Events tab."
                  : isCountdownEnded
                    ? "The event countdown has ended. Submissions are locked."
                    : isVotingActive
                      ? "The voting period is currently active. Submissions are paused until the next event starts."
                      : "Submit a screenshot for the current event"
              }
              className={cn(
                "w-full sm:w-auto font-bold text-sm px-6 py-3.5 rounded-2xl transition-all flex items-center justify-center gap-2 active:scale-95 cursor-pointer shadow-lg",
                areSubmissionsAllowed
                  ? teamSolidBtn
                  : "bg-slate-700/80 hover:bg-slate-700 text-slate-300 border border-slate-600 shadow-none"
              )}
            >
              <Plus size={18} />
              {areSubmissionsAllowed
                ? "Submit Screenshot"
                : !hasActiveEvent
                  ? "Submissions Closed (No Event)"
                  : isCountdownEnded
                    ? "Submissions Closed (Event Ended)"
                    : isVotingActive
                      ? "Submissions Closed (Voting Active)"
                      : "Submissions Closed"}
            </button>

            {/* Event themes and Description Toggle Button (Thinner, placed directly below Submit Screenshot) */}
            <button
              onClick={() => {
                setShowThemeDescription(prev => !prev);
                if (isEditingTheme) setIsEditingTheme(false);
              }}
              aria-expanded={showThemeDescription}
              title="Toggle themes and guidelines"
              className={cn(
                "w-full sm:w-auto font-bold text-xs px-3.5 py-2 rounded-xl transition-all flex items-center justify-center gap-2 active:scale-95 cursor-pointer border shadow-sm",
                showThemeDescription
                  ? cn(currentTeamStyle.badgeBg, currentTeamStyle.badgeText, currentTeamStyle.badgeBorder, "ring-1", currentTeamStyle.badgeBorder)
                  : cn("bg-black/5 hover:bg-black/10 dark:bg-white/5 dark:hover:bg-white/10 dark:text-white/80 text-slate-700 border-black/10 dark:border-white/10", hoverBorderClass)
              )}
            >
              <Sparkles size={14} className={currentTeamStyle.iconText} />
              <span>{showThemeDescription ? "Hide Themes" : "Show Themes"}</span>
              <ChevronDown
                size={14}
                className={cn("transition-transform duration-300", showThemeDescription ? cn("rotate-180", currentTeamStyle.iconText) : "text-slate-400")}
              />
            </button>
          </div>
        </div>

        {/* Expandable Current Event's Theme Description Section */}
        <AnimatePresence>
          {showThemeDescription && (
            <motion.div
              initial={{ opacity: 0, height: 0, marginTop: 0 }}
              animate={{ opacity: 1, height: 'auto', marginTop: 24 }}
              exit={{ opacity: 0, height: 0, marginTop: 0 }}
              transition={{ duration: 0.25, ease: 'easeInOut' }}
              className="overflow-hidden border-t border-black/10 dark:border-white/10 pt-6"
            >
              <div className={cn("bg-gradient-to-br border rounded-2xl p-5 md:p-6 space-y-4 shadow-inner", currentTeamStyle.cardBg, currentTeamStyle.cardBorder)}>
                {/* Header row of the description panel */}
                <div className={cn("flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b", currentTeamStyle.cardBorder)}>
                  <div className="flex items-center gap-3">
                    <div className={cn("p-2.5 rounded-xl border shadow-inner", currentTeamStyle.iconBg, currentTeamStyle.iconText, currentTeamStyle.iconBorder)}>
                      <Sparkles size={20} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base md:text-lg font-black dark:text-white text-slate-900 tracking-tight">
                          {activeCompetitionEvent?.title ? `${activeCompetitionEvent.title} Themes and Guidelines` : "Current Event's Themes and Guidelines"}
                        </h3>
                        <span className={cn("text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border", currentTeamStyle.badgeBg, currentTeamStyle.badgeText, currentTeamStyle.badgeBorder)}>
                          {event?.status === 'voting_active' ? 'Voting Period' : 'Submissions Active'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-white/50">
                        Themes, creative prompts, and criteria defined for this event's submissions.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-end sm:self-auto flex-wrap">
                    {user?.isAdmin && !isEditingTheme && (
                      <button
                        onClick={() => {
                          setIsEditingTheme(true);
                          setEditThemeText(cleanThemeDescription);
                          setThemeSaveError(null);
                        }}
                        className={cn("flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer shadow-sm active:scale-95", currentTeamStyle.btnSubtle)}
                      >
                        <Edit3 size={14} />
                        {cleanThemeDescription ? "Edit Theme Description" : "Add Theme Description"}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setShowThemeDescription(false);
                        setIsEditingTheme(false);
                      }}
                      title="Hide theme description"
                      className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>

                {/* Edit Mode for Admins (Steamgifts Markdown) */}
                {isEditingTheme ? (
                  <div className="space-y-4 pt-1">
                    <SteamgiftsMarkdownEditor
                      value={editThemeText}
                      onChange={setEditThemeText}
                      placeholder="Add themes, guidelines, and inspiration for this event's submissions using Steamgifts Markdown (e.g. ## Theme 1, * bullet points, [spoiler]secret[/spoiler])..."
                      teamStyle={currentTeamStyle}
                      isSaving={isSavingTheme}
                      onSave={() => handleAdminUpdateDescription(editThemeText)}
                      onCancel={() => {
                        setIsEditingTheme(false);
                        setThemeSaveError(null);
                      }}
                      saveButtonText="Save Theme Description"
                      title="Editing Event Themes and Guidelines (Steamgifts Markdown)"
                    />
                    {themeSaveError && (
                      <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs flex items-center gap-2">
                        <AlertCircle size={14} className="shrink-0" />
                        <span>{themeSaveError}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  /* Display Mode for Users and Admins (Steamgifts Markdown) */
                  <div className="space-y-3 pt-1">
                    {cleanThemeDescription ? (
                      <div className="bg-black/25 dark:bg-black/35 p-5 md:p-6 rounded-2xl border border-white/10 space-y-4 shadow-sm">
                        <SteamgiftsMarkdown
                          content={cleanThemeDescription}
                          teamAccent={currentTeamStyle.iconText}
                          teamStyle={currentTeamStyle}
                        />
                        <div className="pt-3 border-t border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-slate-400">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('archive');
                              setShowThemeDescription(false);
                            }}
                            className={cn(
                              "font-bold hover:underline cursor-pointer flex items-center gap-1.5 transition-colors",
                              currentTeamStyle.badgeText
                            )}
                          >
                            <Archive size={13} />
                            View Past Finished Themes and Top 5 Winners Archive →
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className={cn("text-center py-6 px-4 bg-black/20 dark:bg-black/30 rounded-xl border border-dashed space-y-2", currentTeamStyle.cardBorder)}>
                        <p className="text-sm dark:text-slate-300 text-slate-600 font-medium">
                          No specific themes have been announced for this event yet.
                        </p>
                        <p className="text-xs text-slate-400 dark:text-white/40 max-w-md mx-auto">
                          Participants are free to submit screenshots from any game or genre for team points and voting!
                        </p>
                        <div className="pt-2 flex items-center justify-center gap-3 flex-wrap">
                          {user?.isAdmin && (
                            <button
                              onClick={() => {
                                setIsEditingTheme(true);
                                setEditThemeText('');
                              }}
                              className={cn("px-4 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer inline-flex items-center gap-1.5", currentTeamStyle.btnSubtle)}
                            >
                              <Plus size={14} />
                              Add Theme Description (Markdown)
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setActiveTab('archive');
                              setShowThemeDescription(false);
                            }}
                            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 transition-colors cursor-pointer inline-flex items-center gap-1.5"
                          >
                            <Archive size={13} />
                            Browse Theme Archive
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* FEATURED SCREENSHOTS SHOWCASE GRID */}
      {featuredSubmissions.length > 0 && (
        <div className="bg-black/5 dark:bg-white/[0.03] border border-black/5 dark:border-white/10 rounded-3xl p-5 md:p-6 space-y-4 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className={cn("p-2 rounded-xl border flex items-center justify-center shadow-inner", teamBgAccent)}>
                <Sparkles size={18} className={teamTextAccent} />
              </div>
              <div>
                <h2 className="text-sm md:text-base font-black dark:text-white text-slate-900 tracking-tight flex items-center gap-2">
                  {isVotingActive ? 'Featured Voting Entries' : 'Featured Highlights'}
                  <span className={cn("text-[10px] font-black px-2 py-0.5 rounded-full border uppercase tracking-wider", teamBgAccent)}>
                    {featuredSubmissions.length} {isVotingActive ? 'For Voting' : 'Approved'}
                  </span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-white/40">
                  {isVotingActive
                    ? 'Voting period is active — highlighting screenshots entered for community voting.'
                    : 'Recent approved community screenshots. Click any capture to view in full-screen mode.'}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {featuredSubmissions.slice(0, 4).map((sub) => {
              const isSpoilerHidden = sub.is_spoiler && !revealedSpoilers[sub.id];
              const team = sub.user_team || 'none';
              const teamColor = TEAM_COLORS[team as Team] || TEAM_COLORS['none'];

              return (
                <motion.div
                  key={`featured-${sub.id}`}
                  whileHover={{ y: -3 }}
                  onClick={() => setLightboxSubId(sub.id)}
                  className={cn(
                    "group relative aspect-[16/10] bg-black/90 rounded-2xl overflow-hidden border border-black/10 dark:border-white/10 shadow-md cursor-pointer flex flex-col justify-end transition-all",
                    hoverBorderClass
                  )}
                >
                  <img
                    src={sub.image_url}
                    alt={sub.caption || sub.game_name}
                    className={cn(
                      "absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-105",
                      isSpoilerHidden && "blur-xl scale-110 opacity-30 select-none pointer-events-none"
                    )}
                  />

                  {/* Gradient Scrim */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent z-10" />

                  {/* Hover Expand Overlay */}
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white gap-1.5 z-20 pointer-events-none">
                    <div className="bg-white/20 backdrop-blur-md px-3 py-1.5 rounded-xl flex items-center gap-1.5 text-xs font-black shadow-lg">
                      <Maximize2 size={14} />
                      <span>Full-Screen View</span>
                    </div>
                  </div>

                  {/* Top Badges */}
                  <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-1 z-20 pointer-events-none">
                    <span className="bg-black/80 backdrop-blur-md text-white font-bold text-[10px] px-2 py-0.5 rounded-lg border border-white/10 truncate max-w-[130px]">
                      {sub.game_name}
                    </span>
                    <div className="flex items-center gap-1 pointer-events-auto">
                      {isExternalLinkImage(sub.image_url) && (
                        <a
                          href={sub.image_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-[9px] font-bold px-2 py-0.5 rounded-lg bg-sky-500/25 hover:bg-sky-500/40 text-sky-200 border border-sky-500/40 flex items-center gap-1 shadow-sm backdrop-blur-md transition-colors cursor-pointer"
                          title="External URL (opens in new tab)"
                        >
                          <ExternalLink size={10} />
                           
                        </a>
                      )}
                      <span className={cn(
                        "text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-lg border flex items-center gap-1 shadow-sm backdrop-blur-md",
                        team !== 'none'
                          ? cn(teamColor.secondary, teamColor.primary, teamColor.border)
                          : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                      )}>
                        <CheckCircle size={10} className={team !== 'none' ? teamColor.primary : "text-emerald-400"} />
                        Approved
                      </span>
                    </div>
                  </div>

                  {/* Bottom Info */}
                  <div className="relative z-20 p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div 
                        onClick={(e) => {
                          e.stopPropagation();
                          if (sub.user_id) handleFilterByUser(sub.user_id);
                        }}
                        className="flex items-center gap-1.5 truncate cursor-pointer hover:opacity-80 transition-opacity"
                        title={`View all screenshots by ${sub.user_name}`}
                      >
                        {sub.user_avatar ? (
                          <img src={sub.user_avatar} alt="" className="w-5 h-5 rounded-full border border-white/20 shrink-0" />
                        ) : (
                          <div className="w-5 h-5 rounded-full bg-purple-500/30 text-purple-200 flex items-center justify-center font-bold text-[9px] shrink-0">
                            {sub.user_name?.[0]?.toUpperCase() || 'U'}
                          </div>
                        )}
                        <span className={cn(
                          "text-[11px] font-bold truncate drop-shadow-sm hover:underline",
                          adminFilterUserId === sub.user_id ? "text-amber-300 underline" : "text-white"
                        )}>
                          {sub.user_name}
                        </span>
                      </div>

                      {sub.user_team && sub.user_team !== 'none' && (
                        <span className={cn(
                          "text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0",
                          TEAM_COLORS[sub.user_team as Team]?.secondary,
                          TEAM_COLORS[sub.user_team as Team]?.primary,
                          TEAM_COLORS[sub.user_team as Team]?.border
                        )}>
                          {sub.user_team}
                        </span>
                      )}
                    </div>
                    {sub.caption && (
                      <p className="text-[10px] text-white/80 line-clamp-1 italic">
                        "{sub.caption}"
                      </p>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>
      )}

      {/* Event Filter Dropdown Bar */}
      <div className="bg-black/5 dark:bg-white/[0.03] border border-black/5 dark:border-white/10 rounded-2xl p-3 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-slate-500 dark:text-white/50 shrink-0">
            <Calendar size={15} className={teamTextAccent} />
            <span>Event Filter:</span>
          </div>

          {/* Event Filter Dropdown */}
          <div className="relative flex items-center min-w-[260px] sm:min-w-[320px]">
            <select
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className={cn(
                "w-full appearance-none bg-white dark:bg-[#181818] border border-black/15 dark:border-white/15 rounded-xl pl-3.5 pr-10 py-2.5 text-xs font-bold text-slate-800 dark:text-white shadow-sm focus:outline-none cursor-pointer transition-colors hover:border-black/30 dark:hover:border-white/30",
                teamFocusBorder
              )}
            >
              {activeCompetitionEvent && (
                <option value="active" className="bg-white dark:bg-[#1a1a1a] text-slate-900 dark:text-white font-bold">
                  🟢 Current Event: {activeCompetitionEvent.title || 'Live Event'} ({submissions.filter(s => s.event_id === activeCompetitionEvent.id || (!s.event_id || s.event_id === 'evt_screenshot_01')).length} screenshots)
                </option>
              )}
              <option value="all" className="bg-white dark:bg-[#1a1a1a] text-slate-900 dark:text-white font-bold">
                🌐 All Events Combined ({submissions.length} screenshots)
              </option>

              {pastEvents.length > 0 && (
                <optgroup label="Past Events" className="bg-white dark:bg-[#1a1a1a] text-slate-500 dark:text-white/60 font-black">
                  {pastEvents.map((evt) => {
                    const count = submissions.filter(s => s.event_id === evt.id).length;
                    return (
                      <option
                        key={evt.id}
                        value={evt.id}
                        className="bg-white dark:bg-[#1a1a1a] text-slate-900 dark:text-white font-medium"
                      >
                        📁 {evt.title || evt.name || 'Event'} ({count} screenshots)
                      </option>
                    );
                  })}
                </optgroup>
              )}
            </select>
            <ChevronDown size={15} className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400 dark:text-white/40" />
          </div>

          {/* Quick Return to Current Event button when viewing a past event or all */}
          {activeCompetitionEvent && selectedEventId !== 'active' && selectedEventId !== activeCompetitionEvent.id && (
            <button
              onClick={() => setSelectedEventId('active')}
              className="px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 active:scale-95"
            >
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
              </span>
              <span>Back to Current Event</span>
            </button>
          )}
        </div>

        {/* Selected Event Context Badge */}
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-white/40 shrink-0">
          <span>Displaying:</span>
          <span className="font-bold text-slate-800 dark:text-white">
            {selectedEventId === 'all'
              ? `All Events (${submissions.length} Total)`
              : selectedEventId === 'active'
                ? `${activeCompetitionEvent?.title || 'Current Event'} (${eventScopedSubmissions.length} Screenshots)`
                : `${competitionEvents.find(e => e.id === selectedEventId)?.title || 'Selected Event'} (${eventScopedSubmissions.length} Screenshots)`}
          </span>
          {isViewingPastEvent && (
            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-400 border border-amber-500/30">
              Past Event
            </span>
          )}
        </div>
      </div>

      {/* Primary User Navigation & View Controls Bar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5 border-b border-black/5 dark:border-white/5 pb-4">
        {/* Left: View Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 xl:pb-0 scrollbar-none w-full xl:w-auto">
          {/* For Voting (placed first when voting period is active) */}
          {isVotingActive && (
            <button
              onClick={() => handleSelectTab('voting')}
              className={cn(
                "px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 shadow-sm",
                activeTab === 'voting'
                  ? teamActiveTab
                  : "text-slate-500 dark:text-white/60 hover:text-slate-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 border border-transparent"
              )}
            >
              <Star size={14} className={activeTab === 'voting' ? "fill-current" : currentTeamStyle.iconText} />
              <span>For Voting</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded-full font-bold bg-black/5 dark:bg-white/10 opacity-80">
                {eventScopedSubmissions.filter(s => s.is_selected && s.status !== 'rejected').length}
              </span>
            </button>
          )}

          {/* All Submissions */}
          <button
            onClick={() => handleSelectTab('all')}
            className={cn(
              "px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 shadow-sm",
              activeTab === 'all'
                ? teamActiveTab
                : "text-slate-500 dark:text-white/60 hover:text-slate-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 border border-transparent"
            )}
          >
            <Layers size={14} />
            <span>All Submissions</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full font-bold bg-black/5 dark:bg-white/10 opacity-80">
              {eventScopedSubmissions.filter(s => s.status !== 'rejected').length}
            </span>
          </button>

          {/* My Screenshots */}
          <button
            onClick={() => handleSelectTab('mine')}
            className={cn(
              "px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 shadow-sm",
              activeTab === 'mine'
                ? teamActiveTab
                : "text-slate-500 dark:text-white/60 hover:text-slate-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 border border-transparent"
            )}
          >
            <ImageIcon size={14} />
            <span>My Screenshots</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full font-bold bg-black/5 dark:bg-white/10 opacity-80">
              {mySubmissions.filter(s => s.status !== 'rejected').length}/10
            </span>
          </button>

          {/* For Voting (standard position when voting is not active) */}
          {!isVotingActive && (
            <button
              onClick={() => handleSelectTab('voting')}
              className={cn(
                "px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 shadow-sm",
                activeTab === 'voting'
                  ? teamActiveTab
                  : "text-slate-500 dark:text-white/60 hover:text-slate-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 border border-transparent"
              )}
            >
              <Star size={14} className={currentTeamStyle.iconText} />
              <span>For Voting</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded-full font-bold bg-black/5 dark:bg-white/10 opacity-80">
                {eventScopedSubmissions.filter(s => s.is_selected && s.status !== 'rejected').length}
              </span>
            </button>
          )}

          {/* Theme Archive */}
          <button
            onClick={() => handleSelectTab('archive')}
            className={cn(
              "px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 shadow-sm",
              activeTab === 'archive'
                ? teamActiveTab
                : "text-slate-500 dark:text-white/60 hover:text-slate-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 border border-transparent"
            )}
          >
            <Archive size={14} className={currentTeamStyle.iconText} />
            <span>Theme Archive</span>
          </button>
        </div>

        {/* Right: User Display Controls (View Mode, Per Page, Search) */}
        {activeTab !== 'archive' && (
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 w-full xl:w-auto justify-between xl:justify-end shrink-0">
            {/* View Mode Toggle: Gallery vs List */}
            <div className="flex items-center bg-black/5 dark:bg-white/5 p-1 rounded-xl border border-black/10 dark:border-white/10 shrink-0">
              <button
                onClick={() => {
                  setViewMode('gallery');
                  localStorage.setItem('screenshot_view_mode', 'gallery');
                }}
                title="Gallery View (Large Cards)"
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
                  viewMode === 'gallery'
                    ? teamActiveTab
                    : "text-slate-500 dark:text-white/50 hover:text-slate-900 dark:hover:text-white"
                )}
              >
                <LayoutGrid size={14} />
                <span className="hidden sm:inline">Gallery</span>
              </button>

              <button
                onClick={() => {
                  setViewMode('list');
                  localStorage.setItem('screenshot_view_mode', 'list');
                }}
                title="List View (Streamlined Rows)"
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
                  viewMode === 'list'
                    ? teamActiveTab
                    : "text-slate-500 dark:text-white/50 hover:text-slate-900 dark:hover:text-white"
                )}
              >
                <List size={14} />
                <span className="hidden sm:inline">List</span>
              </button>
            </div>

            {/* Items Per Page Selector (15, 30, 45, 60) */}
            <div className="flex items-center gap-1 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl p-1 shrink-0">
              <span className="text-[10px] uppercase font-black tracking-wider text-slate-400 dark:text-white/40 px-1.5 hidden sm:inline">Per page:</span>
              {[15, 30, 45, 60].map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => {
                    setPageSize(size);
                    localStorage.setItem('screenshot_page_size', String(size));
                  }}
                  className={cn(
                    "px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer",
                    pageSize === size
                      ? teamActiveTab
                      : "text-slate-500 dark:text-white/50 hover:text-slate-900 dark:hover:text-white"
                  )}
                  title={`Show ${size} screenshots per page`}
                >
                  {size}
                </button>
              ))}
            </div>

            {/* Search Input */}
            <div className="relative w-full sm:w-56 md:w-64">
              <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-white/30 pointer-events-none" />
              <input
                type="text"
                placeholder="Search game, user, or caption..."
                value={searchGame}
                onChange={(e) => setSearchGame(e.target.value)}
                className={cn(
                  "w-full bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl pl-9 pr-8 py-2 text-xs font-medium dark:text-white placeholder:text-slate-400 dark:placeholder:text-white/30 focus:outline-none transition-colors",
                  teamFocusBorder
                )}
              />
              {searchGame && (
                <button
                  type="button"
                  onClick={() => setSearchGame('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors cursor-pointer p-0.5"
                  title="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Admin Moderation Tools Row (Dedicated row below user tools) */}
      {user?.isAdmin && activeTab !== 'archive' && (
        <div className="bg-slate-900/60 dark:bg-[#121318] border border-amber-500/20 rounded-2xl p-2.5 sm:px-4 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-md animate-in fade-in slide-in-from-top-1">
          {/* Left: Admin Moderation Title + Status Filter Tabs */}
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            {/* Admin Badge */}
            <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-amber-500 dark:text-amber-400 shrink-0">
              <ShieldCheck size={15} className="text-amber-400" />
              <span className="hidden sm:inline">Admin Moderation:</span>
              <span className="sm:hidden">Admin:</span>
            </div>

            {/* Segmented Status Filter Buttons */}
            <div className="flex items-center bg-black/30 dark:bg-black/50 p-1 rounded-xl border border-white/10 flex-wrap gap-1">
              {/* All */}
              <button
                type="button"
                onClick={() => setAdminStatusFilter('all')}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5",
                  adminStatusFilter === 'all'
                    ? "bg-white dark:bg-white/15 text-slate-900 dark:text-white shadow-sm"
                    : "text-slate-400 dark:text-white/50 hover:text-slate-900 dark:hover:text-white"
                )}
              >
                <span>All</span>
                <span className={cn(
                  "text-[10px] px-1.5 py-0.2 rounded-full font-bold",
                  adminStatusFilter === 'all'
                    ? "bg-black/10 dark:bg-white/20 text-slate-900 dark:text-white"
                    : "bg-black/20 dark:bg-white/5 text-slate-400 dark:text-white/40"
                )}>
                  {statusCounts.all}
                </span>
              </button>

              {/* Approved */}
              <button
                type="button"
                onClick={() => setAdminStatusFilter('approved')}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5",
                  adminStatusFilter === 'approved'
                    ? "bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 shadow-sm"
                    : "text-slate-400 dark:text-white/50 hover:text-emerald-400"
                )}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                <span>Approved</span>
                <span className={cn(
                  "text-[10px] px-1.5 py-0.2 rounded-full font-bold",
                  adminStatusFilter === 'approved'
                    ? "bg-emerald-500/30 text-emerald-200"
                    : "bg-black/20 dark:bg-white/5 text-slate-400 dark:text-white/40"
                )}>
                  {statusCounts.approved}
                </span>
              </button>

              {/* Pending */}
              <button
                type="button"
                onClick={() => setAdminStatusFilter('pending')}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 relative",
                  adminStatusFilter === 'pending'
                    ? "bg-amber-500/25 text-amber-300 border border-amber-500/40 shadow-sm"
                    : "text-slate-400 dark:text-white/50 hover:text-amber-400"
                )}
              >
                <span className={cn(
                  "w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0",
                  statusCounts.pending > 0 && "animate-pulse"
                )} />
                <span>Pending</span>
                <span className={cn(
                  "text-[10px] px-1.5 py-0.2 rounded-full font-bold",
                  adminStatusFilter === 'pending'
                    ? "bg-amber-500/30 text-amber-200"
                    : "bg-black/20 dark:bg-white/5 text-slate-400 dark:text-white/40"
                )}>
                  {statusCounts.pending}
                </span>
              </button>

              {/* Rejected */}
              <button
                type="button"
                onClick={() => setAdminStatusFilter('rejected')}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5",
                  adminStatusFilter === 'rejected'
                    ? "bg-rose-500/25 text-rose-300 border border-rose-500/40 shadow-sm"
                    : "text-slate-400 dark:text-white/50 hover:text-rose-400"
                )}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
                <span>Rejected</span>
                <span className={cn(
                  "text-[10px] px-1.5 py-0.2 rounded-full font-bold",
                  adminStatusFilter === 'rejected'
                    ? "bg-rose-500/30 text-rose-200"
                    : "bg-black/20 dark:bg-white/5 text-slate-400 dark:text-white/40"
                )}>
                  {statusCounts.rejected}
                </span>
              </button>
            </div>
          </div>

          {/* Right: Quick Admin Utilities (User submissions overview & Select All / Reset) */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {/* If filter active, show reset button */}
            {adminStatusFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setAdminStatusFilter('all')}
                className="text-[11px] font-bold text-amber-400/90 hover:text-amber-300 hover:underline cursor-pointer flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-amber-500/10 transition-colors"
              >
                <X size={12} />
                <span>Clear Status Filter</span>
              </button>
            )}

            {/* Quick Bulk Select Button for visible items */}
            <button
              type="button"
              onClick={() => {
                if (selectedSubIds.length > 0) {
                  handleClearSelection();
                } else {
                  handleSelectAllVisible();
                }
              }}
              className={cn(
                "px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 border shadow-sm",
                selectedSubIds.length > 0
                  ? "bg-sky-500/20 text-sky-300 border-sky-500/40 hover:bg-sky-500/30"
                  : "bg-white/5 hover:bg-white/10 text-white/70 hover:text-white border-white/10"
              )}
              title={selectedSubIds.length > 0 ? "Clear all selected" : "Select all visible screenshots"}
            >
              {selectedSubIds.length > 0 ? (
                <>
                  <CheckSquare size={13} className="text-sky-400" />
                  <span>{selectedSubIds.length} Selected</span>
                </>
              ) : (
                <>
                  <Square size={13} />
                  <span>Select Visible</span>
                </>
              )}
            </button>

            {/* User Submissions Overview Shortcut */}
            <button
              type="button"
              onClick={() => setAdminUserModalOpen(true)}
              className="px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 bg-white/5 hover:bg-white/10 text-white/70 hover:text-white border border-white/10 shadow-sm"
              title="View submission counts by user"
            >
              <Users size={13} />
              <span className="hidden sm:inline">Users Breakdown ({userSubmissionsList.length})</span>
              <span className="sm:hidden">Users ({userSubmissionsList.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* Active User Filter Banner */}
      <div ref={gallerySectionRef} className="scroll-mt-24">
        {adminFilterUserId && activeTab !== 'archive' && (() => {
          const matchedStat = userSubmissionCounts[adminFilterUserId];
          const fallbackSub = !matchedStat ? submissions.find(s => String(s.user_id) === String(adminFilterUserId)) : null;
          const filterName = matchedStat?.name || fallbackSub?.user_name || 'User';
          const filterAvatar = matchedStat?.avatar || fallbackSub?.user_avatar || '';
          const visibleCount = filteredSubmissions.length;
          return (
            <div className="mb-4 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/15 rounded-2xl p-3 px-4 flex flex-wrap items-center justify-between gap-3 text-xs dark:text-slate-200 text-slate-700 animate-in fade-in slide-in-from-top-1">
              <div className="flex items-center gap-2.5 min-w-0">
                <Filter size={15} className={cn("shrink-0", teamTextAccent)} />
                {filterAvatar ? (
                  <img src={filterAvatar} alt="" className="w-6 h-6 rounded-full border border-white/20 shrink-0 object-cover" />
                ) : (
                  <div className="w-6 h-6 rounded-full bg-purple-500/20 text-purple-300 flex items-center justify-center font-bold text-[10px] shrink-0">
                    {filterName?.[0]?.toUpperCase() || 'U'}
                  </div>
                )}
                <span className="truncate">
                  Showing screenshots by <strong className="dark:text-white text-slate-900 font-bold">{filterName}</strong>{' '}
                  <span className="opacity-60">
                    ({user?.isAdmin ? `${matchedStat?.count || visibleCount}/10 uploads` : `${visibleCount} ${visibleCount === 1 ? 'screenshot' : 'screenshots'}`})
                  </span>
                </span>
              </div>
              <button
                type="button"
                onClick={handleClearUserFilter}
                className="text-[11px] font-bold bg-black/10 dark:bg-white/10 hover:bg-black/15 dark:hover:bg-white/20 dark:text-white text-slate-800 px-3 py-1.5 rounded-lg border border-black/10 dark:border-white/15 transition-colors cursor-pointer flex items-center gap-1 shrink-0"
              >
                <X size={12} /> Clear User Filter
              </button>
            </div>
          );
        })()}
      </div>

      {/* Submissions Content or Theme Archive */}
      {activeTab === 'archive' ? (
        <ScreenshotThemeArchive
          currentTeamStyle={currentTeamStyle}
          userTeam={userTeam as Team}
          isAdmin={Boolean(user?.isAdmin)}
          onOpenLightbox={(subId) => setLightboxSubId(subId)}
          onFilterByUser={(userId) => handleFilterByUser(userId, { showAllEvents: true })}
          allScreenshotEvents={allScreenshotEvents}
          allSubmissions={submissions}
          allVotes={votes}
          competitionEvents={competitionEvents}
          activeCompetitionEvent={activeCompetitionEvent}
          onSwitchToAllSubmissions={() => handleSelectTab(isVotingActive ? 'voting' : 'all')}
        />
      ) : loading ? (
        <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
          <RefreshCw size={28} className={cn("animate-spin", teamTextAccent)} />
          <p className="text-xs font-medium">Loading screenshots gallery...</p>
        </div>
      ) : filteredSubmissions.length === 0 ? (
        <div className="py-16 text-center border-2 border-dashed border-black/5 dark:border-white/10 rounded-3xl p-8 space-y-3">
          <Camera size={40} className={cn("mx-auto opacity-30", teamTextAccent)} />
          <h3 className="text-base font-bold dark:text-white text-slate-800">No screenshots found</h3>
          <p className="text-xs opacity-50 max-w-md mx-auto">
            {adminFilterUserId
              ? 'This user has no screenshots matching the current event or filter.'
              : adminStatusFilter !== 'all'
              ? `No ${adminStatusFilter === 'pending' ? 'pending review' : adminStatusFilter} screenshots found in this view.`
              : searchGame ? 'Try clearing your search filter.' : activeTab === 'voting' ? 'No screenshots are currently marked for voting in this event.' : 'Be the first to submit a screenshot for your team!'}
          </p>
          {adminFilterUserId ? (
            <button
              onClick={handleClearUserFilter}
              className={cn("mt-2 font-bold text-xs px-4 py-2 rounded-xl transition-colors cursor-pointer", teamSubtleBtn)}
            >
              Clear User Filter
            </button>
          ) : adminStatusFilter !== 'all' ? (
            <button
              onClick={() => setAdminStatusFilter('all')}
              className={cn("mt-2 font-bold text-xs px-4 py-2 rounded-xl transition-colors cursor-pointer", teamSubtleBtn)}
            >
              Show All Submissions
            </button>
          ) : (
            <button
              onClick={openSubmitModal}
              className={cn("mt-2 font-bold text-xs px-4 py-2 rounded-xl transition-colors cursor-pointer", teamSubtleBtn)}
            >
              + Upload Screenshot
            </button>
          )}
        </div>
      ) : viewMode === 'gallery' ? (
        /* GALLERY VIEW: Large Card-Based Grid */
        <div className="grid grid-cols-2 md:grid-cols-2 xl:grid-cols-2 2xl:grid-cols-3 gap-2.5 sm:gap-6 md:gap-7">
          {paginatedSubmissions.map((sub) => {
            const isSpoilerHidden = sub.is_spoiler && !revealedSpoilers[sub.id];
            const voteCount = voteCounts[sub.id] || 0;
            const hasVoted = myVotedSubIds.has(sub.id);
            const isMine = sub.user_id === currentUserId;
            const subComments = comments.filter(c => c.submission_id === sub.id);
            const isSelected = selectedSubIds.includes(sub.id);

            return (
              <div
                key={sub.id}
                className={cn(
                  "group relative bg-white dark:bg-[#111111] rounded-xl sm:rounded-2xl border border-black/5 dark:border-white/10 overflow-hidden shadow-md dark:shadow-none flex flex-col justify-between transition-all",
                  hoverBorderClass,
                  isSelected && "ring-2 ring-sky-400 border-sky-400 dark:border-sky-400 shadow-lg shadow-sky-500/15"
                )}
              >
                {/* Image Container */}
                <div
                  onClick={() => setLightboxSubId(sub.id)}
                  className="relative aspect-video bg-black/90 overflow-hidden flex items-center justify-center cursor-pointer group/img"
                >
                  {brokenImages[sub.id] ? (
                    <div className="w-full h-full bg-slate-900 flex flex-col items-center justify-center p-3 text-center gap-2">
                      <ExternalLink size={24} className="text-sky-400 opacity-80" />
                      <span className="text-[11px] font-bold text-white/80 line-clamp-1">{sub.game_name}</span>
                      <a
                        href={sub.image_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 border border-sky-500/40 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer shadow-sm"
                      >
                        <ExternalLink size={10} />
                        <span>Open in Another Tab</span>
                      </a>
                    </div>
                  ) : (
                    <img
                      src={normalizeEmbedImageUrl(sub.image_url)}
                      alt={sub.caption || sub.game_name}
                      loading="lazy"
                      decoding="async"
                      onError={() => handleImageError(sub.id)}
                      className={cn(
                        "w-full h-full object-cover transition-transform duration-500 group-hover:scale-105",
                        isSpoilerHidden && "blur-xl scale-110 select-none pointer-events-none opacity-40"
                      )}
                    />
                  )}

                  {/* Hover Fullscreen View Overlay */}
                  {!isSpoilerHidden && !brokenImages[sub.id] && (
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover/img:opacity-100 transition-opacity flex flex-col items-center justify-center text-white gap-1.5 pointer-events-none z-10">
                      <Maximize2 size={24} className="drop-shadow-lg" />
                      <span className="text-[10px] font-black tracking-widest uppercase drop-shadow-md">Full-Screen View</span>
                    </div>
                  )}

                  {/* Spoiler Overlay */}
                  {isSpoilerHidden && !brokenImages[sub.id] && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-4 bg-black/60 backdrop-blur-md z-10 text-center gap-2">
                      <div className="p-2 bg-red-500/20 text-red-400 rounded-full">
                        <EyeOff size={20} />
                      </div>
                      <span className="text-xs font-black uppercase tracking-widest text-white/90">Contains Spoiler</span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setRevealedSpoilers(prev => ({ ...prev, [sub.id]: true }));
                        }}
                        className="mt-1 bg-white/20 hover:bg-white/30 text-white font-bold text-[11px] px-3.5 py-1.5 rounded-xl backdrop-blur-md transition-colors cursor-pointer flex items-center gap-1.5"
                      >
                        <Eye size={12} /> Click to Reveal
                      </button>
                    </div>
                  )}

                  {/* Top Badges */}
                  <div className="absolute top-2 left-2 right-2 sm:top-3 sm:left-3 sm:right-3 flex items-center justify-between gap-1 sm:gap-2 z-20 pointer-events-none">
                    <div className="flex items-center gap-1 sm:gap-1.5 pointer-events-auto">
                      {user?.isAdmin && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleSelectSub(sub.id);
                          }}
                          title={isSelected ? "Deselect Screenshot" : "Select for bulk action"}
                          className={cn(
                            "p-1 sm:p-1.5 rounded-md sm:rounded-lg transition-all cursor-pointer flex items-center justify-center shadow-md",
                            isSelected
                              ? "bg-sky-500 text-black ring-1 ring-sky-300"
                              : "bg-black/75 hover:bg-black text-white/80 hover:text-white border border-white/20"
                          )}
                        >
                          {isSelected ? <CheckSquare size={12} className="stroke-[2.5]" /> : <Square size={12} />}
                        </button>
                      )}
                      <span className="bg-black/70 backdrop-blur-md text-white/90 font-bold text-[9px] sm:text-[11px] px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-md sm:rounded-lg border border-white/10 truncate max-w-[80px] sm:max-w-[160px]">
                        {sub.game_name}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 sm:gap-1.5 pointer-events-auto">
                      {isExternalLinkImage(sub.image_url) && (
                        <a
                          href={sub.image_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-[8px] sm:text-[10px] font-bold px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg bg-sky-500/25 hover:bg-sky-500/40 text-sky-200 border border-sky-500/40 flex items-center gap-1 shadow-sm backdrop-blur-md transition-colors cursor-pointer"
                          title="External URL (opens in new tab)"
                        >
                          <ExternalLink size={10} />
                          <span className="hidden min-[480px]:inline">Open Tab</span>
                        </a>
                      )}
                      {/* Color-Coded Status Badge matching Team Palette with Tooltip */}
                      {(() => {
                        const status = sub.status || 'pending';
                        const team = sub.user_team || 'none';
                        const teamColor = TEAM_COLORS[team as Team] || TEAM_COLORS['none'];
                        const approver = sub.approved_by || 'an Admin';

                        if (status === 'approved' || status === 'verified') {
                          return (
                            <div className="relative group/badge inline-flex items-center">
                              <span
                                title={`Approved by ${approver}${sub.approved_at ? ` (${new Date(sub.approved_at).toLocaleDateString()})` : ''}`}
                                className={cn(
                                  "text-[8px] sm:text-[10px] font-black uppercase tracking-wider px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg border flex items-center gap-0.5 sm:gap-1 shadow-sm backdrop-blur-md cursor-help transition-all",
                                  team !== 'none'
                                    ? cn(teamColor.secondary, teamColor.primary, teamColor.border)
                                    : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                                )}
                              >
                                <CheckCircle size={10} className={team !== 'none' ? teamColor.primary : "text-emerald-400"} />
                                <span className="hidden min-[400px]:inline">Approved</span>
                              </span>
                              {/* Hover Tooltip showing Admin who approved */}
                              <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover/badge:flex flex-col items-center pointer-events-none z-50 animate-in fade-in zoom-in-95 duration-150">
                                <div className="bg-slate-950/95 text-slate-100 text-[11px] font-semibold px-2.5 py-1.5 rounded-lg shadow-2xl border border-emerald-500/40 whitespace-nowrap flex items-center gap-1.5 backdrop-blur-md">
                                  <ShieldCheck size={13} className="text-emerald-400 shrink-0" />
                                  <span>Approved by <span className="text-emerald-300 font-bold">{approver}</span></span>
                                  {sub.approved_at && (
                                    <span className="text-[10px] text-white/50 border-l border-white/20 pl-1.5">
                                      {new Date(sub.approved_at).toLocaleDateString()}
                                    </span>
                                  )}
                                </div>
                                <div className="w-2 h-2 bg-slate-950 border-r border-b border-emerald-500/40 transform rotate-45 -mt-1" />
                              </div>
                            </div>
                          );
                        }
                        if (status === 'pending') {
                          return (
                            <span
                              className="bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[8px] sm:text-[10px] font-black uppercase tracking-wider px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg flex items-center gap-0.5 sm:gap-1 shadow-sm backdrop-blur-md"
                            >
                              <Clock size={9} className="text-amber-400 animate-pulse" />
                              <span className="hidden min-[400px]:inline">Pending</span>
                            </span>
                          );
                        }
                        return (
                          <span
                            title="Rejected"
                            className="bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[8px] sm:text-[10px] font-black uppercase tracking-wider px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg flex items-center gap-0.5 sm:gap-1 shadow-sm backdrop-blur-md"
                          >
                            <XCircle size={9} className="text-rose-400" />
                            <span className="hidden min-[400px]:inline">Rejected</span>
                          </span>
                        );
                      })()}

                      {sub.is_selected && (
                        <span className="bg-amber-500 text-black font-black text-[8px] sm:text-[10px] uppercase tracking-wider px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg shadow-md flex items-center gap-0.5 sm:gap-1">
                          <Star size={9} className="fill-black" /> <span className="hidden min-[400px]:inline">Voting</span> Entry
                        </span>
                      )}

                      {sub.is_spoiler && !isSpoilerHidden && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setRevealedSpoilers(prev => ({ ...prev, [sub.id]: false }));
                          }}
                          className="bg-black/70 hover:bg-black text-red-400 font-bold text-[8px] sm:text-[10px] uppercase tracking-wider px-1.5 sm:px-2 py-0.5 rounded-md sm:rounded-lg border border-red-500/30 flex items-center gap-0.5 sm:gap-1 cursor-pointer"
                        >
                          <EyeOff size={9} /> Blur
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Admin controls overlay: Hidden on mobile (behind gear button instead) */}
                  {user?.isAdmin && (
                    <div className="hidden sm:flex absolute bottom-3 right-3 items-center gap-1 z-20 opacity-0 group-hover:opacity-100 transition-opacity">
                      {/* Quick Status Buttons for Admin */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAdminSetStatus(sub.id, 'approved');
                        }}
                        title={`Mark as Approved (Will record your approval as ${user?.steamName || user?.discordName || 'Admin'})`}
                        className={cn(
                          "p-1.5 rounded-lg border transition-colors cursor-pointer",
                          (sub.status === 'approved' || sub.status === 'verified')
                            ? "bg-emerald-500 text-black border-emerald-400"
                            : "bg-black/80 hover:bg-black text-emerald-400 border-emerald-500/30"
                        )}
                      >
                        <Check size={12} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAdminSetStatus(sub.id, 'pending');
                        }}
                        title="Mark as Pending"
                        className={cn(
                          "p-1.5 rounded-lg border transition-colors cursor-pointer",
                          (sub.status === 'pending' || !sub.status)
                            ? "bg-slate-600 text-white border-slate-500"
                            : "bg-black/80 hover:bg-black text-slate-400 border-slate-700"
                        )}
                      >
                        <Clock size={12} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAdminSetStatus(sub.id, 'rejected');
                        }}
                        title="Mark as Rejected"
                        className={cn(
                          "p-1.5 rounded-lg border transition-colors cursor-pointer",
                          sub.status === 'rejected'
                            ? "bg-rose-500 text-white border-rose-400"
                            : "bg-black/80 hover:bg-black text-rose-400 border-rose-500/30"
                        )}
                      >
                        <XCircle size={12} />
                      </button>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAdminToggleSpoiler(sub);
                        }}
                        title={sub.is_spoiler ? "Unmark Spoiler" : "Force Spoiler"}
                        className="p-1.5 bg-black/80 hover:bg-black text-slate-400 rounded-lg border border-slate-700 transition-colors cursor-pointer"
                      >
                        <Eye size={12} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditSubmissionModal(sub);
                        }}
                        title="Edit Submission Link & Details"
                        className="p-1.5 bg-black/80 hover:bg-sky-600 text-sky-400 hover:text-white rounded-lg border border-sky-500/30 transition-colors cursor-pointer"
                      >
                        <Edit3 size={12} />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteSubmission(sub.id);
                        }}
                        title="Delete Submission"
                        className="p-1.5 bg-black/80 hover:bg-red-600 text-red-400 hover:text-white rounded-lg border border-red-500/30 transition-colors cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )}

                  {/* Desktop edit & delete buttons for non-admin submission owner */}
                  {!user?.isAdmin && isUserSubmission(sub.user_id) && (
                    <div className="hidden sm:flex absolute bottom-3 right-3 items-center gap-1.5 z-20 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditSubmissionModal(sub);
                        }}
                        title="Edit Screenshot Link & Details"
                        className="p-1.5 bg-black/80 hover:bg-sky-600 text-sky-400 hover:text-white rounded-lg border border-sky-500/40 transition-colors cursor-pointer flex items-center gap-1 text-[11px] font-bold shadow-md"
                      >
                        <Edit3 size={12} />
                        <span>Edit</span>
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteSubmission(sub.id);
                        }}
                        title="Delete Submission"
                        className="p-1.5 bg-black/80 hover:bg-red-600 text-red-400 hover:text-white rounded-lg border border-red-500/40 transition-colors cursor-pointer flex items-center gap-1 text-[11px] font-bold shadow-md"
                      >
                        <Trash2 size={12} />
                        <span>Delete</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Card Body */}
                <div className="p-2.5 sm:p-4 space-y-2 sm:space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-1.5 sm:space-y-2">
                    {/* Row 1: Name of user with profile picture + Gear button on mobile */}
                    <div className="flex items-center justify-between gap-1.5 min-w-0">
                      <div 
                        onClick={(e) => {
                          e.stopPropagation();
                          if (sub.user_id) handleFilterByUser(sub.user_id, { toggle: true });
                        }}
                        className="flex items-center gap-1.5 sm:gap-2 min-w-0 truncate cursor-pointer hover:opacity-80 transition-opacity"
                        title={adminFilterUserId === sub.user_id ? 'Click to clear user filter' : `View all screenshots by ${sub.user_name}`}
                      >
                        {sub.user_avatar ? (
                          <img src={sub.user_avatar} alt="" className="w-5 h-5 sm:w-6 sm:h-6 rounded-full border border-white/10 shrink-0 object-cover" />
                        ) : (
                          <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-purple-500/20 text-purple-300 flex items-center justify-center font-bold text-[9px] sm:text-[10px] shrink-0">
                            {sub.user_name?.[0]?.toUpperCase() || 'U'}
                          </div>
                        )}
                        <span className={cn(
                          "text-[11px] sm:text-xs font-bold truncate hover:underline",
                          adminFilterUserId === sub.user_id ? cn(teamTextAccent, "underline") : "dark:text-white text-slate-800"
                        )}>
                          {sub.user_name}
                        </span>
                      </div>

                      {/* Mobile Gear Button for Admin or Submission Owner */}
                      {(user?.isAdmin || isUserSubmission(sub.user_id)) && (
                        <div className="relative sm:hidden shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMobileAdminMenuSubId(mobileAdminMenuSubId === sub.id ? null : sub.id);
                            }}
                            className={cn(
                              "p-1 rounded-lg border transition-colors cursor-pointer flex items-center justify-center",
                              mobileAdminMenuSubId === sub.id
                                ? "bg-amber-500 text-black border-amber-400"
                                : "bg-black/5 dark:bg-white/5 border-black/10 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                            )}
                            title={user?.isAdmin ? "Admin actions" : "Submission options"}
                            aria-label={user?.isAdmin ? "Admin actions" : "Submission options"}
                          >
                            <Settings size={13} />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Row 2 (`break`): Amount of screenshots out of 10 and team color (example: blue) */}
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 font-medium">
                      <span>{userSubmissionCounts[sub.user_id]?.count || 1}/10 screenshots</span>
                      {sub.user_team && sub.user_team !== 'none' && (
                        <>
                          <span className="opacity-40">·</span>
                          <span className={cn(
                            "font-black uppercase tracking-wider text-[9px] px-1.5 py-0.5 rounded border shrink-0",
                            TEAM_COLORS[sub.user_team as Team]?.secondary,
                            TEAM_COLORS[sub.user_team as Team]?.primary,
                            TEAM_COLORS[sub.user_team as Team]?.border
                          )}>
                            {sub.user_team}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Row 3 (`break`): Caption */}
                    {sub.caption ? (
                      <p className="text-[11px] sm:text-xs dark:text-white/80 text-slate-600 line-clamp-2 leading-tight sm:leading-relaxed">
                        "{sub.caption}"
                      </p>
                    ) : (
                      <p className="text-[11px] sm:text-xs italic dark:text-white/30 text-slate-400">
                        No caption
                      </p>
                    )}

                    {/* Row 4 (`break`): Name of game in bold + External link button */}
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="text-[11px] sm:text-xs font-black dark:text-white text-slate-900 truncate">
                        {sub.game_name}
                      </div>
                      {isExternalLinkImage(sub.image_url) && (
                        <a
                          href={sub.image_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="px-2 py-0.5 rounded-md bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 hover:text-sky-300 border border-sky-500/30 text-[10px] font-bold transition-all flex items-center gap-1 shrink-0 cursor-pointer shadow-sm"
                          title="External URL (opens in new tab)"
                        >
                          <ExternalLink size={10} />
                           
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Actions and Footer */}
                  <div className="pt-2 sm:pt-3 border-t border-black/5 dark:border-white/5 flex items-center justify-between gap-1 sm:gap-2">
                    {/* Set for Voting toggle if it's user's submission */}
                    {isMine ? (
                      <button
                        onClick={() => handleSetForVoting(sub.id)}
                        className={cn(
                          "text-[9px] sm:text-[10px] font-bold px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-md sm:rounded-lg border transition-all flex items-center gap-0.5 sm:gap-1 cursor-pointer",
                          sub.is_selected
                            ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                            : "bg-black/5 dark:bg-white/5 text-slate-500 dark:text-white/50 border-black/10 dark:border-white/10 hover:border-amber-500/40"
                        )}
                      >
                        <Star size={11} className={sub.is_selected ? "fill-amber-400 text-amber-400" : ""} />
                        <span>{sub.is_selected ? "Entry" : "Vote Entry"}</span>
                      </button>
                    ) : (
                      <span className="text-[9px] sm:text-[10px] opacity-40 font-medium truncate">
                        {new Date(sub.created_at).toLocaleDateString()}
                      </span>
                    )}

                    <div className="flex items-center gap-1 sm:gap-2">
                      {/* Comments count button */}
                      <button
                        onClick={() => setActiveCommentSubId(sub.id)}
                        className="text-[11px] sm:text-xs font-bold text-slate-500 dark:text-white/50 hover:text-slate-900 dark:hover:text-white transition-colors flex items-center gap-0.5 sm:gap-1 p-0.5 sm:p-1 cursor-pointer"
                      >
                        <MessageSquare size={13} />
                        <span>{subComments.length}</span>
                      </button>

                      {/* Vote button - only for entries marked as For Voting */}
                      {sub.is_selected && (
                        <button
                          onClick={() => handleVote(sub)}
                          title={
                            !isVotingActive
                              ? "Voting is closed right now"
                              : isMine
                              ? "You can't vote for yourself, silly!"
                              : hasVoted
                              ? "Remove vote"
                              : "Vote for this entry"
                          }
                          className={cn(
                            "px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-bold transition-all flex items-center gap-1 sm:gap-1.5 cursor-pointer shadow-sm active:scale-95",
                            !isVotingActive
                              ? "opacity-50 grayscale bg-slate-200 dark:bg-white/5 text-slate-400 dark:text-white/40 border border-black/5 dark:border-white/10 hover:opacity-75"
                              : hasVoted
                              ? "bg-rose-500 text-white shadow-rose-500/30"
                              : "bg-black/5 dark:bg-white/10 hover:bg-rose-500/20 text-slate-700 dark:text-white hover:text-rose-400"
                          )}
                        >
                          <Heart size={13} className={cn(hasVoted && isVotingActive && "fill-white")} />
                          <span>{voteCount}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* LIST VIEW: Streamlined Horizontal Rows */
        <div className="flex flex-col space-y-3.5">
          {paginatedSubmissions.map((sub) => {
            const isSpoilerHidden = sub.is_spoiler && !revealedSpoilers[sub.id];
            const voteCount = voteCounts[sub.id] || 0;
            const hasVoted = myVotedSubIds.has(sub.id);
            const isMine = sub.user_id === currentUserId;
            const subComments = comments.filter(c => c.submission_id === sub.id);
            const isSelected = selectedSubIds.includes(sub.id);

            return (
              <motion.div
                key={sub.id}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className={cn(
                  "group relative bg-white dark:bg-[#111111] rounded-2xl border border-black/5 dark:border-white/10 p-3.5 sm:p-4 shadow-md dark:shadow-none transition-all flex flex-col sm:flex-row items-stretch sm:items-center gap-4 hover:border-black/20 dark:hover:border-white/20",
                  hoverBorderClass,
                  isSelected && "ring-2 ring-sky-400 border-sky-400 dark:border-sky-400 bg-sky-500/[0.04]"
                )}
              >
                {/* Admin Bulk Checkbox in List View */}
                {user?.isAdmin && (
                  <div className="shrink-0 flex items-center justify-start sm:justify-center self-start sm:self-center">
                    <button
                      type="button"
                      onClick={() => handleToggleSelectSub(sub.id)}
                      title={isSelected ? "Deselect Screenshot" : "Select for bulk action"}
                      className={cn(
                        "p-2 rounded-xl transition-all cursor-pointer flex items-center justify-center shadow-sm",
                        isSelected
                          ? "bg-sky-500 text-black ring-1 ring-sky-300"
                          : "bg-black/5 dark:bg-white/5 hover:bg-black/15 dark:hover:bg-white/15 text-slate-700 dark:text-white/70 border border-black/10 dark:border-white/20"
                      )}
                    >
                      {isSelected ? <CheckSquare size={16} className="stroke-[2.5]" /> : <Square size={16} />}
                    </button>
                  </div>
                )}
                {/* Left Thumbnail with Lightbox trigger */}
                <div
                  onClick={() => setLightboxSubId(sub.id)}
                  className="w-full sm:w-48 md:w-56 aspect-video shrink-0 rounded-xl overflow-hidden relative bg-black/90 cursor-pointer group/thumb border border-black/10 dark:border-white/10"
                >
                  {brokenImages[sub.id] ? (
                    <div className="w-full h-full bg-slate-900 flex flex-col items-center justify-center p-3 text-center gap-1.5">
                      <ExternalLink size={20} className="text-sky-400 opacity-80" />
                      <span className="text-[10px] font-bold text-white/80 line-clamp-1">{sub.game_name}</span>
                      <a
                        href={sub.image_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="px-2 py-0.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 border border-sky-500/40 text-[9px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <ExternalLink size={9} />
                        <span>Open in Tab</span>
                      </a>
                    </div>
                  ) : (
                    <img
                      src={normalizeEmbedImageUrl(sub.image_url)}
                      alt={sub.caption || sub.game_name}
                      loading="lazy"
                      decoding="async"
                      onError={() => handleImageError(sub.id)}
                      className={cn(
                        "w-full h-full object-cover transition-transform duration-500 group-hover/thumb:scale-105",
                        isSpoilerHidden && "blur-lg scale-110 select-none pointer-events-none opacity-40"
                      )}
                    />
                  )}

                  {/* Hover Fullscreen Overlay */}
                  {!isSpoilerHidden && !brokenImages[sub.id] && (
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover/thumb:opacity-100 transition-opacity flex items-center justify-center text-white gap-1 pointer-events-none z-10">
                      <Maximize2 size={18} className="drop-shadow-lg" />
                      <span className="text-[9px] font-black uppercase tracking-wider">Expand</span>
                    </div>
                  )}

                  {/* Spoiler Tag and Reveal Button */}
                  {isSpoilerHidden && !brokenImages[sub.id] && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-2 bg-black/60 backdrop-blur-md z-10 text-center gap-1">
                      <span className="text-[10px] font-black uppercase tracking-wider text-red-400">Spoiler</span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setRevealedSpoilers(prev => ({ ...prev, [sub.id]: true }));
                        }}
                        className="bg-white/20 hover:bg-white/30 text-white font-bold text-[9px] px-2.5 py-1 rounded-lg backdrop-blur-md transition-colors cursor-pointer flex items-center gap-1"
                      >
                        <Eye size={10} /> Reveal
                      </button>
                    </div>
                  )}

                  {/* Top Left Game Pill */}
                  <div className="absolute top-2 left-2 z-10 pointer-events-none">
                    <span className="bg-black/80 backdrop-blur-md text-white/90 font-bold text-[9px] px-2 py-0.5 rounded border border-white/10 truncate max-w-[120px] block">
                      {sub.game_name}
                    </span>
                  </div>
                </div>

                {/* Center Content Section */}
                <div className="flex-1 min-w-0 space-y-2">
                  {/* Top Row: User Avatar, Name, Team, Date and Badges */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 truncate">
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          if (sub.user_id) handleFilterByUser(sub.user_id, { toggle: true });
                        }}
                        className="flex items-center gap-2 min-w-0 truncate cursor-pointer hover:opacity-80 transition-opacity"
                        title={adminFilterUserId === sub.user_id ? 'Click to clear user filter' : `View all screenshots by ${sub.user_name}`}
                      >
                        {sub.user_avatar ? (
                          <img src={sub.user_avatar} alt="" className="w-6 h-6 rounded-full border border-white/10 shrink-0 object-cover" />
                        ) : (
                          <div className="w-6 h-6 rounded-full bg-purple-500/20 text-purple-300 flex items-center justify-center font-bold text-[10px] shrink-0">
                            {sub.user_name?.[0]?.toUpperCase() || 'U'}
                          </div>
                        )}
                        <span className={cn(
                          "text-xs font-bold truncate hover:underline",
                          adminFilterUserId === sub.user_id ? cn(teamTextAccent, "underline") : "dark:text-white text-slate-800"
                        )}>
                          {sub.user_name}
                        </span>
                      </div>

                      {sub.user_team && sub.user_team !== 'none' && (
                        <span className={cn(
                          "text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0",
                          TEAM_COLORS[sub.user_team as Team]?.secondary,
                          TEAM_COLORS[sub.user_team as Team]?.primary,
                          TEAM_COLORS[sub.user_team as Team]?.border
                        )}>
                          Team {sub.user_team}
                        </span>
                      )}

                      <span className="text-[10px] opacity-40 font-medium hidden md:inline">
                        • {new Date(sub.created_at).toLocaleDateString()}
                      </span>
                    </div>

                    {/* Status and Voting Badges */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      {/* Color-coded status badge matching team color with Tooltip */}
                      {(() => {
                        const status = sub.status || 'pending';
                        const team = sub.user_team || 'none';
                        const teamColor = TEAM_COLORS[team as Team] || TEAM_COLORS['none'];
                        const approver = sub.approved_by || 'an Admin';

                        if (status === 'approved' || status === 'verified') {
                          return (
                            <div className="relative group/badge inline-flex items-center">
                              <span
                                title={`Approved by ${approver}${sub.approved_at ? ` (${new Date(sub.approved_at).toLocaleDateString()})` : ''}`}
                                className={cn(
                                  "text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-lg border flex items-center gap-1 shadow-sm backdrop-blur-md cursor-help transition-all",
                                  team !== 'none'
                                    ? cn(teamColor.secondary, teamColor.primary, teamColor.border)
                                    : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                                )}
                              >
                                <CheckCircle size={10} className={team !== 'none' ? teamColor.primary : "text-emerald-400"} />
                                Approved
                              </span>
                              {/* Hover Tooltip showing Admin who approved */}
                              <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover/badge:flex flex-col items-center pointer-events-none z-50 animate-in fade-in zoom-in-95 duration-150">
                                <div className="bg-slate-950/95 text-slate-100 text-[11px] font-semibold px-2.5 py-1.5 rounded-lg shadow-2xl border border-emerald-500/40 whitespace-nowrap flex items-center gap-1.5 backdrop-blur-md">
                                  <ShieldCheck size={13} className="text-emerald-400 shrink-0" />
                                  <span>Approved by <span className="text-emerald-300 font-bold">{approver}</span></span>
                                  {sub.approved_at && (
                                    <span className="text-[10px] text-white/50 border-l border-white/20 pl-1.5">
                                      {new Date(sub.approved_at).toLocaleDateString()}
                                    </span>
                                  )}
                                </div>
                                <div className="w-2 h-2 bg-slate-950 border-r border-b border-emerald-500/40 transform rotate-45 -mt-1" />
                              </div>
                            </div>
                          );
                        }
                        if (status === 'pending') {
                          return (
                            <span
                              className="bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-lg flex items-center gap-1 shadow-sm backdrop-blur-md"
                            >
                              <Clock size={10} className="text-amber-400 animate-pulse" />
                              Pending
                            </span>
                          );
                        }
                        return (
                          <span
                            title="Rejected"
                            className="bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-lg flex items-center gap-1 shadow-sm backdrop-blur-md"
                          >
                            <XCircle size={10} className="text-rose-400" />
                            Rejected
                          </span>
                        );
                      })()}

                      {sub.is_selected && (
                        <span className="bg-amber-500 text-black font-black text-[9px] uppercase tracking-wider px-2 py-0.5 rounded-lg shadow-sm flex items-center gap-1">
                          <Star size={10} className="fill-black" /> Voting Entry
                        </span>
                      )}

                      {/* Admin count badge */}
                      {user?.isAdmin && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAdminFilterUserId(adminFilterUserId === sub.user_id ? null : sub.user_id);
                          }}
                          title={`Admin View: ${sub.user_name} has submitted ${userSubmissionCounts[sub.user_id]?.count || 1}/10 screenshots. Click to filter.`}
                          className={cn(
                            "text-[9px] font-black px-1.5 py-0.5 rounded border transition-colors cursor-pointer flex items-center gap-1",
                            adminFilterUserId === sub.user_id
                              ? "bg-amber-500 text-black border-amber-400"
                              : "bg-amber-500/10 text-amber-300 border-amber-500/30 hover:bg-amber-500/20"
                          )}
                        >
                          <Camera size={10} />
                          <span>{userSubmissionCounts[sub.user_id]?.count || 1}/10</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Caption and Game */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold dark:text-white/90 text-slate-700">
                        {sub.game_name}
                      </p>
                      {isExternalLinkImage(sub.image_url) && (
                        <a
                          href={sub.image_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="px-2 py-0.5 rounded-md bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 hover:text-sky-300 border border-sky-500/30 text-[10px] font-bold transition-all flex items-center gap-1 shrink-0 cursor-pointer shadow-sm"
                          title="External image link (opens in new tab)"
                        >
                          <ExternalLink size={10} />
                          <span>Open Link</span>
                        </a>
                      )}
                    </div>
                    {sub.caption ? (
                      <p className="text-xs dark:text-white/70 text-slate-600 line-clamp-2 italic leading-relaxed">
                        "{sub.caption}"
                      </p>
                    ) : (
                      <p className="text-xs italic dark:text-white/30 text-slate-400">
                        No caption provided
                      </p>
                    )}
                  </div>
                </div>

                {/* Right Action Toolbar */}
                <div className="flex sm:flex-col items-center justify-between sm:justify-center gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-black/5 dark:border-white/5">
                  <div className="flex items-center gap-2">
                    {/* Set for Voting Star */}
                    {isMine && (
                      <button
                        onClick={() => handleSetForVoting(sub.id)}
                        title={sub.is_selected ? "Currently your voting entry" : "Set this as your voting entry"}
                        className={cn(
                          "p-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1 border",
                          sub.is_selected
                            ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                            : "bg-black/5 dark:bg-white/5 text-slate-500 dark:text-white/50 border-black/10 dark:border-white/10 hover:border-amber-500/40"
                        )}
                      >
                        <Star size={14} className={sub.is_selected ? "fill-amber-400 text-amber-400" : ""} />
                        <span className="hidden sm:inline text-[10px]">{sub.is_selected ? "Voting Entry" : "Set Entry"}</span>
                      </button>
                    )}

                    {/* Comments Button */}
                    <button
                      onClick={() => setActiveCommentSubId(sub.id)}
                      title="View and Add Comments"
                      className="px-2.5 py-1.5 rounded-xl text-xs font-bold text-slate-500 dark:text-white/50 hover:text-slate-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 transition-colors flex items-center gap-1.5 cursor-pointer border border-black/5 dark:border-white/5"
                    >
                      <MessageSquare size={14} />
                      <span>{subComments.length}</span>
                    </button>

                    {/* Vote Button - only for entries marked as For Voting */}
                    {sub.is_selected && (
                      <button
                        onClick={() => handleVote(sub)}
                        title={
                          !isVotingActive
                            ? "Voting is closed right now"
                            : isMine
                            ? "You can't vote for yourself, silly!"
                            : hasVoted
                            ? "Remove vote"
                            : "Vote for this entry"
                        }
                        className={cn(
                          "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95",
                          !isVotingActive
                            ? "opacity-50 grayscale bg-slate-200 dark:bg-white/5 text-slate-400 dark:text-white/40 border border-black/5 dark:border-white/10 hover:opacity-75"
                            : hasVoted
                            ? "bg-rose-500 text-white shadow-rose-500/30"
                            : "bg-black/5 dark:bg-white/10 hover:bg-rose-500/20 text-slate-700 dark:text-white hover:text-rose-400"
                        )}
                      >
                        <Heart size={14} className={cn(hasVoted && isVotingActive && "fill-white")} />
                        <span>{voteCount}</span>
                      </button>
                    )}
                  </div>

                  {/* Admin Quick Toolbar */}
                  {user?.isAdmin && (
                    <div className="flex items-center gap-1 mt-1">
                      {/* Mobile Admin Gear Button */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setMobileAdminMenuSubId(sub.id);
                        }}
                        className="sm:hidden p-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500 hover:text-black transition-colors cursor-pointer flex items-center gap-1 text-[10px] font-bold"
                        title="Admin tools"
                        aria-label="Admin tools"
                      >
                        <Settings size={12} />
                        <span>Admin</span>
                      </button>

                      {/* Desktop Quick Buttons */}
                      <div className="hidden sm:flex items-center gap-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAdminSetStatus(sub.id, 'approved');
                          }}
                          title={`Approve (Will record your approval as ${user?.steamName || user?.discordName || 'Admin'})`}
                          className={cn(
                            "p-1.5 rounded-lg border transition-colors cursor-pointer",
                            (sub.status === 'approved' || sub.status === 'verified')
                              ? "bg-emerald-500 text-black border-emerald-400"
                              : "bg-black/5 dark:bg-white/5 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20"
                          )}
                        >
                          <Check size={11} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAdminSetStatus(sub.id, 'pending');
                          }}
                          title="Pending"
                          className={cn(
                            "p-1.5 rounded-lg border transition-colors cursor-pointer",
                            (sub.status === 'pending' || !sub.status)
                              ? "bg-slate-600 text-white border-slate-500"
                              : "bg-black/5 dark:bg-white/5 text-slate-400 border-slate-700 hover:bg-slate-800/50"
                          )}
                        >
                          <Clock size={11} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAdminSetStatus(sub.id, 'rejected');
                          }}
                          title="Reject"
                          className={cn(
                            "p-1.5 rounded-lg border transition-colors cursor-pointer",
                            sub.status === 'rejected'
                              ? "bg-rose-500 text-white border-rose-400"
                              : "bg-black/5 dark:bg-white/5 text-rose-400 border-rose-500/30 hover:bg-rose-500/20"
                          )}
                        >
                          <XCircle size={11} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditSubmissionModal(sub);
                          }}
                          title="Edit Submission Link & Details"
                          className="p-1.5 bg-black/5 dark:bg-white/5 hover:bg-sky-500/20 text-sky-400 rounded-lg border border-sky-500/30 transition-colors cursor-pointer"
                        >
                          <Edit3 size={11} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSubmission(sub.id);
                          }}
                          title="Delete Submission"
                          className="p-1.5 bg-black/5 dark:bg-white/5 hover:bg-red-500/20 text-red-400 rounded-lg border border-red-500/30 transition-colors cursor-pointer"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Non-admin Submission Owner Toolbar */}
                  {!user?.isAdmin && isUserSubmission(sub.user_id) && (
                    <div className="flex items-center gap-1 mt-1">
                      {/* Mobile Gear Button */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setMobileAdminMenuSubId(sub.id);
                        }}
                        className="sm:hidden p-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500 hover:text-black transition-colors cursor-pointer flex items-center gap-1 text-[10px] font-bold"
                        title="Submission options"
                        aria-label="Submission options"
                      >
                        <Settings size={12} />
                        <span>Options</span>
                      </button>

                      {/* Desktop Edit & Delete Buttons */}
                      <div className="hidden sm:flex items-center gap-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditSubmissionModal(sub);
                          }}
                          title="Edit Submission Link & Details"
                          className="p-1.5 bg-black/5 dark:bg-white/5 hover:bg-sky-500/20 text-sky-400 rounded-lg border border-sky-500/30 transition-colors cursor-pointer flex items-center gap-1 text-[11px] font-bold"
                        >
                          <Edit3 size={11} />
                          <span>Edit</span>
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSubmission(sub.id);
                          }}
                          title="Delete Submission"
                          className="p-1.5 bg-black/5 dark:bg-white/5 hover:bg-red-500/20 text-red-400 rounded-lg border border-red-500/30 transition-colors cursor-pointer flex items-center gap-1 text-[11px] font-bold"
                        >
                          <Trash2 size={11} />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Bottom Pagination Bar */}
      {filteredSubmissions.length > 0 && (
        <div className="bg-black/5 dark:bg-white/[0.03] border border-black/10 dark:border-white/10 rounded-2xl p-4 flex flex-col md:flex-row items-center justify-between gap-4 shadow-sm mt-8">
          {/* Showing range text */}
          <div className="text-xs font-medium text-slate-500 dark:text-white/60">
            Showing{' '}
            <span className="font-bold text-slate-900 dark:text-white">
              {(safeCurrentPage - 1) * pageSize + 1}
            </span>
            {' '}–{' '}
            <span className="font-bold text-slate-900 dark:text-white">
              {Math.min(safeCurrentPage * pageSize, filteredSubmissions.length)}
            </span>
            {' '}of{' '}
            <span className="font-bold text-slate-900 dark:text-white">
              {filteredSubmissions.length}
            </span>
            {' '}screenshots
            {totalPages > 1 && (
              <span className="ml-1 text-slate-400 dark:text-white/40">
                (Page {safeCurrentPage} of {totalPages})
              </span>
            )}
          </div>

          {/* Page navigation controls */}
          {totalPages > 1 && (
            <div className="flex items-center gap-1.5 flex-wrap justify-center">
              {/* Prev Button */}
              <button
                type="button"
                onClick={() => {
                  if (safeCurrentPage > 1) {
                    setCurrentPage(safeCurrentPage - 1);
                    window.scrollTo({ top: 350, behavior: 'smooth' });
                  }
                }}
                disabled={safeCurrentPage <= 1}
                className={cn(
                  "p-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1 border",
                  safeCurrentPage <= 1
                    ? "opacity-30 cursor-not-allowed border-black/5 dark:border-white/5 text-slate-400 dark:text-white/30"
                    : "cursor-pointer border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/10 text-slate-700 dark:text-white"
                )}
                title="Previous page"
              >
                <ChevronLeft size={16} />
                <span className="hidden sm:inline">Prev</span>
              </button>

              {/* Page numbers with ellipsis logic */}
              {(() => {
                const pages: (number | string)[] = [];
                if (totalPages <= 7) {
                  for (let i = 1; i <= totalPages; i++) pages.push(i);
                } else {
                  pages.push(1);
                  if (safeCurrentPage > 3) pages.push('ellipsis-start');
                  const start = Math.max(2, safeCurrentPage - 1);
                  const end = Math.min(totalPages - 1, safeCurrentPage + 1);
                  for (let i = start; i <= end; i++) {
                    if (!pages.includes(i)) pages.push(i);
                  }
                  if (safeCurrentPage < totalPages - 2) pages.push('ellipsis-end');
                  if (!pages.includes(totalPages)) pages.push(totalPages);
                }

                return pages.map((p, idx) => {
                  if (typeof p === 'string') {
                    return (
                      <span key={`el-${idx}`} className="px-2 py-1 text-xs text-slate-400 dark:text-white/40 font-bold select-none">
                        ...
                      </span>
                    );
                  }

                  const isActive = p === safeCurrentPage;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        setCurrentPage(p);
                        window.scrollTo({ top: 350, behavior: 'smooth' });
                      }}
                      className={cn(
                        "min-w-8 h-8 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center",
                        isActive
                          ? teamActiveTab
                          : "border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/10 text-slate-700 dark:text-white/80"
                      )}
                    >
                      {p}
                    </button>
                  );
                });
              })()}

              {/* Next Button */}
              <button
                type="button"
                onClick={() => {
                  if (safeCurrentPage < totalPages) {
                    setCurrentPage(safeCurrentPage + 1);
                    window.scrollTo({ top: 350, behavior: 'smooth' });
                  }
                }}
                disabled={safeCurrentPage >= totalPages}
                className={cn(
                  "p-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1 border",
                  safeCurrentPage >= totalPages
                    ? "opacity-30 cursor-not-allowed border-black/5 dark:border-white/5 text-slate-400 dark:text-white/30"
                    : "cursor-pointer border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/10 text-slate-700 dark:text-white"
                )}
                title="Next page"
              >
                <span className="hidden sm:inline">Next</span>
                <ChevronRight size={16} />
              </button>
            </div>
          )}

          {/* Page size buttons */}
          <div className="flex items-center gap-1.5 bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 rounded-xl p-1 shrink-0">
            <span className="text-[10px] uppercase font-black tracking-wider text-slate-400 dark:text-white/40 px-1.5">Per page:</span>
            {[15, 30, 45, 60].map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => {
                  setPageSize(size);
                  localStorage.setItem('screenshot_page_size', String(size));
                  setCurrentPage(1);
                  window.scrollTo({ top: 350, behavior: 'smooth' });
                }}
                className={cn(
                  "px-2 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer",
                  pageSize === size
                    ? teamActiveTab
                    : "text-slate-500 dark:text-white/50 hover:text-slate-900 dark:hover:text-white"
                )}
                title={`Show ${size} screenshots per page`}
              >
                {size}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* SUBMIT SCREENSHOT MODAL */}
      <AnimatePresence>
        {isSubmitModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-white/10 rounded-3xl p-6 md:p-8 max-w-lg w-full space-y-6 shadow-2xl overflow-y-auto max-h-[90vh]"
            >
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div className="flex items-center gap-2">
                  <div className={cn("p-2 rounded-xl", userTeamColors.secondary, userTeamColors.primary)}>
                    <Camera size={20} />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-white">Upload Screenshot</h3>
                    <p className="text-xs text-white/50">Earn +{event?.submission_points ?? editSubmissionPoints ?? 20} points for Team {user?.team || 'Members'}</p>
                  </div>
                </div>
                <button
                  onClick={() => setIsSubmitModalOpen(false)}
                  className="p-1.5 text-white/40 hover:text-white transition-colors"
                >
                  <X size={20} />
                </button>
              </div>

              {submitError && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400 text-xs font-bold flex items-center gap-2">
                  <AlertCircle size={16} />
                  {submitError}
                </div>
              )}

              <form onSubmit={handleCreateSubmission} className="space-y-4">
                {/* Image Upload Box */}
                <div>
                  <label className="block text-xs font-bold text-white/70 mb-2">
                    Screenshot File or Image
                  </label>
                  {imagePreview ? (
                    <div className="relative rounded-2xl overflow-hidden aspect-video bg-black border border-white/10 group flex items-center justify-center">
                      <img src={imagePreview} alt="Preview" className="w-full h-full object-contain bg-black" />
                      {imageFile && (
                        <div className="absolute bottom-2 left-2 bg-black/85 backdrop-blur-sm text-[10px] text-white/90 font-mono px-2.5 py-1 rounded-lg border border-white/15 shadow-lg flex items-center gap-1.5">
                          <Check size={11} className="text-emerald-400" />
                          <span>{(imageFile.size / (1024 * 1024)).toFixed(2)} MB • {imageFile.name}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => { setImagePreview(''); setImageFile(null); }}
                        className="absolute top-2 right-2 bg-black/80 text-white p-1.5 rounded-xl border border-white/20 hover:bg-red-600 transition-colors cursor-pointer"
                        title="Remove image"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ) : (
                    <div
                      onClick={() => document.getElementById('fileInput')?.click()}
                      onDragOver={handleDragOver}
                      onDragLeave={handleDragLeave}
                      onDrop={handleDrop}
                      className={cn(
                        "border-2 border-dashed rounded-2xl p-6 text-center space-y-2 cursor-pointer transition-all",
                        isDragging
                          ? "border-white/40 bg-white/10 scale-[1.02]"
                          : "border-white/20 hover:border-white/40 bg-white/5"
                      )}
                    >
                      <Upload size={32} className={cn("mx-auto opacity-70", teamTextAccent)} />
                      <p className="text-xs font-bold text-white">Click or Drag Image Here</p>
                      <p className="text-[10px] text-white/40">PNG, JPG, WEBP up to 8MB</p>
                      <input
                        id="fileInput"
                        type="file"
                        accept="image/*"
                        onChange={(e) => e.target.files?.[0] && handleFileChange(e.target.files[0])}
                        className="hidden"
                      />
                    </div>
                  )}
                </div>

                {/* Direct URL input fallback */}
                <div>
                  <label className="block text-xs font-bold text-white/70 mb-1">
                    Or Image URL (Steam/Direct link)
                  </label>
                  <input
                    type="url"
                    placeholder="https://..."
                    value={imageUrlInput}
                    onChange={(e) => setImageUrlInput(e.target.value)}
                    className={cn("w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-white/30 focus:outline-none", teamFocusBorder)}
                  />
                  {isExternalLinkImage(imageUrlInput) && (
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-sky-300 bg-sky-500/10 border border-sky-500/25 px-2.5 py-1.5 rounded-lg">
                      <span className="text-[10px] text-white/70">External URL</span>
                      <a
                        href={imageUrlInput}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-sky-300 hover:text-white text-[10px] transition-colors"
                        title="External URL (opens in new tab)"
                      >
                        <ExternalLink size={10} />
                         
                      </a>
                    </div>
                  )}
                </div>

                {/* Game Name */}
                <div>
                  <label className="block text-xs font-bold text-white/70 mb-1">
                    Game Title <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Life is Strange, Elden Ring..."
                    value={gameNameInput}
                    onChange={(e) => setGameNameInput(e.target.value)}
                    className={cn("w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-white/30 focus:outline-none", teamFocusBorder)}
                  />
                </div>

                {/* Caption */}
                <div>
                  <label className="block text-xs font-bold text-white/70 mb-1">
                    Caption / Description
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Add a fun caption or description for this shot..."
                    value={captionInput}
                    onChange={(e) => setCaptionInput(e.target.value)}
                    className={cn("w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-white/30 focus:outline-none resize-none", teamFocusBorder)}
                  />
                </div>

                {/* Checkboxes */}
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <label className="flex items-center gap-2.5 text-xs text-white/80 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={isSpoilerInput}
                      onChange={(e) => setIsSpoilerInput(e.target.checked)}
                      className="w-4 h-4 rounded bg-black/40 border-white/20 text-red-500 focus:ring-0 cursor-pointer"
                    />
                    <span>Contains Spoilers</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs text-white/80 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={isSelectedInput}
                      onChange={(e) => setIsSelectedInput(e.target.checked)}
                      className="w-4 h-4 rounded bg-black/40 border-white/20 text-amber-500 focus:ring-0 cursor-pointer"
                    />
                    <span className="text-amber-400 font-bold flex items-center gap-1">
                      <Star size={12} className="fill-amber-400" />
                      Set as my Voting Entry
                    </span>
                  </label>

                  {isSelectedInput && userExistingVotingEntry && (
                    <div className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/30 rounded-xl p-2.5 flex items-start gap-2 ml-1">
                      <AlertCircle size={14} className="text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <span>You already have a voting entry: <strong>"{userExistingVotingEntry.game_name || 'Screenshot'}"</strong>. Submitting will confirm replacing it.</span>
                      </div>
                    </div>
                  )}
                </div>

                <div className="pt-4 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setIsSubmitModalOpen(false)}
                    className="px-4 py-2.5 text-xs font-bold text-white/60 hover:text-white transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className={cn("font-bold text-xs px-6 py-2.5 rounded-xl transition-all flex items-center gap-2 cursor-pointer", teamSolidBtn)}
                  >
                    {submitting ? 'Uploading...' : `Submit (+${event?.submission_points ?? editSubmissionPoints ?? 20} Points)`}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* COMMENTS MODAL / DRAWER */}
      <AnimatePresence>
        {activeCommentSubId && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-white/10 rounded-3xl p-6 max-w-md w-full space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <MessageSquare size={16} className={teamTextAccent} />
                  Comments ({activeCommentsForSub.length})
                </h3>
                <button
                  onClick={() => setActiveCommentSubId(null)}
                  className="p-1 text-white/40 hover:text-white transition-colors"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Comments Thread */}
              <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
                {activeCommentsForSub.length === 0 ? (
                  <p className="text-xs text-center text-white/40 py-6">
                    No comments yet. Be the first to leave a comment!
                  </p>
                ) : (
                  activeCommentsForSub.map((cmt) => (
                    <div key={cmt.id} className="p-3 bg-white/5 rounded-xl border border-white/5 space-y-1.5 group">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {cmt.user_avatar ? (
                            <img src={cmt.user_avatar} alt="" className="w-4 h-4 rounded-full object-cover shrink-0" />
                          ) : null}
                          <span className="text-[11px] font-bold text-white/90 truncate">
                            {cmt.user_name}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[9px] text-white/30">
                            {new Date(cmt.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          {canModifyComment(cmt.user_id) && editingCommentId !== cmt.id && (
                            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={() => handleStartEditComment(cmt)}
                                title="Edit comment"
                                className="p-1 rounded text-white/40 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                              >
                                <Edit2 size={11} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteComment(cmt.id)}
                                title="Delete comment"
                                className="p-1 rounded text-rose-400/60 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                              >
                                <Trash2 size={11} />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {editingCommentId === cmt.id ? (
                        <div className="space-y-1.5 pt-1">
                          <input
                            type="text"
                            value={editingCommentText}
                            onChange={(e) => setEditingCommentText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSaveEditComment(cmt.id);
                              if (e.key === 'Escape') handleCancelEditComment();
                            }}
                            autoFocus
                            className={cn("w-full bg-black/50 border border-white/20 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none", teamFocusBorder)}
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={handleCancelEditComment}
                              className="px-2 py-1 rounded text-[10px] font-bold text-white/60 hover:text-white bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isSavingComment || !editingCommentText.trim()}
                              onClick={() => handleSaveEditComment(cmt.id)}
                              className={cn("px-2.5 py-1 rounded text-[10px] font-bold text-white transition-all flex items-center gap-1 cursor-pointer disabled:opacity-40", teamSolidBtn)}
                            >
                              <Check size={11} /> Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <p className="text-xs text-white/80 leading-relaxed break-words">
                            {cmt.content}
                          </p>
                          {cmt.is_edited && (
                            <span className="text-[10px] text-white/40 italic block mt-0.5">
                              (edited)
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Add Comment Input */}
              <form onSubmit={handleAddComment} className="flex items-center gap-2 pt-2 border-t border-white/10">
                <input
                  type="text"
                  placeholder="Write a comment..."
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  className={cn("flex-1 bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-white/30 focus:outline-none", teamFocusBorder)}
                />
                <button
                  type="submit"
                  disabled={commenting || !commentText.trim()}
                  className={cn("disabled:opacity-40 text-white font-bold p-2.5 rounded-xl transition-all cursor-pointer", teamSolidBtn)}
                >
                  <Send size={14} />
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* VOTING STATUS and RULES NOTICE MODAL */}
      <AnimatePresence>
        {votingNotice && (
          <div 
            className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm cursor-pointer"
            onClick={(e) => {
              if (e.target === e.currentTarget) setVotingNotice(null);
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-slate-700 rounded-3xl p-6 max-w-sm w-full text-center space-y-4 shadow-2xl cursor-default"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-400 border border-amber-500/20 mx-auto flex items-center justify-center">
                <AlertCircle size={28} />
              </div>
              <h3 className="text-base font-bold text-white leading-snug">{votingNotice.title}</h3>
              {votingNotice.message && votingNotice.message !== votingNotice.title && (
                <p className="text-xs text-white/70 leading-relaxed">
                  {votingNotice.message}
                </p>
              )}
              <button
                onClick={() => setVotingNotice(null)}
                className="w-full bg-slate-700 hover:bg-slate-600 text-white font-bold text-xs py-2.5 rounded-xl transition-colors cursor-pointer border border-slate-600"
              >
                Got It
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* EDIT SUBMISSION MODAL (Available to Submission Owners and Admins) */}
      <AnimatePresence>
        {editingSub && (
          <div 
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md overflow-y-auto cursor-pointer"
            onClick={(e) => {
              if (e.target === e.currentTarget) setEditingSub(null);
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="bg-slate-900 border border-white/10 rounded-3xl p-5 sm:p-6 max-w-lg w-full space-y-4 shadow-2xl my-6 max-h-[92vh] overflow-y-auto cursor-default"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex items-start justify-between pb-3 border-b border-white/10">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-sky-500/20 text-sky-400 border border-sky-500/30">
                    <Edit3 size={18} />
                  </div>
                  <div>
                    <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                      {user?.isAdmin ? "Admin Edit Submission" : "Edit Your Screenshot Submission"}
                      {user?.isAdmin && (
                        <span className="text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/30 px-2 py-0.5 rounded-full uppercase font-black tracking-wider">
                          Admin
                        </span>
                      )}
                    </h3>
                    <p className="text-[11px] text-white/50">
                      Fix mistakes in your image link, update your game title, or replace the screenshot.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingSub(null)}
                  className="p-1.5 text-white/40 hover:text-white hover:bg-white/10 rounded-xl transition-colors cursor-pointer"
                  title="Close"
                >
                  <X size={18} />
                </button>
              </div>

              {editError && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400 text-xs font-bold flex items-center gap-2">
                  <AlertCircle size={15} className="shrink-0" />
                  <span>{editError}</span>
                </div>
              )}

              <form onSubmit={handleSaveEditSubmission} className="space-y-4">
                {/* Image Link Input and File Selector */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-white/80">
                      Screenshot Image Link (URL or Upload) <span className="text-red-400">*</span>
                    </label>
                    <label
                      htmlFor="editFileInput"
                      className="text-[11px] font-bold text-sky-400 hover:text-sky-300 hover:underline cursor-pointer flex items-center gap-1"
                    >
                      <Upload size={12} />
                      <span>Upload New File</span>
                    </label>
                    <input
                      id="editFileInput"
                      type="file"
                      accept="image/*"
                      onChange={(e) => e.target.files?.[0] && handleEditFileChange(e.target.files[0])}
                      className="hidden"
                    />
                  </div>

                  <input
                    type="url"
                    value={editImageUrl}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditImageUrl(val);
                      setEditImagePreview(val);
                      setEditImageFile(null);
                      setEditError(null);
                    }}
                    placeholder="https://... (Steam screenshot URL, direct image link, etc.)"
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-sky-400 transition-colors font-mono"
                  />

                  {/* External Link Notice & Option to Open in Another Tab */}
                  {isExternalLinkImage(editImageUrl) && (
                    <div className="flex items-center justify-between p-2 rounded-xl bg-sky-500/10 border border-sky-500/25 text-xs">
                      <span className="text-[11px] text-sky-300 flex items-center gap-1.5 font-medium truncate max-w-[240px]">
                        <ExternalLink size={12} className="shrink-0" />
                        <span>External Link Detected</span>
                      </span>
                      <a
                        href={editImageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-bold text-sky-400 hover:text-white underline inline-flex items-center gap-1 shrink-0 ml-2"
                        title="Open this link in another tab to verify it loads"
                      >
                        <span>Open in Another Tab</span>
                        <ExternalLink size={10} />
                      </a>
                    </div>
                  )}

                  {/* Image Preview Box */}
                  <div className="relative rounded-2xl overflow-hidden aspect-video bg-black/80 border border-white/10 flex items-center justify-center group">
                    {editImagePreview ? (
                      <img
                        src={normalizeEmbedImageUrl(editImagePreview)}
                        alt="Screenshot preview"
                        className="w-full h-full object-contain"
                        onError={() => {
                          setEditError('Unable to embed image from this URL. If it is an external page, you can open it in another tab or paste a direct image URL.');
                        }}
                      />
                    ) : (
                      <div className="text-center p-4 text-white/40 text-xs space-y-1">
                        <ImageIcon size={28} className="mx-auto opacity-50 text-white/30" />
                        <p>No image URL or file selected</p>
                      </div>
                    )}

                    {editImageFile && (
                      <div className="absolute bottom-2 left-2 bg-black/80 backdrop-blur-sm text-[10px] text-white/90 font-mono px-2 py-0.5 rounded-lg border border-white/15">
                        {editImageFile.name} ({(editImageFile.size / (1024 * 1024)).toFixed(2)} MB)
                      </div>
                    )}
                  </div>
                </div>

                {/* Game Title */}
                <div>
                  <label className="block text-xs font-bold text-white/80 mb-1">
                    Game Title <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={editGameName}
                    onChange={(e) => setEditGameName(e.target.value)}
                    placeholder="e.g. Life is Strange, Elden Ring, Cyberpunk 2077..."
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-sky-400 transition-colors"
                  />
                </div>

                {/* Caption */}
                <div>
                  <label className="block text-xs font-bold text-white/80 mb-1">
                    Caption (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={editCaption}
                    onChange={(e) => setEditCaption(e.target.value)}
                    placeholder="Describe your shot or add notes..."
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-sky-400 transition-colors resize-none"
                  />
                </div>

                {/* Admin Status Dropdown OR User Status Display */}
                {user?.isAdmin ? (
                  <div>
                    <label className="block text-xs font-bold text-white/80 mb-1">
                      Admin Status Override
                    </label>
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as any)}
                      className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-400 cursor-pointer"
                    >
                      <option value="approved">Approved</option>
                      <option value="pending">Pending Review</option>
                      <option value="rejected">Rejected</option>
                    </select>
                  </div>
                ) : (
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-white/5 border border-white/10 text-xs">
                    <span className="text-white/60 font-medium">Submission Status</span>
                    <span className={cn(
                      "font-bold uppercase tracking-wider text-[10px] px-2.5 py-0.5 rounded-full",
                      editingSub.status === 'approved' || editingSub.status === 'verified'
                        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                        : editingSub.status === 'rejected'
                        ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                        : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                    )}>
                      {editingSub.status === 'approved' || editingSub.status === 'verified' ? 'Approved' : editingSub.status === 'rejected' ? 'Rejected' : 'Pending Review'}
                    </span>
                  </div>
                )}

                {/* Spoiler Toggle */}
                <label className="flex items-center gap-2.5 text-xs text-white/80 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    checked={editIsSpoiler}
                    onChange={(e) => setEditIsSpoiler(e.target.checked)}
                    className="w-4 h-4 rounded bg-black/40 border-white/20 text-red-500 focus:ring-0 cursor-pointer"
                  />
                  <span>Mark as Spoiler (Add Blur Overlay to protect others from story spoilers)</span>
                </label>

                {/* Footer Buttons */}
                <div className="pt-3 border-t border-white/10 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setEditingSub(null)}
                    className="px-4 py-2 text-xs font-bold text-white/60 hover:text-white hover:bg-white/5 rounded-xl transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingEdit}
                    className="bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-black font-bold text-xs px-5 py-2.5 rounded-xl transition-all cursor-pointer shadow-lg shadow-sky-500/20 flex items-center gap-1.5"
                  >
                    {isSavingEdit ? (
                      <>
                        <RefreshCw size={13} className="animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <>
                        <Check size={14} className="stroke-[2.5]" />
                        <span>Save Changes</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ADMIN BULK EDIT MODAL */}
      <AnimatePresence>
        {bulkEditModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-white/10 rounded-3xl p-6 max-w-xl w-full space-y-5 shadow-2xl my-8 max-h-[90vh] overflow-y-auto"
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between pb-3 border-b border-white/10">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-sky-500/20 text-sky-400 rounded-xl">
                    <Edit3 size={18} />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      Bulk Edit Screenshots
                      <span className="bg-sky-500/20 text-sky-300 border border-sky-500/30 text-[10px] font-black px-2 py-0.5 rounded-full">
                        {selectedSubIds.length} Selected
                      </span>
                    </h3>
                    <p className="text-[11px] text-white/50">Changes apply to all selected submissions simultaneously</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBulkEditModalOpen(false)}
                  className="p-1.5 text-white/50 hover:text-white rounded-lg hover:bg-white/10 transition-colors"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Selected Screenshots Thumbnail Carousel */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-white/70">Selected Screenshots ({selectedSubIds.length})</label>
                <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-thin">
                  {submissions
                    .filter(s => selectedSubIds.includes(s.id))
                    .map(sub => (
                      <div
                        key={sub.id}
                        className="relative w-24 h-16 shrink-0 rounded-xl overflow-hidden border border-white/10 bg-black/60 group"
                        title={`${sub.game_name} by ${sub.user_name || 'User'}`}
                      >
                        <img src={sub.image_url} alt={sub.game_name} className="w-full h-full object-cover" />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent flex flex-col justify-end p-1 pointer-events-none">
                          <span className="text-[9px] font-bold text-white truncate">{sub.game_name}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleSelectSub(sub.id)}
                          className="absolute top-1 right-1 p-0.5 bg-black/70 hover:bg-red-600 text-white rounded opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Remove from selection"
                        >
                          <X size={10} />
                        </button>
                      </div>
                    ))}
                </div>
              </div>

              {/* Bulk Form */}
              <form onSubmit={handleSaveBulkEdit} className="space-y-4">
                {/* 1. Status */}
                <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-3.5 space-y-2">
                  <label className="block text-[11px] font-bold text-white/80">Approval Status</label>
                  <select
                    value={bulkEditStatus}
                    onChange={(e) => setBulkEditStatus(e.target.value as any)}
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-400"
                  >
                    <option value="keep">Keep Current Statuses (No Change)</option>
                    <option value="approved">Mark All as Approved</option>
                    <option value="pending">Mark All as Pending Review</option>
                    <option value="rejected">Mark All as Rejected</option>
                  </select>
                </div>

                {/* 2. Game Title */}
                <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-3.5 space-y-2">
                  <label className="block text-[11px] font-bold text-white/80">Game Title</label>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setBulkEditGameNameMode('keep')}
                      className={cn(
                        "p-2 rounded-xl border text-center font-bold transition-all cursor-pointer",
                        bulkEditGameNameMode === 'keep'
                          ? "bg-sky-500/20 text-sky-300 border-sky-500/40"
                          : "bg-black/30 text-white/60 border-white/5 hover:border-white/20"
                      )}
                    >
                      Keep Current Titles
                    </button>
                    <button
                      type="button"
                      onClick={() => setBulkEditGameNameMode('set')}
                      className={cn(
                        "p-2 rounded-xl border text-center font-bold transition-all cursor-pointer",
                        bulkEditGameNameMode === 'set'
                          ? "bg-sky-500/20 text-sky-300 border-sky-500/40"
                          : "bg-black/30 text-white/60 border-white/5 hover:border-white/20"
                      )}
                    >
                      Change All Game Titles
                    </button>
                  </div>
                  {bulkEditGameNameMode === 'set' && (
                    <input
                      type="text"
                      placeholder="Enter new game title for all selected..."
                      value={bulkEditGameName}
                      onChange={(e) => setBulkEditGameName(e.target.value)}
                      className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-sky-400 mt-2"
                      required
                    />
                  )}
                </div>

                {/* 3. Spoiler Blur */}
                <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-3.5 space-y-2">
                  <label className="block text-[11px] font-bold text-white/80">Spoiler Tag</label>
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setBulkEditSpoilerMode('keep')}
                      className={cn(
                        "p-2 rounded-xl border text-center font-bold transition-all cursor-pointer",
                        bulkEditSpoilerMode === 'keep'
                          ? "bg-sky-500/20 text-sky-300 border-sky-500/40"
                          : "bg-black/30 text-white/60 border-white/5 hover:border-white/20"
                      )}
                    >
                      Keep Current
                    </button>
                    <button
                      type="button"
                      onClick={() => setBulkEditSpoilerMode('mark')}
                      className={cn(
                        "p-2 rounded-xl border text-center font-bold transition-all cursor-pointer",
                        bulkEditSpoilerMode === 'mark'
                          ? "bg-red-500/20 text-red-300 border-red-500/40"
                          : "bg-black/30 text-white/60 border-white/5 hover:border-white/20"
                      )}
                    >
                      Blur (Spoiler)
                    </button>
                    <button
                      type="button"
                      onClick={() => setBulkEditSpoilerMode('unmark')}
                      className={cn(
                        "p-2 rounded-xl border text-center font-bold transition-all cursor-pointer",
                        bulkEditSpoilerMode === 'unmark'
                          ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                          : "bg-black/30 text-white/60 border-white/5 hover:border-white/20"
                      )}
                    >
                      Remove Blur
                    </button>
                  </div>
                </div>

                {/* 4. Caption / Notes */}
                <div className="bg-white/[0.03] border border-white/5 rounded-2xl p-3.5 space-y-2">
                  <label className="block text-[11px] font-bold text-white/80">Caption / Admin Notes</label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px]">
                    {[
                      { id: 'keep', label: 'Keep Current' },
                      { id: 'replace', label: 'Replace All' },
                      { id: 'append', label: 'Append Text' },
                      { id: 'prepend', label: 'Prepend Text' }
                    ].map(mode => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setBulkEditCaptionMode(mode.id as any)}
                        className={cn(
                          "p-2 rounded-xl border text-center font-bold transition-all cursor-pointer",
                          bulkEditCaptionMode === mode.id
                            ? "bg-sky-500/20 text-sky-300 border-sky-500/40"
                            : "bg-black/30 text-white/60 border-white/5 hover:border-white/20"
                        )}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                  {bulkEditCaptionMode !== 'keep' && (
                    <textarea
                      rows={2}
                      placeholder={
                        bulkEditCaptionMode === 'replace'
                          ? "New caption text to replace all selected..."
                          : bulkEditCaptionMode === 'append'
                          ? "Note to append to existing captions..."
                          : "Note to prepend before existing captions..."
                      }
                      value={bulkEditCaptionText}
                      onChange={(e) => setBulkEditCaptionText(e.target.value)}
                      className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-sky-400 mt-2"
                    />
                  )}
                </div>

                {/* Action Buttons */}
                <div className="pt-2 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setBulkEditModalOpen(false)}
                    className="px-4 py-2 text-xs text-white/60 hover:text-white font-bold transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={bulkProcessing}
                    className="bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-black font-black text-xs px-5 py-2.5 rounded-xl transition-all cursor-pointer shadow-lg shadow-sky-500/25 flex items-center gap-1.5"
                  >
                    {bulkProcessing ? (
                      <>
                        <RefreshCw size={14} className="animate-spin" />
                        <span>Updating...</span>
                      </>
                    ) : (
                      <>
                        <Check size={14} className="stroke-[3]" />
                        <span>Apply Changes to {selectedSubIds.length} Screenshots</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* FLOATING BULK ACTIONS BAR (FOR ADMINS) */}
      <AnimatePresence>
        {user?.isAdmin && selectedSubIds.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 60, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 60, scale: 0.95 }}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 w-[95%] max-w-2xl bg-slate-950/95 dark:bg-[#0c0d12]/95 backdrop-blur-xl border border-sky-500/40 rounded-2xl p-3 sm:p-3.5 shadow-2xl shadow-black/90 flex flex-wrap items-center justify-between gap-3 text-white ring-1 ring-white/10"
          >
            {/* Left Status and Selection info */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (selectedSubIds.length === filteredSubmissions.length) {
                    handleClearSelection();
                  } else {
                    handleSelectAllVisible();
                  }
                }}
                className="p-1 rounded-lg bg-sky-500 text-black hover:bg-sky-400 transition-colors cursor-pointer"
                title={selectedSubIds.length === filteredSubmissions.length ? "Deselect All" : "Select All Visible"}
              >
                <CheckSquare size={16} className="stroke-[2.5]" />
              </button>
              <div>
                <span className="text-xs font-black text-white block">
                  {selectedSubIds.length} of {filteredSubmissions.length} Selected
                </span>
                <div className="flex items-center gap-2 text-[10px]">
                  {selectedSubIds.length < filteredSubmissions.length ? (
                    <button
                      type="button"
                      onClick={handleSelectAllVisible}
                      className="text-sky-400 hover:text-sky-300 font-bold hover:underline cursor-pointer"
                    >
                      Select all {filteredSubmissions.length}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleClearSelection}
                      className="text-slate-400 hover:text-white hover:underline cursor-pointer"
                    >
                      Deselect all
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Right Action Buttons */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={bulkProcessing}
                onClick={handleBulkApprove}
                className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs px-3 sm:px-3.5 py-2 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 shadow-md shadow-emerald-600/25"
                title="Bulk Approve Selected Screenshots"
              >
                <Check size={14} className="stroke-[3]" />
                <span>Approve</span>
              </button>

              <button
                type="button"
                disabled={bulkProcessing}
                onClick={handleBulkReject}
                className="bg-rose-600/90 hover:bg-rose-600 disabled:opacity-50 text-white font-bold text-xs px-3 sm:px-3.5 py-2 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 shadow-md shadow-rose-600/25"
                title="Bulk Reject Selected Screenshots"
              >
                <XCircle size={14} />
                <span>Reject</span>
              </button>

              <button
                type="button"
                disabled={bulkProcessing}
                onClick={handleOpenBulkEdit}
                className="bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-bold text-xs px-3 sm:px-3.5 py-2 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 shadow-md shadow-sky-600/25"
                title="Bulk Edit Selected Screenshots"
              >
                <Edit3 size={14} />
                <span>Edit</span>
              </button>

              <button
                type="button"
                onClick={handleClearSelection}
                className="p-2 text-white/50 hover:text-white rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
                title="Clear Selection"
              >
                <X size={15} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* BULK FEEDBACK TOAST */}
      <AnimatePresence>
        {bulkFeedbackToast && (
          <motion.div
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            className={cn(
              "fixed top-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2 text-xs font-bold backdrop-blur-md border",
              bulkFeedbackToast.type === 'success'
                ? "bg-emerald-950/90 text-emerald-200 border-emerald-500/50 shadow-emerald-900/30"
                : "bg-rose-950/90 text-rose-200 border-rose-500/50 shadow-rose-900/30"
            )}
          >
            {bulkFeedbackToast.type === 'success' ? (
              <CheckCircle size={15} className="text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle size={15} className="text-rose-400 shrink-0" />
            )}
            <span>{bulkFeedbackToast.message}</span>
            <button
              onClick={() => setBulkFeedbackToast(null)}
              className="ml-2 text-white/50 hover:text-white"
            >
              <X size={12} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ADMIN TALLY RESULTS BREAKDOWN MODAL */}
      <AnimatePresence>
        {tallyResults && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-emerald-500/30 rounded-3xl p-6 max-w-lg w-full space-y-4 shadow-2xl"
            >
              <div className="flex items-center gap-3">
                <div className="p-3 bg-emerald-500/20 text-emerald-400 rounded-2xl">
                  <Trophy size={24} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Winner Points Awarded!</h3>
                  <p className="text-xs text-white/50">Top voted screenshot submissions and awarded bonus team points</p>
                </div>
              </div>

              <div className="space-y-2 max-h-60 overflow-y-auto">
                {tallyResults.map((res, idx) => (
                  <div key={idx} className="p-3 bg-white/5 rounded-2xl border border-white/5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-black text-emerald-400 uppercase tracking-widest block">{res.rank} ({res.votes} votes)</span>
                      <span className="text-white font-bold">{res.user}</span>
                      <span className="text-white/40 text-[10px] ml-2">Team {res.team}</span>
                    </div>
                    <span className="font-black text-amber-400 text-sm">+{res.points} PTS</span>
                  </div>
                ))}
              </div>

              <button
                onClick={() => setTallyResults(null)}
                className="w-full bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs py-2.5 rounded-xl cursor-pointer"
              >
                Close and Done
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* FULL-SCREEN LIGHTBOX MODAL */}
      <AnimatePresence>
        {lightboxSubId && (() => {
          const cleanLightboxId = String(lightboxSubId).replace(/^approved_sub_/, '').replace(/^sub_/, '');
          let currentSub = submissions.find(s => 
            String(s.id) === String(lightboxSubId) || 
            String(s.id) === cleanLightboxId ||
            (s.image_url && targetSubmission?.metadata?.image_url && s.image_url === targetSubmission.metadata.image_url)
          );
          if (!currentSub && targetSubmission && targetSubmission.metadata) {
            const meta = targetSubmission.metadata;
            const img = meta.image_url || meta.imageUrl || meta.game_image || '';
            currentSub = {
              id: targetSubmission.id,
              event_id: meta.event_id || event?.id || 'evt_screenshot_01',
              user_id: meta.user_id || currentUserId,
              user_name: meta.actor_name || meta.user_name || meta.userName || user?.steamName || 'Member',
              user_avatar: meta.actor_avatar || meta.user_avatar || meta.userAvatar || user?.steamAvatar || '',
              user_team: meta.user_team || userTeam,
              game_name: meta.game_name || meta.gameName || 'Screenshot',
              image_url: img,
              caption: meta.content || meta.message || '',
              is_spoiler: Boolean(meta.is_spoiler),
              is_selected: Boolean(meta.is_selected),
              status: 'approved',
              created_at: meta.created_at || new Date().toISOString()
            };
          }
          if (!currentSub) return null;

          const isSpoilerHidden = currentSub.is_spoiler && !revealedSpoilers[currentSub.id];
          const voteCount = voteCounts[currentSub.id] || 0;
          const hasVoted = myVotedSubIds.has(currentSub.id);
          const isMine = currentSub.user_id === currentUserId;
          const subComments = comments.filter(c => c.submission_id === currentSub.id);
          const currentIndex = filteredSubmissions.findIndex(s => String(s.id) === String(lightboxSubId));
          const totalCount = filteredSubmissions.length;

          return (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[200] bg-black/95 backdrop-blur-2xl flex flex-col select-none overflow-hidden cursor-pointer"
              onClick={(e) => {
                if (e.target === e.currentTarget) setLightboxSubId(null);
              }}
            >
              {/* Lightbox Top Header */}
              <div 
                className="flex items-center justify-between p-3 sm:p-4 px-4 sm:px-6 border-b border-white/10 bg-black/80 backdrop-blur-md z-20 shrink-0 cursor-default"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                  <span className={cn("text-[10px] sm:text-xs font-black uppercase tracking-wider px-2.5 sm:px-3 py-1 rounded-full flex items-center gap-1.5 shrink-0", teamActiveTab)}>
                    <Camera size={13} /> <span className="truncate max-w-[120px] sm:max-w-none">{currentSub.game_name}</span>
                  </span>
                  {totalCount > 1 && (
                    <span className="text-[11px] sm:text-xs font-bold text-white/50 shrink-0">
                      {currentIndex >= 0 ? currentIndex + 1 : 1} / {totalCount}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                  {/* Mobile toggle between split view and pure full-screen image view */}
                  <button
                    onClick={() => setLightboxMobileView(prev => prev === 'split' ? 'image-only' : 'split')}
                    className="md:hidden landscape:hidden p-1.5 px-2.5 bg-white/10 hover:bg-white/20 text-white rounded-full transition-colors cursor-pointer flex items-center gap-1 text-[11px] font-bold"
                    title={lightboxMobileView === 'split' ? "Expand image full-screen" : "Show comments and details"}
                  >
                    {lightboxMobileView === 'split' ? (
                      <>
                        <Maximize2 size={14} />
                        <span className="text-[10px] font-bold">Full Image</span>
                      </>
                    ) : (
                      <>
                        <Minimize2 size={14} />
                        <span className="text-[10px] font-bold">Details</span>
                      </>
                    )}
                  </button>

                  {/* Edit button in Lightbox top bar for owners and admins */}
                  {(user?.isAdmin || isUserSubmission(currentSub.user_id)) && (
                    <button
                      onClick={() => openEditSubmissionModal(currentSub)}
                      className="px-2.5 sm:px-3 py-1 sm:py-1.5 bg-white/10 hover:bg-sky-500/20 text-slate-200 hover:text-sky-300 border border-white/20 hover:border-sky-500/40 rounded-full transition-all flex items-center gap-1.5 text-xs font-bold shrink-0 cursor-pointer"
                      title="Edit Submission Link & Details"
                    >
                      <Edit3 size={13} />
                      <span className="hidden sm:inline">Edit</span>
                    </button>
                  )}

                  {(user?.isAdmin || isUserSubmission(currentSub.user_id)) && (
                    <button
                      onClick={() => setMobileAdminMenuSubId(currentSub.id)}
                      className="p-1.5 sm:p-2 bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-black rounded-full border border-amber-500/40 transition-colors cursor-pointer flex items-center gap-1"
                      title={user?.isAdmin ? "Admin Tools" : "Submission Options"}
                      aria-label={user?.isAdmin ? "Admin Tools" : "Submission Options"}
                    >
                      <Settings size={15} />
                    </button>
                  )}

                  {isExternalLinkImage(currentSub.image_url) && (
                    <a
                      href={currentSub.image_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="px-2.5 sm:px-3 py-1 sm:py-1.5 bg-sky-500/20 hover:bg-sky-500 text-sky-300 hover:text-black border border-sky-500/40 rounded-full transition-all flex items-center gap-1.5 text-xs font-bold shrink-0 cursor-pointer shadow-sm hover:scale-[1.02]"
                      title="External image link (opens in another tab)"
                    >
                      <ExternalLink size={13} />
                      <span className="hidden sm:inline">Open in Another Tab</span>
                    </a>
                  )}

                  <span className="hidden md:inline-block text-[11px] text-white/40 font-mono">
                    Use ← → to navigate, Esc to close
                  </span>
                  <button
                    onClick={() => setLightboxSubId(null)}
                    className="p-1.5 sm:p-2 bg-white/10 hover:bg-white/20 text-white rounded-full transition-colors cursor-pointer"
                    title="Close (Esc)"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* Lightbox Main Container: split on desktop and landscape, responsive protagonist stack on mobile portrait */}
              <div className="flex-1 relative flex flex-col md:flex-row landscape:flex-row min-h-0 overflow-hidden">
                {/* Main Image View Container - Always Hero Protagonist */}
                <div 
                  className={cn(
                    "relative bg-black flex items-center justify-center p-2 sm:p-4 md:p-8 select-none group cursor-pointer transition-all duration-200 min-w-0",
                    lightboxMobileView === 'image-only'
                      ? "w-full h-full flex-1 overflow-hidden"
                      : "w-full h-[44vh] min-h-[200px] max-h-[48vh] shrink-0 md:shrink landscape:shrink md:w-auto landscape:w-auto md:h-full landscape:h-full md:flex-1 landscape:flex-1 md:max-h-none landscape:max-h-none overflow-hidden"
                  )}
                  onClick={(e) => {
                    // On mobile portrait, tapping the backdrop/image toggles full-screen protagonist mode
                    if (window.innerWidth < 768 && window.innerHeight > window.innerWidth) {
                      setLightboxMobileView(prev => prev === 'split' ? 'image-only' : 'split');
                    } else if (e.target === e.currentTarget) {
                      setLightboxSubId(null);
                    }
                  }}
                >
                  {/* Prev / Next Controls */}
                  {totalCount > 1 && (
                    <>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePrevLightbox();
                        }}
                        className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 p-2 sm:p-3.5 bg-black/60 hover:bg-black/90 text-white/80 hover:text-white rounded-full border border-white/10 backdrop-blur-md transition-all z-30 cursor-pointer hover:scale-110 active:scale-95 shadow-xl"
                        title="Previous Screenshot (←)"
                      >
                        <ChevronLeft size={20} className="sm:w-6 sm:h-6" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleNextLightbox();
                        }}
                        className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 p-2 sm:p-3.5 bg-black/60 hover:bg-black/90 text-white/80 hover:text-white rounded-full border border-white/10 backdrop-blur-md transition-all z-30 cursor-pointer hover:scale-110 active:scale-95 shadow-xl"
                        title="Next Screenshot (→)"
                      >
                        <ChevronRight size={20} className="sm:w-6 sm:h-6" />
                      </button>
                    </>
                  )}

                  {/* Floating external link button over image */}
                  {isExternalLinkImage(currentSub.image_url) && (
                    <div className="absolute top-3 right-3 sm:top-4 sm:right-4 z-30 pointer-events-auto">
                      <a
                        href={currentSub.image_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="px-3 py-1.5 rounded-full bg-black/75 hover:bg-black/95 text-sky-300 hover:text-white border border-sky-500/40 backdrop-blur-md text-[11px] sm:text-xs font-bold transition-all flex items-center gap-1.5 shadow-xl hover:scale-105 cursor-pointer"
                        title="External image link (opens in another tab)"
                      >
                        <ExternalLink size={12} />
                        <span>Open in Another Tab</span>
                      </a>
                    </div>
                  )}

                  {/* Full Image */}
                  <div className="relative w-full h-full flex items-center justify-center pointer-events-none">
                    {brokenImages[currentSub.id] ? (
                      <div className="flex flex-col items-center justify-center p-8 bg-slate-900/90 border border-white/10 rounded-2xl max-w-md text-center gap-3 pointer-events-auto shadow-2xl">
                        <div className="w-12 h-12 rounded-2xl bg-sky-500/15 text-sky-400 flex items-center justify-center border border-sky-500/30">
                          <ExternalLink size={24} />
                        </div>
                        <h4 className="text-sm font-bold text-white">External Screenshot Link</h4>
                        <p className="text-xs text-white/60">
                          This screenshot is hosted on an external service. You can open and view the original image in another tab.
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                          <a
                            href={currentSub.image_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-4 py-2 bg-sky-500 hover:bg-sky-400 text-black font-bold text-xs rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer shadow-lg"
                          >
                            <ExternalLink size={14} />
                            <span>Open in Another Tab</span>
                          </a>
                          {(user?.isAdmin || isUserSubmission(currentSub.user_id)) && (
                            <button
                              type="button"
                              onClick={() => {
                                setLightboxSubId(null);
                                openEditSubmissionModal(currentSub);
                              }}
                              className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer border border-white/20"
                            >
                              <Edit3 size={14} />
                              <span>Edit / Fix Link</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <img
                        src={normalizeEmbedImageUrl(currentSub.image_url)}
                        alt={currentSub.caption || currentSub.game_name}
                        onError={() => handleImageError(currentSub.id)}
                        className={cn(
                          "max-w-full max-h-full object-contain rounded-lg sm:rounded-xl shadow-2xl transition-all duration-300 pointer-events-auto",
                          isSpoilerHidden && "blur-2xl scale-105 pointer-events-none select-none opacity-30"
                        )}
                      />
                    )}

                    {/* Spoiler Blur Overlay inside Lightbox */}
                    {isSpoilerHidden && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center p-6 bg-black/70 backdrop-blur-lg rounded-xl text-center gap-3 pointer-events-auto">
                        <div className="p-3 bg-red-500/20 text-red-400 rounded-full">
                          <EyeOff size={24} />
                        </div>
                        <h3 className="text-xs sm:text-sm font-black uppercase tracking-widest text-white">Contains Spoiler</h3>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setRevealedSpoilers(prev => ({ ...prev, [currentSub.id]: true }));
                          }}
                          className="bg-white/20 hover:bg-white/30 text-white font-bold text-xs px-4 py-2 rounded-xl backdrop-blur-md transition-colors cursor-pointer flex items-center gap-2"
                        >
                          <Eye size={14} /> Click to Reveal Image
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Mobile floating pill when in image-only mode to bring back comments */}
                  {lightboxMobileView === 'image-only' && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setLightboxMobileView('split');
                      }}
                      className="md:hidden absolute bottom-4 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-full bg-slate-900/90 hover:bg-slate-900 text-white text-xs font-bold border border-white/20 backdrop-blur-md flex items-center gap-2 shadow-2xl active:scale-95 cursor-pointer animate-in fade-in slide-in-from-bottom-2"
                    >
                      <MessageSquare size={14} className="text-sky-400" />
                      <span>Show Details and Comments ({subComments.length})</span>
                    </button>
                  )}
                </div>

                {/* Details and Comments Section - Scrollable and constrained so it NEVER covers the image */}
                <div 
                  className={cn(
                    "bg-[#121215] border-t md:border-t-0 landscape:border-t-0 md:border-l landscape:border-l border-white/10 flex flex-col justify-between overflow-hidden cursor-default transition-all duration-200",
                    lightboxMobileView === 'image-only'
                      ? "hidden md:flex landscape:flex md:flex-none landscape:flex-none md:w-[28%] landscape:w-[28%] min-[1200px]:w-[450px] md:h-full landscape:h-full md:shrink-0 landscape:shrink-0"
                      : "w-full flex-1 min-h-0 md:flex-none landscape:flex-none md:w-[28%] landscape:w-[28%] min-[1200px]:w-[450px] md:h-full landscape:h-full md:shrink-0 landscape:shrink-0"
                  )}
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* Mobile drag handle bar to toggle full image */}
                  <div 
                    onClick={() => setLightboxMobileView('image-only')}
                    className="md:hidden landscape:hidden pt-2.5 pb-1 flex flex-col items-center justify-center cursor-pointer hover:bg-white/5 transition-colors shrink-0"
                    title="Tap to view photo in full screen"
                  >
                    <div className="w-10 h-1 rounded-full bg-white/25 hover:bg-white/40 transition-colors" />
                    <span className="text-[9px] uppercase tracking-wider text-white/35 font-bold mt-1 flex items-center gap-1">
                      <Maximize2 size={10} /> Tap handle to view photo full screen
                    </span>
                  </div>

                  {/* Inner Scroll Area for Details and Comments */}
                  <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3.5 sm:p-4 min-[1200px]:p-6 space-y-3.5 sm:space-y-4 min-[1200px]:space-y-5">
                    {/* Contributor Profile */}
                    <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/10">
                      <div 
                        onClick={() => {
                          if (currentSub.user_id) {
                            handleFilterByUser(currentSub.user_id);
                          }
                        }}
                        className="flex items-center gap-2.5 sm:gap-3 truncate cursor-pointer group/author hover:opacity-80 transition-opacity"
                        title={`View all screenshots by ${currentSub.user_name}`}
                      >
                        {currentSub.user_avatar ? (
                          <img src={currentSub.user_avatar} alt="" className="w-9 h-9 sm:w-10 sm:h-10 rounded-full border border-white/20 group-hover/author:border-white/50 transition-colors object-cover" />
                        ) : (
                          <div className={cn("w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center font-bold text-xs sm:text-sm", teamActiveTab)}>
                            {currentSub.user_name?.[0]?.toUpperCase() || 'U'}
                          </div>
                        )}
                        <div className="truncate">
                          <h4 className="text-xs sm:text-sm font-bold text-white truncate group-hover/author:underline">{currentSub.user_name}</h4>
                          <span className="text-[10px] sm:text-[11px] text-white/40">
                            {new Date(currentSub.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                      </div>

                      {/* Team and Voting Entry Badges */}
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {currentSub.user_team && currentSub.user_team !== 'none' && (
                          <span className={cn(
                            "text-[9px] sm:text-[10px] font-black uppercase tracking-wider px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md border shrink-0",
                            TEAM_COLORS[currentSub.user_team as Team]?.secondary,
                            TEAM_COLORS[currentSub.user_team as Team]?.primary,
                            TEAM_COLORS[currentSub.user_team as Team]?.border
                          )}>
                            Team {currentSub.user_team}
                          </span>
                        )}
                        {currentSub.is_selected && (
                          <span className="bg-amber-500 text-black font-black text-[9px] sm:text-[10px] uppercase tracking-wider px-2 py-0.5 sm:px-2.5 sm:py-0.5 rounded-full flex items-center gap-1 shrink-0 shadow-sm">
                            <Star size={10} className="fill-black" /> Entry
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Admin User Submission Stats Pill */}
                    {user?.isAdmin && (
                      <div className="p-2 sm:p-2.5 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-between text-[11px] sm:text-xs text-slate-300">
                        <div className="flex items-center gap-1.5 truncate">
                          <Camera size={13} className="text-slate-400 shrink-0" />
                          <span className="truncate">
                            Admin: <strong>{userSubmissionCounts[currentSub.user_id]?.count || 1}/10</strong> uploaded
                          </span>
                        </div>
                        <button
                          onClick={() => {
                            setAdminFilterUserId(currentSub.user_id);
                            setLightboxSubId(null);
                          }}
                          className="text-[10px] font-bold bg-slate-700 hover:bg-slate-600 px-2 py-0.5 rounded text-slate-200 border border-slate-600 transition-colors cursor-pointer shrink-0 ml-2"
                        >
                          Filter user
                        </button>
                      </div>
                    )}

                    {/* Status Badge in Lightbox if Rejected */}
                    {currentSub.status === 'rejected' && (
                      <div className="p-2 sm:p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between text-xs text-rose-300">
                        <span className="flex items-center gap-1 font-bold">
                          <XCircle size={14} className="text-rose-400" />
                          Rejected Submission
                        </span>
                        {user?.isAdmin && (
                          <button
                            onClick={() => handleAdminSetStatus(currentSub.id, 'approved')}
                            className="text-[10px] font-bold bg-emerald-500 hover:bg-emerald-400 text-black px-2 py-0.5 rounded transition-colors cursor-pointer flex items-center gap-1"
                          >
                            <Check size={11} /> Approve (Un-reject)
                          </button>
                        )}
                      </div>
                    )}

                    {/* Game Title and Caption Box */}
                    <div className="space-y-1.5 sm:space-y-2">
                      <span className={cn("text-[9px] sm:text-[10px] font-black uppercase tracking-widest", teamTextAccent)}>Game Title</span>
                      <h3 className="text-sm sm:text-base font-extrabold text-white">{currentSub.game_name}</h3>

                      {currentSub.caption ? (
                        <div className="mt-2 p-2.5 sm:p-3 rounded-xl bg-white/5 border border-white/10">
                          <p className="text-xs text-white/90 leading-relaxed italic">
                            "{currentSub.caption}"
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs italic text-white/30">No caption provided</p>
                      )}

                      {/* External Image Link Notice and Button */}
                      {isExternalLinkImage(currentSub.image_url) && (
                        <div className="mt-3 p-3 rounded-xl bg-sky-500/[0.08] border border-sky-500/25 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] uppercase font-black tracking-wider text-sky-400 flex items-center gap-1.5">
                              <ExternalLink size={12} /> External Image Link
                            </span>
                            <span className="text-[10px] text-white/50 truncate max-w-[160px] font-mono">
                              {(() => {
                                try {
                                  return new URL(currentSub.image_url).hostname;
                                } catch {
                                  return 'External link';
                                }
                              })()}
                            </span>
                          </div>
                          <p className="text-[11px] text-white/60 leading-relaxed">
                            This screenshot was uploaded via an external link and not uploaded to the girlswhogame app.
                          </p>
                          <div className="flex flex-col gap-1.5">
                            <a
                              href={currentSub.image_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full py-2 px-3 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 hover:text-white text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm group"
                              title="External image link (opens in another tab)"
                            >
                              <ExternalLink size={13} className="group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                              <span>Open in Another Tab</span>
                            </a>
                            {(user?.isAdmin || isUserSubmission(currentSub.user_id)) && (
                              <button
                                type="button"
                                onClick={() => {
                                  openEditSubmissionModal(currentSub);
                                }}
                                className="w-full py-1.5 px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 hover:text-white text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Edit3 size={12} className="text-sky-400" />
                                <span>Edit Link to Fix Mistakes</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Lightbox Voting and Voting Entry Controls */}
                    <div className="space-y-2 pt-1">
                      {currentSub.is_selected && (
                        <button
                          onClick={() => handleVote(currentSub)}
                          title={
                            !isVotingActive
                              ? "Voting is closed right now"
                              : isMine
                              ? "You can't vote for yourself, silly!"
                              : hasVoted
                              ? "Remove vote"
                              : "Vote for this entry"
                          }
                          className={cn(
                            "w-full py-2 sm:py-2.5 px-4 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-2 shadow-md cursor-pointer active:scale-95",
                            !isVotingActive
                              ? "opacity-50 grayscale bg-white/5 text-white/40 border border-white/10 hover:opacity-75"
                              : hasVoted
                              ? "bg-rose-500 text-white shadow-rose-500/30"
                              : "bg-white/10 hover:bg-rose-500/20 text-white hover:text-rose-400 border border-white/10"
                          )}
                        >
                          <Heart size={15} className={cn(hasVoted && isVotingActive && "fill-white")} />
                          <span>
                            {!isVotingActive
                              ? `Voting is Closed (${voteCount})`
                              : hasVoted
                              ? 'You Voted for this Screenshot!'
                              : `Vote for Screenshot (${voteCount})`}
                          </span>
                        </button>
                      )}

                      {isMine && (
                        <button
                          onClick={() => handleSetForVoting(currentSub.id)}
                          className={cn(
                            "w-full py-2 px-3 rounded-xl font-bold text-xs border transition-all flex items-center justify-center gap-1.5 cursor-pointer",
                            currentSub.is_selected
                              ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                              : "bg-white/5 text-white/70 border-white/10 hover:border-amber-500/40"
                          )}
                        >
                          <Star size={13} className={currentSub.is_selected ? "fill-amber-400 text-amber-400" : ""} />
                          {currentSub.is_selected ? "Voting Entry" : "Set as Voting Entry"}
                        </button>
                      )}
                    </div>

                    {/* Lightbox Comments Section */}
                    <div className="space-y-3 pt-3 border-t border-white/10">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                          <MessageSquare size={13} className={teamTextAccent} />
                          Comments ({subComments.length})
                        </h4>
                      </div>

                      <div className="space-y-2 pr-1">
                        {subComments.length === 0 ? (
                          <p className="text-xs italic text-white/40 text-center py-3">No comments yet. Be the first!</p>
                        ) : (
                          subComments.map(c => (
                            <div key={c.id} className="p-2 sm:p-2.5 rounded-xl bg-white/5 border border-white/5 space-y-1 group">
                              <div className="flex items-center justify-between text-[11px]">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {c.user_avatar ? (
                                    <img src={c.user_avatar} alt="" className="w-4 h-4 rounded-full object-cover shrink-0" />
                                  ) : null}
                                  <span className="font-bold text-white/90 truncate">{c.user_name}</span>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="text-[9px] text-white/30">{new Date(c.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                  {canModifyComment(c.user_id) && editingCommentId !== c.id && (
                                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                      <button
                                        type="button"
                                        onClick={() => handleStartEditComment(c)}
                                        title="Edit comment"
                                        className="p-1 rounded text-white/40 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                                      >
                                        <Edit2 size={11} />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteComment(c.id)}
                                        title="Delete comment"
                                        className="p-1 rounded text-rose-400/60 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                                      >
                                        <Trash2 size={11} />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>

                              {editingCommentId === c.id ? (
                                <div className="space-y-1.5 pt-1">
                                  <input
                                    type="text"
                                    value={editingCommentText}
                                    onChange={(e) => setEditingCommentText(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') handleSaveEditComment(c.id);
                                      if (e.key === 'Escape') handleCancelEditComment();
                                    }}
                                    autoFocus
                                    className={cn("w-full bg-black/50 border border-white/20 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none", teamFocusBorder)}
                                  />
                                  <div className="flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={handleCancelEditComment}
                                      className="px-2 py-1 rounded text-[10px] font-bold text-white/60 hover:text-white bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isSavingComment || !editingCommentText.trim()}
                                      onClick={() => handleSaveEditComment(c.id)}
                                      className={cn("px-2.5 py-1 rounded text-[10px] font-bold text-white transition-all flex items-center gap-1 cursor-pointer disabled:opacity-40", teamSolidBtn)}
                                    >
                                      <Check size={11} /> Save
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <p className="text-xs text-white/80 leading-normal break-words">{c.content}</p>
                                  {c.is_edited && (
                                    <span className="text-[10px] text-white/40 italic block mt-0.5">
                                      (edited)
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Pinned Bottom Container: Input and Admin actions */}
                  <div className="p-3 sm:p-4 bg-black/60 backdrop-blur-md border-t border-white/10 shrink-0 space-y-2">
                    {/* Comment Input */}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Write a comment..."
                        value={activeCommentSubId === currentSub.id ? commentText : ''}
                        onFocus={() => setActiveCommentSubId(currentSub.id)}
                        onChange={(e) => {
                          setActiveCommentSubId(currentSub.id);
                          setCommentText(e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleAddComment(currentSub.id);
                        }}
                        className={cn("flex-1 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder-white/30 focus:outline-none", teamFocusBorder)}
                      />
                      <button
                        onClick={() => handleAddComment(currentSub.id)}
                        disabled={commenting || !commentText.trim()}
                        className={cn("p-2 disabled:opacity-40 text-white rounded-xl transition-colors cursor-pointer shrink-0", teamSolidBtn)}
                      >
                        <Send size={14} />
                      </button>
                    </div>

                    {/* Delete Action inside Lightbox */}
                    {(user?.isAdmin || isUserSubmission(currentSub.user_id)) && (
                      <div className="pt-2 border-t border-white/5 flex items-center justify-between">
                        <span className="text-[10px] text-slate-400 font-mono">
                          {user?.isAdmin ? "Admin Action" : "Your Submission"}
                        </span>
                        <button
                          onClick={() => {
                            handleDeleteSubmission(currentSub.id);
                            setLightboxSubId(null);
                          }}
                          className="text-[11px] font-bold text-red-400 hover:text-red-300 flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 size={12} /> Delete Submission
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          );
        })()}
      </AnimatePresence>
      {/* ADMIN USER SUBMISSIONS BREAKDOWN MODAL */}
      <AnimatePresence>
        {adminUserModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-slate-700 rounded-3xl p-6 md:p-8 max-w-2xl w-full space-y-6 shadow-2xl overflow-y-auto max-h-[85vh]"
            >
              {/* Header */}
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-slate-800 text-slate-300 border border-slate-700 rounded-2xl">
                    <Users size={24} />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      User Screenshot Submissions
                      <span className="bg-slate-800 text-slate-300 text-[10px] font-extrabold px-2 py-0.5 rounded-full border border-slate-700">
                        Admin Overview
                      </span>
                    </h3>
                    <p className="text-xs text-white/50">
                      View how many screenshots each member has uploaded (Max 10 / user)
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setAdminUserModalOpen(false)}
                  className="p-2 text-white/40 hover:text-white transition-colors cursor-pointer rounded-lg hover:bg-white/5"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Quick Stats Grid */}
              <div className="grid grid-cols-3 gap-3">
                <div className="bg-white/5 rounded-2xl p-3 border border-white/5 text-center">
                  <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">Total Submissions</span>
                  <span className="text-lg font-black text-white">{submissions.length}</span>
                </div>
                <div className="bg-white/5 rounded-2xl p-3 border border-white/5 text-center">
                  <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">Active Users</span>
                  <span className="text-lg font-black text-slate-200">{userSubmissionsList.length}</span>
                </div>
                <div className="bg-white/5 rounded-2xl p-3 border border-white/5 text-center">
                  <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">Voting Entries</span>
                  <span className="text-lg font-black text-emerald-400">{submissions.filter(s => s.is_selected).length}</span>
                </div>
              </div>

              {/* User Search Bar */}
              <div className="relative">
                <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/30" />
                <input
                  type="text"
                  placeholder="Search user name, team, or game..."
                  value={userSearchTerm}
                  onChange={(e) => setUserSearchTerm(e.target.value)}
                  className="w-full bg-black/40 border border-white/10 rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-white/30 focus:outline-none focus:border-slate-500"
                />
              </div>

              {/* Users List */}
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {filteredUserList.length === 0 ? (
                  <div className="text-center py-8 text-white/40 text-xs italic">
                    {userSearchTerm ? 'No users matching your search.' : 'No screenshot submissions yet.'}
                  </div>
                ) : (
                  filteredUserList.map((usr) => (
                    <div
                      key={usr.userId}
                      className="p-3.5 bg-white/5 hover:bg-white/10 rounded-2xl border border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        {usr.avatar ? (
                          <img src={usr.avatar} alt="" className="w-8 h-8 rounded-full border border-white/10" />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-purple-500/20 text-purple-300 flex items-center justify-center font-bold text-xs">
                            {usr.name?.[0]?.toUpperCase() || 'U'}
                          </div>
                        )}
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-white">{usr.name}</span>
                            {usr.team && usr.team !== 'none' && (
                              <span className={cn(
                                "text-[9px] font-black uppercase px-1.5 py-0.5 rounded border shrink-0",
                                TEAM_COLORS[usr.team as Team]?.secondary,
                                TEAM_COLORS[usr.team as Team]?.primary,
                                TEAM_COLORS[usr.team as Team]?.border
                              )}>
                                Team {usr.team}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-0.5 text-[10px] text-white/40">
                            <span>Games: {usr.games.slice(0, 2).join(', ')}{usr.games.length > 2 ? ` +${usr.games.length - 2}` : ''}</span>
                            <span>•</span>
                            <span>{new Date(usr.lastSubmitted).toLocaleDateString()}</span>
                          </div>
                        </div>
                      </div>

                      {/* Counts and Actions */}
                      <div className="flex items-center gap-3 justify-between sm:justify-end">
                        <div className="text-right">
                          <div className="flex items-center gap-1.5 justify-end">
                            <span className="text-xs font-black text-slate-300">{usr.count} / 10</span>
                            <span className="text-[10px] text-white/50 font-medium">uploads</span>
                          </div>
                          {usr.selectedCount > 0 ? (
                            <span className="text-[9px] font-bold text-emerald-400 flex items-center gap-1 justify-end">
                              <Star size={10} className="fill-emerald-400" /> Voting Entry Set
                            </span>
                          ) : (
                            <span className="text-[9px] font-medium text-white/30 block">No voting entry set</span>
                          )}
                        </div>

                        <button
                          onClick={() => {
                            setAdminFilterUserId(usr.userId);
                            setAdminUserModalOpen(false);
                          }}
                          className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] font-bold px-3 py-1.5 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                        >
                          View Screenshots
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Close Button */}
              <div className="pt-2 border-t border-white/10 flex items-center justify-between">
                <span className="text-xs text-white/40">
                  Showing {filteredUserList.length} of {userSubmissionsList.length} active contributors
                </span>
                <button
                  onClick={() => setAdminUserModalOpen(false)}
                  className="bg-white/10 hover:bg-white/20 text-white font-bold text-xs px-4 py-2 rounded-xl transition-colors cursor-pointer"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* SINGLE VOTING ENTRY GUARANTEE: REPLACEMENT CONFIRMATION POPUP */}
      <AnimatePresence>
        {replaceVotingModal && replaceVotingModal.isOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className={cn(
                "bg-slate-900 border rounded-3xl p-6 max-w-md w-full shadow-2xl relative space-y-4 text-white",
                userTeamColors.border || "border-white/10"
              )}
            >
              <div className="flex items-start gap-3.5">
                <div className={cn(
                  "w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 shadow-inner",
                  userTeamColors.secondary,
                  userTeamColors.border,
                  teamTextAccent
                )}>
                  <Star size={22} className="fill-current" />
                </div>
                <div className="flex-1 min-w-0 pt-0.5">
                  <h3 className="text-base font-black text-white leading-tight">
                    Replace voting entry?
                  </h3>
                  <p className={cn("text-[11px] font-semibold tracking-wide uppercase mt-0.5", teamTextAccent)}>
                    Only one screenshot can be marked as 'For Voting' per event.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplaceVotingModal(null)}
                  className="p-1 rounded-lg text-white/40 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="bg-black/50 border border-white/10 rounded-2xl p-4 space-y-3">
                <p className="text-xs text-white/90 leading-relaxed">
                  You already have an entry marked as <strong className={teamTextAccent}>'For Voting'</strong>. Do you want to replace it with this one?
                </p>

                {/* Existing entry preview */}
                <div className="flex items-center gap-3 bg-white/5 border border-white/10 rounded-xl p-3">
                  {replaceVotingModal.existingSub.image_url ? (
                    <img
                      src={replaceVotingModal.existingSub.image_url}
                      alt=""
                      className="w-12 h-12 rounded-lg object-cover border border-white/10 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-black/60 flex items-center justify-center text-white/30 shrink-0 border border-white/10">
                      <Camera size={16} />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <span className={cn("text-[10px] font-bold uppercase tracking-wider block", teamTextAccent)}>
                      Current Voting Entry
                    </span>
                    <h4 className="text-xs font-bold text-white truncate">
                      {replaceVotingModal.existingSub.game_name || 'Screenshot'}
                    </h4>
                    {replaceVotingModal.existingSub.caption && (
                      <p className="text-[11px] text-white/50 truncate italic">
                        "{replaceVotingModal.existingSub.caption}"
                      </p>
                    )}
                    {isExternalLinkImage(replaceVotingModal.existingSub.image_url) && (
                      <a
                        href={replaceVotingModal.existingSub.image_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 text-[10px] text-sky-400 hover:text-sky-300 font-bold inline-flex items-center gap-1 transition-colors"
                        title="External URL (opens in new tab)"
                      >
                        <ExternalLink size={10} />
                         
                      </a>
                    )}
                  </div>
                </div>

                {replaceVotingModal.targetGameName && (
                  <p className="text-[11px] text-emerald-400/90 font-medium">
                    New entry: <strong>{replaceVotingModal.targetGameName}</strong> will become your 'for voting' entry.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setReplaceVotingModal(null)}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-300 bg-white/5 hover:bg-white/10 border border-white/10 transition-colors cursor-pointer"
                >
                  No, go back
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const modalData = replaceVotingModal;
                    setReplaceVotingModal(null);
                    if (modalData.type === 'upload') {
                      await executeSubmitSubmission(true);
                    } else if (modalData.type === 'set_voting' && modalData.targetSubId) {
                      await executeSetForVoting(modalData.targetSubId);
                    }
                  }}
                  className={cn(
                    "px-5 py-2.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 active:scale-95 cursor-pointer",
                    teamSolidBtn
                  )}
                >
                  <Check size={14} />
                  Yes, replace it
                </button>
              </div>
            </motion.div>
          </div>
        )}
        {/* Freed Mobile Admin Action Sheet Modal - Unconstrained by card container */}
        {mobileAdminMenuSubId && (() => {
          const targetSub = submissions.find(s => s.id === mobileAdminMenuSubId);
          if (!targetSub) return null;
          const userCount = userSubmissionCounts[targetSub.user_id]?.count || 1;
          const isTargetSpoilerHidden = targetSub.is_spoiler && !revealedSpoilers[targetSub.id];

          return (
            <motion.div 
              key="mobile-admin-modal"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm"
              onClick={() => setMobileAdminMenuSubId(null)}
            >
              <motion.div 
                initial={{ y: "100%", opacity: 0.5 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: "100%", opacity: 0 }}
                transition={{ type: "spring", damping: 25, stiffness: 300 }}
                className="w-full sm:max-w-md bg-slate-900 border border-white/15 rounded-t-3xl sm:rounded-2xl p-4 sm:p-5 shadow-2xl flex flex-col gap-3.5 text-white max-h-[90vh] overflow-y-auto overscroll-contain"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Drag handle for mobile */}
                <div className="w-12 h-1 bg-white/20 rounded-full mx-auto sm:hidden -mt-1 mb-1" />

                {/* Header: Submitter info and Screenshot Preview */}
                <div className="flex items-center justify-between pb-3 border-b border-white/10">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative w-12 h-12 rounded-xl overflow-hidden border border-white/10 shrink-0 bg-black">
                      <img 
                        src={targetSub.image_url} 
                        alt="" 
                        className={cn("w-full h-full object-cover", isTargetSpoilerHidden && "blur-sm opacity-60")} 
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {user?.isAdmin ? (
                          <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 flex items-center gap-1 bg-amber-400/10 px-2 py-0.5 rounded border border-amber-400/20">
                            <ShieldCheck size={11} /> Admin Tools
                          </span>
                        ) : (
                          <span className="text-[10px] font-black uppercase tracking-wider text-sky-400 flex items-center gap-1 bg-sky-400/10 px-2 py-0.5 rounded border border-sky-400/20">
                            <Camera size={11} /> Submission Options
                          </span>
                        )}
                        {targetSub.user_team && targetSub.user_team !== 'none' && (
                          <span className={cn(
                            "text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border",
                            TEAM_COLORS[targetSub.user_team as Team]?.secondary,
                            TEAM_COLORS[targetSub.user_team as Team]?.primary,
                            TEAM_COLORS[targetSub.user_team as Team]?.border
                          )}>
                            {targetSub.user_team}
                          </span>
                        )}
                      </div>
                      <h4 className="text-sm font-bold text-white truncate mt-0.5">
                        {targetSub.game_name}
                      </h4>
                      <p className="text-xs text-white/50 truncate">
                        by {targetSub.user_name}
                      </p>
                    </div>
                  </div>
                  <button 
                    onClick={() => setMobileAdminMenuSubId(null)}
                    className="p-1.5 text-white/50 hover:text-white hover:bg-white/10 rounded-xl transition-colors shrink-0 cursor-pointer"
                    title="Close"
                  >
                    <X size={20} />
                  </button>
                </div>

                {/* External URL notice and button */}
                {isExternalLinkImage(targetSub.image_url) && (
                  <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] uppercase font-black tracking-wider text-sky-400 flex items-center gap-1.5">
                        <ExternalLink size={12} /> External Image Link
                      </span>
                      <span className="text-[10px] text-white/50 truncate max-w-[150px] font-mono">
                        {(() => {
                          try {
                            return new URL(targetSub.image_url).hostname;
                          } catch {
                            return 'External link';
                          }
                        })()}
                      </span>
                    </div>
                    <p className="text-[11px] text-white/60 leading-tight">
                      This screenshot was uploaded via an external link and not uploaded to the girlswhogame app.
                    </p>
                    <a
                      href={targetSub.image_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2 px-3 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 hover:text-white text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm group"
                      title="External URL (opens in new tab)"
                    >
                      <ExternalLink size={13} className="group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                      <span>Open in Another Tab</span>
                    </a>
                  </div>
                )}

                {/* Edit Submission Link & Details (Available to Submission Owner and Admin) */}
                {(user?.isAdmin || isUserSubmission(targetSub.user_id)) && (
                  <div className="space-y-1.5 pt-1">
                    <label className="text-[10px] font-black uppercase tracking-wider text-white/50 block">
                      Edit Submission
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileAdminMenuSubId(null);
                        openEditSubmissionModal(targetSub);
                      }}
                      className="w-full text-left p-3 rounded-xl font-bold text-xs bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5">
                        <Edit3 size={16} className="shrink-0 text-sky-400" />
                        <div>
                          <div className="font-bold">Edit Image Link & Details</div>
                          <div className="text-[10px] text-white/50 font-normal">Fix mistakes in screenshot link, game, or caption</div>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold text-sky-400">Open Editor →</span>
                    </button>
                  </div>
                )}

                {/* Admin Status and Tools: Only visible to Admins */}
                {user?.isAdmin && (
                  <>
                    {/* Status Selection: Approve / Pending / Reject */}
                    <div>
                      <label className="text-[10px] font-black uppercase tracking-wider text-white/50 mb-1.5 block">
                        Submission Status
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setMobileAdminMenuSubId(null);
                            handleAdminSetStatus(targetSub.id, 'approved');
                          }}
                          className={cn(
                            "py-2.5 px-2 rounded-xl font-bold text-xs flex flex-col items-center justify-center gap-1 border transition-all cursor-pointer active:scale-95",
                            (targetSub.status === 'approved' || targetSub.status === 'verified')
                              ? "bg-emerald-500 text-black border-emerald-400 shadow-md shadow-emerald-500/20 font-black"
                              : "bg-emerald-500/10 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20"
                          )}
                        >
                          <Check size={16} />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMobileAdminMenuSubId(null);
                            handleAdminSetStatus(targetSub.id, 'pending');
                          }}
                          className={cn(
                            "py-2.5 px-2 rounded-xl font-bold text-xs flex flex-col items-center justify-center gap-1 border transition-all cursor-pointer active:scale-95",
                            (targetSub.status === 'pending' || !targetSub.status)
                              ? "bg-amber-500 text-black border-amber-400 shadow-md shadow-amber-500/20 font-black"
                              : "bg-amber-500/10 text-amber-300 border-amber-500/30 hover:bg-amber-500/20"
                          )}
                        >
                          <Clock size={16} />
                          <span>Pending</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMobileAdminMenuSubId(null);
                            handleAdminSetStatus(targetSub.id, 'rejected');
                          }}
                          className={cn(
                            "py-2.5 px-2 rounded-xl font-bold text-xs flex flex-col items-center justify-center gap-1 border transition-all cursor-pointer active:scale-95",
                            targetSub.status === 'rejected'
                              ? "bg-rose-500 text-white border-rose-400 shadow-md shadow-rose-500/20 font-black"
                              : "bg-rose-500/10 text-rose-300 border-rose-500/30 hover:bg-rose-500/20"
                          )}
                        >
                          <XCircle size={16} />
                          <span>Reject</span>
                        </button>
                      </div>
                    </div>

                    {/* Additional Admin Tools */}
                    <div className="space-y-2 pt-1">
                      <label className="text-[10px] font-black uppercase tracking-wider text-white/50 block">
                        Manage Entry
                      </label>

                      {/* Toggle Spoiler */}
                      <button
                        type="button"
                        onClick={() => {
                          setMobileAdminMenuSubId(null);
                          handleAdminToggleSpoiler(targetSub);
                        }}
                        className="w-full text-left p-3 rounded-xl font-bold text-xs bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center justify-between transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5">
                          <Eye size={16} className="text-amber-400 shrink-0" />
                          <span>{targetSub.is_spoiler ? "Unmark as Spoiler" : "Force Mark as Spoiler"}</span>
                        </div>
                        <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-white/10 text-white/70">
                          {targetSub.is_spoiler ? "Spoiler: YES" : "Spoiler: NO"}
                        </span>
                      </button>

                      {/* Filter Submissions by this User */}
                      <button
                        type="button"
                        onClick={() => {
                          setMobileAdminMenuSubId(null);
                          setAdminFilterUserId(adminFilterUserId === targetSub.user_id ? null : targetSub.user_id);
                        }}
                        className={cn(
                          "w-full text-left p-3 rounded-xl font-bold text-xs border flex items-center justify-between transition-colors cursor-pointer",
                          adminFilterUserId === targetSub.user_id
                            ? "bg-amber-500 text-black border-amber-400 font-black"
                            : "bg-white/5 hover:bg-white/10 border-white/10 text-slate-200"
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          <Camera size={16} className={adminFilterUserId === targetSub.user_id ? "text-black" : "text-amber-400"} />
                          <span>{adminFilterUserId === targetSub.user_id ? "Clear User Filter" : `Filter User's Submissions (${userCount}/10)`}</span>
                        </div>
                        <span className="text-[10px] opacity-70">
                          {adminFilterUserId === targetSub.user_id ? "Active" : `${userCount}/10`}
                        </span>
                      </button>
                    </div>
                  </>
                )}

                {/* Delete Submission - available for Admins or the Submission Owner */}
                {(user?.isAdmin || isUserSubmission(targetSub.user_id)) && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileAdminMenuSubId(null);
                        handleDeleteSubmission(targetSub.id);
                      }}
                      className="w-full text-left p-3 rounded-xl font-bold text-xs bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 flex items-center justify-between transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5">
                        <Trash2 size={16} className="shrink-0" />
                        <span>Delete Submission</span>
                      </div>
                      <span className="text-[10px] text-red-400/70">Permanently Remove</span>
                    </button>
                  </div>
                )}

                {/* Dismiss Button */}
                <button
                  type="button"
                  onClick={() => setMobileAdminMenuSubId(null)}
                  className="w-full mt-1 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white/90 font-bold text-xs transition-colors cursor-pointer text-center"
                >
                  Done
                </button>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Theme Saved Confirmation Toast */}
      <AnimatePresence>
        {showThemeToast && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.95 }}
            className="fixed bottom-6 right-6 z-50 bg-emerald-600 text-white px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2.5 text-xs font-bold border border-emerald-400/50 backdrop-blur-md"
          >
            <CheckCircle size={16} className="text-white shrink-0" />
            <span>Theme description successfully saved!</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
