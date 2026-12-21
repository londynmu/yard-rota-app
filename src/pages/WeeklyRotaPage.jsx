import React, { useState, useEffect, useRef, useMemo, useCallback, useLayoutEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/AuthContext';
import { useNotifications } from '../lib/NotificationContext';
import { supabase } from '../lib/supabaseClient';
import { format, addDays, subDays, isSameDay, getWeek, parseISO } from 'date-fns';
import PropTypes from 'prop-types';
import { createPortal } from 'react-dom';
import AttendanceStatusModal from '../components/Attendance/AttendanceStatusModal';
import { attendanceLabel, shouldUnassignAfterAttendance } from '../utils/attendanceStatus';
import { releaseAssignedBreaks } from '../utils/releaseAssignedBreaks';
import { londonWallDate, toLocalYmd } from '../utils/operationalDay';
import {
  readDigestWeekParam,
  searchParamsWithoutDigestFilters,
  shouldApplyDigestWeek,
} from '../utils/weeklyRotaDigestParams';
import { useToast } from '../components/ui/ToastContext';
import { Sun, Moon, Cloud, X, AlertCircle, RefreshCw, MapPin, ChevronDown } from 'lucide-react';
import { safeLocalStorage } from '../utils/safeStorage';
import { useIsDesktop } from '../hooks/useIsDesktop';
import Modal from '../components/ui/Modal';

// Utility to get week start on Saturday
const getWeekStart = (date) => {
  const day = date.getDay(); // 0 (Sun) - 6 (Sat)
  const diff = day === 6 ? 0 : (day + 1); // number of days since last Saturday
  return subDays(date, diff);
};

const SHIFT_SECTION_CONFIG = {
  day: {
    title: 'Day shift',
    surface: 'border-amber-100 bg-amber-50/80',
    icon: <Sun className="h-3.5 w-3.5 text-amber-500" aria-hidden />,
  },
  afternoon: {
    title: 'Afternoon shift',
    surface: 'border-orange-100 bg-orange-50/70',
    icon: <Cloud className="h-3.5 w-3.5 text-orange-500" aria-hidden />,
  },
  night: {
    title: 'Night shift',
    surface: 'border-sky-100 bg-sky-50/80',
    icon: <Moon className="h-3.5 w-3.5 text-blue-500" aria-hidden />,
  },
};

const FILTER_CHIP_CLASS =
  'flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-xl border px-1.5 py-2.5 text-xs font-semibold transition-colors duration-200 motion-reduce:transition-none sm:gap-1.5 sm:px-2 sm:text-sm';
const FILTER_CHIP_WEEK =
  `${FILTER_CHIP_CLASS} text-slate-800 bg-gradient-to-r from-blue-50/95 via-white to-blue-50/70 border-blue-200/60 shadow-sm hover:from-blue-100/90 hover:to-blue-50 hover:border-blue-300/70`;
const FILTER_CHIP_LOCATION =
  `${FILTER_CHIP_CLASS} text-slate-800 bg-gradient-to-r from-teal-50/90 via-white to-cyan-50/70 border-teal-200/60 shadow-sm hover:from-teal-100/90 hover:to-cyan-100/70 hover:border-teal-300/70`;
const FILTER_CHIP_SHIFT =
  `${FILTER_CHIP_CLASS} text-slate-800 bg-gradient-to-r from-slate-50 via-white to-slate-50/80 border-slate-200/60 shadow-sm hover:from-slate-100/90 hover:to-slate-50 hover:border-slate-300/70`;

/** Shared option chrome for Week / Location / Shift filter dialogs */
const FILTER_OPTION_BASE =
  'w-full min-h-11 px-4 py-2.5 rounded-xl text-sm font-medium text-center border transition-colors motion-reduce:transition-none';
const FILTER_OPTION_IDLE =
  `${FILTER_OPTION_BASE} border-slate-200/60 text-slate-700 hover:bg-slate-50`;
const FILTER_OPTION_SELECTED =
  `${FILTER_OPTION_BASE} border-sky-100 bg-sky-50 text-sky-900`;
const FILTER_MODAL_CLOSE =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-50 hover:text-slate-600 motion-reduce:transition-none';

function formatTimeHm(value) {
  return value ? String(value).slice(0, 5) : '';
}

function YourShiftsThisWeek({ days, onDayTap }) {
  return (
    <div className="card-modern overflow-hidden">
      <div className="px-4 pb-2 pt-4">
        <h2 className="text-base font-bold tracking-tight text-charcoal">
          Your shifts this week
        </h2>
      </div>
      {days.length === 0 ? (
        <p className="px-4 pb-4 text-center text-sm text-slate-500">
          No shifts for you this week. Try another week or location filter.
        </p>
      ) : (
        <div className="divide-y divide-slate-100 pb-2">
          {days.map((day) => {
            const firstSlot = day.slots[0];
            const location = (firstSlot.location || '').trim();
            const timeText = `${formatTimeHm(firstSlot.start_time)} - ${formatTimeHm(firstSlot.end_time)}`;
            const hasTask = day.slots.some((slot) => Boolean(slot.task && String(slot.task).trim()));
            const dayAttendanceLabel = day.slots
              .map((slot) => attendanceLabel(slot.attendanceStatus))
              .find(Boolean);

            return (
              <button
                key={day.dateStr}
                type="button"
                onClick={() => onDayTap(day.dateStr)}
                className="flex min-h-11 w-full items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-slate-50"
              >
                <span className="w-[5.5rem] shrink-0 text-sm font-semibold text-charcoal">
                  {format(day.dateObj, 'EEEE')}
                </span>
                <span className="w-10 shrink-0 text-sm font-semibold text-charcoal">
                  {format(day.dateObj, 'do')}
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-1">
                  {location ? (
                    <>
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden />
                      <span className="truncate text-sm font-semibold text-charcoal">
                        {location}
                      </span>
                    </>
                  ) : null}
                </span>
                <span className="shrink-0 text-sm font-semibold text-charcoal">
                  {timeText}
                </span>
                {hasTask ? (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" aria-hidden />
                ) : null}
                {dayAttendanceLabel ? (
                  <span className="shrink-0 text-xs font-bold text-rose-700">
                    {dayAttendanceLabel}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

YourShiftsThisWeek.propTypes = {
  days: PropTypes.arrayOf(PropTypes.shape({
    dateStr: PropTypes.string.isRequired,
    dateObj: PropTypes.instanceOf(Date).isRequired,
    slots: PropTypes.arrayOf(PropTypes.object).isRequired,
  })).isRequired,
  onDayTap: PropTypes.func.isRequired,
};

const WeeklyRotaPage = () => {
  const { user } = useAuth();
  const { isAdmin } = useNotifications();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [weekStart, setWeekStart] = useState(() => getWeekStart(londonWallDate()));
  const [dailyRotaData, setDailyRotaData] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [expandedDayMobile, setExpandedDayMobile] = useState(null);
  const [selectedLocation, setSelectedLocation] = useState('Rugby');
  const [digestMineOnly, setDigestMineOnly] = useState(false);
  const [selectedShiftType, setSelectedShiftType] = useState(() => {
    const savedShift = safeLocalStorage.getItem('weekly_rota_shift_type');
    return savedShift || 'all';
  });
  const [locations, setLocations] = useState([]);
  const dayRefs = useRef({});
  const appliedDigestWeekRef = useRef(null);
  const [showWeekModal, setShowWeekModal] = useState(false);
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [attendanceBySlotId, setAttendanceBySlotId] = useState({});
  const [attendanceModalSlot, setAttendanceModalSlot] = useState(null);
  const [attendanceSaving, setAttendanceSaving] = useState(false);
  const [showBlockedRemovalModal, setShowBlockedRemovalModal] = useState(false);
  const [pendingAttendanceDeepLink, setPendingAttendanceDeepLink] = useState(null);
  const pendingAttendanceAfterBlockRef = useRef(null);
  const removalAfterAttendanceRef = useRef(false);
  const deepLinkHandledRef = useRef(false);
  const isDesktop = useIsDesktop();
  const [filterHost, setFilterHost] = useState(null);
  const isAnyModalOpen =
    showWeekModal ||
    showLocationModal ||
    showShiftModal ||
    !!attendanceModalSlot ||
    showBlockedRemovalModal;

  useLayoutEffect(() => {
    if (!isDesktop) {
      setFilterHost(null);
      return undefined;
    }
    setFilterHost(document.getElementById('my-rota-desktop-filters'));
    return undefined;
  }, [isDesktop]);

  // Lock background scroll while any modal is open.
  // Always clear on unlock (do not restore captured values) so a nested Modal.jsx
  // body-overflow cleanup cannot leave html/touch-action permanently locked.
  useEffect(() => {
    if (typeof document === 'undefined' || !isAnyModalOpen) return undefined;

    const { body, documentElement } = document;
    body.style.overflow = 'hidden';
    documentElement.style.overflow = 'hidden';
    body.style.touchAction = 'none';

    return () => {
      body.style.overflow = '';
      documentElement.style.overflow = '';
      body.style.touchAction = '';
    };
  }, [isAnyModalOpen]);

  // After changing expanded day on mobile, align the selected day just below the sticky header
  // When closing (expandedDayMobile becomes null), scroll back to top
  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth >= 768) return;
    
    // If closing expanded day (null), scroll to top
    if (!expandedDayMobile) {
      const timer = setTimeout(() => {
        requestAnimationFrame(() => {
          try {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } catch {
            window.scrollTo(0, 0);
          }
        });
      }, 360);
      return () => clearTimeout(timer);
    }
    
    // If opening a day, scroll to it
    const el = dayRefs.current[expandedDayMobile];
    if (!el) return;
    
    const nav = document.getElementById('weekly-top-nav');
    const headerHeight = nav ? nav.getBoundingClientRect().height : 64;
    const scrollToTarget = () => {
      requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect();
        const extraGap = 8;
        const targetY = Math.max(0, window.scrollY + rect.top - headerHeight - extraGap);
        try {
          window.scrollTo({ top: targetY, behavior: 'smooth' });
        } catch {
          window.scrollTo(0, targetY);
        }
      });
    };
    const timer = setTimeout(scrollToTarget, 360);
    return () => clearTimeout(timer);
  }, [expandedDayMobile]);

  useEffect(() => {
    const week = readDigestWeekParam(searchParams);
    const mine = searchParams.get('mine') === '1';
    setDigestMineOnly(mine);
    if (!week) {
      appliedDigestWeekRef.current = null;
    } else if (shouldApplyDigestWeek(week, appliedDigestWeekRef.current)) {
      appliedDigestWeekRef.current = week;
      setWeekStart(getWeekStart(parseISO(week)));
    }
    if (mine) {
      setSelectedShiftType('all');
    }
  }, [searchParams]);

  const clearDigestWeekFromUrl = useCallback(() => {
    if (!readDigestWeekParam(searchParams) && searchParams.get('mine') !== '1') {
      return;
    }
    const next = searchParamsWithoutDigestFilters(searchParams, {
      dropMine: false,
      dropWeek: true,
    });
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // Deep-link from rota planner when silent remove is blocked (<12h / active shift)
  useEffect(() => {
    if (deepLinkHandledRef.current) return;
    const openAttendance = searchParams.get('openAttendance');
    if (openAttendance !== '1') return;

    const date = searchParams.get('date');
    const location = searchParams.get('location');
    const userId = searchParams.get('userId');
    const startTime = searchParams.get('startTime');
    const endTime = searchParams.get('endTime');
    const shiftType = searchParams.get('shiftType');
    const blockedRemoval = searchParams.get('blockedRemoval') === '1';

    deepLinkHandledRef.current = true;

    if (date) {
      try {
        setWeekStart(getWeekStart(parseISO(date)));
        setExpandedDayMobile(date);
      } catch {
        // ignore bad date
      }
    }
    if (location) {
      setSelectedLocation(location);
      safeLocalStorage.setItem('weekly_rota_location', location);
    }
    setSelectedShiftType('all');

    setPendingAttendanceDeepLink({
      date,
      location,
      userId,
      startTime,
      endTime,
      shiftType,
      blockedRemoval,
    });

    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  // After rota data loads, open the matching person for tracked absence
  useEffect(() => {
    if (!pendingAttendanceDeepLink || loading) return;
    const {
      date,
      userId,
      startTime,
      endTime,
      shiftType,
      blockedRemoval,
    } = pendingAttendanceDeepLink;

    const daySlots = (date && dailyRotaData[date]) || [];
    const match = daySlots.find((slot) => {
      if (userId && String(slot.user_id) !== String(userId)) return false;
      if (shiftType && String(slot.shift_type || '').toLowerCase() !== String(shiftType).toLowerCase()) {
        return false;
      }
      if (startTime && String(slot.start_time || '').slice(0, 5) !== String(startTime).slice(0, 5)) {
        return false;
      }
      if (endTime && String(slot.end_time || '').slice(0, 5) !== String(endTime).slice(0, 5)) {
        return false;
      }
      return Boolean(slot.profiles);
    }) || daySlots.find((slot) => userId && String(slot.user_id) === String(userId) && slot.profiles);

    if (blockedRemoval) {
      pendingAttendanceAfterBlockRef.current = match || null;
      removalAfterAttendanceRef.current = Boolean(match);
      setShowBlockedRemovalModal(true);
      if (!match && userId) {
        toast.warning('Could not find that person on My Rota for this filter. Pick them from the list.');
      }
    } else if (match) {
      removalAfterAttendanceRef.current = false;
      setAttendanceModalSlot(match);
    } else if (userId) {
      removalAfterAttendanceRef.current = false;
      toast.warning('Could not find that person on My Rota for this filter. Pick them from the list.');
    }

    setPendingAttendanceDeepLink(null);
  }, [pendingAttendanceDeepLink, loading, dailyRotaData, toast]);

  // Close "Removal blocked" first so scroll unlock runs, then open mark attendance.
  // Opening both in one update kept isAnyModalOpen true and desynced Modal.jsx vs page lock.
  const handleBlockedRemovalClose = useCallback(() => {
    setShowBlockedRemovalModal(false);
  }, []);

  useEffect(() => {
    if (showBlockedRemovalModal) return;
    const pending = pendingAttendanceAfterBlockRef.current;
    if (!pending) return;
    pendingAttendanceAfterBlockRef.current = null;
    setAttendanceModalSlot(pending);
  }, [showBlockedRemovalModal]);

  // Fetch available locations from database - only once on mount
  useEffect(() => {
    const fetchLocations = async () => {
      try {
        const { data, error } = await supabase
          .from('locations')
          .select('id, name')
          .eq('is_active', true)
          .order('name');
        
        if (error) throw error;
        
        if (data && data.length > 0) {
          setLocations(data);
          
          // Prefer deep-link location already applied; else saved / first
          const savedLocation = safeLocalStorage.getItem('weekly_rota_location');
          setSelectedLocation((current) => {
            if (current && data.some((loc) => loc.name === current)) return current;
            if (savedLocation && data.some((loc) => loc.name === savedLocation)) {
              return savedLocation;
            }
            return data[0].name;
          });
        } else {
          setLocations([]);
        }
      } catch (error) {
        // A hardcoded fallback would offer hub names that no longer match the
        // database, and every rota lookup compares the name verbatim.
        console.error('Error fetching locations:', error);
        setLocations([]);
      }
    };

    fetchLocations();
  }, []); // Only run once on mount

  // Save selected location when it changes (debounced)
  useEffect(() => {
    const timer = setTimeout(() => {
      safeLocalStorage.setItem('weekly_rota_location', selectedLocation);
    }, 100);
    return () => clearTimeout(timer);
  }, [selectedLocation]);

  // Save selected shift type when it changes (debounced)
  useEffect(() => {
    const timer = setTimeout(() => {
      safeLocalStorage.setItem('weekly_rota_shift_type', selectedShiftType);
    }, 100);
    return () => clearTimeout(timer);
  }, [selectedShiftType]);

  // Memoized sort function to avoid recreating it on every render
  const sortSlots = useCallback((slots) => {
    return slots.sort((a, b) => {
      // First sort by start_time
      const startTimeCompare = a.start_time.localeCompare(b.start_time);
      if (startTimeCompare !== 0) return startTimeCompare;
      
      // If start_times are equal, sort by end_time
      const endTimeCompare = a.end_time.localeCompare(b.end_time);
      if (endTimeCompare !== 0) return endTimeCompare;
      
      // If both times are equal, sort alphabetically by name
      const aName = a.profiles ? `${a.profiles.first_name} ${a.profiles.last_name}` : '';
      const bName = b.profiles ? `${b.profiles.first_name} ${b.profiles.last_name}` : '';
      return aName.localeCompare(bName);
    });
  }, []);

  useEffect(() => {
    const fetchFullRota = async () => {
      if (!user) return;
      setLoading(true);
      setError(null);
      try {
        const start = format(weekStart, 'yyyy-MM-dd');
        const end = format(addDays(weekStart, 6), 'yyyy-MM-dd');

        // Set up the base query with date range and location
        let query = supabase
          .from('scheduled_rota')
          .select(`
            id,
            date,
            shift_type,
            location,
            start_time,
            end_time,
            user_id,
            task
          `)
          .gte('date', start)
          .lte('date', end);

        if (!digestMineOnly) {
          query = query.eq('location', selectedLocation);
        } else if (user?.id) {
          query = query.eq('user_id', user.id);
        }

        // Add shift type filter if not 'all'
        if (!digestMineOnly && selectedShiftType !== 'all') {
          query = query.eq('shift_type', selectedShiftType);
        }

        const { data: rotaData, error: rotaError } = await query;

        if (rotaError) throw rotaError;

        // 2) Fetch profiles for all unique user_ids in the rota
        const userIds = [...new Set(rotaData.map(r => r.user_id).filter(Boolean))];
        let profilesMap = {};
        if (userIds.length) {
          const { data: profilesData, error: profilesError } = await supabase
            .from('profiles')
            .select('id, first_name, last_name')
            .in('id', userIds);
          if (profilesError) throw profilesError;

          profilesMap = profilesData.reduce((acc, prof) => {
            acc[prof.id] = prof;
            return acc;
          }, {});
        }

        // 3) Attach profile data to each rota entry
        const rotaWithProfiles = rotaData.map(slot => ({
          ...slot,
          profiles: profilesMap[slot.user_id] || null,
        }));
        
        // DEDUPLICATE: Remove duplicate entries (same user_id, date, start_time, end_time)
        const uniqueSlots = [];
        const seenKeys = new Set();
        
        rotaWithProfiles.forEach(slot => {
          // Create unique key from user_id, date, start_time, end_time
          const key = `${slot.user_id}-${slot.date}-${slot.start_time}-${slot.end_time}`;
          
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            uniqueSlots.push(slot);
          }
        });

        // 4) Group all fetched slots by date
        const grouped = {};
        uniqueSlots.forEach((slot) => {
          if (!grouped[slot.date]) grouped[slot.date] = [];
          grouped[slot.date].push(slot);
        });
        
        // Sort slots within each day - using callback to avoid recreation
        for (const date in grouped) {
          sortSlots(grouped[date]);
        }
        
        setDailyRotaData(grouped);

        if (uniqueSlots.length > 0) {
          const slotIds = uniqueSlots.map(s => s.id);
          const { data: attendanceData } = await supabase
            .from('attendance')
            .select('scheduled_rota_id, status')
            .in('scheduled_rota_id', slotIds);
          const bySlot = {};
          (attendanceData || []).forEach((r) => {
            bySlot[r.scheduled_rota_id] = { status: r.status };
          });
          const markedIds = Object.keys(bySlot);
          if (isAdmin && markedIds.length > 0) {
            const { data: notesData, error: notesError } = await supabase
              .from('attendance_notes')
              .select('scheduled_rota_id, note')
              .in('scheduled_rota_id', markedIds);
            if (notesError) console.warn('Could not load attendance notes:', notesError);
            (notesData || []).forEach((n) => {
              if (bySlot[n.scheduled_rota_id]) bySlot[n.scheduled_rota_id].note = n.note;
            });
          }
          setAttendanceBySlotId(bySlot);
        } else {
          setAttendanceBySlotId({});
        }
      } catch (e) {
        console.error('Error fetching full rota:', e);
        setError(`Failed to load rota: ${e.message || 'Unknown error. Check permissions or connection.'}`);
      } finally {
        setLoading(false);
      }
    };

    fetchFullRota();
  }, [weekStart, user, selectedLocation, selectedShiftType, sortSlots, isAdmin, digestMineOnly]);

  // Format time from HH:MM:SS to HH:MM - memoized
  const fmtTime = useCallback((t) => (t ? t.slice(0, 5) : ''), []);

  const yourShiftDays = useMemo(() => {
    if (!user?.id) return [];
    const todayYmd = toLocalYmd(new Date());
    const currentWeekStartYmd = format(getWeekStart(londonWallDate()), 'yyyy-MM-dd');
    const viewingCurrentWeek = format(weekStart, 'yyyy-MM-dd') === currentWeekStartYmd;
    const days = [];
    for (let index = 0; index < 7; index += 1) {
      const dateObj = addDays(weekStart, index);
      const dateStr = format(dateObj, 'yyyy-MM-dd');
      // Current week home/My Rota card: hide days that already passed (e.g. Sat/Sun).
      if (viewingCurrentWeek && dateStr < todayYmd) continue;
      const slots = (dailyRotaData[dateStr] || [])
        .filter((slot) => slot.user_id === user.id && slot.profiles)
        .map((slot) => ({
          ...slot,
          attendanceStatus: attendanceBySlotId[slot.id]?.status ?? null,
        }))
        .sort((a, b) => {
          const startCompare = (a.start_time || '').localeCompare(b.start_time || '');
          if (startCompare !== 0) return startCompare;
          return (a.end_time || '').localeCompare(b.end_time || '');
        });
      if (slots.length > 0) {
        days.push({ dateStr, dateObj, slots });
      }
    }
    return days;
  }, [attendanceBySlotId, dailyRotaData, user?.id, weekStart]);

  const handleYourShiftDayTap = useCallback((dateStr) => {
    setExpandedDayMobile(dateStr);
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      requestAnimationFrame(() => {
        dayRefs.current[dateStr]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, []);

  // Memoized handlers for modals
  const handlePreviousWeek = useCallback(() => {
    setWeekStart(prev => addDays(prev, -7));
    clearDigestWeekFromUrl();
    setShowWeekModal(false);
  }, [clearDigestWeekFromUrl]);

  const handleCurrentWeek = useCallback(() => {
    setWeekStart(getWeekStart(londonWallDate()));
    clearDigestWeekFromUrl();
    setShowWeekModal(false);
  }, [clearDigestWeekFromUrl]);

  const handleNextWeek = useCallback(() => {
    setWeekStart((prev) => addDays(prev, 7));
    clearDigestWeekFromUrl();
    setShowWeekModal(false);
  }, [clearDigestWeekFromUrl]);

  const clearDigestMineOnly = useCallback(() => {
    setDigestMineOnly(false);
    if (searchParams.get('mine') !== '1' && !readDigestWeekParam(searchParams)) {
      return;
    }
    const next = searchParamsWithoutDigestFilters(searchParams);
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const handleLocationChange = useCallback((locationName) => {
    setSelectedLocation(locationName);
    clearDigestMineOnly();
    setShowLocationModal(false);
  }, [clearDigestMineOnly]);

  const handleShiftTypeChange = useCallback((shiftType) => {
    setSelectedShiftType(shiftType);
    clearDigestMineOnly();
    setShowShiftModal(false);
  }, [clearDigestMineOnly]);

  const handleAttendanceSlotClick = useCallback((slot) => {
    setAttendanceModalSlot(slot);
  }, []);

  const handleAttendanceModalClose = useCallback(() => {
    removalAfterAttendanceRef.current = false;
    setAttendanceModalSlot(null);
  }, []);

  const handleAttendanceSave = useCallback(async (status, note = '') => {
    if (!attendanceModalSlot || !user) return;
    setAttendanceSaving(true);
    const slot = attendanceModalSlot;
    const slotId = slot.id;
    // My Rota tracked removal: no-show / sick / other always unassign (same outcome as
    // planner deep-link). Clear (Present) only drops the attendance row.
    const shouldRemoveFromRota =
      removalAfterAttendanceRef.current || shouldUnassignAfterAttendance(status);
    try {
      if (status === null) {
        const { error: delError } = await supabase
          .from('attendance')
          .delete()
          .eq('scheduled_rota_id', slotId);
        if (delError) throw delError;
        setAttendanceBySlotId((prev) => {
          const next = { ...prev };
          delete next[slotId];
          return next;
        });
        removalAfterAttendanceRef.current = false;
      } else {
        const snapshot = {
          scheduled_rota_id: slotId,
          status,
          recorded_by: user.id,
          user_id: slot.user_id || null,
          date: slot.date || null,
          location: slot.location || null,
          shift_type: slot.shift_type || null,
          start_time: slot.start_time || null,
          end_time: slot.end_time || null,
        };

        const { data: attRow, error: upsertError } = await supabase
          .from('attendance')
          .upsert(snapshot, { onConflict: 'scheduled_rota_id' })
          .select('id')
          .single();
        if (upsertError) throw upsertError;

        const attendanceId = attRow?.id;
        if (attendanceId) {
          const { error: noteError } = note
            ? await supabase
              .from('attendance_notes')
              .upsert(
                {
                  attendance_id: attendanceId,
                  scheduled_rota_id: slotId,
                  note,
                  updated_by: user.id,
                  updated_at: new Date().toISOString(),
                },
                { onConflict: 'attendance_id' }
              )
            : await supabase.from('attendance_notes').delete().eq('attendance_id', attendanceId);
          if (noteError) throw noteError;
        }

        if (shouldRemoveFromRota && slot.user_id) {
          const { error: unassignError } = await supabase
            .from('scheduled_rota')
            .delete()
            .eq('id', slotId)
            .eq('user_id', slot.user_id);
          if (unassignError) throw unassignError;
          await releaseAssignedBreaks(supabase, {
            userId: slot.user_id,
            date: slot.date,
            shiftType: slot.shift_type,
            location: slot.location,
          });

          setDailyRotaData((prev) => {
            const daySlots = prev[slot.date];
            if (!daySlots) return prev;
            return {
              ...prev,
              [slot.date]: daySlots.filter((row) => row.id !== slotId),
            };
          });
          setAttendanceBySlotId((prev) => {
            const next = { ...prev };
            delete next[slotId];
            return next;
          });
          toast.success('Attendance saved and person removed from this rota slot.');
        } else {
          setAttendanceBySlotId((prev) => ({
            ...prev,
            [slotId]: note ? { status, note } : { status },
          }));
          toast.success('Attendance saved.');
        }
        removalAfterAttendanceRef.current = false;
      }
      setAttendanceModalSlot(null);
    } catch (e) {
      console.error('Error saving attendance:', e);
      toast.error('Could not save attendance.');
    } finally {
      setAttendanceSaving(false);
    }
  }, [attendanceModalSlot, user, toast]);

  // Component to render the details for an expanded day - Memoized for performance
  const DayDetails = React.memo(({ dateStr, isAdmin, attendanceBySlotId, onSlotClick }) => {
    const daySlots = useMemo(() => 
      (dailyRotaData[dateStr] || []).filter(slot => slot.profiles),
      [dateStr]
    );
    
    // Memoize sorted slots to avoid re-sorting on every render
    const sortedSlots = useMemo(() => {
      return [...daySlots].sort((a, b) => {
        // First sort by start_time
        const startTimeCompare = a.start_time.localeCompare(b.start_time);
        if (startTimeCompare !== 0) return startTimeCompare;
        
        // If start_times are equal, sort by end_time
        const endTimeCompare = a.end_time.localeCompare(b.end_time);
        if (endTimeCompare !== 0) return endTimeCompare;
        
        // If both times are equal, sort alphabetically by name
        const aName = a.profiles ? `${a.profiles.first_name} ${a.profiles.last_name}` : '';
        const bName = b.profiles ? `${b.profiles.first_name} ${b.profiles.last_name}` : '';
        return aName.localeCompare(bName);
      });
    }, [daySlots]);
    
    const slotsByShiftType = useMemo(() => ({
      day: sortedSlots.filter(s => s.shift_type === 'day'),
      afternoon: sortedSlots.filter(s => s.shift_type === 'afternoon'),
      night: sortedSlots.filter(s => s.shift_type === 'night')
    }), [sortedSlots]);

    if (daySlots.length === 0) {
      return (
        <div className="p-3 text-center bg-slate-50/50 rounded-xl border border-slate-200/60">
          <p className="text-slate-600 text-sm">No shifts scheduled</p>
        </div>
      );
    }

    return (
      <div className="space-y-3">
        {Object.entries(slotsByShiftType).map(([shiftType, slots]) => (
          <ShiftSection
            key={shiftType}
            shiftType={shiftType}
            slots={slots}
            isAdmin={isAdmin}
            attendanceBySlotId={attendanceBySlotId}
            onSlotClick={onSlotClick}
          />
        ))}
      </div>
    );
  });

  const ShiftSection = React.memo(({ shiftType, slots, isAdmin, attendanceBySlotId, onSlotClick }) => {
    const { slotsByStartTime, sortedStartTimes } = useMemo(() => {
      const grouped = {};
      slots.forEach(slot => {
        const startTime = fmtTime(slot.start_time);
        if (!grouped[startTime]) {
          grouped[startTime] = [];
        }
        grouped[startTime].push(slot);
      });

      return {
        slotsByStartTime: grouped,
        sortedStartTimes: Object.keys(grouped).sort()
      };
    }, [slots]);

    if (slots.length === 0) return null;

    const config = SHIFT_SECTION_CONFIG[shiftType];
    const presentCount = slots.filter(s => !attendanceBySlotId?.[s.id]).length;

    return (
      <div>
        <div className="flex items-center justify-between px-1 pb-1.5 md:hidden">
          <div className="flex items-center gap-1.5">
            {config.icon}
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">{config.title}</h4>
          </div>
          <span className="text-xs font-medium tabular-nums text-slate-400">{presentCount}</span>
        </div>

        <div className={`overflow-hidden rounded-xl border ${config.surface}`}>
          {sortedStartTimes.map((startTime) => {
            const timeSlots = slotsByStartTime[startTime];
            // All slots with the same start time share the end time of the first one
            const endTime = fmtTime(timeSlots[0].end_time);

            return (
              <div key={startTime}>
                <div className="flex items-center gap-2 px-2.5 pt-2 pb-1">
                  <span className="h-px flex-1 bg-slate-200/70" />
                  <span className="text-xs font-semibold tabular-nums text-slate-500">
                    {startTime} - {endTime}
                  </span>
                  <span className="h-px flex-1 bg-slate-200/70" />
                </div>

                {/* List of employees for this start time */}
                <ul className="divide-y divide-slate-100">
                  {timeSlots.map((slot) => {
                    const isCurrentUser = slot.user_id === user?.id;
                    const attendanceStatus = attendanceBySlotId?.[slot.id]?.status;
                    const attendanceNote = isAdmin ? attendanceBySlotId?.[slot.id]?.note : null;
                    const rowClass = `w-full p-2 text-center transition-colors ${isAdmin ? 'hover:bg-slate-50' : ''} ${isCurrentUser ? 'bg-amber-50/60 border-l-2 border-l-amber-500' : !isAdmin ? 'hover:bg-slate-50' : ''}`;
                    const rowBody = (
                        <div className="flex flex-col items-center">
                          <div className="text-center">
                            <span className={`text-sm font-medium ${isCurrentUser ? 'text-amber-900' : 'text-charcoal'}`}>
                              {slot.profiles?.first_name || ''} {slot.profiles?.last_name || 'Unknown User'}
                            </span>
                            {attendanceStatus && (
                              <span className="ml-1.5 text-xs px-1.5 py-0.5 rounded-full font-medium bg-rose-50/80 text-rose-700 border border-rose-200/60">
                                {attendanceLabel(attendanceStatus)}
                              </span>
                            )}
                            {isCurrentUser && (
                              <span className="ml-1.5 text-xs bg-amber-50 text-amber-800 px-1.5 py-0.5 rounded-full uppercase font-semibold border border-amber-200/60">
                                You
                              </span>
                            )}
                          </div>
                          {attendanceNote && (
                            <p className="mt-0.5 max-w-full truncate text-xs text-slate-500" title={attendanceNote}>
                              {attendanceNote}
                            </p>
                          )}

                          {slot.task && (
                            <span className="inline-flex items-center text-xs text-rose-700 bg-rose-50/80 border border-rose-200/60 px-2 py-0.5 rounded-full mt-1">
                              <span className="w-1.5 h-1.5 bg-rose-500 rounded-full mr-1" aria-hidden />
                              {slot.task}
                            </span>
                          )}
                        </div>
                    );
                    return (
                      <li key={slot.id} className="list-none">
                        {isAdmin ? (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); onSlotClick?.(slot); }}
                            className={rowClass}
                          >
                            {rowBody}
                          </button>
                        ) : (
                          <div className={rowClass}>{rowBody}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
    );
  });

  ShiftSection.displayName = 'ShiftSection';
  ShiftSection.propTypes = {
    shiftType: PropTypes.oneOf(['day', 'afternoon', 'night']).isRequired,
    slots: PropTypes.array.isRequired,
    isAdmin: PropTypes.bool,
    attendanceBySlotId: PropTypes.object,
    onSlotClick: PropTypes.func,
  };

  DayDetails.displayName = 'DayDetails';
  DayDetails.propTypes = {
    dateStr: PropTypes.string.isRequired,
    isAdmin: PropTypes.bool,
    attendanceBySlotId: PropTypes.object,
    onSlotClick: PropTypes.func,
  };

  // Memoized Day Card Component
  const DayCard = React.memo(({ 
    dateObj, 
    dateStr, 
    isWeekend, 
    isToday, 
    dayData, 
    userHasShift, 
    isExpanded,
    onHeaderClick,
    setRef,
    isAdmin,
    attendanceBySlotId,
    onAttendanceSlotClick
  }) => {
    return (
      <div
        key={dateStr}
        className={`
          card-modern
          ${isToday ? 'ring-2 ring-blue-500 ring-offset-2 shadow-lg' : ''} 
          ${isWeekend ? 'bg-slate-50/50' : ''}
          ${userHasShift ? 'border-l-2 border-l-blue-500' : ''}
          relative
          scroll-mt-28 md:scroll-mt-32
          transition-shadow hover:shadow-xl motion-reduce:transition-none
        `}
        ref={setRef}
      >
        {/* Day Header - Sticky on mobile; button exposes expand state for PWA accordion */}
        <button
          type="button"
          className={`
            relative w-full text-left
            p-2.5 md:p-2
            border-b border-slate-200/60
            bg-gradient-to-r from-slate-50 via-blue-50/30 to-slate-50
            flex flex-col gap-1.5
            sticky top-0 z-10
            ${userHasShift ? 'bg-gradient-to-r from-slate-50 via-blue-50/50 to-slate-50' : ''}
            ${isToday ? 'bg-gradient-to-r from-blue-50/80 via-blue-50 to-blue-50/80' : ''}
          `}
          onClick={onHeaderClick}
          aria-expanded={isExpanded}
          aria-label={`${format(dateObj, 'EEEE')} ${format(dateObj, 'do')}${isExpanded ? ', expanded' : ', collapsed'}`}
        >
          <div className="relative flex items-center justify-center w-full min-h-11">
            <h3 className="text-sm md:text-base font-semibold text-charcoal uppercase tracking-wide leading-tight text-center">
              {format(dateObj, 'EEEE').toUpperCase()} {format(dateObj, 'do').toUpperCase()}
            </h3>
            <span className="md:hidden absolute right-0 top-1/2 -translate-y-1/2 flex h-11 w-11 flex-shrink-0 items-center justify-center">
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200/60 bg-white">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className={`h-4 w-4 text-slate-600 transition-transform duration-200 motion-reduce:transition-none ${isExpanded ? 'rotate-180' : 'rotate-0'}`}
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  aria-hidden
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </span>
            </span>
          </div>
          
          {/* Bottom row: Shift badges in horizontal layout */}
          {dayData.length > 0 ? (
            <div className="flex flex-row flex-wrap items-center justify-center gap-1 w-full">
              {(() => {
                const presentSlots = dayData.filter(slot => slot.profiles && !attendanceBySlotId?.[slot.id]);
                const shiftCounts = {
                  day: presentSlots.filter(s => s.shift_type === 'day').length,
                  afternoon: presentSlots.filter(s => s.shift_type === 'afternoon').length,
                  night: presentSlots.filter(s => s.shift_type === 'night').length
                };
                return (
                  <>
                    {shiftCounts.day > 0 && (
                      <span className="inline-flex items-center text-xs bg-amber-50 text-amber-800 px-1.5 py-0.5 rounded-full border border-amber-200/60 font-medium">
                        <Sun className="h-2.5 w-2.5 mr-0.5 flex-shrink-0" aria-hidden />
                        <span className="sr-only">Day </span>
                        {shiftCounts.day}
                      </span>
                    )}
                    {shiftCounts.afternoon > 0 && (
                      <span className="inline-flex items-center text-xs bg-orange-50 text-orange-800 px-1.5 py-0.5 rounded-full border border-orange-200/60 font-medium">
                        <Cloud className="h-2.5 w-2.5 mr-0.5 flex-shrink-0" aria-hidden />
                        <span className="sr-only">Afternoon </span>
                        {shiftCounts.afternoon}
                      </span>
                    )}
                    {shiftCounts.night > 0 && (
                      <span className="inline-flex items-center text-xs bg-blue-50 text-blue-800 px-1.5 py-0.5 rounded-full border border-blue-200/60 font-medium">
                        <Moon className="h-2.5 w-2.5 mr-0.5 flex-shrink-0" aria-hidden />
                        <span className="sr-only">Night </span>
                        {shiftCounts.night}
                      </span>
                    )}
                  </>
                );
              })()}
            </div>
          ) : null}
        </button>
        
        {/* Mobile accordion details — mount only when expanded to cut DOM + AT noise */}
        {isExpanded ? (
          <div className="overflow-auto md:hidden transition-[max-height,opacity] duration-200 motion-reduce:transition-none">
            <div className="p-2.5">
              <DayDetails dateStr={dateStr} isAdmin={isAdmin} attendanceBySlotId={attendanceBySlotId} onSlotClick={onAttendanceSlotClick} />
            </div>
          </div>
        ) : null}

        {/* Desktop week grid — skip mount on narrow viewports */}
        {isDesktop ? (
          <div className="p-2.5 md:p-2">
            <DayDetails dateStr={dateStr} isAdmin={isAdmin} attendanceBySlotId={attendanceBySlotId} onSlotClick={onAttendanceSlotClick} />
          </div>
        ) : null}
      </div>
    );
  });

  DayCard.displayName = 'DayCard';
  DayCard.propTypes = {
    dateObj: PropTypes.instanceOf(Date).isRequired,
    dateStr: PropTypes.string.isRequired,
    isWeekend: PropTypes.bool.isRequired,
    isToday: PropTypes.bool.isRequired,
    dayData: PropTypes.array.isRequired,
    userHasShift: PropTypes.bool.isRequired,
    isExpanded: PropTypes.bool.isRequired,
    onHeaderClick: PropTypes.func.isRequired,
    setRef: PropTypes.func.isRequired,
    isAdmin: PropTypes.bool,
    attendanceBySlotId: PropTypes.object,
    onAttendanceSlotClick: PropTypes.func,
  };

  // Skeleton loading component
  const SkeletonDay = () => (
    <div className="bg-white/90 backdrop-blur-sm rounded-2xl shadow-lg overflow-hidden border border-slate-200/60 animate-pulse">
      {/* Header skeleton - date line + horizontal badges */}
      <div className="p-2.5 md:p-2 border-b border-slate-200/60 bg-slate-50">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <div className="h-4 w-28 bg-slate-200 rounded" />
            <div className="md:hidden w-7 h-7 rounded-full bg-slate-200" />
          </div>
          <div className="flex flex-row gap-1">
            <div className="h-5 w-10 bg-slate-200 rounded-full" />
            <div className="h-5 w-10 bg-slate-200 rounded-full" />
          </div>
        </div>
      </div>
      
      {/* Content skeleton - visible on desktop, hidden on mobile */}
      <div className="hidden md:block p-2.5 md:p-2 space-y-2.5">
        {/* Time group skeleton */}
        <div className="space-y-1.5">
          <div className="h-8 bg-slate-50 rounded" />
          <div className="space-y-1">
            <div className="h-10 bg-slate-50/50 rounded" />
            <div className="h-10 bg-slate-50/50 rounded" />
            <div className="h-10 bg-slate-50/50 rounded" />
          </div>
        </div>
      </div>
    </div>
  );

  const shiftFilterLabel = selectedShiftType === 'all' ? 'All'
    : selectedShiftType === 'day' ? 'Day'
    : selectedShiftType === 'afternoon' ? 'Afternoon'
    : 'Night';

  const isViewingCurrentWeek =
    format(weekStart, 'yyyy-MM-dd') === format(getWeekStart(londonWallDate()), 'yyyy-MM-dd');

  const desktopFilterPortal = filterHost ? createPortal(
    <>
      {[
        { label: 'Week', value: `Week ${getWeek(weekStart, { weekStartsOn: 6 })}`, onClick: () => setShowWeekModal(true), expanded: showWeekModal },
        { label: 'Location', value: selectedLocation || 'Hub', onClick: () => setShowLocationModal(true), expanded: showLocationModal },
        { label: 'Shift', value: shiftFilterLabel, onClick: () => setShowShiftModal(true), expanded: showShiftModal },
      ].map((item) => (
        <button
          key={item.label}
          type="button"
          onClick={item.onClick}
          aria-label={`${item.label}: ${item.value}`}
          aria-haspopup="dialog"
          aria-expanded={item.expanded}
          className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 py-2 text-left hover:bg-slate-50"
        >
          <span className="text-sm font-medium text-slate-700">{item.value}</span>
          <ChevronDown className="h-3.5 w-3.5 text-slate-400" strokeWidth={1.75} aria-hidden />
        </button>
      ))}
    </>,
    filterHost,
  ) : null;

  if (loading) {
    return (
      <>
        {desktopFilterPortal}
        {/* Navigation skeleton */}
        <div className="sticky top-0 z-20 bg-white/80 backdrop-blur-md border-b border-slate-200/60 pt-safe md:hidden">
          <div className="w-full px-4 py-3 md:px-6 md:py-3.5">
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
              <div className="min-h-11 bg-slate-200 rounded-xl animate-pulse min-w-0 motion-reduce:animate-none" />
              <div className="min-h-11 bg-slate-200 rounded-xl animate-pulse min-w-0 motion-reduce:animate-none" />
              <div className="min-h-11 bg-slate-200 rounded-xl animate-pulse min-w-0 motion-reduce:animate-none" />
            </div>
          </div>
        </div>

        <div className="h-full overflow-y-auto bg-transparent px-4 py-6 md:px-6 pb-6">
          <div className="w-full space-y-6 min-h-screen">
          {/* Skeleton grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-7 gap-3 md:gap-2 mt-2">
            {Array.from({ length: 7 }).map((_, index) => (
              <SkeletonDay key={index} />
            ))}
          </div>
        </div>
        </div>
      </>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-transparent px-4">
        <div className="glass-card p-6 max-w-md w-full shadow-sm">
          <h3 className="text-xl font-bold mb-3 flex items-center text-charcoal">
            <AlertCircle className="h-5 w-5 mr-2 text-red-500" />
            Error Loading Rota
          </h3>
          <p className="mb-5 text-slate-600 text-sm">{error}</p>
          <div className="flex flex-wrap gap-2">
            <button 
              onClick={() => window.location.reload()}
              className="btn-primary flex-1 flex items-center justify-center"
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {desktopFilterPortal}
      {/* Week Navigation */}
      <div id="weekly-top-nav" className="sticky top-0 z-30 bg-white/80 backdrop-blur-md border-b border-slate-200/60 pt-safe md:hidden">
        <div className="w-full px-4 py-3 md:px-6 md:py-3.5 flex items-stretch gap-1.5 sm:gap-2">
          <div className="grid min-w-0 flex-1 grid-cols-3 gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setShowWeekModal(true)}
              aria-haspopup="dialog"
              aria-expanded={showWeekModal}
              aria-label={`Week ${getWeek(weekStart, { weekStartsOn: 6 })}`}
              className={FILTER_CHIP_WEEK}
            >
              Week {getWeek(weekStart, { weekStartsOn: 6 })}
            </button>

            <button
              type="button"
              onClick={() => setShowLocationModal(true)}
              aria-haspopup="dialog"
              aria-expanded={showLocationModal}
              aria-label={`Location ${selectedLocation || 'Hub'}`}
              className={`${FILTER_CHIP_LOCATION} truncate`}
            >
              <span className="min-w-0 truncate">{selectedLocation || 'Hub'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowShiftModal(true)}
              aria-haspopup="dialog"
              aria-expanded={showShiftModal}
              aria-label={`Shift ${shiftFilterLabel}`}
              className={FILTER_CHIP_SHIFT}
            >
              {shiftFilterLabel}
            </button>
          </div>
        </div>
      </div>

      <div className="h-full overflow-y-auto bg-transparent px-4 py-6 md:px-6 pb-6">
        <div className="w-full space-y-6 min-h-screen">
        <YourShiftsThisWeek
          days={yourShiftDays}
          onDayTap={handleYourShiftDayTap}
        />
        {/* Week Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-7 gap-3 md:gap-2 mt-2">
          {/* Generate 7 days starting from weekStart */}
          {Array.from({ length: 7 }).map((_, index) => {
            const dateObj = addDays(weekStart, index);
            const dateStr = format(dateObj, 'yyyy-MM-dd');
            const isWeekend = [0, 6].includes(dateObj.getDay()); // Sunday (0) or Saturday (6)
            const isToday = isSameDay(dateObj, new Date());
            
            // Check if the current user has shifts on this day
            const dayData = dailyRotaData[dateStr] || [];
            const userHasShift = dayData.some(slot => slot.user_id === user?.id);
            
            // Determine if this day should be expanded on mobile
            const isExpanded = expandedDayMobile === dateStr;
            
            const handleHeaderClick = () => {
              // Toggle expanded state on mobile; scrolling handled in useEffect after state update
              if (expandedDayMobile === dateStr) {
                setExpandedDayMobile(null);
              } else {
                setExpandedDayMobile(dateStr);
              }
            };
            
            return (
              <DayCard
                key={dateStr}
                dateObj={dateObj}
                dateStr={dateStr}
                isWeekend={isWeekend}
                isToday={isToday}
                dayData={dayData}
                userHasShift={userHasShift}
                isExpanded={isExpanded}
                onHeaderClick={handleHeaderClick}
                setRef={(el) => { dayRefs.current[dateStr] = el; }}
                isAdmin={isAdmin}
                attendanceBySlotId={attendanceBySlotId}
                onAttendanceSlotClick={handleAttendanceSlotClick}
              />
            );
          })}
        </div>
        </div>
      </div>

      <Modal
        isOpen={showWeekModal}
        onClose={() => setShowWeekModal(false)}
        className="max-w-sm"
        ariaLabelledBy="my-rota-week-filter-title"
      >
        <div className="relative">
          <h2 id="my-rota-week-filter-title" className="mb-2 pr-12 text-base font-semibold text-slate-800">
            Select week
          </h2>
          <p className="mb-3 pr-12 text-sm text-slate-500">
            Step one week earlier or later, or jump back to this week.
          </p>
          <div className="space-y-2" role="group" aria-label="Week options">
            <button type="button" onClick={handlePreviousWeek} className={FILTER_OPTION_IDLE}>
              Previous week
            </button>
            <button
              type="button"
              onClick={handleCurrentWeek}
              className={isViewingCurrentWeek ? FILTER_OPTION_SELECTED : FILTER_OPTION_IDLE}
              aria-pressed={isViewingCurrentWeek}
              {...(isViewingCurrentWeek ? { 'data-autofocus': true } : {})}
            >
              This week
            </button>
            <button type="button" onClick={handleNextWeek} className={FILTER_OPTION_IDLE}>
              Next week
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowWeekModal(false)}
            className={`${FILTER_MODAL_CLOSE} absolute right-0 top-0`}
            aria-label="Close"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={showLocationModal}
        onClose={() => setShowLocationModal(false)}
        className="max-w-sm max-h-[80vh] flex flex-col overflow-hidden"
        ariaLabelledBy="my-rota-location-filter-title"
      >
        <div className="relative flex min-h-0 flex-1 flex-col">
          <h2 id="my-rota-location-filter-title" className="mb-3 flex-shrink-0 pr-12 text-base font-semibold text-slate-800">
            Select location
          </h2>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto" role="group" aria-label="Location options">
            {locations.map((loc) => {
              const selected = selectedLocation === loc.name;
              return (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => handleLocationChange(loc.name)}
                  className={selected ? FILTER_OPTION_SELECTED : FILTER_OPTION_IDLE}
                  aria-pressed={selected}
                  {...(selected ? { 'data-autofocus': true } : {})}
                >
                  {loc.name}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setShowLocationModal(false)}
            className={`${FILTER_MODAL_CLOSE} absolute right-0 top-0`}
            aria-label="Close"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={showShiftModal}
        onClose={() => setShowShiftModal(false)}
        className="max-w-sm"
        ariaLabelledBy="my-rota-shift-filter-title"
      >
        <div className="relative">
          <h2 id="my-rota-shift-filter-title" className="mb-3 pr-12 text-base font-semibold text-slate-800">
            Select shift
          </h2>
          <div className="space-y-2" role="group" aria-label="Shift options">
            {[
              { id: 'all', label: 'All shifts' },
              { id: 'day', label: 'Day' },
              { id: 'afternoon', label: 'Afternoon' },
              { id: 'night', label: 'Night' },
            ].map((opt) => {
              const selected = selectedShiftType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleShiftTypeChange(opt.id)}
                  className={selected ? FILTER_OPTION_SELECTED : FILTER_OPTION_IDLE}
                  aria-pressed={selected}
                  {...(selected ? { 'data-autofocus': true } : {})}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setShowShiftModal(false)}
            className={`${FILTER_MODAL_CLOSE} absolute right-0 top-0`}
            aria-label="Close"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={showBlockedRemovalModal}
        onClose={handleBlockedRemovalClose}
      >
        <h3 className="text-base font-semibold text-charcoal mb-2">
          Removal blocked
        </h3>
        <p className="text-sm text-slate-600 mb-3">
          This shift starts within 12 hours or is already active. You cannot remove
          the person silently from the rota planner.
        </p>
        <p className="text-sm text-slate-600 mb-4">
          Next, mark attendance with a reason (No show, Sick, or Other). After you
          save, the person is removed from this slot so you can reassign them.
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="btn-secondary"
            onClick={handleBlockedRemovalClose}
          >
            Continue
          </button>
        </div>
      </Modal>

      {attendanceModalSlot ? (
        <AttendanceStatusModal
          open
          onClose={handleAttendanceModalClose}
          slot={attendanceModalSlot}
          currentStatus={attendanceBySlotId[attendanceModalSlot.id]?.status ?? null}
          currentNote={attendanceBySlotId[attendanceModalSlot.id]?.note ?? ''}
          onSave={handleAttendanceSave}
          saving={attendanceSaving}
        />
      ) : null}

    </>
  );
};

export default WeeklyRotaPage; 