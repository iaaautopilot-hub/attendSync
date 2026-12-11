import { supabase } from './lib/supabase';
import bcrypt from 'bcryptjs';
import { logSystemEvent } from './utils/systemLogger';
import { normalizeRolePermissions, computeEffectivePermissions } from './utils/permissionUtils';

const AUTH_KEY = 'attendance_app_user';

const ROLE_MAP = {
  'admin': '08db30cb-be6d-4880-bfb8-fc5372bab3ee',
  'system administrator': 'd1b7d519-8664-4e1b-b461-12c8b7470ea2',
  'chairman': '2ac81965-9702-4886-9105-a060a74a06aa',
  'instructor': 'dbf92d41-16b4-4b93-9a33-82148ba8ceec'
};

const ROLE_ID_MAP = {
  '08db30cb-be6d-4880-bfb8-fc5372bab3ee': 'Admin',
  'd1b7d519-8664-4e1b-b461-12c8b7470ea2': 'System Administrator',
  '2ac81965-9702-4886-9105-a060a74a06aa': 'Chairman',
  'dbf92d41-16b4-4b93-9a33-82148ba8ceec': 'Instructor'
};

const getRoleId = (roleName) => {
  return ROLE_MAP[roleName?.toLowerCase()] || null;
};

// --- ROLE MANAGEMENT ---

let cachedRoles = null;
let lastRolesFetchTime = 0;
const ROLES_CACHE_TTL = 120000; // 2 minutes

export const invalidateRolesCache = () => {
  cachedRoles = null;
  lastRolesFetchTime = 0;
};

export const CORE_SYSTEM_ROLES = ['System Administrator', 'Admin', 'Instructor', 'Chairman'];

const DEFAULT_ROLES_FALLBACK = [
  { id: ROLE_MAP['system administrator'], role_name: 'System Administrator', role_description: 'Full system control, roles, departments, users, events, and certificates.', permissions: normalizeRolePermissions('System Administrator') },
  { id: ROLE_MAP['admin'], role_name: 'Admin', role_description: 'Departmental event scheduling, user management, analytics, and certificates.', permissions: normalizeRolePermissions('Admin') },
  { id: ROLE_MAP['instructor'], role_name: 'Instructor', role_description: 'Conducts training sessions, activates attendance, views analytics, and issues certificates.', permissions: normalizeRolePermissions('Instructor') },
  { id: ROLE_MAP['chairman'], role_name: 'Chairman', role_description: 'Leads meetings, activates attendance sessions, and verifies attendee lists.', permissions: normalizeRolePermissions('Chairman') }
];

const formatRoleDisplayName = (name = '') => {
  const lower = name.trim().toLowerCase();
  if (lower === 'system administrator') return 'System Administrator';
  if (lower === 'admin') return 'Admin';
  if (lower === 'instructor') return 'Instructor';
  if (lower === 'chairman') return 'Chairman';
  return name.trim();
};

export const getAllRoles = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && cachedRoles && (now - lastRolesFetchTime) < ROLES_CACHE_TTL) {
    return cachedRoles;
  }

  const { data, error } = await supabase
    .from('roles')
    .select('*')
    .order('role_name');

  if (error || !data || data.length === 0) {
    if (error) console.error('Error fetching roles:', error);
    return cachedRoles || DEFAULT_ROLES_FALLBACK;
  }

  cachedRoles = data.map(r => {
    const displayName = formatRoleDisplayName(r.role_name);
    return {
      ...r,
      role_name: displayName,
      raw_role_name: r.role_name,
      permissions: normalizeRolePermissions(displayName, r.permissions)
    };
  });
  lastRolesFetchTime = now;
  return cachedRoles;
};

const resolveRoleIdDynamic = async (roleName) => {
  if (!roleName) return null;
  const staticId = getRoleId(roleName);
  if (staticId) return staticId;

  const allRoles = await getAllRoles();
  const matched = allRoles.find(r => r.role_name.toLowerCase() === roleName.trim().toLowerCase());
  return matched?.id || allRoles[0]?.id || ROLE_MAP['chairman'];
};

export const addRole = async ({ role_name, role_description = '', permissions = null }) => {
  const cleanName = role_name?.trim();
  if (!cleanName) return { data: null, error: { message: 'Role name is required.' } };

  const normalizedPerms = normalizeRolePermissions(cleanName, permissions);

  const { data, error } = await supabase
    .from('roles')
    .insert([{ role_name: cleanName, role_description: role_description.trim(), permissions: normalizedPerms }])
    .select()
    .maybeSingle();

  if (error) {
    console.error('Error adding role:', error);
    return { data: null, error };
  }

  invalidateRolesCache();
  cachedCurrentUser = null;
  logSystemEvent({
    level: 'INFO',
    action: 'ROLE_CREATED',
    details: `Created new role: ${cleanName}`
  });
  return { data, error: null };
};

export const updateRole = async (id, { role_name, role_description = '', permissions = null }, previousRoleName = null) => {
  const cleanName = role_name?.trim();
  if (!cleanName) return { data: null, error: { message: 'Role name is required.' } };

  const updatePayload = {
    role_name: cleanName,
    role_description: role_description.trim()
  };
  if (permissions) {
    updatePayload.permissions = normalizeRolePermissions(cleanName, permissions);
  }

  const { data, error } = await supabase
    .from('roles')
    .update(updatePayload)
    .eq('id', id)
    .select()
    .maybeSingle();

  if (error) {
    console.error('Error updating role:', error);
    return { data: null, error };
  }

  // If a custom role was renamed, sync users.multi_roles references
  if (previousRoleName && previousRoleName.toLowerCase() !== cleanName.toLowerCase()) {
    const allUsers = await getAllUsers(true);
    const affected = allUsers.filter(u =>
      (u.multi_roles || []).some(r => r.toLowerCase() === previousRoleName.toLowerCase())
    );
    for (const u of affected) {
      const updatedRoles = (u.multi_roles || []).map(r =>
        r.toLowerCase() === previousRoleName.toLowerCase() ? cleanName : r
      );
      await supabase.from('users').update({ multi_roles: updatedRoles }).eq('staff_id', u.staff_id);
    }
    if (affected.length > 0) invalidateUsersCache();
  }

  invalidateRolesCache();
  cachedCurrentUser = null;
  logSystemEvent({
    level: 'INFO',
    action: 'ROLE_UPDATED',
    details: `Updated role "${cleanName}"`
  });
  return { data, error: null };
};

export const updateRolePermissions = async (id, roleName, permissions) => {
  const normalizedPerms = normalizeRolePermissions(roleName, permissions);

  const { data, error } = await supabase
    .from('roles')
    .update({ permissions: normalizedPerms })
    .eq('id', id)
    .select()
    .maybeSingle();

  if (error) {
    console.error('Error updating role permissions:', error);
    return { data: null, error };
  }

  invalidateRolesCache();
  cachedCurrentUser = null;
  logSystemEvent({
    level: 'INFO',
    action: 'ROLE_PERMISSIONS_UPDATED',
    details: `Updated Read/Write/Delete permissions for role "${roleName}"`
  });
  return { data, error: null };
};

export const deleteRole = async (id, roleName = '') => {
  if (CORE_SYSTEM_ROLES.some(cr => cr.toLowerCase() === roleName.toLowerCase())) {
    return { error: { message: `Core system role "${roleName}" cannot be deleted.` } };
  }

  const { error } = await supabase.from('roles').delete().eq('id', id);
  if (error) {
    console.error('Error deleting role:', error);
    return { error };
  }

  // Clean up references in users.multi_roles
  if (roleName) {
    const allUsers = await getAllUsers(true);
    const affected = allUsers.filter(u =>
      (u.multi_roles || []).some(r => r.toLowerCase() === roleName.toLowerCase())
    );
    for (const u of affected) {
      const remaining = (u.multi_roles || []).filter(r => r.toLowerCase() !== roleName.toLowerCase());
      const nonDeptRemaining = remaining.filter(r => !r.startsWith('dept:'));
      const finalRoles = nonDeptRemaining.length > 0 ? remaining : ['Chairman'];
      const fallbackRoleId = await resolveRoleIdDynamic(finalRoles.find(r => !r.startsWith('dept:')) || 'Chairman');
      await supabase
        .from('users')
        .update({ multi_roles: finalRoles, role_id: fallbackRoleId })
        .eq('staff_id', u.staff_id);
    }
    if (affected.length > 0) invalidateUsersCache();
  }

  invalidateRolesCache();
  logSystemEvent({
    level: 'WARN',
    action: 'ROLE_DELETED',
    details: `Deleted custom role "${roleName || id}"`
  });
  return { error: null };
};

export const updateUserRoles = async (staffId, multiRoles) => {
  const nonDeptRoles = (multiRoles || []).filter(r => !r.startsWith('dept:'));
  if (nonDeptRoles.length === 0) {
    return { data: null, error: { message: 'User must have at least one assigned role.' } };
  }

  const primaryRoleId = await resolveRoleIdDynamic(nonDeptRoles[0]);

  const { data, error } = await supabase
    .from('users')
    .update({
      multi_roles: multiRoles,
      role_id: primaryRoleId
    })
    .eq('staff_id', staffId)
    .select('staff_id, full_name, multi_roles, role_id')
    .maybeSingle();

  if (error) {
    console.error('Error updating user roles:', error);
    return { data: null, error };
  }

  invalidateUsersCache();
  return { data, error: null };
};

// --- AUTH & USER MANAGEMENT ---

let cachedAllUsers = null;
let lastAllUsersFetchTime = 0;
const ALL_USERS_CACHE_TTL = 60000; // 60 seconds

