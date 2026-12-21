import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../../../lib/supabaseClient';
import { logSystemActivity } from '../../../lib/systemActivityLog';
import SlotCard from './SlotCard';
import AssignModal from './AssignModal';
import TimePicker from './TimePicker';
import EditSlotModal from './EditSlotModal';
import ExportRotaButton from '../ExportRotaButton';
import TemplateModal from './TemplateModal';
import RotaWhatsAppSendButton from './RotaWhatsAppSendButton';
import { createPortal } from 'react-dom';
import { useToast } from '../../ui/ToastContext';
import { countPendingAdditionalPeople } from '../../../utils/rotaWeekBaseline';
import { useIsDesktop } from '../../../hooks/useIsDesktop';

// Add date-fns for date manipulation
import { format, addDays, subDays, parseISO, getWeek } from 'date-fns';
import { safeLocalStorage } from '../../../utils/safeStorage';
import {
  isConsecutiveWorkDaysDbError,
  parseMaxConsecutiveWorkDays,
  wouldExceedConsecutiveWorkDays,
  consecutiveWorkDaysBlockedMessage,
} from '../../../utils/consecutiveWorkDays';
import {
  normalizeAssignedEmployeeIds,
  countUniqueAssigned,
} from '../../../utils/rotaAssignedEmployees';
import {
  collectCrossDayRestConflictIds,
  collectSameDayConflictIds,
} from '../../../utils/rotaSlotConflicts';
import {
  buildMyRotaAttendancePath,
  shouldBlockSilentUnassign,
} from '../../../utils/rotaRemovalGuard';
import { releaseAssignedBreaks } from '../../../utils/releaseAssignedBreaks';

// Week start on Saturday (same as My Rota)
const getWeekStart = (date) => {
  const d = date instanceof Date ? date : parseISO(date);
  const day = d.getDay(); // 0 (Sun) - 6 (Sat)
  const diff = day === 6 ? 0 : day + 1;
  return subDays(d, diff);
};

/** Merge raw scheduled_rota rows into planner slot objects (date-keyed). */
const mergeScheduledRotaRows = (rows) => {
  const slotsMap = new Map();
  (rows || []).forEach((slot) => {
    const key = `${slot.date}-${slot.shift_type}-${slot.location}-${slot.start_time}-${slot.end_time}`;
    if (!slotsMap.has(key)) {
      slotsMap.set(key, {
        id: slot.id,
        date: slot.date,
        shift_type: slot.shift_type,
        location: slot.location,
        start_time: slot.start_time,
        end_time: slot.end_time,
        capacity: slot.capacity,
        assigned_employees: slot.user_id ? [slot.user_id] : [],
        status: slot.status,
      });
    } else {
      const existingSlot = slotsMap.get(key);
      if (slot.user_id) {
        existingSlot.assigned_employees.push(slot.user_id);
      }
      if (slot.status === 'available' && existingSlot.status !== 'available') {
        existingSlot.status = 'available';
      }
    }
  });
  return Array.from(slotsMap.values()).map((s) => ({
    ...s,
    assigned_employees: normalizeAssignedEmployeeIds(s.assigned_employees),
  }));
};

