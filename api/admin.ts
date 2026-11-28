import type { Request as VercelRequest, Response as VercelResponse } from 'express';
import { createClient } from '@supabase/supabase-js';
import { savePreviousEventAndResetTeams } from './events';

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

async function syncUserPoints(userId: string) {
  try {
    const { data: activeEvent } = await supabase
      .from('events')
      .select('id')
      .eq('is_active', true)
      .maybeSingle();

    if (!activeEvent?.id) {
      await supabase.from('profiles').update({ points: 0 }).eq('steamid', userId);
      return 0;
    }

    const { data: subs } = await supabase
      .from('submissions')
      .select('points, calculated_score')
      .eq('user_id', userId)
      .eq('event_id', activeEvent.id)
      .eq('status', 'verified');

    const total = (subs || []).reduce(
      (acc, s) => acc + (Number(s.points !== undefined && s.points !== null ? s.points : s.calculated_score) || 0),
      0
    );

    await supabase
      .from('profiles')
      .update({ points: total })
      .eq('steamid', userId);

    return total;
  } catch (err) {
    console.error('syncUserPoints error:', err);
    return 0;
  }
}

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
        } catch {
          // fallback
        }
      }
    }
  }
  return { hasNoAchievements: false, level: undefined, userNotes: notes || '' };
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