export const invalidateUsersCache = () => {
  cachedAllUsers = null;
  lastAllUsersFetchTime = 0;
};

export const getAllUsers = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && cachedAllUsers && (now - lastAllUsersFetchTime) < ALL_USERS_CACHE_TTL) {
    return cachedAllUsers;
  }

  // Exclude password and heavy base64 signature_data from bulk user list to save egress
  const { data, error } = await supabase
    .from('users')
    .select('staff_id, full_name, email, username, loa_no, must_change_password, multi_roles, role_id, roles(role_name), rank(rank_name), hub(hub_name)');

  if (error) {
    console.error('Error fetching users:', error);
    return cachedAllUsers || [];
  }

  // Flatten and map for easier app usage
  cachedAllUsers = data.map(u => {
    const legacyRole = u.roles?.role_name
      ? u.roles.role_name.charAt(0).toUpperCase() + u.roles.role_name.slice(1)
      : (ROLE_ID_MAP[u.role_id] || 'Chairman');

    return {
      ...u,
      id: u.staff_id,
      name: u.full_name,
      multi_roles: u.multi_roles && u.multi_roles.length > 0 ? u.multi_roles : [legacyRole],
      role: (u.multi_roles && u.multi_roles.length > 0) ? u.multi_roles[0] : legacyRole,
      rank: u.rank?.rank_name || '',
      hub: u.hub?.hub_name || ''
    };
  });
  lastAllUsersFetchTime = now;
  return cachedAllUsers;
};

export const getUsersByRole = async (roleName) => {
  const all = await getAllUsers();
  return all.filter(u => u.multi_roles?.some(r => r.toLowerCase() === roleName?.toLowerCase()));
};

export const validateLogin = async (username, password) => {
  console.log('Attempting login for:', username);
  const { data, error } = await supabase
    .from('users')
    .select('staff_id, full_name, username, password, role_id, multi_roles, roles(role_name)')
    .ilike('username', username);

  if (error || !data || data.length === 0) {
    console.warn('No user found.');
    return null;
  }

  const user = data[0];

  // Try bcrypt comparison
  let isMatch = false;
  try {
    isMatch = bcrypt.compareSync(password, user.password);
  } catch (e) {
    // Malformed hash or plain text
    isMatch = false;
  }

  // If no hash match, check for plain-text (migration path)
  if (!isMatch && password === user.password) {
    console.log('Plain-text password detected. Upgrading to hash...');
    const salt = bcrypt.genSaltSync(10);
    const hash = bcrypt.hashSync(password, salt);
    await supabase.from('users').update({ password: hash }).eq('staff_id', user.staff_id);
    isMatch = true;
  }

  if (!isMatch) {
    console.warn('Password mismatch.');
    return null;
  }

  console.log('Login successful for:', user.full_name);
  const legacyRole = user.roles?.role_name || ROLE_ID_MAP[user.role_id] || 'Admin';
  return {
    ...user,
    name: user.full_name,
    multi_roles: user.multi_roles && user.multi_roles.length > 0 ? user.multi_roles : [legacyRole],
    role: (user.multi_roles && user.multi_roles.length > 0) ? user.multi_roles[0] : legacyRole
  };
};

export const loginUser = (username, multi_roles) => {
  // Deprecated for Google SSO but kept for compatibility
  const user = { username, multi_roles, token: Date.now().toString() };
  localStorage.setItem(AUTH_KEY, JSON.stringify(user));
  return user;
};

let cachedCurrentUser = null;
let lastUserFetchTime = 0;
const USER_CACHE_TTL = 30000; // 30 seconds

export const logoutUser = async () => {
  cachedCurrentUser = null;
  lastUserFetchTime = 0;
  await supabase.auth.signOut();
  localStorage.removeItem(AUTH_KEY);
};

export const getCurrentUser = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && cachedCurrentUser && (now - lastUserFetchTime) < USER_CACHE_TTL) {
    return cachedCurrentUser;
  }

  const { data: { session } } = await supabase.auth.getSession();

  if (!session) {
    cachedCurrentUser = null;
    return null;
  }

  const email = session.user.email;

  // Select only lightweight identity fields - never fetch base64 signature_data or password here
  const { data, error } = await supabase
    .from('users')
    .select('staff_id, full_name, email, username, loa_no, multi_roles, role_id, roles(role_name)')
    .eq('email', email)
    .limit(1);

  const user = data && data.length > 0 ? data[0] : null;

  if (error || !user) {
    console.warn("Authenticated via Google but email not found in users table:", email);
    cachedCurrentUser = null;
    return null;
  }

  const legacyRole = user.roles?.role_name || ROLE_ID_MAP[user.role_id] || 'Admin';
  const resolvedMultiRoles = user.multi_roles && user.multi_roles.length > 0 ? user.multi_roles : [legacyRole];
  const allRoles = await getAllRoles();
  const effectivePermissions = computeEffectivePermissions(resolvedMultiRoles, allRoles);

  cachedCurrentUser = {
    ...user,
    id: user.staff_id,
    name: user.full_name,
    staff_id: user.staff_id,
    multi_roles: resolvedMultiRoles,
    role: resolvedMultiRoles[0],
    permissions: effectivePermissions,
    token: session.access_token
  };
  lastUserFetchTime = now;
  return cachedCurrentUser;
};


export const addUser = async (userData) => {
  const rolesArr = userData.multi_roles || [userData.role];
  const primaryRoleName = rolesArr.find(r => !r.startsWith('dept:')) || rolesArr[0];
  const roleId = await resolveRoleIdDynamic(primaryRoleName);

  // Hash password before saving
  const salt = bcrypt.genSaltSync(10);
  const hashedPassword = bcrypt.hashSync(userData.password || '123', salt);

  const { data, error } = await supabase
    .from('users')
    .insert([{
      staff_id: userData.staffId || userData.username,
      full_name: userData.name,
      username: userData.username || userData.staffId,
      password: hashedPassword,
      role_id: roleId,
      multi_roles: rolesArr,
      email: userData.email,
      loa_no: userData.loaNo
    }])
    .select();

  if (error) {
    console.error('Error adding user:', error);
    return { error };
  }

  invalidateUsersCache();
  return { data: data?.[0] || null };
};

export const updateUser = async (userData) => {
  const rolesArr = userData.multi_roles || [userData.role];
  const primaryRoleName = rolesArr.find(r => !r.startsWith('dept:')) || rolesArr[0];
  const roleId = await resolveRoleIdDynamic(primaryRoleName);

  if (!roleId) {
    console.error('Role not found for:', rolesArr);
    return { error: { message: `Role "${rolesArr.join(', ')}" not found in database.` } };
  }

  // 2. Perform the update
  const { data, error } = await supabase
    .from('users')
    .update({
      staff_id: userData.staffId, // New ID
      full_name: userData.name,
      username: userData.username || userData.staffId,
      // Only update password if explicitly provided and not empty
      ...(userData.password && userData.password !== '••••••••' ? { password: bcrypt.hashSync(userData.password, bcrypt.genSaltSync(10)) } : {}),
      role_id: roleId,
      multi_roles: rolesArr,
      email: userData.email,
      loa_no: userData.loaNo
    })
    .eq('staff_id', userData.original_staff_id || userData.staffId)
    .select();

  if (error) {
    console.error('Error updating user:', error);
    return { error };
  }

  invalidateUsersCache();
  return { data: data?.[0] || null };
};
export const updateUserSignature = async (staffId, signatureData) => {
  const { error } = await supabase
    .from('users')
    .update({ signature_data: signatureData })
    .eq('staff_id', staffId);
  return !error;
};
export const updateUserLoa = async (staffId, loaNo) => {
  if (!staffId || !loaNo) return false;
  const { error } = await supabase
    .from('users')
    .update({ loa_no: loaNo.trim() })
    .eq('staff_id', staffId);
  if (!error) invalidateUsersCache();
  return !error;
};
export const deleteUser = async (staffId) => {
  invalidateUsersCache();
  return await supabase.from('users').delete().eq('staff_id', staffId);
};

let cachedDepartments = null;
let lastDeptFetchTime = 0;
const DEPT_CACHE_TTL = 300000; // 5 minutes

export const getAllDepartments = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && cachedDepartments && (now - lastDeptFetchTime) < DEPT_CACHE_TTL) {
    return cachedDepartments;
  }

  const { data, error } = await supabase
    .from('departments')
    .select('*')
    .order('name');
  if (error) {
    console.error('Error fetching departments:', error);
    return cachedDepartments || [];
  }
  cachedDepartments = data;
  lastDeptFetchTime = now;
  return data;
};

export const addDepartment = async (department) => {
  cachedDepartments = null;
  const { data, error } = await supabase
    .from('departments')
    .insert([department])
    .select();
  if (error) throw error;
  return data[0];
};

export const updateDepartment = async (id, updates) => {
  cachedDepartments = null;
  const { data, error } = await supabase
    .from('departments')
    .update(updates)
    .eq('id', id)
    .select();
  if (error) throw error;
  return data[0];
};

export const deleteDepartment = async (id) => {
  cachedDepartments = null;
  const { error } = await supabase
    .from('departments')
    .delete()
    .eq('id', id);
  if (error) throw error;
};

export const updateUserPassword = async (username, newPassword) => {
  const salt = bcrypt.genSaltSync(10);
  const hash = bcrypt.hashSync(newPassword, salt);

  const { error } = await supabase
    .from('users')
    .update({ password: hash, must_change_password: false })
    .ilike('username', username);
  return !error;
};

// --- EVENT MANAGEMENT ---