const RotaManager = ({ user }) => {
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const [toolbarHost, setToolbarHost] = useState(null);
  const [viewMode, setViewMode] = useState(() => {
    const saved = safeLocalStorage.getItem('rota_planner_view_mode');
    return saved === 'week' ? 'week' : 'day';
  });
  const [currentDate, setCurrentDate] = useState(() => {
    // Get saved date from localStorage with proper default to today
    const savedDate = safeLocalStorage.getItem('rota_planner_current_date');
    if (savedDate) {
      return savedDate;
    } else {
      // Only if no saved date is found, use today's date
      return new Date().toISOString().split('T')[0];
    }
  });
  const [locations, setLocations] = useState([]);
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useLayoutEffect(() => {
    if (!isDesktop) {
      setToolbarHost(null);
      return undefined;
    }
    setToolbarHost(document.getElementById('rota-planner-desktop-toolbar'));
    return undefined;
  }, [isDesktop]);
  const [successMessage, setSuccessMessage] = useState(null);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [showAssignModal, setShowAssignModal] = useState(false);
  /** Cached once per planner session — avoids settings round-trip on every assign click. */
  const assignSettingsCacheRef = useRef(null);
  const [locationMenuOpen, setLocationMenuOpen] = useState(false);
  const [locationMenuPos, setLocationMenuPos] = useState({ top: 0, left: 0, width: 0 });
  const locationTriggerRef = useRef(null);
  const locationMenuRef = useRef(null);
  const [showAddSlotModal, setShowAddSlotModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [slotToEdit, setSlotToEdit] = useState(null);
  const [modalError, setModalError] = useState(null);
  const [selectedLocation, setSelectedLocation] = useState(() => {
    // Próbujemy odczytać ostatnio wybraną lokalizację z localStorage
    const savedLocation = safeLocalStorage.getItem('selected_rota_location_view');
    return savedLocation || null; // Will be set to first location after loading
  });

  // Auto-navigate to today's date when entering Rota Planner page
  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    const lastVisitedRotaPlanner = safeLocalStorage.getItem('rota_planner_last_visited');
    const currentVisit = Date.now().toString();
    
    // If this is a new visit to rota planner page (different day or first time), set today's date
    if (!lastVisitedRotaPlanner || 
        (lastVisitedRotaPlanner && new Date(parseInt(lastVisitedRotaPlanner)).toDateString() !== new Date().toDateString())) {
      setCurrentDate(today);
      safeLocalStorage.setItem('rota_planner_last_visited', currentVisit);
    }
  }, []); // Run only once when component mounts
  const [newSlot, setNewSlot] = useState({
    shift_type: 'day',
    location: '',
    start_time: '05:45',
    end_time: '18:00',
    capacity: 1
  });
  const [showTimePickerModal, setShowTimePickerModal] = useState(false);
  const [activeTimeField, setActiveTimeField] = useState(null); // 'start' or 'end'
  const [timePickerCallback, setTimePickerCallback] = useState(null);
  const toast = useToast();
  const [pendingAdditionalCount, setPendingAdditionalCount] = useState(0);
  const [baselineEpoch, setBaselineEpoch] = useState(0);

  // Save current date to localStorage whenever it changes
  useEffect(() => {
    safeLocalStorage.setItem('rota_planner_current_date', currentDate);
  }, [currentDate]);

  // Save view mode to localStorage when it changes
  useEffect(() => {
    safeLocalStorage.setItem('rota_planner_view_mode', viewMode);
  }, [viewMode]);

  useEffect(() => {
    let cancelled = false;
    const weekStart = getWeekStart(currentDate);
    countPendingAdditionalPeople(supabase, weekStart)
      .then((count) => {
        if (!cancelled) setPendingAdditionalCount(count);
      })
      .catch(() => {
        if (!cancelled) setPendingAdditionalCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [currentDate, slots, baselineEpoch]);

  // Save scroll position when user scrolls
  useEffect(() => {
    const saveScroll = () => {
      safeLocalStorage.setItem('rota_planner_scroll_position', window.scrollY.toString());
    };

    window.addEventListener('scroll', saveScroll, { passive: true });

    // Robust scroll restoration function with retries
    const restoreScroll = () => {
      const saved = safeLocalStorage.getItem('rota_planner_scroll_position');
      if (!saved) return;
      const target = parseInt(saved, 10);
      let attempts = 0;
      const maxAttempts = 10;
      const attemptRestore = () => {
        // If we can already scroll to target, do it and exit
        if (document.body.scrollHeight >= target) {
          window.scrollTo({ top: target, behavior: 'auto' });
        } else if (attempts < maxAttempts) {
          attempts += 1;
          // Wait a bit and try again, content might not be fully rendered yet
          setTimeout(attemptRestore, 200);
        }
      };
      attemptRestore();
    };

    // Run once on mount
    restoreScroll();

    return () => {
      window.removeEventListener('scroll', saveScroll);
      // Save final scroll position when component unmounts
      safeLocalStorage.setItem('rota_planner_scroll_position', window.scrollY.toString());
    };
  }, []);

  // Fetch locations
  useEffect(() => {
    const fetchLocations = async () => {
      try {
        const { data, error } = await supabase
          .from('locations')
          .select('*')
          .eq('is_active', true)
          .order('name');

        if (error) throw error;
        setLocations(data || []);
        
        // Get saved location from localStorage
        const savedLocation = safeLocalStorage.getItem('preferred_rota_location');
        
        // Set default location - either saved preference or first available
        if (data && data.length > 0) {
          // Check if saved location exists in available locations
          const locationExists = savedLocation && data.some(loc => loc.name === savedLocation);
          
          setNewSlot(prev => ({ 
            ...prev, 
            location: locationExists ? savedLocation : data[0].name 
          }));
          
          // Check if the selected location view is still valid (active)
          const selectedLocationValid = selectedLocation && data.some(loc => loc.name === selectedLocation);
            
          if (!selectedLocationValid && data.length > 0) {
            // Set to first location if the previously selected location is no longer active or null
            setSelectedLocation(data[0].name);
            safeLocalStorage.setItem('selected_rota_location_view', data[0].name);
          }
        }
      } catch (error) {
        console.error('Error fetching locations:', error);
        setError('Failed to load locations');
      }
    };

    fetchLocations();
  }, [selectedLocation]);

  // Fetch slots for the current date or week
  useEffect(() => {
    const fetchSlots = async () => {
      setLoading(true);
      try {
        const isWeekView = viewMode === 'week';
        const weekStartDate = getWeekStart(parseISO(currentDate));
        const startStr = isWeekView ? format(weekStartDate, 'yyyy-MM-dd') : currentDate;
        const endStr = isWeekView ? format(addDays(weekStartDate, 6), 'yyyy-MM-dd') : currentDate;

        let query = supabase
          .from('scheduled_rota')
          .select(`
            id,
            date,
            shift_type,
            location,
            start_time,
            end_time,
            capacity,
            user_id,
            status
          `)
          .gte('date', startStr)
          .lte('date', endStr);

        if (selectedLocation) {
          query = query.eq('location', selectedLocation);
        }

        const { data, error } = await query;

        if (error) throw error;

        const slotsMap = new Map();

        data.forEach(slot => {
          const key = isWeekView
            ? `${slot.date}-${slot.shift_type}-${slot.location}-${slot.start_time}-${slot.end_time}`
            : `${slot.shift_type}-${slot.location}-${slot.start_time}-${slot.end_time}`;

          if (!slotsMap.has(key)) {
            slotsMap.set(key, {
              id: slot.id,
              date: slot.date,
              shift_type: slot.shift_type,
              location: slot.location,
              start_time: slot.start_time,
              end_time: slot.end_time,
              capacity: slot.capacity,
              assigned_employees: slot.user_id ? [slot.user_id] : [],
              status: slot.status
            });
          } else {
            const existingSlot = slotsMap.get(key);
            if (slot.user_id) {
              existingSlot.assigned_employees.push(slot.user_id);
            }
            if (slot.status === 'available' && existingSlot.status !== 'available') {
              existingSlot.status = 'available';
            }
          }
        });

        const mergedSlots = Array.from(slotsMap.values()).map((s) => ({
          ...s,
          assigned_employees: normalizeAssignedEmployeeIds(s.assigned_employees),
        }));
        setSlots(mergedSlots);

        setTimeout(() => {
          const savedScrollPosition = safeLocalStorage.getItem('rota_planner_scroll_position');
          if (savedScrollPosition) {
            window.scrollTo({
              top: parseInt(savedScrollPosition),
              behavior: 'auto'
            });
          }
        }, 200);
      } catch (error) {
        console.error('Error fetching slots:', error);
        setError('Failed to load schedule');
      } finally {
        setLoading(false);
      }
    };

    fetchSlots();
  }, [currentDate, selectedLocation, viewMode]);

  // Dodaję funkcję do automatycznego usuwania komunikatu sukcesu po 3 sekundach
  useEffect(() => {
    if (successMessage) {
      // Disable success notifications - just clear the message
      setSuccessMessage(null);
    }
  }, [successMessage]);

  // Wyświetlanie błędów jako toast
  useEffect(() => {
    if (error) {
      toast.error(error);
      // Clear after showing to avoid repeated toasts
      setError(null);
    }
  }, [error, toast]);

  const handleDateChange = (e) => {
    // Save current scroll position before changing date
    safeLocalStorage.setItem('rota_planner_scroll_position', window.scrollY.toString());
    setCurrentDate(e.target.value);
  };

  const handleAddSlot = async () => {
    try {
      // Reset modalnego błędu przed każdą próbą
      setModalError(null);
      
      if (!newSlot.location) {
        setModalError('Please select a location');
        return;
      }

      // Sprawdź bezpośrednio w bazie danych czy slot o takich samych parametrach już istnieje
      const { data: existingSlots, error: checkError } = await supabase
        .from('scheduled_rota')
        .select('id')
        .eq('date', currentDate)
        .eq('shift_type', newSlot.shift_type)
        .eq('location', newSlot.location)
        .eq('start_time', newSlot.start_time)
        .eq('end_time', newSlot.end_time);
      
      if (checkError) {
        console.error('Error checking for duplicate slots:', checkError);
        throw checkError;
      }
      
      if (existingSlots && existingSlots.length > 0) {
        // Użyj nowego stanu modalError zamiast globalnego error
        setModalError('A slot with the same location and time already exists. Please find and edit the existing slot instead of creating a duplicate.');
        return;
      }

      // Save the selected location as preferred
      safeLocalStorage.setItem('preferred_rota_location', newSlot.location);

      const { data, error } = await supabase
        .from('scheduled_rota')
        .insert([
          {
            date: currentDate,
            shift_type: newSlot.shift_type,
            location: newSlot.location,
            start_time: newSlot.start_time,
            end_time: newSlot.end_time,
            capacity: newSlot.capacity,
            user_id: null, // Initially no user assigned
            status: null // Initially not available for self-service
          }
        ])
        .select();

      if (error) throw error;

      await logSystemActivity(supabase, user, {
        entity_type: 'rota',
        action_type: 'slot_added',
        payload: {
          date: currentDate,
          shift_type: newSlot.shift_type,
          location: newSlot.location,
          start_time: newSlot.start_time,
          end_time: newSlot.end_time,
          capacity: newSlot.capacity,
        },
      });

      // Add new slot to UI
      setSlots(prev => [...prev, {
        id: data[0].id,
        date: data[0].date,
        shift_type: data[0].shift_type,
        location: data[0].location,
        start_time: data[0].start_time,
        end_time: data[0].end_time,
        capacity: data[0].capacity,
        assigned_employees: [],
        status: 'available'
      }]);

      setShowAddSlotModal(false);
      setModalError(null); // Wyczyść błąd modalu
      setSuccessMessage('Slot added successfully');
    } catch (error) {
      console.error('Error adding slot:', error);
      // Użyj modalError dla błędów w procesie dodawania slota, jeśli modal jest otwarty
      if (showAddSlotModal) {
        setModalError('Failed to add slot. Please try again.');
      } else {
        setError('Failed to add slot');
      }
    }
  };

  const redirectToTrackedAbsence = (slot, employeeId) => {
    const path = buildMyRotaAttendancePath({
      date: slot.date,
      location: slot.location,
      userId: employeeId,
      startTime: slot.start_time,
      endTime: slot.end_time,
      shiftType: slot.shift_type,
    });
    setShowAssignModal(false);
    setSelectedSlot(null);
    toast.info('Near shift start — set absence reason on My Rota; the person is then removed from this slot.');
    navigate(path);
  };

  const handleDeleteSlot = async (slotId) => {
    try {
      // Get the slot to delete
      const slotToDelete = slots.find(slot => slot.id === slotId);
      if (!slotToDelete) {
        setError('Slot not found');
        return;
      }

      const assignedIds = normalizeAssignedEmployeeIds(slotToDelete.assigned_employees);
      if (assignedIds.length > 0 && shouldBlockSilentUnassign(slotToDelete)) {
        redirectToTrackedAbsence(slotToDelete, assignedIds[0]);
        return;
      }

      // Delete all records for this slot (including all assigned employees)
      const { error } = await supabase
        .from('scheduled_rota')
        .delete()
        .eq('date', slotToDelete.date)
        .eq('shift_type', slotToDelete.shift_type)
        .eq('location', slotToDelete.location)
        .eq('start_time', slotToDelete.start_time)
        .eq('end_time', slotToDelete.end_time);

      if (error) throw error;

      await logSystemActivity(supabase, user, {
        entity_type: 'rota',
        action_type: 'slot_deleted',
        payload: {
          date: slotToDelete.date,
          shift_type: slotToDelete.shift_type,
          location: slotToDelete.location,
          start_time: slotToDelete.start_time,
          end_time: slotToDelete.end_time,
        },
      });

      // Remove slot from UI
      setSlots(prev => prev.filter(slot => 
        !(slot.date === slotToDelete.date && 
          slot.shift_type === slotToDelete.shift_type && 
          slot.location === slotToDelete.location && 
          slot.start_time === slotToDelete.start_time && 
          slot.end_time === slotToDelete.end_time)
      ));
      
      // Ensure all modals are closed and no slot is selected after deletion
      setShowAssignModal(false);
      setShowEditModal(false);
      setSelectedSlot(null);
      setSlotToEdit(null);
      
      // Show success toast
      toast.success('Slot deleted successfully');
    } catch (error) {
      console.error('Error deleting slot:', error);
      setError('Failed to delete slot');
    }
  };

  const handleOpenAssignModal = (slot) => {
    setSelectedSlot(slot);
    setShowAssignModal(true);
  };

  const handleOpenEditModal = (slot) => {
    setSlotToEdit(slot);
    setShowEditModal(true);
  };

  const handleUpdateSlot = async (slotId, updatedData) => {
    try {
      // Sprawdź, czy wybrana lokalizacja jest aktywna
      const isLocationActive = locations.some(loc => loc.name === updatedData.location);
      if (!isLocationActive) {
        setError(`Cannot update slot. Location "${updatedData.location}" is not active.`);
        return;
      }
      
      // Get the slot to update
      const slotToUpdate = slots.find(slot => slot.id === slotId);
      if (!slotToUpdate) {
        setError('Slot not found');
        return;
      }
      
      // Update the base record (the one without user_id or with the first user_id)
      const { error } = await supabase
        .from('scheduled_rota')
        .update({
          location: updatedData.location,
          start_time: updatedData.start_time,
          end_time: updatedData.end_time,
          capacity: updatedData.capacity,
          status: updatedData.status // Dodajemy pole status do aktualizacji
        })
        .eq('id', slotId);

      if (error) throw error;

      await logSystemActivity(supabase, user, {
        entity_type: 'rota',
        action_type: 'slot_updated',
        entity_id: slotId,
        payload: {
          date: slotToUpdate.date,
          shift_type: slotToUpdate.shift_type,
          previous: {
            location: slotToUpdate.location,
            start_time: slotToUpdate.start_time,
            end_time: slotToUpdate.end_time,
            capacity: slotToUpdate.capacity,
            status: slotToUpdate.status,
          },
          new: {
            location: updatedData.location,
            start_time: updatedData.start_time,
            end_time: updatedData.end_time,
            capacity: updatedData.capacity,
            status: updatedData.status,
          },
        },
      });

      // If there are assigned employees, update their records too (unique user_ids only)
      const uniqueAssignedForUpdate = normalizeAssignedEmployeeIds(
        slotToUpdate.assigned_employees
      );
      if (uniqueAssignedForUpdate.length > 0) {
        const firstAssignedId = uniqueAssignedForUpdate[0];
        for (const userId of uniqueAssignedForUpdate) {
          if (userId) {
            // Skip the base record that we already updated above
            if (slotToUpdate.id === slotId && firstAssignedId === userId) {
              continue;
            }

            const { error: empError } = await supabase
              .from('scheduled_rota')
              .update({
                location: updatedData.location,
                start_time: updatedData.start_time,
                end_time: updatedData.end_time
              })
              .eq('date', slotToUpdate.date)
              .eq('shift_type', slotToUpdate.shift_type)
              .eq('user_id', userId);

            if (empError) throw empError;
          }
        }
      }

      // Update local state
      const nextSlotFields = {
        location: updatedData.location,
        start_time: updatedData.start_time,
        end_time: updatedData.end_time,
        capacity: updatedData.capacity,
        status: updatedData.status,
      };
      setSlots(prevSlots => {
        return prevSlots.map(slot => {
          if (slot.id === slotId) {
            return {
              ...slot,
              ...nextSlotFields,
            };
          }
          return slot;
        });
      });
      // Keep assigned_employees from live slots state (assign/unassign may have changed it)
      setSelectedSlot((prev) => {
        if (!prev || prev.id !== slotId) return prev;
        const live = slots.find((s) => s.id === slotId);
        return {
          ...prev,
          ...nextSlotFields,
          assigned_employees: live
            ? normalizeAssignedEmployeeIds(live.assigned_employees)
            : prev.assigned_employees,
        };
      });

      setSuccessMessage('Slot updated successfully');
      setError(null);
    } catch (error) {
      console.error('Error updating slot:', error);
      setError('Failed to update slot');
      throw error;
    }
  };

  const handleAssignModalNavigateDay = async (direction) => {
    if (!selectedSlot) return;
    const targetDate = format(addDays(parseISO(selectedSlot.date), direction), 'yyyy-MM-dd');
    let daySlots = slots.filter((s) => s.date === targetDate);

    if (daySlots.length === 0) {
      try {
        let query = supabase
          .from('scheduled_rota')
          .select(`
            id,
            date,
            shift_type,
            location,
            start_time,
            end_time,
            capacity,
            user_id,
            status
          `)
          .eq('date', targetDate);

        if (selectedLocation) {
          query = query.eq('location', selectedLocation);
        }

        const { data, error: fetchError } = await query;
        if (fetchError) throw fetchError;

        const fetched = mergeScheduledRotaRows(data || []);
        if (fetched.length === 0) {
          toast.error(direction < 0 ? 'No slots on the previous day' : 'No slots on the next day');
          return;
        }

        setSlots((prev) => {
          const others = prev.filter((s) => s.date !== targetDate);
          return [...others, ...fetched];
        });
        daySlots = fetched;
      } catch (err) {
        console.error('Error loading slots for day navigation:', err);
        toast.error('Failed to load slots for that day');
        return;
      }
    }

    const score = (s) => {
      let n = 0;
      if (s.location === selectedSlot.location) n += 4;
      if (s.start_time === selectedSlot.start_time) n += 2;
      if (s.end_time === selectedSlot.end_time) n += 2;
      if (s.shift_type === selectedSlot.shift_type) n += 1;
      return n;
    };
    const best = [...daySlots].sort(
      (a, b) => score(b) - score(a) || a.start_time.localeCompare(b.start_time),
    )[0];
    setSelectedSlot(best);
  };

  const handleEmployeeAssignment = async (slotId, employeeId, isAssigning, task) => {
    try {
      // Get the slot details
      const slotToAssign = slots.find(slot => slot.id === slotId);
      if (!slotToAssign) {
        setError('Slot not found');
        return;
      }

      if (isAssigning) {
        // Adding employee to slot
        const uniqueAssigned = normalizeAssignedEmployeeIds(slotToAssign.assigned_employees);
        if (uniqueAssigned.includes(String(employeeId))) {
          setError('This person is already assigned to this slot.');
          return;
        }
        // Check capacity first (unique people per slot)
        if (uniqueAssigned.length >= slotToAssign.capacity) {
          setError('Slot is already at full capacity');
          return;
        }

        if (!assignSettingsCacheRef.current) {
          const { data: settingsRows, error: settingsFetchError } = await supabase
            .from('settings')
            .select('key, value')
            .in('key', [
              'min_break_between_slots',
              'enforce_max_consecutive_work_days',
              'max_consecutive_work_days',
            ]);

          if (settingsFetchError) {
            console.error('Error fetching rota settings:', settingsFetchError);
          }

          const settingsByKey = Object.fromEntries(
            (settingsRows || []).map((row) => [row.key, row.value])
          );
          const parsedMinBreak = parseInt(settingsByKey.min_break_between_slots, 10);
          assignSettingsCacheRef.current = {
            minBreakMinutes: Number.isFinite(parsedMinBreak) ? parsedMinBreak : 60,
            enforceConsecutiveWorkDays:
              String(settingsByKey.enforce_max_consecutive_work_days || '')
                .toLowerCase()
                .trim() === 'true',
            maxConsecutiveWorkDays: parseMaxConsecutiveWorkDays(
              settingsByKey.max_consecutive_work_days
            ),
          };
        }

        const {
          minBreakMinutes,
          enforceConsecutiveWorkDays,
          maxConsecutiveWorkDays,
        } = assignSettingsCacheRef.current;

        // Always check hour overlap (even when min rest is 0). Also check
        // previous-night → next-morning rest across calendar dates.
        // Same-day + adjacent days + optional streak run in parallel.
        {
          const prevDate = format(subDays(parseISO(slotToAssign.date), 1), 'yyyy-MM-dd');
          const nextDate = format(addDays(parseISO(slotToAssign.date), 1), 'yyyy-MM-dd');
          const streakFrom = enforceConsecutiveWorkDays
            ? format(subDays(parseISO(slotToAssign.date), 20), 'yyyy-MM-dd')
            : null;
          const streakTo = enforceConsecutiveWorkDays
            ? format(addDays(parseISO(slotToAssign.date), 20), 'yyyy-MM-dd')
            : null;

          const [
            { data: employeeSlots, error: slotsError },
            { data: prevSlots },
            { data: nextSlots },
            streakResult,
          ] = await Promise.all([
            supabase
              .from('scheduled_rota')
              .select('id, start_time, end_time, shift_type')
              .eq('date', slotToAssign.date)
              .eq('user_id', employeeId),
            supabase
              .from('scheduled_rota')
              .select('id, start_time, end_time, shift_type')
              .eq('date', prevDate)
              .eq('user_id', employeeId),
            supabase
              .from('scheduled_rota')
              .select('id, start_time, end_time, shift_type')
              .eq('date', nextDate)
              .eq('user_id', employeeId),
            enforceConsecutiveWorkDays
              ? supabase
                  .from('scheduled_rota')
                  .select('date')
                  .eq('user_id', employeeId)
                  .gte('date', streakFrom)
                  .lte('date', streakTo)
              : Promise.resolve({ data: null, error: null }),
          ]);

          if (slotsError) {
            console.error('Error checking employee slots:', slotsError);
            setError('Failed to check existing assignments');
            return;
          }

          const sameDayConflictSlots = (employeeSlots || []).map((s) => ({
            id: s.id,
            start_time: s.start_time,
            end_time: s.end_time,
            assigned_employees: [employeeId],
          }));
          const sameDay = collectSameDayConflictIds(
            slotToAssign,
            sameDayConflictSlots,
            minBreakMinutes
          );
          if (sameDay.overlappingConflictIds.has(employeeId)) {
            setError(
              'Cannot assign staff member: Overlapping shifts detected on this day.'
            );
            return;
          }
          if (sameDay.breakConflictIds.has(employeeId)) {
            setError(
              `Cannot assign staff member: Minimum ${formatMinutesToHours(minBreakMinutes)} time off between shifts is required.`
            );
            return;
          }

          const toConflict = (rows) =>
            (rows || []).map((s) => ({
              id: s.id,
              start_time: s.start_time,
              end_time: s.end_time,
              shift_type: s.shift_type,
              assigned_employees: [employeeId],
            }));

          const fromPrev = collectCrossDayRestConflictIds(
            slotToAssign,
            toConflict(prevSlots),
            minBreakMinutes,
            'previousNight'
          );
          const fromNext = collectCrossDayRestConflictIds(
            slotToAssign,
            toConflict(nextSlots),
            minBreakMinutes,
            'nextMorning'
          );
          if (
            fromPrev.overlappingConflictIds.has(employeeId) ||
            fromNext.overlappingConflictIds.has(employeeId)
          ) {
            setError(
              'Cannot assign staff member: Shift overlaps the previous night or next morning.'
            );
            return;
          }
          if (
            fromPrev.breakConflictIds.has(employeeId) ||
            fromNext.breakConflictIds.has(employeeId)
          ) {
            setError(
              `Cannot assign staff member: Minimum ${formatMinutesToHours(minBreakMinutes)} time off between night and morning is required.`
            );
            return;
          }

          if (enforceConsecutiveWorkDays) {
            if (streakResult?.error) {
              console.error('Error checking consecutive work days:', streakResult.error);
              setError('Failed to check existing assignments');
              return;
            }
            const distinctDates = [
              ...new Set((streakResult?.data || []).map((r) => r.date)),
            ];
            if (
              wouldExceedConsecutiveWorkDays(
                slotToAssign.date,
                distinctDates,
                maxConsecutiveWorkDays
              )
            ) {
              setError(consecutiveWorkDaysBlockedMessage(maxConsecutiveWorkDays));
              return;
            }
          }
        }

        // Insert new assignment record
        const { error } = await supabase
          .from('scheduled_rota')
          .insert({
            date: slotToAssign.date,
            shift_type: slotToAssign.shift_type,
            location: slotToAssign.location,
            start_time: slotToAssign.start_time,
            end_time: slotToAssign.end_time,
            capacity: slotToAssign.capacity,
            user_id: employeeId,
            task: task || null // Include the task if provided
          });

        if (error) throw error;

        await logSystemActivity(supabase, user, {
          entity_type: 'rota',
          action_type: 'employee_assigned',
          payload: {
            date: slotToAssign.date,
            shift_type: slotToAssign.shift_type,
            location: slotToAssign.location,
            start_time: slotToAssign.start_time,
            end_time: slotToAssign.end_time,
            assigned_user_id: employeeId,
            task: task || null,
          },
        });

        // Update UI — keep selectedSlot.assigned_employees in sync
        const nextAssigned = normalizeAssignedEmployeeIds([
          ...slotToAssign.assigned_employees,
          employeeId,
        ]);
        setSlots(prev =>
          prev.map(slot => {
            if (slot.id === slotId) {
              return {
                ...slot,
                assigned_employees: nextAssigned,
              };
            }
            return slot;
          })
        );
        setSelectedSlot((prev) => (
          prev && prev.id === slotId
            ? { ...prev, assigned_employees: nextAssigned }
            : prev
        ));
        
        // Show success message
        setSuccessMessage(`Staff member assigned successfully to ${slotToAssign.location} (${slotToAssign.start_time} - ${slotToAssign.end_time})`);
      } else {
        // Removing employee from slot — block silent wipe near start / while active
        if (shouldBlockSilentUnassign(slotToAssign)) {
          redirectToTrackedAbsence(slotToAssign, employeeId);
          return;
        }

        const { error } = await supabase
          .from('scheduled_rota')
          .delete()
          .eq('date', slotToAssign.date)
          .eq('shift_type', slotToAssign.shift_type)
          .eq('location', slotToAssign.location)
          .eq('start_time', slotToAssign.start_time)
          .eq('end_time', slotToAssign.end_time)
          .eq('user_id', employeeId);

        if (error) throw error;

        await releaseAssignedBreaks(supabase, {
          userId: employeeId,
          date: slotToAssign.date,
          shiftType: slotToAssign.shift_type,
          location: slotToAssign.location,
        });

        await logSystemActivity(supabase, user, {
          entity_type: 'rota',
          action_type: 'employee_unassigned',
          payload: {
            date: slotToAssign.date,
            shift_type: slotToAssign.shift_type,
            location: slotToAssign.location,
            start_time: slotToAssign.start_time,
            end_time: slotToAssign.end_time,
            unassigned_user_id: employeeId,
          },
        });

        // Update UI — keep selectedSlot.assigned_employees in sync
        const nextAssigned = normalizeAssignedEmployeeIds(
          slotToAssign.assigned_employees.filter((id) => id !== employeeId)
        );
        setSlots(prev =>
          prev.map(slot => {
            if (slot.id === slotId) {
              return {
                ...slot,
                assigned_employees: nextAssigned,
              };
            }
            return slot;
          })
        );
        setSelectedSlot((prev) => (
          prev && prev.id === slotId
            ? { ...prev, assigned_employees: nextAssigned }
            : prev
        ));
        
        // Show success message
        setSuccessMessage(`Staff member removed successfully from ${slotToAssign.location} (${slotToAssign.start_time} - ${slotToAssign.end_time})`);
      }
    } catch (error) {
      console.error('Error assigning employee:', error);
      if (isConsecutiveWorkDaysDbError(error)) {
        setError(
          error.message || consecutiveWorkDaysBlockedMessage(6)
        );
        return;
      }
      setError('Failed to update assignment');
    }
  };

  // Helper function to format minutes as hours
  const formatMinutesToHours = (minutes) => {
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    
    if (remainingMinutes === 0) {
      return `${hours} hour${hours !== 1 ? 's' : ''}`;
    } else {
      return `${hours} hour${hours !== 1 ? 's' : ''} ${remainingMinutes} minute${remainingMinutes !== 1 ? 's' : ''}`;
    }
  };

  const handleTimePickerOpen = (field) => {
    setActiveTimeField(field);
    setShowTimePickerModal(true);
  };

  const handleTimeSelect = (time) => {
    if (timePickerCallback) {
      timePickerCallback(time);
      setTimePickerCallback(null);
    } else if (activeTimeField === 'start') {
      setNewSlot({...newSlot, start_time: time});
    } else if (activeTimeField === 'end') {
      setNewSlot({...newSlot, end_time: time});
    }
    setShowTimePickerModal(false);
  };

  const handleOpenTimePickerForEdit = (field, initialTime, callback) => {
    setActiveTimeField(field);
    setTimePickerCallback(() => callback);
    setShowTimePickerModal(true);
  };

  // Copy from previous week: in Day view copies one day; in Week view copies entire week
  const handleCopyFromPreviousWeek = async () => {
    setLoading(true);
    try {
      const weekStart = getWeekStart(parseISO(currentDate));
      const previousWeekStart = addDays(weekStart, -7);

      if (viewMode === 'day') {
        // Day view: copy one day (same weekday from previous week)
        const currentDateObj = parseISO(currentDate);
        const previousWeekDate = addDays(currentDateObj, -7);
        const previousWeekDateStr = format(previousWeekDate, 'yyyy-MM-dd');
        const { data, error } = await supabase
          .from('scheduled_rota')
          .select(`date, shift_type, location, start_time, end_time, capacity, user_id`)
          .eq('date', previousWeekDateStr)
          .eq('location', selectedLocation);

        if (error) throw error;
        if (data.length === 0) {
          setError('No slots found from previous week to copy');
          setLoading(false);
          return;
        }

        const uniqueSlots = new Map();
        data.forEach(slot => {
          const key = `${slot.shift_type}-${slot.location}-${slot.start_time}-${slot.end_time}`;
          if (!uniqueSlots.has(key)) {
            uniqueSlots.set(key, {
              date: currentDate,
              shift_type: slot.shift_type,
              location: slot.location,
              start_time: slot.start_time,
              end_time: slot.end_time,
              capacity: slot.capacity,
              user_id: null
            });
          }
        });

        const { data: existingSlots, error: existingError } = await supabase
          .from('scheduled_rota')
          .select(`shift_type, location, start_time, end_time`)
          .eq('date', currentDate)
          .eq('location', selectedLocation);
        if (existingError) throw existingError;

        const existingKeys = new Set(
          (existingSlots || []).map(s => `${s.shift_type}-${s.location}-${s.start_time}-${s.end_time}`)
        );
        const slotsToAdd = Array.from(uniqueSlots.values()).filter(
          s => !existingKeys.has(`${s.shift_type}-${s.location}-${s.start_time}-${s.end_time}`)
        );

        if (slotsToAdd.length === 0) {
          setError('All slots from the previous week already exist for the selected date');
          setLoading(false);
          return;
        }

        const { data: insertedData, error: insertError } = await supabase
          .from('scheduled_rota')
          .insert(slotsToAdd)
          .select();
        if (insertError) throw insertError;

        await logSystemActivity(supabase, user, {
          entity_type: 'rota',
          action_type: 'slots_copied',
          payload: { target_date: currentDate, source_date: previousWeekDateStr, slots_count: slotsToAdd.length }
        });

        const newSlots = insertedData.map(s => ({
          id: s.id,
          date: s.date,
          shift_type: s.shift_type,
          location: s.location,
          start_time: s.start_time,
          end_time: s.end_time,
          capacity: s.capacity,
          assigned_employees: [],
          status: 'available'
        }));
        setSlots(prev => [...prev, ...newSlots]);
        toast.success(`Copied ${slotsToAdd.length} slot${slotsToAdd.length !== 1 ? 's' : ''} from previous week`);
      } else {
        // Week view: copy entire previous week to current week
        const prevStartStr = format(previousWeekStart, 'yyyy-MM-dd');
        const prevEndStr = format(addDays(previousWeekStart, 6), 'yyyy-MM-dd');

        const { data, error } = await supabase
          .from('scheduled_rota')
          .select(`date, shift_type, location, start_time, end_time, capacity, user_id`)
          .gte('date', prevStartStr)
          .lte('date', prevEndStr)
          .eq('location', selectedLocation);

        if (error) throw error;
        if (!data || data.length === 0) {
          setError('No slots found from previous week to copy');
          setLoading(false);
          return;
        }

        const slotsByTargetDate = {};
        data.forEach(slot => {
          const sourceDate = parseISO(slot.date);
          const dayOffset = Math.round((sourceDate - previousWeekStart) / (24 * 60 * 60 * 1000));
          const targetDateStr = format(addDays(weekStart, dayOffset), 'yyyy-MM-dd');
          const key = `${targetDateStr}-${slot.shift_type}-${slot.location}-${slot.start_time}-${slot.end_time}`;
          if (!slotsByTargetDate[key]) {
            slotsByTargetDate[key] = {
              date: targetDateStr,
              shift_type: slot.shift_type,
              location: slot.location,
              start_time: slot.start_time,
              end_time: slot.end_time,
              capacity: slot.capacity,
              user_id: null
            };
          }
        });

        const slotsToAdd = Object.values(slotsByTargetDate);
        const targetStartStr = format(weekStart, 'yyyy-MM-dd');
        const targetEndStr = format(addDays(weekStart, 6), 'yyyy-MM-dd');

        const { data: existingSlots, error: existingError } = await supabase
          .from('scheduled_rota')
          .select(`date, shift_type, location, start_time, end_time`)
          .gte('date', targetStartStr)
          .lte('date', targetEndStr)
          .eq('location', selectedLocation);
        if (existingError) throw existingError;

        const existingKeys = new Set(
          (existingSlots || []).map(s => `${s.date}-${s.shift_type}-${s.location}-${s.start_time}-${s.end_time}`)
        );
        const filtered = slotsToAdd.filter(
          s => !existingKeys.has(`${s.date}-${s.shift_type}-${s.location}-${s.start_time}-${s.end_time}`)
        );

        if (filtered.length === 0) {
          setError('All slots from the previous week already exist for this week');
          setLoading(false);
          return;
        }

        const { data: insertedData, error: insertError } = await supabase
          .from('scheduled_rota')
          .insert(filtered)
          .select();
        if (insertError) throw insertError;

        await logSystemActivity(supabase, user, {
          entity_type: 'rota',
          action_type: 'slots_copied',
          payload: {
            target_week: targetStartStr,
            source_week: prevStartStr,
            slots_count: filtered.length
          }
        });

        const newSlots = insertedData.map(s => ({
          id: s.id,
          date: s.date,
          shift_type: s.shift_type,
          location: s.location,
          start_time: s.start_time,
          end_time: s.end_time,
          capacity: s.capacity,
          assigned_employees: [],
          status: 'available'
        }));
        setSlots(prev => [...prev, ...newSlots]);
        toast.success(`Copied ${filtered.length} slot${filtered.length !== 1 ? 's' : ''} from previous week`);
      }
    } catch (error) {
      console.error('Error copying slots from previous week:', error);
      setError('Failed to copy slots from previous week');
    } finally {
      setLoading(false);
    }
  };

  // Group slots by shift type
  const slotsByShift = {
    day: slots.filter(slot => slot.shift_type === 'day')
      .sort((a, b) => a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time)),
    afternoon: slots.filter(slot => slot.shift_type === 'afternoon')
      .sort((a, b) => a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time)),
    night: slots.filter(slot => slot.shift_type === 'night')
      .sort((a, b) => a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time))
  };

  const goToPreviousDay = () => {
    // Save current scroll position before changing date
    safeLocalStorage.setItem('rota_planner_scroll_position', window.scrollY.toString());
    const currentDateObj = parseISO(currentDate);
    const previousDay = addDays(currentDateObj, -1);
    setCurrentDate(format(previousDay, 'yyyy-MM-dd'));
  };

  const goToNextDay = () => {
    // Save current scroll position before changing date
    safeLocalStorage.setItem('rota_planner_scroll_position', window.scrollY.toString());
    const currentDateObj = parseISO(currentDate);
    const nextDay = addDays(currentDateObj, 1);
    setCurrentDate(format(nextDay, 'yyyy-MM-dd'));
  };

  const goToPreviousWeek = () => {
    safeLocalStorage.setItem('rota_planner_scroll_position', window.scrollY.toString());
    const weekStartDate = getWeekStart(parseISO(currentDate));
    const prevWeekStart = addDays(weekStartDate, -7);
    setCurrentDate(format(prevWeekStart, 'yyyy-MM-dd'));
  };

  const goToCurrentWeek = () => {
    safeLocalStorage.setItem('rota_planner_scroll_position', window.scrollY.toString());
    const weekStartDate = getWeekStart(new Date());
    setCurrentDate(format(weekStartDate, 'yyyy-MM-dd'));
  };

  const goToToday = () => {
    safeLocalStorage.setItem('rota_planner_scroll_position', window.scrollY.toString());
    setCurrentDate(format(new Date(), 'yyyy-MM-dd'));
  };

  const goToNextWeek = () => {
    safeLocalStorage.setItem('rota_planner_scroll_position', window.scrollY.toString());
    const weekStartDate = getWeekStart(parseISO(currentDate));
    const nextWeekStart = addDays(weekStartDate, 7);
    setCurrentDate(format(nextWeekStart, 'yyyy-MM-dd'));
  };

  const formatDisplayDate = (dateString) => {
    const dateObj = parseISO(dateString);
    return format(dateObj, 'EEE d MMM yyyy');
  };

  const formatWeekRangeLabel = (dateString) => {
    const weekStartDate = getWeekStart(parseISO(dateString));
    const weekEndDate = addDays(weekStartDate, 6);
    return `${format(weekStartDate, 'd MMM')} – ${format(weekEndDate, 'd MMM')}`;
  };

  const handleLocationTabClick = (location) => {
    // Save current scroll position before changing location
    safeLocalStorage.setItem('rota_planner_scroll_position', window.scrollY.toString());
    setSelectedLocation(location);
    safeLocalStorage.setItem('selected_rota_location_view', location);
    setLocationMenuOpen(false);
  };

  const openLocationMenu = () => {
    const el = locationTriggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setLocationMenuPos({
      top: rect.bottom + 4,
      left: rect.left,
      width: Math.max(rect.width, 10 * 16),
    });
    setLocationMenuOpen((open) => !open);
  };

  useEffect(() => {
    if (!locationMenuOpen) return undefined;
    const onPointerDown = (e) => {
      const t = e.target;
      if (locationTriggerRef.current?.contains(t)) return;
      if (locationMenuRef.current?.contains(t)) return;
      setLocationMenuOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setLocationMenuOpen(false);
    };
    const onReposition = () => {
      const el = locationTriggerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      setLocationMenuPos({
        top: rect.bottom + 4,
        left: rect.left,
        width: Math.max(rect.width, 10 * 16),
      });
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [locationMenuOpen]);

  // Resetowanie błędu modalu przy otwieraniu/zamykaniu
  const openAddSlotForDay = (dateStr) => {
    setCurrentDate(dateStr);
    setModalError(null);
    setNewSlot(prev => ({ ...prev, location: selectedLocation || prev.location }));
    setShowAddSlotModal(true);
  };

  const openAddSlotForShift = (shiftType) => {
    setModalError(null);
    const defaults = {
      day: { start_time: '05:45', end_time: '18:00' },
      afternoon: { start_time: '14:00', end_time: '02:30' },
      night: { start_time: '17:45', end_time: '06:00' }
    };
    const { start_time, end_time } = defaults[shiftType] || defaults.day;
    setNewSlot(prev => ({
      ...prev,
      shift_type: shiftType,
      location: selectedLocation || prev.location,
      start_time,
      end_time
    }));
    setShowAddSlotModal(true);
  };

  const closeAddSlotModal = () => {
    setShowAddSlotModal(false);
    setModalError(null);
  };

  const openTemplateModal = () => {
    setShowTemplateModal(true);
  };

  const closeTemplateModal = () => {
    setShowTemplateModal(false);
  };

  const handleSaveTemplate = async (templateName) => {
    try {
      // Check if template name already exists
      const { data: existingTemplates, error: checkError } = await supabase
        .from('rota_templates')
        .select('id')
        .eq('name', templateName);
      
      if (checkError) throw checkError;
      
      if (existingTemplates && existingTemplates.length > 0) {
        setModalError('A template with this name already exists. Please choose a different name.');
        return false;
      }
      
      // Prepare slots data for storage (only slots for current date, so week view saves one day)
      const slotsForCurrentDate = slots.filter(s => s.date === currentDate);
      const templateSlots = slotsForCurrentDate.map(slot => ({
        shift_type: slot.shift_type,
        location: slot.location,
        start_time: slot.start_time,
        end_time: slot.end_time,
        capacity: slot.capacity
      }));
      
      // Save template
      const { error } = await supabase
        .from('rota_templates')
        .insert({
          name: templateName,
          slots: templateSlots,
          created_at: new Date()
        });
      
      if (error) throw error;
      
      await logSystemActivity(supabase, user, {
        entity_type: 'rota',
        action_type: 'template_saved',
        payload: { template_name: templateName, slots_count: templateSlots.length },
      });

      toast.success(`Template "${templateName}" saved successfully`);
      return true;
    } catch (error) {
      console.error('Error saving template:', error);
      toast.error('Failed to save template');
      return false;
    }
  };

  const handleApplyTemplate = async (templateId) => {
    try {
      // Fetch template data
      const { data: template, error: fetchError } = await supabase
        .from('rota_templates')
        .select('*')
        .eq('id', templateId)
        .single();
      
      if (fetchError) throw fetchError;
      
      if (!template || !template.slots || !Array.isArray(template.slots)) {
        toast.error('Invalid template data');
        return false;
      }
      
      // Check for existing slots on the current date
      const { data: existingSlots, error: checkError } = await supabase
        .from('scheduled_rota')
        .select('*')
        .eq('date', currentDate);
      
      if (checkError) throw checkError;
      
      if (existingSlots && existingSlots.length > 0) {
        const confirmation = window.confirm(
          `There are already ${existingSlots.length} slots scheduled for this date. Applying a template will add to these existing slots. Continue?`
        );
        
        if (!confirmation) return false;
      }
      
      // Prepare slots for insertion
      const slotsToInsert = template.slots.map(slot => ({
        date: currentDate,
        shift_type: slot.shift_type,
        location: slot.location,
        start_time: slot.start_time,
        end_time: slot.end_time,
        capacity: slot.capacity,
        user_id: null,
        status: null
      }));
      
      // Insert slots from template
      const { data: insertedSlots, error: insertError } = await supabase
        .from('scheduled_rota')
        .insert(slotsToInsert)
        .select();
      
      if (insertError) throw insertError;
      
      await logSystemActivity(supabase, user, {
        entity_type: 'rota',
        action_type: 'template_applied',
        payload: { date: currentDate, template_id: templateId, template_name: template.name, slots_count: slotsToInsert.length },
      });

      // Add newly inserted slots to UI
      const newSlots = insertedSlots.map(slot => ({
        id: slot.id,
        date: slot.date,
        shift_type: slot.shift_type,
        location: slot.location,
        start_time: slot.start_time,
        end_time: slot.end_time,
        capacity: slot.capacity,
        assigned_employees: [],
        status: null
      }));
      
      setSlots(prev => [...prev, ...newSlots]);
      
      toast.success(`Template "${template.name}" applied successfully`);
      return true;
    } catch (error) {
      console.error('Error applying template:', error);
      toast.error('Failed to apply template');
      return false;
    }
  };

  if (loading && !slots.length) {
    return (
      <div className="min-h-screen space-y-6 bg-gradient-to-br from-rota-page-bg-from via-rota-page-bg-via to-rota-page-bg-to p-6 animate-pulse motion-reduce:animate-none">
        <div className="space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="h-11 w-40 bg-rota-toolbar-border rounded-lg" />
            <div className="h-11 w-36 bg-rota-toolbar-border rounded-lg" />
            <div className="h-11 flex-1 bg-rota-toolbar-border rounded-lg" />
          </div>
          <div className="flex flex-wrap gap-2 border-t border-rota-toolbar-border pt-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-11 w-32 bg-rota-toolbar-border rounded-lg" />
            ))}
          </div>
        </div>
        <div className="grid grid-cols-7 gap-2">
          {Array.from({ length: 35 }).map((_, i) => (
            <div key={i} className="bg-rota-modal-bg rounded-lg border-2 border-rota-modal-border p-3 h-32">
              <div className="h-5 w-8 bg-rota-day-other-bg-from rounded mb-2" />
              <div className="space-y-1">
                <div className="h-3 bg-rota-toolbar-border rounded w-full" />
                <div className="h-3 bg-rota-toolbar-border rounded w-3/4" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const openDatePicker = () => {
    document.getElementById('date-select')?.showPicker?.();
  };

  /** Shared rota toolbar button chrome. Location select uses plain `admin-input` like Users/Availability. */
  const toolbarBtnClass =
    'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-rota-toolbar-border bg-rota-toolbar-bg px-3 text-sm font-semibold text-rota-text-primary transition-colors hover:bg-rota-day-other-bg-from focus:outline-none focus:ring-2 focus:ring-rota-input-focus-ring motion-reduce:transition-none';
  const toolbarIconBtnClass =
    'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-rota-text-primary transition-colors hover:bg-rota-day-other-bg-from motion-reduce:transition-none';
  const toolbarDividerClass = 'hidden h-4 w-px shrink-0 bg-rota-toolbar-border xl:block';

  const toolbarControls = (
    <>
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 xl:flex-nowrap xl:gap-x-3">
        <div className="relative inline-flex min-w-0 shrink-0">
          <button
            ref={locationTriggerRef}
            type="button"
            onClick={openLocationMenu}
            aria-haspopup="listbox"
            aria-expanded={locationMenuOpen}
            aria-label="Select location"
            className="admin-input inline-flex min-h-11 w-auto min-w-[8rem] max-w-[10rem] shrink-0 items-center justify-between gap-2 !pr-2 text-left"
          >
            <span className="truncate">
              {selectedLocation || locations[0]?.name || 'Location'}
            </span>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className={`h-4 w-4 shrink-0 text-rota-text-muted-light transition-transform motion-reduce:transition-none ${locationMenuOpen ? 'rotate-180' : ''}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
              aria-hidden="true"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {locationMenuOpen &&
            createPortal(
              <ul
                ref={locationMenuRef}
                role="listbox"
                aria-label="Locations"
                className="fixed z-[99998] max-h-72 overflow-auto rounded-lg border border-rota-modal-border bg-rota-modal-bg py-1 shadow-lg"
                style={{
                  top: locationMenuPos.top,
                  left: locationMenuPos.left,
                  width: locationMenuPos.width,
                }}
              >
                {locations.map((location) => {
                  const selected = (selectedLocation || locations[0]?.name) === location.name;
                  return (
                    <li key={location.id} role="option" aria-selected={selected}>
                      <button
                        type="button"
                        onClick={() => handleLocationTabClick(location.name)}
                        className={`flex min-h-11 w-full items-center px-3 text-left text-sm font-medium transition-colors motion-reduce:transition-none ${
                          selected
                            ? 'bg-rota-btn-primary-hover-bg text-rota-btn-primary-hover-text'
                            : 'text-rota-text-primary hover:bg-rota-day-other-bg-from'
                        }`}
                      >
                        {location.name}
                      </button>
                    </li>
                  );
                })}
              </ul>,
              document.body
            )}
        </div>

        <span className={toolbarDividerClass} aria-hidden="true" />

        <div
          className="inline-flex items-center gap-x-1"
          role="group"
          aria-label="Select view"
        >
          {['day', 'week'].map((mode, index) => (
            <React.Fragment key={mode}>
              {index > 0 && (
                <span className="h-5 w-px bg-rota-toolbar-border" aria-hidden="true" />
              )}
              <button
                type="button"
                onClick={() => setViewMode(mode)}
                aria-pressed={viewMode === mode}
                className={`inline-flex min-h-11 items-center rounded-md px-2.5 capitalize transition-colors motion-reduce:transition-none ${
                  viewMode === mode
                    ? 'text-sm font-semibold text-rota-text-primary'
                    : 'text-sm font-medium text-rota-text-muted hover:bg-rota-day-other-bg-from hover:text-rota-text-primary'
                }`}
              >
                {mode}
              </button>
            </React.Fragment>
          ))}
        </div>
      </div>

      <span className={toolbarDividerClass} aria-hidden="true" />

      <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 xl:flex-nowrap xl:gap-x-2">
        <button
          type="button"
          onClick={viewMode === 'day' ? goToPreviousDay : goToPreviousWeek}
          className={toolbarIconBtnClass}
          aria-label={viewMode === 'day' ? 'Previous day' : 'Previous week'}
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>

        {viewMode === 'day' ? (
          <button
            type="button"
            onClick={openDatePicker}
            className="min-h-11 min-w-0 max-w-[12rem] truncate rounded-md px-2.5 text-center text-sm font-semibold text-rota-text-primary transition-colors hover:bg-rota-day-other-bg-from motion-reduce:transition-none"
            aria-label="Open calendar"
          >
            {formatDisplayDate(currentDate)}
          </button>
        ) : (
          <button
            type="button"
            onClick={openDatePicker}
            className="min-h-11 min-w-0 max-w-[14rem] shrink-0 rounded-md px-2.5 text-center leading-tight transition-colors hover:bg-rota-day-other-bg-from motion-reduce:transition-none"
            aria-label="Open calendar"
          >
            <span className="block text-sm font-semibold text-rota-text-primary">
              Week {getWeek(parseISO(currentDate), { weekStartsOn: 6 })}
            </span>
            <span className="block text-xs font-medium text-rota-text-muted">
              {formatWeekRangeLabel(currentDate)}
            </span>
          </button>
        )}

        <label htmlFor="date-select" className="sr-only">
          Select date
        </label>
        <input
          id="date-select"
          type="date"
          value={currentDate}
          onChange={handleDateChange}
          className="sr-only"
          aria-label="Select date"
        />

        <button
          type="button"
          onClick={viewMode === 'day' ? goToNextDay : goToNextWeek}
          className={toolbarIconBtnClass}
          aria-label={viewMode === 'day' ? 'Next day' : 'Next week'}
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </button>

        <span className={toolbarDividerClass} aria-hidden="true" />

        <button
          type="button"
          onClick={viewMode === 'day' ? goToToday : goToCurrentWeek}
          className="inline-flex min-h-11 shrink-0 items-center rounded-md px-2.5 text-xs font-medium text-rota-text-muted transition-colors hover:bg-rota-day-other-bg-from hover:text-rota-text-primary motion-reduce:transition-none"
        >
          {viewMode === 'day' ? 'Today' : 'Current week'}
        </button>
      </div>

      <span className={toolbarDividerClass} aria-hidden="true" />

      <div className={`flex min-w-0 flex-wrap items-center gap-2 ${isDesktop ? 'ml-auto flex-nowrap' : 'border-t border-rota-toolbar-border pt-3 xl:ml-auto xl:flex-nowrap xl:border-t-0 xl:pt-0'}`}>
        <button
          type="button"
          onClick={handleCopyFromPreviousWeek}
          className={toolbarBtnClass}
          title="Copy last week"
          aria-label="Copy last week"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path d="M8 2a1 1 0 000 2h2a1 1 0 100-2H8z" />
            <path d="M3 5a2 2 0 012-2 3 3 0 003 3h2a3 3 0 003-3 2 2 0 012 2v6h-4.586l1.293-1.293a1 1 0 00-1.414-1.414l-3 3a1 1 0 000 1.414l3 3a1 1 0 001.414-1.414L10.414 13H15v3a2 2 0 01-2 2H5a2 2 0 01-2-2V5zM15 11h2a1 1 0 110 2h-2v-2z" />
          </svg>
          <span>Copy last week</span>
        </button>

        <button
          type="button"
          onClick={openTemplateModal}
          className={toolbarBtnClass}
          title="Templates"
          aria-label="Templates"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path d="M9 2a1 1 0 000 2h2a1 1 0 100-2H9z" />
            <path fillRule="evenodd" d="M4 5a2 2 0 012-2 3 3 0 003 3h2a3 3 0 003-3 2 2 0 012 2v11a2 2 0 01-2 2H6a2 2 0 01-2-2V5zm3 4a1 1 0 000 2h.01a1 1 0 100-2H7zm3 0a1 1 0 000 2h3a1 1 0 100-2h-3zm-3 4a1 1 0 100 2h.01a1 1 0 100-2H7zm3 0a1 1 0 100 2h3a1 1 0 100-2h-3z" clipRule="evenodd" />
          </svg>
          <span>Templates</span>
        </button>

        <ExportRotaButton
          weekStart={getWeekStart(currentDate)}
          pendingCount={pendingAdditionalCount}
          onBaselineChanged={() => setBaselineEpoch((n) => n + 1)}
          label="Send to agency"
          className={`${toolbarBtnClass} !h-auto !w-auto`}
        />

        <RotaWhatsAppSendButton
          weekStart={getWeekStart(parseISO(currentDate))}
          className={`${toolbarBtnClass} !h-auto`}
        />
      </div>
    </>
  );

  const desktopToolbarPortal = toolbarHost
    ? createPortal(
      <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-x-2 overflow-visible">
        {toolbarControls}
      </div>,
      toolbarHost,
    )
    : null;

  return (
    <div className="space-y-3 sm:space-y-6">
      {desktopToolbarPortal}
      {/* Mobile-only sticky toolbar; desktop controls live in the logo header bar */}
      {!isDesktop && (
        <div className="sticky top-0 z-40 border-b border-rota-toolbar-border bg-rota-toolbar-bg py-2.5 shadow-sm">
          <div className="flex flex-col gap-3">
            {toolbarControls}
          </div>
        </div>
      )}

      <div className="space-y-4 md:space-y-8">
        {viewMode === 'day' ? (
          /* Day view: three columns side by side */
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 md:gap-6">
            {['day', 'afternoon', 'night'].map((shiftType) => {
              const shiftSlots = slotsByShift[shiftType];
              const title = shiftType.charAt(0).toUpperCase() + shiftType.slice(1) + ' Shift';
              const shiftPeopleTotal = shiftSlots.reduce(
                (sum, slot) => sum + countUniqueAssigned(slot.assigned_employees),
                0,
              );
              return (
                <div key={shiftType} className="space-y-2.5 sm:space-y-4 flex flex-col">
                  <h3 className="flex items-center justify-between gap-2 border-b-2 border-rota-toolbar-border pb-1.5 text-base font-semibold capitalize text-rota-text-primary sm:pb-2 sm:text-xl">
                    <span>{title}</span>
                    <span
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rota-badge-partial-border bg-rota-badge-partial-bg px-2 py-0.5 text-sm font-semibold normal-case text-rota-badge-partial-text"
                      title={`Total people on ${title.toLowerCase()}`}
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                        <path d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" />
                      </svg>
                      {shiftPeopleTotal}
                    </span>
                  </h3>
                  {shiftSlots.length === 0 ? (
                    <p className="italic text-rota-text-muted-light">No slots scheduled for this shift</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5 items-stretch sm:gap-4">
                      {shiftSlots.map(slot => (
                        <SlotCard
                          key={slot.id}
                          slot={slot}
                          sameDaySlots={slots.filter((s) => s.date === slot.date)}
                          handleOpenAssignModal={handleOpenAssignModal}
                          handleDeleteSlot={handleDeleteSlot}
                          handleOpenEditModal={handleOpenEditModal}
                          isAdmin={true}
                          assignedCountMode="plain"
                        />
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => openAddSlotForShift(shiftType)}
                    className="mt-2 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-rota-input-border bg-rota-day-other-bg-from py-2 text-sm font-semibold text-rota-text-muted transition-colors hover:border-rota-input-focus-border hover:bg-rota-btn-primary-hover-bg hover:text-rota-text-primary motion-reduce:transition-none"
                    title={`Add slot for ${title}`}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M10 5a1 1 0 011 1v3h3a1 1 0 110 2h-3v3a1 1 0 11-2 0v-3H6a1 1 0 110-2h3V6a1 1 0 011-1z" clipRule="evenodd" />
                    </svg>
                    Add slot
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          /* Week view: grid of 7 days, each day one column of slots sorted by start_time */
          <div className="overflow-x-auto pb-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-7 gap-4 md:gap-3 min-w-0 w-max">
            {Array.from({ length: 7 }).map((_, index) => {
              const dateObj = addDays(getWeekStart(parseISO(currentDate)), index);
              const dateStr = format(dateObj, 'yyyy-MM-dd');
              const isToday = dateStr === format(new Date(), 'yyyy-MM-dd');
              const slotsForDay = slots
                .filter(s => s.date === dateStr)
                .sort((a, b) => a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time));
              const shiftCounts = {
                day: slotsForDay.filter(s => s.shift_type === 'day').reduce((sum, s) => sum + countUniqueAssigned(s.assigned_employees), 0),
                afternoon: slotsForDay.filter(s => s.shift_type === 'afternoon').reduce((sum, s) => sum + countUniqueAssigned(s.assigned_employees), 0),
                night: slotsForDay.filter(s => s.shift_type === 'night').reduce((sum, s) => sum + countUniqueAssigned(s.assigned_employees), 0)
              };
              return (
                <div
                  key={dateStr}
                  className={`bg-rota-modal-bg rounded-xl shadow-lg overflow-hidden border-2 min-w-[280px] ${
                    isToday
                      ? 'ring-2 ring-rota-day-today-bg-from border-rota-day-today-bg-from'
                      : 'border-rota-toolbar-border'
                  }`}
                >
                  <div
                    className={`p-4 text-center rounded-t-xl ${
                      isToday
                        ? 'bg-gradient-to-br from-rota-day-today-bg-from to-rota-day-today-bg-to text-rota-day-today-text shadow-md'
                        : 'bg-gradient-to-br from-rota-day-other-bg-from to-rota-day-other-bg-to text-rota-day-other-text'
                    }`}
                  >
                    <div className="text-xl font-medium uppercase tracking-wide opacity-90">
                      {format(dateObj, 'EEEE')}
                    </div>
                    <div className="text-base font-bold mt-1">
                      {format(dateObj, 'do')} {format(dateObj, 'MMMM')}
                    </div>
                    {(shiftCounts.day > 0 || shiftCounts.afternoon > 0 || shiftCounts.night > 0) && (
                      <div className="mt-2 flex flex-row flex-wrap items-center justify-center gap-1.5">
                        {shiftCounts.day > 0 && (
                          <span className="inline-flex items-center text-xs bg-rota-badge-partial-bg text-rota-badge-partial-text px-1.5 py-0.5 rounded-full border border-rota-badge-partial-border">
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 mr-0.5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                              <path fillRule="evenodd" d="M10 2a1 1 0 011 1v1a1 1 0 11-2 0V3a1 1 0 011-1zm4 8a4 4 0 11-8 0 4 4 0 018 0zm-.464 4.95l.707.707a1 1 0 001.414-1.414l-.707-.707a1 1 0 00-1.414 1.414zm2.12-10.607a1 1 0 010 1.414l-.706.707a1 1 0 11-1.414-1.414l.707-.707a1 1 0 011.414 0zM17 11a1 1 0 100-2h-1a1 1 0 100 2h1zm-7 4a1 1 0 011 1v1a1 1 0 11-2 0v-1a1 1 0 011-1zM5.05 6.464A1 1 0 106.465 5.05l-.708-.707a1 1 0 00-1.414 1.414l.707.707zm1.414 8.486l-.707.707a1 1 0 01-1.414-1.414l.707-.707a1 1 0 011.414 1.414zM4 11a1 1 0 100-2H3a1 1 0 000 2h1z" clipRule="evenodd" />
                            </svg>
                            {shiftCounts.day}
                          </span>
                        )}
                        {shiftCounts.afternoon > 0 && (
                          <span className="inline-flex items-center rounded-full border border-rota-badge-partial-low-border bg-rota-badge-partial-low-bg px-1.5 py-0.5 text-xs text-rota-badge-partial-low-text">
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 mr-0.5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                              <path d="M17.293 13.293A8 8 0 016.707 2.707a8.001 8.001 0 1010.586 10.586z" />
                            </svg>
                            {shiftCounts.afternoon}
                          </span>
                        )}
                        {shiftCounts.night > 0 && (
                          <span className="inline-flex items-center text-xs bg-rota-btn-primary-hover-bg text-rota-btn-primary-hover-text px-1.5 py-0.5 rounded-full border border-rota-input-focus-border">
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 mr-0.5 flex-shrink-0" viewBox="0 0 20 20" fill="currentColor">
                              <path d="M17.293 13.293A8 8 0 016.707 2.707a8.001 8.001 0 1010.586 10.586z" />
                            </svg>
                            {shiftCounts.night}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="p-2 min-h-[120px] flex flex-col overflow-visible">
                    {slotsForDay.length === 0 ? (
                      <p className="text-center text-rota-text-muted-light text-sm py-4">No slots</p>
                    ) : (
                      <div className="space-y-2 flex flex-col">
                        {slotsForDay.map(slot => (
                          <SlotCard
                            key={slot.id}
                            slot={slot}
                            sameDaySlots={slots.filter((s) => s.date === slot.date)}
                            handleOpenAssignModal={handleOpenAssignModal}
                            handleDeleteSlot={handleDeleteSlot}
                            handleOpenEditModal={handleOpenEditModal}
                            isAdmin={true}
                            assignedCountMode="plain"
                          />
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => openAddSlotForDay(dateStr)}
                      className="mt-2 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-rota-input-border bg-rota-day-other-bg-from py-2 text-sm font-semibold text-rota-text-muted transition-colors hover:border-rota-input-focus-border hover:bg-rota-btn-primary-hover-bg hover:text-rota-text-primary motion-reduce:transition-none"
                      title="Add slot for this day"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M10 5a1 1 0 011 1v3h3a1 1 0 110 2h-3v3a1 1 0 11-2 0v-3H6a1 1 0 110-2h3V6a1 1 0 011-1z" clipRule="evenodd" />
                      </svg>
                      Add slot
                    </button>
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        )}
      </div>

      {/* Add Slot Modal */}
      {showAddSlotModal && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-rota-modal-overlay p-4">
          <div className="mx-auto w-full max-w-xl overflow-hidden rounded-xl border border-rota-modal-border bg-rota-modal-bg shadow-2xl">
            <div className="flex flex-col gap-5 p-6">
              <h3 className="mb-2 text-xl font-semibold text-rota-text-primary">Add New Slot</h3>

              {modalError && (
                <div className="rounded-lg border border-rota-alert-error-border bg-rota-alert-error-bg p-3">
                  <div className="flex items-start">
                    <svg xmlns="http://www.w3.org/2000/svg" className="mr-2 h-5 w-5 flex-shrink-0 text-rota-alert-error-text" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                    </svg>
                    <div>
                      <p className="font-medium text-rota-alert-error-text">{modalError}</p>
                      {modalError.includes('already exists') && (
                        <p className="mt-1 text-sm text-rota-alert-error-text">
                          Tip: Look for a slot with the same location and time and adjust its capacity instead of creating a duplicate.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-4">
                <div>
                  <label className="mb-1 block text-sm font-medium text-rota-text-primary">Shift Type</label>
                  <select
                    value={newSlot.shift_type}
                    onChange={(e) => {
                      const shiftType = e.target.value;
                      let startTime = newSlot.start_time;
                      let endTime = newSlot.end_time;

                      if (shiftType === 'day') {
                        startTime = '05:45';
                        endTime = '18:00';
                      } else if (shiftType === 'afternoon') {
                        startTime = '14:00';
                        endTime = '02:30';
                      } else if (shiftType === 'night') {
                        startTime = '17:45';
                        endTime = '06:00';
                      }

                      setNewSlot({
                        ...newSlot,
                        shift_type: shiftType,
                        start_time: startTime,
                        end_time: endTime
                      });
                    }}
                    className="w-full rounded-md border border-rota-input-border bg-rota-modal-bg px-3 py-2 text-rota-text-primary focus:border-rota-input-focus-border focus:outline-none focus:ring-2 focus:ring-rota-input-focus-ring"
                  >
                    <option value="day">Day</option>
                    <option value="afternoon">Afternoon</option>
                    <option value="night">Night</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-charcoal">Location</label>
                  <select
                    value={newSlot.location}
                    onChange={(e) => {
                      setNewSlot({ ...newSlot, location: e.target.value });
                      safeLocalStorage.setItem('preferred_rota_location', e.target.value);
                    }}
                    className="w-full rounded-md border border-rota-input-border bg-rota-modal-bg px-3 py-2 text-rota-text-primary focus:border-rota-input-focus-border focus:outline-none focus:ring-2 focus:ring-rota-input-focus-ring"
                  >
                    {locations.map(location => (
                      <option 
                        key={location.id} 
                        value={location.name}
                      >
                        {location.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-sm font-medium text-charcoal">Start Time</label>
                    <button 
                      onClick={() => handleTimePickerOpen('start')}
                      className="flex w-full items-center justify-between rounded-md border border-rota-input-border bg-rota-modal-bg px-3 py-2 text-left text-rota-text-primary transition hover:bg-rota-btn-primary-hover-bg focus:outline-none focus:ring-2 focus:ring-rota-input-focus-ring focus:border-rota-input-focus-border"
                    >
                      <span>{newSlot.start_time}</span>
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-rota-text-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                    </button>
                  </div>

                  <div>
                    <label className="mb-1 block text-sm font-medium text-rota-text-primary">End Time</label>
                    <button 
                      onClick={() => handleTimePickerOpen('end')}
                      className="flex w-full items-center justify-between rounded-md border border-gray-300 bg-white px-3 py-2 text-left text-charcoal transition hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-black/10"
                    >
                      <span>{newSlot.end_time}</span>
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-rota-text-primary">Capacity (Staff needed)</label>
                  <div className="flex w-full items-center overflow-hidden rounded-lg border border-rota-input-border">
                    <button
                      type="button"
                      onClick={() => {
                        if (newSlot.capacity > 1) {
                          setNewSlot({ ...newSlot, capacity: newSlot.capacity - 1 });
                        }
                      }}
                      className="flex flex-1 items-center justify-center bg-rota-day-other-bg-from px-4 py-3 text-rota-text-primary transition hover:bg-rota-btn-primary-hover-bg"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 12H4" />
                      </svg>
                    </button>
                    <div className="flex-1 bg-rota-modal-bg py-3 text-center text-lg font-semibold text-rota-text-primary">
                      {newSlot.capacity}
                    </div>
                    <button
                      type="button"
                      onClick={() => setNewSlot({ ...newSlot, capacity: newSlot.capacity + 1 })}
                      className="flex flex-1 items-center justify-center bg-rota-day-other-bg-from px-4 py-3 text-rota-text-primary transition hover:bg-rota-btn-primary-hover-bg"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                      </svg>
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-6 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={closeAddSlotModal}
                  className="rounded-md border-2 border-rota-btn-outline-border px-4 py-2 text-rota-btn-outline-text transition hover:bg-rota-btn-primary-hover-bg"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleAddSlot}
                  className="rounded-md border-2 border-rota-text-primary bg-rota-modal-bg px-4 py-2 text-rota-text-primary transition hover:bg-rota-day-other-bg-from"
                >
                  Add Slot
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Time Picker Modal */}
      {showTimePickerModal && createPortal(
        <TimePicker 
          onClose={() => {
            setShowTimePickerModal(false);
            setTimePickerCallback(null);
          }}
          onSelectTime={handleTimeSelect}
          initialTime={activeTimeField === 'start' ? (slotToEdit ? slotToEdit.start_time : newSlot.start_time) : (slotToEdit ? slotToEdit.end_time : newSlot.end_time)}
        />,
        document.body
      )}

      {/* Assign Employee Modal */}
      {showAssignModal && selectedSlot && createPortal(
        <AssignModal
          slot={selectedSlot}
          locations={locations}
          onClose={() => setShowAssignModal(false)}
          onAssign={(employeeId, isAssigning, task) => 
            handleEmployeeAssignment(selectedSlot.id, employeeId, isAssigning, task)
          }
          onUpdateSlot={handleUpdateSlot}
          onNavigateDay={handleAssignModalNavigateDay}
        />,
        document.body
      )}

      {/* Edit Slot Modal */}
      {showEditModal && slotToEdit && createPortal(
        <EditSlotModal
          isOpen={showEditModal}
          slot={slotToEdit}
          locations={locations}
          onClose={() => {
            setShowEditModal(false);
            setSlotToEdit(null);
          }}
          onUpdate={handleUpdateSlot}
          onShowTimePicker={handleOpenTimePickerForEdit}
        />,
        document.body
      )}

      {/* Template Modal */}
      {showTemplateModal && createPortal(
        <TemplateModal
          onClose={closeTemplateModal}
          onSaveTemplate={handleSaveTemplate}
          onApplyTemplate={handleApplyTemplate}
          currentDate={currentDate}
        />,
        document.body
      )}
    </div>
  );
};

export default RotaManager; 