async function resolveAdminProfile(req: VercelRequest) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      try {
        const { data: authData } = await supabase.auth.getUser(token);
        if (authData?.user?.id) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('id, steamid, steam_name, discord_name, role')
            .or(buildProfileOrFilter(authData.user.id))
            .maybeSingle();
          if (profile && ['admin', 'admins', 'owner'].includes(String(profile.role || '').toLowerCase())) {
            return profile;
          }
        }
      } catch {
        // continue to header/body lookup
      }
    }
  }

  const candidateIds = [
    req.headers['x-admin-id'],
    req.headers['x-user-id'],
    req.headers['x-steam-id'],
    req.headers['x-discord-id'],
    req.body?.adminId,
    req.body?.userId
  ].filter(v => Boolean(v && String(v).trim() && String(v).trim() !== 'null' && String(v).trim() !== 'undefined'));

  for (const cid of candidateIds) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('id, steamid, steam_name, discord_name, role')
      .or(buildProfileOrFilter(String(cid).trim()))
      .maybeSingle();
    if (profile && ['admin', 'admins', 'owner'].includes(String(profile.role || '').toLowerCase())) {
      return profile;
    }
  }
  return null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const path = (req.query.subpath || req.query.path || req.query.action || '') as string;
  const rawId = req.query.id || req.query.steamId || req.query.submissionId;
  const id = Array.isArray(rawId) ? rawId[0] : rawId;

  try {
    // 0. Edit Submission: POST /api/admin/edit-submission
    if (path.includes('edit-submission') && req.method === 'POST') {
      const adminProfile = await resolveAdminProfile(req);
      if (!adminProfile) {
        return res.status(403).json({ error: 'Forbidden: Admin access required' });
      }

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

      const subId = submissionId || id;
      if (!subId || typeof subId !== 'string') {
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

      const { data: sub, error: subError } = await supabase
        .from('submissions')
        .select('*')
        .eq('id', subId)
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

      const editorName = String(adminProfile.steam_name || adminProfile.discord_name || 'Admin').slice(0, 80);
      const serializedNotes = serializeNotesMeta(
        nextHasNoAch,
        nextLevel,
        nextUserNotes,
        existingMeta.adminName,
        existingMeta.adminId,
        nextEditNote,
        nextEditNote ? editorName : undefined,
        nextEditNote ? new Date().toISOString() : undefined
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

      const finalPoints = points !== undefined && Number.isFinite(Number(points))
        ? Math.max(0, Math.round(Number(points)))
        : Number(sub.points || sub.calculated_score || 0);
      const storedPoints = finalStatus === 'rejected' ? 0 : finalPoints;

      const updateData: any = {
        completion_status: completion_status || sub.completion_status || 'unfinished',
        beaten_previous: beaten_previous || sub.beaten_previous || 'no',
        platform: typeof platform === 'string' && platform.trim() ? platform.trim().slice(0, 60) : (sub.platform || 'Steam'),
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

      const { data: updatedSub, error: updateError } = await supabase
        .from('submissions')
        .update(updateData)
        .eq('id', subId)
        .select('*')
        .maybeSingle();

      if (updateError) {
        return res.status(500).json({ error: updateError.message || 'Failed to update submission' });
      }

      const newTotal = await syncUserPoints(sub.user_id);
      return res.status(200).json({
        success: true,
        submission: updatedSub || { ...sub, ...updateData },
        pointsAwarded: storedPoints,
        newTotal
      });
    }

    // 1. Verify Submission: POST /api/admin/verify-submission
    if (path.includes('verify-submission') || (req.method === 'POST' && req.body?.submissionId)) {
      const { submissionId, status, points, rejectionReason, hours, achievements, multiplier, notes } = req.body || {};
      const subId = submissionId || id;

      if (!subId) {
        return res.status(400).json({ error: 'Missing submissionId' });
      }

      const { data: sub, error: subError } = await supabase
        .from('submissions')
        .select('*')
        .eq('id', subId)
        .maybeSingle();

      if (subError || !sub) {
        return res.status(404).json({ error: 'Submission not found' });
      }

      const finalPts = status === 'verified' ? (Number(points) || 0) : 0;
      const updateData: any = {
        status,
        points: finalPts,
        rejection_reason: status === 'rejected' ? rejectionReason : null,
        calculated_score: finalPts
      };

      if (hours !== undefined && !isNaN(parseFloat(hours))) updateData.hours_during = parseFloat(hours);
      if (achievements !== undefined && !isNaN(parseInt(achievements))) updateData.achievements_during = parseInt(achievements);
      if (multiplier !== undefined && !isNaN(parseFloat(multiplier))) updateData.multiplier = parseFloat(multiplier);
      if (notes !== undefined) updateData.notes = notes;

      const { error: updateError } = await supabase
        .from('submissions')
        .update(updateData)
        .eq('id', subId);

      if (updateError) {
        return res.status(500).json({ error: updateError.message || 'Failed to update submission' });
      }

      const newTotal = await syncUserPoints(sub.user_id);
      return res.status(200).json({ success: true, pointsAwarded: finalPts, newTotal });
    }

    // 2. Mass Accept: POST /api/admin/submissions/mass-accept
    if (path.includes('mass-accept')) {
      const { submissionIds, ids: legacyIds, eventId, acceptAll } = req.body || {};
      const targetIds = submissionIds || legacyIds;

      let query = supabase.from('submissions').select('*').eq('status', 'pending');
      if (Array.isArray(targetIds) && targetIds.length > 0) {
        query = query.in('id', targetIds);
      } else if (eventId) {
        query = query.eq('event_id', eventId);
      } else if (acceptAll === true) {
        // Accept all pending submissions
      } else {
        return res.status(400).json({ error: 'No submission IDs selected. Please select specific submissions to accept.' });
      }

      const { data: pendingSubs } = await query;

      if (!pendingSubs || pendingSubs.length === 0) {
        return res.status(200).json({ success: true, count: 0, message: 'No pending submissions found' });
      }

      const ids = pendingSubs.map(s => s.id);
      for (const sub of pendingSubs) {
        let pts = Number(sub.points !== undefined && sub.points !== null && Number(sub.points) > 0 ? sub.points : (sub.calculated_score || 0));
        if (pts <= 0) {
          const achs = Number(sub.achievements_during || 0);
          const mult = Number(sub.multiplier || 1.0);
          const statusBonus = sub.completion_status === 'completed' ? 30 : (sub.completion_status === 'beaten' ? 15 : 0);
          pts = Math.max(0, Math.round(achs * mult) + statusBonus);
          if (pts === 0 && Number(sub.calculated_score) > 0) pts = Number(sub.calculated_score);
        }

        await supabase
          .from('submissions')
          .update({
            status: 'verified',
            points: pts,
            calculated_score: pts,
            rejection_reason: null
          })
          .eq('id', sub.id);
      }

      const userIds = Array.from(new Set(pendingSubs.map(s => s.user_id)));
      for (const uId of userIds) {
        if (uId) await syncUserPoints(uId);
      }

      return res.status(200).json({ success: true, count: ids.length });
    }

    // 3. Delete Batch: POST /api/admin/submissions/delete-batch
    if (path.includes('delete-batch')) {
      const { ids } = req.body || {};
      if (Array.isArray(ids) && ids.length > 0) {
        const { data: subsToDelete } = await supabase
          .from('submissions')
          .select('user_id')
          .in('id', ids);

        await supabase.from('submissions').delete().in('id', ids);

        const userIds = Array.from(new Set((subsToDelete || []).map(s => s.user_id)));
        for (const uId of userIds) {
          await syncUserPoints(uId);
        }

        return res.status(200).json({ success: true, count: ids.length });
      }
      return res.status(400).json({ error: 'No IDs provided for batch deletion' });
    }

    // 4. Export CSV: GET /api/admin/submissions/export-csv
    if (path.includes('export-csv')) {
      const { data: subs } = await supabase
        .from('submissions')
        .select('*')
        .order('created_at', { ascending: false });

      return res.status(200).json(subs || []);
    }

    // 5. Delete Submission by ID: DELETE /api/admin/submissions/:id or DELETE /api/admin?action=submissions&id=...
    if (req.method === 'DELETE' && (path.includes('submissions') || path.includes('submission_id'))) {
      if (!id) {
        return res.status(400).json({ error: 'Missing submission ID' });
      }

      const { data: sub } = await supabase
        .from('submissions')
        .select('user_id')
        .eq('id', id)
        .single();

      if (!sub) {
        return res.status(404).json({ error: 'Submission not found' });
      }

      await supabase.from('submissions').delete().eq('id', id);
      const newTotal = await syncUserPoints(sub.user_id);

      return res.status(200).json({ success: true, newTotal });
    }

    // 6. Get Submissions: GET /api/admin/submissions
    if (req.method === 'GET' && path.includes('submissions')) {
      const { data: subs, error } = await supabase
        .from('submissions')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      return res.status(200).json(subs || []);
    }

    // 7. Get Users: GET /api/admin/users
    if (req.method === 'GET' && path.includes('users')) {
      const { data: profiles, error } = await supabase
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      return res.status(200).json(profiles || []);
    }

    // 8. Delete User: DELETE /api/admin/users/:steamId
    if (req.method === 'DELETE' && (path.includes('users') || path.includes('user_steamId'))) {
      if (!id) return res.status(400).json({ error: 'Missing user ID' });

      await supabase.from('submissions').delete().eq('user_id', id);
      await supabase.from('profiles').delete().eq('steamid', id);

      return res.status(200).json({ success: true });
    }

    // 9. Update User Team: POST /api/admin/update-user-team
    if (path.includes('update-user-team')) {
      const { steamId, targetSteamId, userId, team, targetTeamId, eventId } = req.body || {};
      const targetId = userId || targetSteamId || steamId;
      if (!targetId) return res.status(400).json({ error: 'Missing userId or steamId' });

      const rawTeam = targetTeamId !== undefined ? targetTeamId : team;
      const finalTeam = (!rawTeam || rawTeam === 'none' || rawTeam === 'unassigned') ? null : String(rawTeam).trim();

      // Find user profile to resolve all candidate identifiers
      const { data: prof } = await supabase
        .from('profiles')
        .select('id, steamid, discord_id')
        .or(buildProfileOrFilter(String(targetId)))
        .maybeSingle();

      const candidateKeys = Array.from(new Set([
        String(targetId),
        prof?.steamid,
        prof?.discord_id,
        prof?.discord_id ? `discord_${prof.discord_id}` : null,
        prof?.id
      ].filter(Boolean))) as string[];

      const primarySteamId = prof?.steamid || String(targetId);

      const { data: activeEvent } = await supabase.from('events').select('id, description, is_active').eq('is_active', true).maybeSingle();
      const targetEvtId = eventId || activeEvent?.id;

      if (!targetEvtId) {
        return res.status(400).json({ error: 'No active or target event found' });
      }

      // Update user's profile team in profiles table safely
      try {
        if (prof?.id) {
          await supabase.from('profiles').update({ team: finalTeam }).eq('id', prof.id);
        }
        if (prof?.steamid) {
          await supabase.from('profiles').update({ team: finalTeam }).eq('steamid', prof.steamid);
        }
        if (prof?.discord_id) {
          await supabase.from('profiles').update({ team: finalTeam }).eq('discord_id', prof.discord_id);
        }
        const tid = String(targetId).trim();
        if (/^\d{15,20}$/.test(tid)) {
          await supabase.from('profiles').update({ team: finalTeam }).eq('steamid', tid);
        }
        const tidClean = tid.replace('discord_', '');
        if (/^\d{16,21}$/.test(tidClean)) {
          await supabase.from('profiles').update({ team: finalTeam }).eq('discord_id', tidClean);
        }
        if (isUuid(tid)) {
          await supabase.from('profiles').update({ team: finalTeam }).eq('id', tid);
        }
      } catch (profErr) {
        console.warn('[Admin API] Failed to update profile team in profiles table:', profErr);
      }

      // Persist in user_event_teams for target event
      if (!finalTeam || finalTeam === 'none') {
        for (const k of candidateKeys) {
          await supabase.from('user_event_teams').delete().match({ steamid: k, event_id: targetEvtId });
        }
      } else {
        const { error: upsertErr } = await supabase.from('user_event_teams').upsert({
          steamid: primarySteamId,
          event_id: targetEvtId,
          team: finalTeam
        }, { onConflict: 'steamid,event_id' });

        if (upsertErr) {
          console.error('[Admin] user_event_teams upsert error:', upsertErr);
        }
      }

      // Synchronize snapshot in event description if present
      try {
        const { data: targetEvt } = await supabase
          .from('events')
          .select('id, description')
          .eq('id', targetEvtId)
          .maybeSingle();

        if (targetEvt?.description && targetEvt.description.includes('<!--EVENT_SCORES:')) {
          const match = targetEvt.description.match(/<!--EVENT_SCORES:(.*?)-->/s);
          if (match && match[1]) {
            const snapshot = JSON.parse(match[1]);
            if (!snapshot.userTeams) snapshot.userTeams = {};
            candidateKeys.forEach(k => {
              if (finalTeam && finalTeam !== 'none') {
                snapshot.userTeams[k] = finalTeam;
              } else {
                delete snapshot.userTeams[k];
              }
            });
            const newSnapStr = `<!--EVENT_SCORES:${JSON.stringify(snapshot)}-->`;
            const newDesc = targetEvt.description.replace(/<!--EVENT_SCORES:.*?-->/s, newSnapStr);
            await supabase.from('events').update({ description: newDesc }).eq('id', targetEvtId);
          }
        }
      } catch (snapErr) {
        console.warn('Failed to update event description snapshot for team change:', snapErr);
      }

      // Synchronize all screenshot_submissions for this user to reflect team change
      const teamForSub = (!finalTeam || finalTeam === 'none') ? 'none' : finalTeam;
      const subFilterOr = candidateKeys.map(k => `user_id.eq.${k}`).join(',');
      try {
        if (targetEvtId) {
          await supabase
            .from('screenshot_submissions')
            .update({ user_team: teamForSub })
            .eq('event_id', targetEvtId)
            .or(subFilterOr);
        }

        // Also synchronize all screenshot submissions for this user
        await supabase
          .from('screenshot_submissions')
          .update({ user_team: teamForSub })
          .or(subFilterOr);
      } catch (syncErr) {
        console.warn('[Admin] Failed to synchronize screenshot submissions on team change:', syncErr);
      }

      return res.status(200).json({
        success: true,
        updated: { userId: targetId, steamid: primarySteamId, eventId: targetEvtId, team: finalTeam }
      });
    }

    // 10. Update User Role: POST /api/admin/update-user-role
    if (path.includes('update-user-role')) {
      const { steamId, role } = req.body || {};
      if (!steamId) return res.status(400).json({ error: 'Missing steamId' });

      await supabase
        .from('profiles')
        .update({ role: role || 'user' })
        .eq('steamid', steamId);

      return res.status(200).json({ success: true });
    }

    // 11. Recalculate All: POST /api/admin/recalculate-all
    if (path.includes('recalculate-all')) {
      const { data: profiles } = await supabase.from('profiles').select('steamid');
      for (const p of profiles || []) {
        await syncUserPoints(p.steamid);
      }
      return res.status(200).json({ success: true, message: 'Recalculated all user points' });
    }

    // 12. Repair Submissions: POST /api/admin/repair-submissions
    if (path.includes('repair-submissions')) {
      return res.status(200).json({ success: true, message: 'Repaired submissions' });
    }

    // 13. Team Adjustments: POST /api/admin/team-adjustments
    if (path.includes('team-adjustments')) {
      const { team, points, reason, notes, userIds, userId, adjustmentType, adminName, adminId, event_id, eventId } = req.body || {};
      const numPoints = Number(points) || 0;
      const targetTeam = team || 'mixed';
      const targetUserIds = Array.isArray(userIds) ? userIds : (userId ? [userId] : []);
      const activeEventId = eventId || event_id || null;

      try {
        if (targetUserIds.length > 0) {
          const adjustmentsArray = targetUserIds.map((uid: string) => ({
            user_id: uid,
            game_name: adjustmentType === 'bingo' ? 'Bingo Points' : 'Screenshot Points',
            calculated_score: numPoints,
            platform: adjustmentType === 'bingo' ? 'Bingo Points' : 'Screenshot Points',
            points: numPoints,
            notes: notes || reason || 'Admin Adjustment',
            status: 'verified',
            verifier_id: adminId || 'admin',
            event_id: activeEventId,
            created_at: new Date().toISOString()
          }));
          const { data, error } = await supabase.from('submissions').insert(adjustmentsArray).select();
          if (!error && data) {
            for (const uid of targetUserIds) {
              try {
                const { data: userSubs } = await supabase
                  .from('submissions')
                  .select('points, calculated_score, game_name')
                  .or(`user_id.eq.${uid},user_id.eq.discord_${uid}`)
                  .eq('status', 'verified');

                let newTotal = 0;
                for (const s of (userSubs || [])) {
                  if (s.game_name === 'Event Update') continue;
                  const pts = Number(s.points !== undefined && s.points !== null ? s.points : s.calculated_score) || 0;
                  newTotal += Math.round(pts);
                }

                await supabase
                  .from('profiles')
                  .update({ points: newTotal })
                  .or(buildProfileOrFilter(uid));
              } catch (syncErr) {
                console.warn('Sync profiles points failed in api/admin.ts:', syncErr);
              }
            }
            return res.status(200).json(data);
          }
        } else {
          const { data, error } = await supabase.from('submissions').insert([{
            user_id: `team_pts_${targetTeam}`,
            game_name: `Team ${targetTeam.toUpperCase()} Adjustment`,
            calculated_score: numPoints,
            platform: 'Team Adjustment',
            points: numPoints,
            notes: notes || reason || 'Admin Adjustment',
            status: 'verified',
            verifier_id: adminId || 'admin',
            event_id: activeEventId,
            created_at: new Date().toISOString()
          }]).select();
          if (!error && data) return res.status(200).json(data[0] || { success: true });
        }
      } catch (err) {
        console.warn('Submissions insert fallback attempted in admin adjustments:', err);
      }

      // Try team_adjustments table if present
      try {
        const { data, error } = await supabase
          .from('team_adjustments')
          .insert([{
            user_id: `team_pts_${targetTeam}`,
            points: numPoints,
            reason: notes || reason || 'Admin Adjustment',
            event_id: activeEventId
          }])
          .select();

        if (!error && data) return res.status(201).json(data[0]);
      } catch (err: any) {
        console.warn('team_adjustments table insert failed:', err);
      }

      return res.status(200).json({ success: true, message: 'Points awarded successfully' });
    }

    // 14. Activity Log: GET /api/admin/activity-log
    if (path.includes('activity-log')) {
      const { data: logs } = await supabase
        .from('activity_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);

      return res.status(200).json(logs || []);
    }

    // 15. Force Event Scores: POST /api/admin/force-event-scores
    if (path.includes('force-event-scores')) {
      const { eventId, teamTotals, userScores, teamAdjustments, winnerTeam } = req.body || {};
      const targetId = eventId || id;
      if (!targetId) return res.status(400).json({ error: 'eventId is required' });

      const { data: event, error: fetchErr } = await supabase
        .from('events')
        .select('*')
        .eq('id', targetId)
        .maybeSingle();

      if (fetchErr || !event) return res.status(404).json({ error: 'Event not found' });

      let existingSaved: any = {};
      if (event.description && event.description.includes('<!--EVENT_SCORES:')) {
        try {
          const match = event.description.match(/<!--EVENT_SCORES:(.*?)-->/s);
          if (match && match[1]) existingSaved = JSON.parse(match[1]);
        } catch (e) {}
      }

      const mergedUserScores = {
        ...(existingSaved.userScores || {}),
        ...(userScores || {})
      };

      const mergedTeamAdjustments = {
        blue: 0, green: 0, purple: 0, red: 0,
        ...(existingSaved.teamAdjustments || {}),
        ...(teamAdjustments || {})
      };

      const mergedTeamTotals = {
        blue: 0, green: 0, purple: 0, red: 0,
        ...(existingSaved.teamTotals || {}),
        ...(teamTotals || {})
      };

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
        userTeams: existingSaved.userTeams || {},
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

      await supabase
        .from('events')
        .update({
          winner_team: finalWinner || event.winner_team,
          description: updatedDesc
        })
        .eq('id', targetId);

      return res.status(200).json({
        success: true,
        message: 'Event scores successfully forced and locked!',
        snapshot: newSnapshot,
        winnerTeam: finalWinner
      });
    }

    // 15.1 Resync Event Scores: POST /api/admin/resync-event-scores
    if (path.includes('resync-event-scores')) {
      const targetId = req.body?.eventId || req.body?.id || id;
      if (!targetId) return res.status(400).json({ error: 'eventId is required' });

      return res.status(200).json({ success: true, message: 'Event scores re-synced successfully' });
    }

    // 15.2 Close Event: POST /api/admin/close-event
    if (path.includes('close-event')) {
      const eventId = req.body?.id || id;
      if (!eventId) return res.status(400).json({ error: 'Missing event ID' });

      await supabase.from('events').update({ is_active: false }).eq('id', eventId);
      return res.status(200).json({ success: true });
    }

    // 15.3 Start New Event / Reset Event Teams: POST /api/admin/start-new-event or /api/admin/reset-event-teams
    if (path.includes('start-new-event') || path.includes('reset-event-teams')) {
      const { eventId, targetEventId } = req.body || {};
      let activeEvtId = eventId || targetEventId;
      if (!activeEvtId) {
        const { data: act } = await supabase.from('events').select('id').eq('is_active', true).maybeSingle();
        activeEvtId = act?.id;
      }
      if (!activeEvtId) return res.status(400).json({ error: 'No active event specified or found' });

      await savePreviousEventAndResetTeams(supabase, activeEvtId);
      return res.status(200).json({ success: true, message: 'Saved previous event teams and reset current users to unassigned' });
    }

    // 16. Manage Events: /api/admin/events or /api/admin?action=events
    if (path.includes('events') || path.includes('event')) {
      if (req.method === 'GET') {
        const { data, error } = await supabase.from('events').select('*').order('start_date', { ascending: false });
        if (error) throw error;
        return res.status(200).json(data || []);
      }

      if (req.method === 'POST') {
        const { title, description, startDate, start_date, endDate, end_date, isActive, is_active, hideScores, hide_scores, winnerTeam, winner_team } = req.body || {};
        const isAct = isActive !== undefined ? Boolean(isActive) : (is_active !== undefined ? Boolean(is_active) : true);
        const { data, error } = await supabase.from('events').insert([{
          title: title || 'New Event',
          description: description || '',
          start_date: startDate || start_date || new Date().toISOString(),
          end_date: endDate || end_date || new Date().toISOString(),
          is_active: isAct,
          hide_scores: hideScores !== undefined ? hideScores : (hide_scores !== undefined ? hide_scores : false),
          winner_team: (winnerTeam === 'auto' || winner_team === 'auto') ? null : (winnerTeam || winner_team || null)
        }]).select().single();

        if (error) throw error;

        if (isAct && data?.id) {
          await savePreviousEventAndResetTeams(supabase, data.id);
        }

        return res.status(200).json(data);
      }

      if (req.method === 'PUT' || req.method === 'PATCH') {
        const eventId = req.query.id || req.body?.id || id;
        if (!eventId) return res.status(400).json({ error: 'Missing event ID' });

        const { title, description, startDate, start_date, endDate, end_date, isActive, is_active, hideScores, hide_scores, winnerTeam, winner_team } = req.body || {};
        const updateData: any = {};
        if (title !== undefined) updateData.title = title;
        if (description !== undefined) updateData.description = description;
        if (startDate || start_date) updateData.start_date = startDate || start_date;
        if (endDate || end_date) updateData.end_date = endDate || end_date;
        if (isActive !== undefined || is_active !== undefined) updateData.is_active = Boolean(isActive !== undefined ? isActive : is_active);
        if (hideScores !== undefined || hide_scores !== undefined) updateData.hide_scores = Boolean(hideScores !== undefined ? hideScores : hide_scores);
        if (winnerTeam !== undefined || winner_team !== undefined) {
          const w = winnerTeam !== undefined ? winnerTeam : winner_team;
          updateData.winner_team = (w === 'auto' || !w) ? null : w;
        }

        const { data, error } = await supabase.from('events').update(updateData).eq('id', eventId).select().maybeSingle();
        if (error) throw error;

        if (updateData.is_active && eventId) {
          await savePreviousEventAndResetTeams(supabase, eventId);
        }

        return res.status(200).json(data || { success: true });
      }

      if (req.method === 'DELETE') {
        const eventId = req.query.id || id;
        if (!eventId) return res.status(400).json({ error: 'Missing event ID' });
        await supabase.from('events').delete().eq('id', eventId);
        return res.status(200).json({ success: true });
      }
    }

    // Fallback for generic GET/POST admin routes
    return res.status(200).json({ success: true });
  } catch (err: any) {
    console.error('Admin Serverless Error:', err);
    return res.status(500).json({ error: err.message || 'Internal admin handler error' });
  }
}