export const getAllEvents = async () => {
  // Exclude heavy leader_signature base64 from event list to minimize egress and transfer time
  const { data, error } = await supabase
    .from('events')
    .select('id, event_code, event_type, subject, event_date, event_time, venue, room, department, created_by, created_at, is_active, activated_at, remarks, training_type, event_assignments(user_id, assigned_role, users(full_name))')
    .order('created_at', { ascending: false });

  if (error) return [];

  return data.map(e => {
    let rawTime = e.event_time ? e.event_time.trim() : '';
    let cleanRemarks = e.remarks || '';
    let displayTime = '';

    if (rawTime.includes(' - ') || rawTime.includes(' to ')) {
      displayTime = rawTime;
    } else if (rawTime) {
      const startTime = rawTime.substring(0, 5);
      if (cleanRemarks.includes('[END:')) {
        const match = cleanRemarks.match(/\[END:([^\]]+)\]/);
        displayTime = match && match[1] ? `${startTime} - ${match[1].trim().substring(0, 5)}` : (e.event_type === 'Training' ? `${startTime} - 17:00` : startTime);
      } else if (e.event_type === 'Training') {
        displayTime = `${startTime} - 17:00`;
      } else {
        displayTime = startTime;
      }
    }
    cleanRemarks = cleanRemarks.replace(/\[END:[^\]]+\]\s*/g, '').trim();

    // Guard against missing event_code to ensure 00000 is never generated
    let eventCode = e.event_code;
    if (!eventCode) {
      const hash = Math.abs((e.id || '').split('').reduce((acc, char) => (acc << 5) - acc + char.charCodeAt(0), 0)) % 10000;
      eventCode = `EV-${String(hash || 1).padStart(4, '0')}`;
      logSystemEvent({
        level: 'WARN',
        action: 'MISSING_EVENT_CODE_DETECTED',
        details: `Event ${e.id} (${e.subject}) had null event_code. Fallback code ${eventCode} assigned.`
      });
    }

    return {
      ...e,
      event_code: eventCode,
      name: e.subject,
      date: e.event_date,
      time: displayTime,
      remarks: cleanRemarks,
      raw_remarks: e.remarks,
      isActive: e.is_active && (!e.activated_at || (new Date() - new Date(e.activated_at)) < 8 * 3600 * 1000),
      isExpired: e.activated_at && (new Date() - new Date(e.activated_at)) >= 8 * 3600 * 1000,
      type: e.event_type,
      training_type: e.training_type,
      trainingType: e.training_type,
      leaders: e.event_assignments?.map(a => a.users?.full_name).filter(Boolean) || []
    };
  });
};

export const saveEvent = async (eventData) => {
  // Preserve start and end time directly in event_time text column (e.g. "09:00 - 17:00")
  let formattedTime = '';
  if (eventData.type === 'Training') {
    const start = (eventData.startTime || (eventData.time ? eventData.time.split(' - ')[0] : '09:00')).trim().substring(0, 5);
    const end = (eventData.endTime || (eventData.time ? eventData.time.split(' - ')[1] : '17:00') || '17:00').trim().substring(0, 5);
    formattedTime = `${start} - ${end}`;
  } else {
    if (eventData.startTime && eventData.endTime) {
      formattedTime = `${eventData.startTime.trim().substring(0, 5)} - ${eventData.endTime.trim().substring(0, 5)}`;
    } else if (eventData.time && (eventData.time.includes(' - ') || eventData.time.includes(' to '))) {
      formattedTime = eventData.time.trim();
    } else {
      formattedTime = (eventData.startTime || eventData.time || '09:00').toString().trim().substring(0, 5);
    }
  }

  let eventRemarks = (eventData.remarks || '').replace(/\[END:[^\]]+\]\s*/g, '').trim();

  // 0. Auto-generate next sequential event_code by checking latest 10 events (saves scanning entire table)
  const { data: latestEvents } = await supabase
    .from('events')
    .select('event_code')
    .not('event_code', 'is', null)
    .order('created_at', { ascending: false })
    .limit(10);

  let maxNum = 0;
  if (latestEvents) {
    for (const e of latestEvents) {
      if (e.event_code) {
        const match = e.event_code.match(/\d+/);
        if (match) {
          const num = parseInt(match[0], 10);
          if (num > maxNum) maxNum = num;
        }
      }
    }
  }
  const nextEventCode = `EV-${String(maxNum + 1).padStart(4, '0')}`;

  // 1. Create the event
  const { data: event, error: eventErr } = await supabase
    .from('events')
    .insert([{
      event_code: nextEventCode,
      subject: eventData.name,
      event_type: eventData.type,
      event_date: eventData.date,
      event_time: formattedTime,
      venue: eventData.venue,
      room: eventData.room,
      department: eventData.department,
      created_by: eventData.created_by,
      remarks: eventRemarks,
      training_type: eventData.type === 'Training' ? (eventData.trainingType || eventData.training_type || 'Initial') : null,
      is_active: false
    }])
    .select()
    .single();

  if (eventErr) {
    console.error('Error saving event:', eventErr);
    logSystemEvent({
      level: 'ERROR',
      action: 'EVENT_CREATION_FAILED',
      details: `Failed to create event ${eventData.name}: ${eventErr.message || JSON.stringify(eventErr)}`
    });
    throw eventErr;
  }

  logSystemEvent({
    level: 'INFO',
    action: 'EVENT_CREATED',
    details: `Created event ${nextEventCode} ("${eventData.name}") for ${eventData.department || 'Flight Operation'}`,
    user: { staff_id: eventData.created_by }
  });

  // 2. Assign leaders in a single batch query (eliminates N+1 loop)
  if (eventData.leaders && eventData.leaders.length > 0) {
    const trimmedNames = eventData.leaders.map(l => l?.trim()).filter(Boolean);
    if (trimmedNames.length > 0) {
      const { data: matchedUsers } = await supabase
        .from('users')
        .select('staff_id, full_name')
        .in('full_name', trimmedNames);

      const userMap = {};
      (matchedUsers || []).forEach(u => {
        if (u.full_name) userMap[u.full_name.toLowerCase()] = u.staff_id;
        if (u.staff_id) userMap[u.staff_id] = u.staff_id;
      });

      const assignments = trimmedNames.map(name => {
        const staffId = userMap[name.toLowerCase()] || userMap[name];
        if (!staffId) return null;
        return {
          event_id: event.id,
          user_id: staffId,
          assigned_role: eventData.type === 'Training' ? 'instructor' : 'chairman'
        };
      }).filter(Boolean);

      if (assignments.length > 0) {
        const { error: insErr } = await supabase.from('event_assignments').insert(assignments);
        if (insErr) console.error('Error inserting event_assignments in saveEvent:', insErr);
      }
    }
  }

  return { ...event, name: event.subject };
};

export const updateEventInfo = async (eventId, eventData) => {
  // Preserve start and end time directly in event_time text column (e.g. "09:00 - 17:00")
  let formattedTime = '';
  if (eventData.type === 'Training') {
    const start = (eventData.startTime || (eventData.time ? eventData.time.split(' - ')[0] : '09:00')).trim().substring(0, 5);
    const end = (eventData.endTime || (eventData.time ? eventData.time.split(' - ')[1] : '17:00') || '17:00').trim().substring(0, 5);
    formattedTime = `${start} - ${end}`;
  } else {
    if (eventData.startTime && eventData.endTime) {
      formattedTime = `${eventData.startTime.trim().substring(0, 5)} - ${eventData.endTime.trim().substring(0, 5)}`;
    } else if (eventData.time && (eventData.time.includes(' - ') || eventData.time.includes(' to '))) {
      formattedTime = eventData.time.trim();
    } else {
      formattedTime = (eventData.startTime || eventData.time || '09:00').toString().trim().substring(0, 5);
    }
  }

  let eventRemarks = eventData.remarks;
  if (eventRemarks !== undefined) {
    eventRemarks = eventRemarks.replace(/\[END:[^\]]+\]\s*/g, '').trim();
  }

  const updatePayload = {
    subject: eventData.name,
    event_type: eventData.type,
    event_date: eventData.date,
    event_time: formattedTime,
    venue: eventData.venue,
    room: eventData.room,
    department: eventData.department
  };
  if (eventData.type === 'Training') {
    updatePayload.training_type = eventData.trainingType || eventData.training_type || 'Initial';
  }
  if (eventRemarks !== undefined) {
    updatePayload.remarks = eventRemarks;
  }

  // 1. Update the event
  const { data: event, error: eventErr } = await supabase
    .from('events')
    .update(updatePayload)
    .eq('id', eventId)
    .select()
    .maybeSingle();

  if (eventErr) {
    console.error('Error updating event:', eventErr);
    throw eventErr;
  }

  // 2. Re-assign leaders
  if (eventData.leaders) {
    // Delete existing
    const { error: delErr } = await supabase.from('event_assignments').delete().eq('event_id', eventId);
    if (delErr) console.error('Error deleting previous event_assignments:', delErr);

    // Insert new
    const trimmedNames = eventData.leaders.map(l => l?.trim()).filter(Boolean);
    if (trimmedNames.length > 0) {
      const { data: matchedUsers } = await supabase
        .from('users')
        .select('staff_id, full_name')
        .in('full_name', trimmedNames);

      const userMap = {};
      (matchedUsers || []).forEach(u => {
        if (u.full_name) userMap[u.full_name.toLowerCase()] = u.staff_id;
        if (u.staff_id) userMap[u.staff_id] = u.staff_id;
      });

      const assignments = trimmedNames.map(name => {
        const staffId = userMap[name.toLowerCase()] || userMap[name];
        if (!staffId) return null;
        return {
          event_id: eventId,
          user_id: staffId,
          assigned_role: eventData.type === 'Training' ? 'instructor' : 'chairman'
        };
      }).filter(Boolean);

      if (assignments.length > 0) {
        const { error: insErr } = await supabase.from('event_assignments').insert(assignments);
        if (insErr) console.error('Error inserting new event_assignments in updateEventInfo:', insErr);
      }
    }
  }

  return { ...event, name: event?.subject };
};

export const getEvent = async (id) => {
  if (!id) {
    const all = await getAllEvents();
    return all[0] || null;
  }

  const { data, error } = await supabase
    .from('events')
    .select('*, event_assignments(user_id, assigned_role, users(full_name, staff_id, loa_no)), users!events_created_by_fkey(full_name, staff_id)')
    .eq('id', id)
    .maybeSingle();

  if (error || !data) return null;

  let rawTime = data.event_time ? data.event_time.trim() : '';
  let cleanRemarks = data.remarks || '';
  let displayTime = '';

  if (rawTime.includes(' - ') || rawTime.includes(' to ')) {
    displayTime = rawTime;
  } else if (rawTime) {
    const startTime = rawTime.substring(0, 5);
    if (cleanRemarks.includes('[END:')) {
      const match = cleanRemarks.match(/\[END:([^\]]+)\]/);
      displayTime = match && match[1] ? `${startTime} - ${match[1].trim().substring(0, 5)}` : (data.event_type === 'Training' ? `${startTime} - 17:00` : startTime);
    } else if (data.event_type === 'Training') {
      displayTime = `${startTime} - 17:00`;
    } else {
      displayTime = startTime;
    }
  }
  cleanRemarks = cleanRemarks.replace(/\[END:[^\]]+\]\s*/g, '').trim();

  return {
    ...data,
    name: data.subject,
    date: data.event_date,
    time: displayTime,
    remarks: cleanRemarks,
    raw_remarks: data.remarks,
    isActive: data.is_active && (!data.activated_at || (new Date() - new Date(data.activated_at)) < 8 * 3600 * 1000),
    isExpired: data.activated_at && (new Date() - new Date(data.activated_at)) >= 8 * 3600 * 1000,
    type: data.event_type,
    training_type: data.training_type,
    trainingType: data.training_type,
    creator: data.users ? { name: data.users.full_name, staff_id: data.users.staff_id } : null,
    leaders: data.event_assignments?.map(a => a.users?.full_name).filter(Boolean) || [],
    leaderDetails: data.event_assignments?.map(a => ({
      name: a.users?.full_name,
      staff_id: a.users?.staff_id,
      loa_no: a.users?.loa_no
    })).filter(ld => ld.name) || []
  };
};

export const activateEvent = async (id, signatureData, remarks = '', trainingType = null) => {
  const updatePayload = {
    is_active: true,
    leader_signature: signatureData,
    remarks: remarks,
    activated_at: new Date().toISOString()
  };
  if (trainingType) {
    updatePayload.training_type = trainingType;
  }

  const { data, error } = await supabase
    .from('events')
    .update(updatePayload)
    .eq('id', id)
    .select()
    .maybeSingle();

  if (error) {
    console.error('Error activating event:', error);
    return { error };
  }

  // Re-fetch full event details to ensure all fields like leaderDetails are present
  return await getEvent(id);
};

export const updateEventRemarks = async (id, remarks, trainingType = null) => {
  const updatePayload = { remarks };
  if (trainingType) {
    updatePayload.training_type = trainingType;
  }

  const { error } = await supabase
    .from('events')
    .update(updatePayload)
    .eq('id', id);

  if (error) {
    console.error('Database Error (Updating Remarks):', error);
    return false;
  }
  return true;
};

export const clearEvent = async (id) => {
  const { error } = await supabase.from('events').delete().eq('id', id);
  if (!error) {
    logSystemEvent({
      level: 'WARN',
      action: 'EVENT_DELETED',
      details: `Permanently deleted event ID: ${id}`
    });
  }
  return !error;
};

// --- PARTICIPANTS ---

export const getParticipants = async (eventId) => {
  const { data, error } = await supabase
    .from('event_signatures')
    .select('*')
    .eq('event_id', eventId);

  if (error) {
    console.error('Error fetching participants:', error);
    return [];
  }

  return data.map(s => ({
    id: s.id,
    name: s.participant_name || 'Unknown',
    staffId: s.staff_id,
    rank: s.participant_rank || '',
    hub: s.participant_hub || '',
    license: s.participant_license || '',
    remarks: s.remarks || '',
    signature: s.signature_data,
    scannedAt: s.created_at
  }));
};

export const getParticipantsCount = async (eventId) => {
  // Ultra-lightweight HEAD query: returns 0 bytes body, only count header to save egress
  const { count, error } = await supabase
    .from('event_signatures')
    .select('id', { count: 'exact', head: true })
    .eq('event_id', eventId);

  if (error) {
    console.error('Error fetching participants count:', error);
    return null;
  }
  return count || 0;
};

export const findUserByStaffId = async (staffId) => {
  // Exclude password and heavy base64 signature_data
  const { data, error } = await supabase
    .from('users')
    .select('staff_id, full_name, loa_no, rank(rank_name), hub(hub_name)')
    .eq('staff_id', staffId)
    .maybeSingle();

  if (error || !data) return null;
  return {
    ...data,
    name: data.full_name,
    rank: data.rank?.rank_name,
    hub: data.hub?.hub_name,
    license: data.loa_no
  };
};

export const checkAttendanceExists = async (eventId, staffId) => {
  const { data, error } = await supabase
    .from('event_signatures')
    .select('id')
    .eq('event_id', eventId)
    .eq('staff_id', staffId)
    .maybeSingle();

  return !!data;
};

export const saveSignature = async (participantData) => {
  const { event_id, ...data } = participantData;
  const { data: result, error } = await supabase
    .from('event_signatures')
    .insert([{
      event_id: event_id,
      staff_id: data.staffId,
      participant_name: data.name,
      participant_rank: data.rank,
      participant_hub: data.hub,
      participant_license: data.license,
      signature_data: data.signature,
      remarks: data.remarks || ''
    }])
    .select();

  if (error) {
    console.error('Error adding participant:', error);
    return { error };
  }

  return { data: result ? result[0] : null };
};

export const updateParticipantRecord = async (signatureId, updates) => {
  if (!signatureId) {
    return { data: null, error: { message: 'Missing participant record ID.' } };
  }

  const payload = {
    participant_name: updates.name?.trim() || '',
    staff_id: updates.staffId?.trim() || '',
    participant_rank: updates.rank?.trim() || '',
    participant_hub: updates.hub?.trim() || '',
    participant_license: updates.license?.trim() || '',
    remarks: updates.remarks?.trim() || ''
  };

  if (updates.scannedAt) {
    const parsedDate = new Date(updates.scannedAt);
    if (!isNaN(parsedDate.getTime())) {
      payload.created_at = parsedDate.toISOString();
    }
  }

  const { data, error } = await supabase
    .from('event_signatures')
    .update(payload)
    .eq('id', signatureId)
    .select()
    .maybeSingle();

  if (error) {
    console.error('Error updating participant record:', error);
    return { data: null, error };
  }

  logSystemEvent({
    level: 'INFO',
    action: 'PARTICIPANT_RECORD_UPDATED',
    details: `System Administrator updated participant record ${signatureId} (${payload.participant_name} / ${payload.staff_id})`
  });

  return { data, error: null };
};

// --- TRAINING ANALYTICS ---

export const getTrainingAnalytics = async (filters = {}) => {
  // Exclude leader_signature to avoid transferring heavy base64 images
  let query = supabase
    .from('events')
    .select('id, subject, event_type, event_date, event_time, remarks, venue, room, department, training_type, event_assignments(user_id, assigned_role, users(full_name, staff_id, loa_no)), event_signatures(id)')
    .eq('event_type', 'Training');

  if (filters.department && filters.department !== 'ALL') {
    query = query.eq('department', filters.department);
  } else if (filters.allowedDepartments && filters.allowedDepartments.length > 0) {
    query = query.in('department', filters.allowedDepartments);
  }

  if (filters.startDate) {
    query = query.gte('event_date', filters.startDate);
  }
  if (filters.endDate) {
    query = query.lte('event_date', filters.endDate);
  }
  if (filters.monthYear) {
    query = query.gte('event_date', `${filters.monthYear}-01`).lte('event_date', `${filters.monthYear}-31`);
  }

  const { data: events, error } = await query.order('event_date', { ascending: false });

  if (error) {
    console.error('Error fetching training analytics:', error);
    return {
      instructors: [],
      totals: { totalHours: 0, totalSessions: 0, totalInstructors: 0, avgHoursPerInstructor: 0 },
      events: []
    };
  }

  // Helper inside db for time parsing
  const parseHours = (timeStr, remarks = '') => {
    if (!timeStr) return 0;
    let start = '', end = '';
    if (timeStr.includes(' - ')) {
      [start, end] = timeStr.split(' - ').map(s => s.trim());
    } else if (timeStr.includes(' to ')) {
      [start, end] = timeStr.split(' to ').map(s => s.trim());
    } else if (remarks && typeof remarks === 'string' && remarks.includes('[END:')) {
      const match = remarks.match(/\[END:([^\]]+)\]/);
      if (match && match[1]) {
        start = timeStr.substring(0, 5);
        end = match[1].trim().substring(0, 5);
      } else {
        return 0;
      }
    } else {
      return 0; // Single time, default 0
    }
    const [sH, sM] = start.split(':').map(Number);
    const [eH, eM] = end.split(':').map(Number);
    if (isNaN(sH) || isNaN(sM) || isNaN(eH) || isNaN(eM)) return 0;
    let mins = (eH * 60 + eM) - (sH * 60 + sM);
    if (mins < 0) mins += 24 * 60;
    return Math.round((mins / 60) * 100) / 100;
  };

  const instructorMap = {};
  let overallTotalHours = 0;
  const processedEvents = [];

  events.forEach(e => {
    // Apply filters if provided
    if (filters.department && filters.department !== 'ALL') {
      if (e.department !== filters.department) return;
    } else if (filters.allowedDepartments && filters.allowedDepartments.length > 0) {
      if (!filters.allowedDepartments.includes(e.department)) return;
    }
    if (filters.startDate && e.event_date < filters.startDate) {
      return;
    }
    if (filters.endDate && e.event_date > filters.endDate) {
      return;
    }
    if (filters.monthYear) {
      // Format YYYY-MM
      const eventMY = e.event_date?.substring(0, 7);
      if (eventMY !== filters.monthYear) return;
    }

    let displayTime = '';
    const rawTime = e.event_time ? e.event_time.trim() : '';
    if (rawTime.includes(' - ') || rawTime.includes(' to ')) {
      displayTime = rawTime;
    } else if (rawTime) {
      const s = rawTime.substring(0, 5);
      if (e.remarks && e.remarks.includes('[END:')) {
        const m = e.remarks.match(/\[END:([^\]]+)\]/);
        displayTime = m && m[1] ? `${s} - ${m[1].trim().substring(0, 5)}` : `${s} - 17:00`;
      } else {
        displayTime = `${s} - 17:00`;
      }
    }

    const duration = parseHours(e.event_time, e.remarks);
    overallTotalHours += duration;

    const eventObj = {
      id: e.id,
      name: e.subject,
      date: e.event_date,
      time: displayTime,
      duration,
      venue: e.venue,
      room: e.room,
      department: e.department,
      participantsCount: e.event_signatures?.length || 0,
      training_type: e.training_type || 'Initial',
      instructors: e.event_assignments?.map(a => a.users?.full_name).filter(Boolean) || []
    };
    processedEvents.push(eventObj);

    // Aggregate by assigned instructors
    (e.event_assignments || []).forEach(a => {
      const u = a.users;
      if (!u) return;

      const key = u.staff_id || u.full_name;
      if (!instructorMap[key]) {
        instructorMap[key] = {
          staff_id: u.staff_id,
          name: u.full_name,
          loa_no: u.loa_no || '-',
          totalHours: 0,
          totalSessions: 0,
          sessions: []
        };
      }

      instructorMap[key].totalHours += duration;
      instructorMap[key].totalHours = Math.round(instructorMap[key].totalHours * 100) / 100;
      instructorMap[key].totalSessions += 1;
      instructorMap[key].sessions.push(eventObj);
    });
  });

  const instructors = Object.values(instructorMap).sort((a, b) => b.totalHours - a.totalHours);
  const totalInstructors = instructors.length;
  const avgHours = totalInstructors > 0 ? Math.round((overallTotalHours / totalInstructors) * 100) / 100 : 0;

  return {
    instructors,
    totals: {
      totalHours: Math.round(overallTotalHours * 100) / 100,
      totalSessions: processedEvents.length,
      totalInstructors,
      avgHoursPerInstructor: avgHours
    },
    events: processedEvents
  };
};

// --- CERTIFICATES & DYNAMIC TEMPLATE SETTINGS ---

export const DEFAULT_CERTIFICATE_SETTINGS = {
  training: {
    template_type: 'training',
    doc_code: 'IAA/FOP/F/026',
    revision_text: 'REVISION 01/ JAN 2023',
    company_name: 'PT INDONESIA AIRASIA',
    primary_signatory_name: 'Capt. Akhmad Maulana Hendarto',
    primary_signatory_title: 'Director of Flight Operations',
    primary_signature_data: '',
    primary_stamp_data: '',
    show_primary_signature: true,
    show_primary_stamp: true,
    secondary_signatory_name: '',
    secondary_signatory_title: '',
    secondary_signature_data: '',
    secondary_stamp_data: '',
    show_secondary_signature: false,
    show_secondary_stamp: false
  },
  appreciation: {
    template_type: 'appreciation',
    doc_code: 'IAA/FOP/O/024',
    revision_text: 'REVISION 01/ FEB 2025',
    company_name: 'PT INDONESIA AIRASIA',
    primary_signatory_name: 'Capt. Akhmad Maulana Hendarto',
    primary_signatory_title: 'Director of Flight Operations',
    primary_signature_data: '',
    primary_stamp_data: '',
    show_primary_signature: true,
    show_primary_stamp: true,
    secondary_signatory_name: 'Capt. Bram Dirgantara Putra',
    secondary_signatory_title: 'Chief Pilot Operations',
    secondary_signature_data: '',
    secondary_stamp_data: '',
    show_secondary_signature: true,
    show_secondary_stamp: true
  }
};

export const formatCertificateNumber = (year, seq) => {
  const safeYear = year || new Date().getFullYear();
  const safeSeq = Math.max(1, parseInt(seq, 10) || 1);
  return `IAA/FOP/CERT/${safeYear}/${String(safeSeq).padStart(4, '0')}`;
};

export const getCertificateSettings = async () => {
  const merged = {
    training: { ...DEFAULT_CERTIFICATE_SETTINGS.training },
    appreciation: { ...DEFAULT_CERTIFICATE_SETTINGS.appreciation }
  };

  try {
    const { data, error } = await supabase
      .from('certificate_settings')
      .select('*');

    if (error) {
      console.warn('Could not load certificate_settings (table may not be created yet):', error.message);
      return { data: merged, tableMissing: true, error };
    }

    (data || []).forEach(row => {
      if (row.template_type && merged[row.template_type]) {
        merged[row.template_type] = {
          ...merged[row.template_type],
          ...row
        };
      }
    });

    return { data: merged, tableMissing: false, error: null };
  } catch (err) {
    console.error('Error fetching certificate settings:', err);
    return { data: merged, tableMissing: true, error: err };
  }
};

export const saveCertificateSetting = async (templateType, settings, updatedBy = null) => {
  const payload = {
    template_type: templateType,
    doc_code: settings.doc_code,
    revision_text: settings.revision_text,
    company_name: settings.company_name || 'PT INDONESIA AIRASIA',
    primary_signatory_name: settings.primary_signatory_name,
    primary_signatory_title: settings.primary_signatory_title,
    primary_signature_data: settings.primary_signature_data || null,
    primary_stamp_data: settings.primary_stamp_data || null,
    show_primary_signature: settings.show_primary_signature !== false,
    show_primary_stamp: settings.show_primary_stamp !== false,
    secondary_signatory_name: settings.secondary_signatory_name || null,
    secondary_signatory_title: settings.secondary_signatory_title || null,
    secondary_signature_data: settings.secondary_signature_data || null,
    secondary_stamp_data: settings.secondary_stamp_data || null,
    show_secondary_signature: !!settings.show_secondary_signature,
    show_secondary_stamp: !!settings.show_secondary_stamp,
    updated_by: updatedBy,
    updated_at: new Date().toISOString()
  };

  const { data, error } = await supabase
    .from('certificate_settings')
    .upsert(payload, { onConflict: 'template_type' })
    .select()
    .maybeSingle();

  if (error) {
    console.error('Error saving certificate setting:', error);
    return { data: null, error };
  }

  logSystemEvent({
    level: 'INFO',
    action: 'CERTIFICATE_SETTINGS_UPDATED',
    details: `Updated certificate template settings for "${templateType}"`
  });

  return { data, error: null };
};

export const getCertificatesByEvent = async (eventId) => {
  if (!eventId) return { data: [], tableMissing: false, error: null };

  const { data, error } = await supabase
    .from('training_certificates')
    .select('*')
    .eq('event_id', eventId)
    .order('certificate_seq', { ascending: true });

  if (error) {
    console.warn('Error fetching certificates for event:', error.message);
    return { data: [], tableMissing: true, error };
  }

  return { data: data || [], tableMissing: false, error: null };
};

export const getNextCertificateSequence = async (year) => {
  const targetYear = year || new Date().getFullYear();

  // Prefer atomic RPC if available
  const { data: rpcData, error: rpcError } = await supabase.rpc('get_next_certificate_seq', {
    p_year: targetYear
  });

  if (!rpcError && typeof rpcData === 'number' && rpcData > 0) {
    return rpcData;
  }

  // Fallback direct query
  const { data, error } = await supabase
    .from('training_certificates')
    .select('certificate_seq')
    .eq('certificate_year', targetYear)
    .order('certificate_seq', { ascending: false })
    .limit(1);

  if (error) {
    console.warn('Fallback sequence query failed:', error.message);
    return 1;
  }

  const maxSeq = data && data.length > 0 ? Number(data[0].certificate_seq || 0) : 0;
  return maxSeq + 1;
};

export const issueCertificatesBatch = async ({
  eventId,
  templateType,
  year,
  participants,
  config,
  issuedByUser
}) => {
  const certYear = year || new Date().getFullYear();

  // Fetch existing certificates for this event & template so we preserve already-issued numbers
  const { data: existingList, error: fetchErr } = await supabase
    .from('training_certificates')
    .select('*')
    .eq('event_id', eventId)
    .eq('template_type', templateType);

  if (fetchErr) {
    return { data: [], error: fetchErr };
  }

  const existingByStaff = {};
  (existingList || []).forEach(c => {
    existingByStaff[c.staff_id] = c;
  });

  let nextSeq = await getNextCertificateSequence(certYear);
  const savedRecords = [];
  const nowIso = new Date().toISOString();

  for (const p of participants) {
    const existing = existingByStaff[p.staffId];

    if (existing) {
      // Update metadata while preserving existing certificate number & sequence
      const updatePayload = {
        participant_name: p.name,
        training_title: config.trainingTitle || null,
        training_status: config.trainingStatus || null,
        duration_hours: Number(config.durationHours) || 0,
        date_passed: config.datePassed || null,
        syllabus_content: config.syllabusContent || null,
        evaluation_status: p.evaluationStatus || 'Pass',
        citation_text: config.citationText || null,
        issued_by: issuedByUser?.staff_id || null,
        issued_by_name: issuedByUser?.name || issuedByUser?.full_name || null,
        updated_at: nowIso
      };

      const { data: updated, error: updErr } = await supabase
        .from('training_certificates')
        .update(updatePayload)
        .eq('id', existing.id)
        .select()
        .maybeSingle();

      if (updErr) {
        return { data: savedRecords, error: updErr };
      }
      savedRecords.push(updated || { ...existing, ...updatePayload });
    } else {
      // Insert new certificate with auto-incremented IAA/FOP/CERT/YEAR/xxxx
      let inserted = null;
      let attempts = 0;

      while (!inserted && attempts < 5) {
        attempts += 1;
        const seqToUse = nextSeq;
        const certNo = formatCertificateNumber(certYear, seqToUse);

        const insertPayload = {
          event_id: eventId,
          participant_signature_id: p.id || null,
          staff_id: p.staffId,
          participant_name: p.name,
          template_type: templateType,
          certificate_year: certYear,
          certificate_seq: seqToUse,
          certificate_no: certNo,
          training_title: config.trainingTitle || null,
          training_status: config.trainingStatus || null,
          duration_hours: Number(config.durationHours) || 0,
          date_passed: config.datePassed || null,
          syllabus_content: config.syllabusContent || null,
          evaluation_status: p.evaluationStatus || 'Pass',
          citation_text: config.citationText || null,
          issued_by: issuedByUser?.staff_id || null,
          issued_by_name: issuedByUser?.name || issuedByUser?.full_name || null,
          issued_at: nowIso,
          updated_at: nowIso
        };

        const { data: insData, error: insErr } = await supabase
          .from('training_certificates')
          .insert([insertPayload])
          .select()
          .maybeSingle();

        if (!insErr && insData) {
          inserted = insData;
          nextSeq = seqToUse + 1;
        } else if (insErr && insErr.code === '23505') {
          // Concurrent sequence collision: refresh next sequence and retry
          nextSeq = await getNextCertificateSequence(certYear);
        } else {
          return { data: savedRecords, error: insErr };
        }
      }

      if (inserted) {
        savedRecords.push(inserted);
      }
    }
  }

  logSystemEvent({
    level: 'INFO',
    action: 'CERTIFICATES_ISSUED',
    details: `Issued ${savedRecords.length} ${templateType} certificate(s) for event ${eventId}`
  });

  return { data: savedRecords, error: null };
};

export const getCertificateTrackerData = async () => {
  // 1. Fetch all Training events (exclude heavy leader_signature)
  const { data: trainingEvents, error: evErr } = await supabase
    .from('events')
    .select('id, event_code, subject, event_date, event_time, department, training_type, venue, room, event_assignments(user_id, assigned_role, users(full_name, staff_id))')
    .eq('event_type', 'Training')
    .order('event_date', { ascending: false });

  if (evErr) {
    console.error('Error fetching training events for tracker:', evErr);
    return { rows: [], events: [], error: evErr };
  }

  const eventIds = (trainingEvents || []).map(e => e.id);
  if (eventIds.length === 0) {
    return { rows: [], events: [], error: null };
  }

  // 2. Fetch attendance signatures (exclude heavy base64 signature_data) & issued certificates in parallel
  const [sigRes, certRes] = await Promise.all([
    supabase
      .from('event_signatures')
      .select('id, event_id, staff_id, participant_name, participant_rank, participant_hub, created_at')
      .in('event_id', eventIds)
      .order('created_at', { ascending: true }),
    supabase
      .from('training_certificates')
      .select('id, event_id, staff_id, participant_name, template_type, certificate_no, training_title, training_status, duration_hours, date_passed, syllabus_content, evaluation_status, citation_text, issued_by_name, issued_at')
      .in('event_id', eventIds)
      .order('issued_at', { ascending: false })
  ]);

  if (sigRes.error) {
    console.error('Error fetching signatures for tracker:', sigRes.error);
  }
  if (certRes.error) {
    console.warn('Error fetching certificates for tracker:', certRes.error.message);
  }

  const eventMap = {};
  const processedEvents = (trainingEvents || []).map(e => {
    const obj = {
      id: e.id,
      event_code: e.event_code,
      name: e.subject,
      date: e.event_date,
      time: e.event_time,
      department: e.department || 'Flight Operation',
      trainingType: e.training_type || 'Initial',
      venue: e.venue,
      room: e.room,
      leaders: (e.event_assignments || []).map(a => a.users?.full_name).filter(Boolean),
      attendedCount: 0,
      issuedCount: 0,
      pendingCount: 0
    };
    eventMap[e.id] = obj;
    return obj;
  });

  // Index certificates by event_id + staff_id
  const certsByKey = {};
  (certRes.data || []).forEach(c => {
    const key = `${c.event_id}__${c.staff_id}`;
    if (!certsByKey[key]) certsByKey[key] = [];
    certsByKey[key].push(c);
  });

  // Build unified participant x training tracker rows
  const rows = [];
  (sigRes.data || []).forEach(sig => {
    const ev = eventMap[sig.event_id];
    if (!ev) return;

    const key = `${sig.event_id}__${sig.staff_id}`;
    const certs = certsByKey[key] || [];
    const hasCertificate = certs.length > 0;
    const primaryCert = certs.find(c => c.template_type === 'training') || certs[0] || null;

    ev.attendedCount += 1;
    if (hasCertificate) {
      ev.issuedCount += 1;
    } else {
      ev.pendingCount += 1;
    }

    rows.push({
      id: sig.id,
      eventId: sig.event_id,
      eventName: ev.name,
      eventDate: ev.date,
      department: ev.department,
      trainingType: ev.trainingType,
      eventLeaders: ev.leaders,
      staffId: sig.staff_id,
      participantName: sig.participant_name || 'Unknown',
      rank: sig.participant_rank || '',
      hub: sig.participant_hub || '',
      attendedAt: sig.created_at,
      hasCertificate,
      certificates: certs,
      primaryCertificate: primaryCert
    });
  });

  // Sort by event date descending, then pending first or name ascending
  rows.sort((a, b) => {
    const dateDiff = String(b.eventDate || '').localeCompare(String(a.eventDate || ''));
    if (dateDiff !== 0) return dateDiff;
    if (a.hasCertificate !== b.hasCertificate) return a.hasCertificate ? 1 : -1;
    return String(a.participantName || '').localeCompare(String(b.participantName || ''));
  });

  return {
    rows,
    events: processedEvents,
    error: certRes.error || sigRes.error || null
  };
};

// --- QUIZ BANK, EVENT QUIZ MANAGER & QUIZ DASHBOARD (EGRESS-OPTIMIZED) ---

let cachedQuizBank = null;
let lastQuizBankFetch = 0;
const QUIZ_BANK_CACHE_TTL = 120000; // 2 minutes

export const invalidateQuizBankCache = () => {
  cachedQuizBank = null;
  lastQuizBankFetch = 0;
};

export const getQuizBank = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && cachedQuizBank && (now - lastQuizBankFetch) < QUIZ_BANK_CACHE_TTL) {
    return { data: cachedQuizBank, tableMissing: false, error: null };
  }

  const { data, error } = await supabase
    .from('quiz_bank')
    .select('id, category, department, question_text, question_image, question_type, allow_multiple, options, correct_options, sample_answer, default_points, created_by, created_at')
    .order('created_at', { ascending: false });

  if (error) {
    console.warn('Error fetching quiz_bank:', error.message);
    return { data: cachedQuizBank || [], tableMissing: true, error };
  }

  cachedQuizBank = data || [];
  lastQuizBankFetch = now;
  return { data: cachedQuizBank, tableMissing: false, error: null };
};

export const addQuizBankQuestion = async (payload, createdBy = null) => {
  const { data, error } = await supabase
    .from('quiz_bank')
    .insert([{
      category: payload.category?.trim() || 'General',
      department: payload.department || 'Flight Operation',
      question_text: payload.question_text?.trim(),
      question_image: payload.question_image || null,
      question_type: payload.question_type || 'multiple_choice',
      allow_multiple: Boolean(payload.allow_multiple),
      options: payload.options || [],
      correct_options: payload.correct_options || [],
      sample_answer: payload.sample_answer?.trim() || null,
      default_points: Number(payload.default_points) || 10,
      created_by: createdBy
    }])
    .select('id, category, department, question_text, question_image, question_type, allow_multiple, options, correct_options, sample_answer, default_points, created_by, created_at')
    .maybeSingle();

  if (error) return { data: null, error };
  invalidateQuizBankCache();
  return { data, error: null };
};

export const updateQuizBankQuestion = async (id, payload) => {
  const { data, error } = await supabase
    .from('quiz_bank')
    .update({
      category: payload.category?.trim() || 'General',
      department: payload.department || 'Flight Operation',
      question_text: payload.question_text?.trim(),
      question_image: payload.question_image || null,
      question_type: payload.question_type || 'multiple_choice',
      allow_multiple: Boolean(payload.allow_multiple),
      options: payload.options || [],
      correct_options: payload.correct_options || [],
      sample_answer: payload.sample_answer?.trim() || null,
      default_points: Number(payload.default_points) || 10,
      updated_at: new Date().toISOString()
    })
    .eq('id', id)
    .select('id, category, department, question_text, question_image, question_type, allow_multiple, options, correct_options, sample_answer, default_points, created_by, created_at')
    .maybeSingle();

  if (error) return { data: null, error };
  invalidateQuizBankCache();
  return { data, error: null };
};

export const deleteQuizBankQuestion = async (id) => {
  const { error } = await supabase.from('quiz_bank').delete().eq('id', id);
  if (!error) invalidateQuizBankCache();
  return { error };
};

export const getEventQuizConfig = async (eventId) => {
  if (!eventId) return { quiz: null, questions: [], tableMissing: false, error: null };

  const { data: quiz, error } = await supabase
    .from('event_quizzes')
    .select('id, event_id, title, is_required, is_active, passing_score, max_attempts, shuffle_questions, participant_overrides, created_by, updated_at')
    .eq('event_id', eventId)
    .maybeSingle();

  if (error) {
    console.warn('Error fetching event_quizzes:', error.message);
    return { quiz: null, questions: [], tableMissing: true, error };
  }

  if (!quiz) {
    return { quiz: null, questions: [], tableMissing: false, error: null };
  }

  const { data: questions, error: qErr } = await supabase
    .from('event_quiz_questions')
    .select('id, event_quiz_id, question_id, question_order, points, question_text, question_image, question_type, allow_multiple, options, correct_options, sample_answer')
    .eq('event_quiz_id', quiz.id)
    .order('question_order', { ascending: true });

  return {
    quiz,
    questions: questions || [],
    tableMissing: false,
    error: qErr || null
  };
};

export const toggleEventQuizFlow = async (eventId, eventName, isRequired, createdBy = null) => {
  const { data: existing, error: fetchErr } = await supabase
    .from('event_quizzes')
    .select('id, is_required')
    .eq('event_id', eventId)
    .maybeSingle();

  if (fetchErr) return { data: null, error: fetchErr };

  if (existing) {
    const { data, error } = await supabase
      .from('event_quizzes')
      .update({ is_required: Boolean(isRequired), updated_at: new Date().toISOString() })
      .eq('id', existing.id)
      .select('id, event_id, is_required, is_active')
      .maybeSingle();
    return { data, error };
  }

  const { data, error } = await supabase
    .from('event_quizzes')
    .insert([{
      event_id: eventId,
      title: `${eventName || 'Training'} Quiz`,
      is_required: Boolean(isRequired),
      is_active: false,
      passing_score: 70,
      max_attempts: 3,
      created_by: createdBy
    }])
    .select('id, event_id, is_required, is_active')
    .maybeSingle();

  return { data, error };
};

export const saveEventQuizConfig = async ({ eventId, config, questions, createdBy = null }) => {
  const quizPayload = {
    event_id: eventId,
    title: config.title?.trim() || 'Training Quiz',
    is_required: config.is_required !== false,
    is_active: Boolean(config.is_active),
    passing_score: Number(config.passing_score) || 0,
    max_attempts: Math.max(1, parseInt(config.max_attempts, 10) || 3),
    shuffle_questions: Boolean(config.shuffle_questions),
    created_by: createdBy,
    updated_at: new Date().toISOString()
  };

  const { data: savedQuiz, error: quizErr } = await supabase
    .from('event_quizzes')
    .upsert(quizPayload, { onConflict: 'event_id' })
    .select('id, event_id, title, is_required, is_active, passing_score, max_attempts, shuffle_questions, participant_overrides')
    .maybeSingle();

  if (quizErr || !savedQuiz) {
    return { quiz: null, questions: [], error: quizErr };
  }

  // Replace event_quiz_questions cleanly
  const { error: delErr } = await supabase
    .from('event_quiz_questions')
    .delete()
    .eq('event_quiz_id', savedQuiz.id);

  if (delErr) {
    return { quiz: savedQuiz, questions: [], error: delErr };
  }

  let savedQuestions = [];
  if (questions && questions.length > 0) {
    const rows = questions.map((q, idx) => ({
      event_quiz_id: savedQuiz.id,
      question_id: q.question_id || q.id || null,
      question_order: idx + 1,
      points: Number(q.points ?? q.default_points) || 10,
      question_text: q.question_text,
      question_image: q.question_image || null,
      question_type: q.question_type,
      allow_multiple: Boolean(q.allow_multiple),
      options: q.options || [],
      correct_options: q.correct_options || [],
      sample_answer: q.sample_answer || null
    }));

    const { data: insQ, error: insErr } = await supabase
      .from('event_quiz_questions')
      .insert(rows)
      .select('id, event_quiz_id, question_id, question_order, points, question_text, question_image, question_type, allow_multiple, options, correct_options, sample_answer')
      .order('question_order', { ascending: true });

    if (insErr) {
      return { quiz: savedQuiz, questions: [], error: insErr };
    }
    savedQuestions = insQ || [];
  }

  return { quiz: savedQuiz, questions: savedQuestions, error: null };
};

export const updateEventQuizParticipantOverride = async (eventQuizId, currentOverrides, staffId, patch) => {
  const existing = currentOverrides?.[staffId] || {};
  const nextOverrides = {
    ...(currentOverrides || {}),
    [staffId]: {
      ...existing,
      ...patch
    }
  };

  const { data, error } = await supabase
    .from('event_quizzes')
    .update({
      participant_overrides: nextOverrides,
      updated_at: new Date().toISOString()
    })
    .eq('id', eventQuizId)
    .select('id, participant_overrides')
    .maybeSingle();

  return { data, error };
};

export const deleteEventQuiz = async (eventQuizId, eventName = '') => {
  if (!eventQuizId) return { error: { message: 'Missing event quiz ID.' } };

  const { error } = await supabase
    .from('event_quizzes')
    .delete()
    .eq('id', eventQuizId);

  if (!error) {
    logSystemEvent({
      level: 'WARN',
      action: 'EVENT_QUIZ_DELETED',
      details: `System Administrator deleted event quiz ${eventQuizId}${eventName ? ` (${eventName})` : ''}`
    });
  }

  return { error };
};

export const deleteParticipantQuizAttempts = async (eventQuizId, staffId) => {
  if (!eventQuizId || !staffId) return { error: { message: 'Missing quiz or staff ID.' } };

  const { error } = await supabase
    .from('quiz_attempts')
    .delete()
    .eq('event_quiz_id', eventQuizId)
    .eq('staff_id', staffId);

  if (!error) {
    logSystemEvent({
      level: 'WARN',
      action: 'QUIZ_ATTEMPTS_RESET',
      details: `System Administrator reset quiz attempts for staff ${staffId} on quiz ${eventQuizId}`
    });
  }

  return { error };
};

export const getEventQuizAttempts = async (eventQuizId, includeAnswers = false) => {
  if (!eventQuizId) return { data: [], error: null };

  const cols = includeAnswers
    ? 'id, event_quiz_id, event_id, staff_id, participant_name, attempt_number, answers, manual_scores, auto_score, manual_score, total_score, max_points, status, is_passed, graded_by, graded_at, submitted_at'
    : 'id, event_quiz_id, event_id, staff_id, participant_name, attempt_number, auto_score, manual_score, total_score, max_points, status, is_passed, graded_by, graded_at, submitted_at';

  const { data, error } = await supabase
    .from('quiz_attempts')
    .select(cols)
    .eq('event_quiz_id', eventQuizId)
    .order('submitted_at', { ascending: false });

  return { data: data || [], error };
};

export const getParticipantAttendanceAndQuizStatus = async (eventId, staffId) => {
  // Lightweight check: only 3 columns from event_signatures (no base64 signature_data!)
  const { data: sig, error: sigErr } = await supabase
    .from('event_signatures')
    .select('id, staff_id, participant_name')
    .eq('event_id', eventId)
    .eq('staff_id', staffId.trim())
    .maybeSingle();

  if (sigErr || !sig) {
    return { attended: false, participant: null, attempts: [], error: sigErr };
  }

  const { data: attempts, error: attErr } = await supabase
    .from('quiz_attempts')
    .select('id, attempt_number, total_score, max_points, status, is_passed, submitted_at')
    .eq('event_id', eventId)
    .eq('staff_id', staffId.trim())
    .order('attempt_number', { ascending: true });

  return {
    attended: true,
    participant: sig,
    attempts: attempts || [],
    error: attErr || null
  };
};

export const submitQuizAttempt = async ({
  eventQuiz,
  questions,
  staffId,
  participantName,
  attemptNumber,
  answers
}) => {
  let autoScore = 0;
  let maxPoints = 0;
  let hasTextQuestions = false;

  questions.forEach(q => {
    const pts = Number(q.points) || 0;
    maxPoints += pts;

    if (q.question_type === 'text') {
      hasTextQuestions = true;
      return;
    }

    const expected = (q.correct_options || []).map(v => String(v).trim().toLowerCase()).sort();
    const rawAns = answers[q.id];
    const given = (Array.isArray(rawAns) ? rawAns : (rawAns ? [rawAns] : []))
      .map(v => String(v).trim().toLowerCase())
      .sort();

    if (expected.length > 0 && expected.length === given.length && expected.every((val, i) => val === given[i])) {
      autoScore += pts;
    }
  });

  const passingScore = Number(eventQuiz.passing_score) || 0;
  const isPassed = !hasTextQuestions && autoScore >= passingScore;
  const status = hasTextQuestions ? 'pending_review' : (isPassed ? 'passed' : 'failed');

  const { data, error } = await supabase
    .from('quiz_attempts')
    .insert([{
      event_quiz_id: eventQuiz.id,
      event_id: eventQuiz.event_id,
      staff_id: staffId.trim(),
      participant_name: participantName,
      attempt_number: attemptNumber,
      answers,
      manual_scores: {},
      auto_score: autoScore,
      manual_score: 0,
      total_score: autoScore,
      max_points: maxPoints,
      status,
      is_passed: isPassed
    }])
    .select('id, attempt_number, auto_score, manual_score, total_score, max_points, status, is_passed, submitted_at')
    .maybeSingle();

  return { data, error };
};

export const gradeQuizTextAnswers = async ({
  attemptId,
  autoScore,
  manualScores,
  passingScore,
  gradedBy
}) => {
  const manualSum = Object.values(manualScores || {}).reduce((acc, v) => acc + (Number(v) || 0), 0);
  const totalScore = Math.round(((Number(autoScore) || 0) + manualSum) * 100) / 100;
  const isPassed = totalScore >= (Number(passingScore) || 0);
  const status = isPassed ? 'passed' : 'failed';

  const { data, error } = await supabase
    .from('quiz_attempts')
    .update({
      manual_scores: manualScores || {},
      manual_score: manualSum,
      total_score: totalScore,
      status,
      is_passed: isPassed,
      graded_by: gradedBy || null,
      graded_at: new Date().toISOString()
    })
    .eq('id', attemptId)
    .select('id, attempt_number, auto_score, manual_score, total_score, max_points, status, is_passed, manual_scores, graded_by, graded_at')
    .maybeSingle();

  return { data, error };
};

export const getEventQuizGateForCertificates = async (eventId) => {
  const { data: quiz, error } = await supabase
    .from('event_quizzes')
    .select('id, event_id, title, is_required, is_active, passing_score, max_attempts, participant_overrides')
    .eq('event_id', eventId)
    .maybeSingle();

  if (error || !quiz) {
    return { quiz: null, attemptsByStaff: {}, error };
  }

  const { data: attempts } = await supabase
    .from('quiz_attempts')
    .select('staff_id, attempt_number, total_score, max_points, status, is_passed, submitted_at')
    .eq('event_quiz_id', quiz.id)
    .order('attempt_number', { ascending: true });

  const attemptsByStaff = {};
  (attempts || []).forEach(a => {
    if (!attemptsByStaff[a.staff_id]) attemptsByStaff[a.staff_id] = [];
    attemptsByStaff[a.staff_id].push(a);
  });

  return { quiz, attemptsByStaff, error: null };
};

export const getQuizDashboardData = async () => {
  // Egress-minimal queries: never fetch signature_data, leader_signature, or answers JSONB
  const [evRes, quizRes, sigRes, attRes] = await Promise.all([
    supabase
      .from('events')
      .select('id, subject, event_date, department, training_type, event_assignments(users(full_name))')
      .eq('event_type', 'Training')
      .order('event_date', { ascending: false }),
    supabase
      .from('event_quizzes')
      .select('id, event_id, title, is_required, is_active, passing_score, max_attempts, participant_overrides, updated_at'),
    supabase
      .from('event_signatures')
      .select('event_id, staff_id'),
    supabase
      .from('quiz_attempts')
      .select('event_id, event_quiz_id, staff_id, attempt_number, total_score, max_points, status, is_passed, submitted_at')
  ]);

  if (quizRes.error) {
    return { events: [], totals: {}, tableMissing: true, error: quizRes.error };
  }

  const quizByEvent = {};
  (quizRes.data || []).forEach(q => {
    quizByEvent[q.event_id] = q;
  });

  const attendedByEvent = {};
  (sigRes.data || []).forEach(s => {
    if (!attendedByEvent[s.event_id]) attendedByEvent[s.event_id] = new Set();
    attendedByEvent[s.event_id].add(s.staff_id);
  });

  const attemptsByEvent = {};
  (attRes.data || []).forEach(a => {
    if (!attemptsByEvent[a.event_id]) attemptsByEvent[a.event_id] = [];
    attemptsByEvent[a.event_id].push(a);
  });

  let totalQuizEvents = 0;
  let totalPassed = 0;
  let totalPendingReview = 0;
  let totalBypassed = 0;
  let totalAttemptsCount = (attRes.data || []).length;

  const events = (evRes.data || []).map(ev => {
    const quiz = quizByEvent[ev.id] || null;
    const attendedSet = attendedByEvent[ev.id] || new Set();
    const attempts = attemptsByEvent[ev.id] || [];
    const overrides = quiz?.participant_overrides || {};

    if (quiz && quiz.is_required) totalQuizEvents += 1;

    const byStaff = {};
    attempts.forEach(a => {
      if (!byStaff[a.staff_id]) byStaff[a.staff_id] = [];
      byStaff[a.staff_id].push(a);
    });

    let passedCount = 0;
    let pendingReviewCount = 0;
    let failedCount = 0;
    let bypassedCount = 0;

    attendedSet.forEach(staffId => {
      const ov = overrides[staffId];
      const staffAtts = byStaff[staffId] || [];
      const hasPassed = staffAtts.some(a => a.is_passed);
      const hasPending = !hasPassed && staffAtts.some(a => a.status === 'pending_review');

      if (ov?.bypassed) {
        bypassedCount += 1;
        passedCount += 1;
      } else if (hasPassed) {
        passedCount += 1;
      } else if (hasPending) {
        pendingReviewCount += 1;
      } else if (staffAtts.length > 0) {
        failedCount += 1;
      }
    });

    totalPassed += passedCount;
    totalPendingReview += pendingReviewCount;
    totalBypassed += bypassedCount;

    return {
      id: ev.id,
      name: ev.subject,
      date: ev.event_date,
      department: ev.department || 'Flight Operation',
      trainingType: ev.training_type || 'Initial',
      leaders: (ev.event_assignments || []).map(a => a.users?.full_name).filter(Boolean),
      quiz,
      attendedCount: attendedSet.size,
      takenCount: Object.keys(byStaff).length,
      passedCount,
      pendingReviewCount,
      failedCount,
      bypassedCount,
      attemptsCount: attempts.length
    };
  });

  return {
    events,
    totals: {
      totalQuizEvents,
      totalAttempts: totalAttemptsCount,
      totalPassed,
      totalPendingReview,
      totalBypassed
    },
    tableMissing: false,
    error: null
  };
};

// --- SYLLABUS BANK (EGRESS-OPTIMIZED WITH CLIENT CACHE) ---

let cachedSyllabusBank = null;
let lastSyllabusBankFetch = 0;
const SYLLABUS_BANK_CACHE_TTL = 120000; // 2 minutes

export const invalidateSyllabusBankCache = () => {
  cachedSyllabusBank = null;
  lastSyllabusBankFetch = 0;
};

export const getSyllabusBank = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && cachedSyllabusBank && (now - lastSyllabusBankFetch) < SYLLABUS_BANK_CACHE_TTL) {
    return { data: cachedSyllabusBank, tableMissing: false, error: null };
  }

  const { data, error } = await supabase
    .from('syllabus_bank')
    .select('id, title, department, training_type, default_hours, syllabus_content, created_by, updated_at')
    .order('title', { ascending: true });

  if (error) {
    console.warn('Error fetching syllabus_bank:', error.message);
    return { data: cachedSyllabusBank || [], tableMissing: true, error };
  }

  cachedSyllabusBank = data || [];
  lastSyllabusBankFetch = now;
  return { data: cachedSyllabusBank, tableMissing: false, error: null };
};

export const addSyllabusBankItem = async (payload, createdBy = null) => {
  const cleanTitle = payload.title?.trim();
  const cleanContent = payload.syllabus_content?.trim();
  if (!cleanTitle || !cleanContent) {
    return { data: null, error: { message: 'Syllabus title and content are required.' } };
  }

  const { data, error } = await supabase
    .from('syllabus_bank')
    .insert([{
      title: cleanTitle,
      department: payload.department || 'Flight Operation',
      training_type: payload.training_type || 'Initial',
      default_hours: payload.default_hours !== '' && payload.default_hours !== null && payload.default_hours !== undefined
        ? Number(payload.default_hours)
        : null,
      syllabus_content: cleanContent,
      created_by: createdBy
    }])
    .select('id, title, department, training_type, default_hours, syllabus_content, created_by, updated_at')
    .maybeSingle();

  if (error) return { data: null, error };
  invalidateSyllabusBankCache();
  return { data, error: null };
};

export const updateSyllabusBankItem = async (id, payload) => {
  const { data, error } = await supabase
    .from('syllabus_bank')
    .update({
      title: payload.title?.trim(),
      department: payload.department || 'Flight Operation',
      training_type: payload.training_type || 'Initial',
      default_hours: payload.default_hours !== '' && payload.default_hours !== null && payload.default_hours !== undefined
        ? Number(payload.default_hours)
        : null,
      syllabus_content: payload.syllabus_content?.trim(),
      updated_at: new Date().toISOString()
    })
    .eq('id', id)
    .select('id, title, department, training_type, default_hours, syllabus_content, created_by, updated_at')
    .maybeSingle();

  if (error) return { data: null, error };
  invalidateSyllabusBankCache();
  return { data, error: null };
};

export const deleteSyllabusBankItem = async (id) => {
  const { error } = await supabase.from('syllabus_bank').delete().eq('id', id);
  if (!error) invalidateSyllabusBankCache();
  return { error };
};

