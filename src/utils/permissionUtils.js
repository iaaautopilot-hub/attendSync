/**
 * Granular Role-Based Access Control (RBAC) permissions matrix:
 * Read / Write / Delete per module.
 */

export const PERMISSION_MODULES = [
  {
    key: 'events',
    label: 'Events & Attendance',
    description: 'View events & dashboards, create/edit/activate sessions, or delete events.'
  },
  {
    key: 'certificates',
    label: 'Training Certificates',
    description: 'Preview certificates, issue/export PDFs & edit stamps/signatures, or revoke records.'
  },
  {
    key: 'quizzes',
    label: 'Quiz Bank & Quiz Manager',
    description: 'View Quiz Dashboard & Bank, create/configure/grade quizzes, or delete quiz bank questions.'
  },
  {
    key: 'analytics',
    label: 'Training Analytics',
    description: 'View instructor training hours dashboard and drill-down reports.'
  },
  {
    key: 'users',
    label: 'User Management',
    description: 'View staff directory, register/edit users, or delete staff accounts.'
  },
  {
    key: 'departments',
    label: 'Departments',
    description: 'View departments, add/edit department codes, or delete departments.'
  },
  {
    key: 'roles',
    label: 'Roles & Permissions',
    description: 'View roles, create/edit role permissions & user assignments, or delete custom roles.'
  }
];

export const createEmptyPermissions = () => {
  const perms = {};
  PERMISSION_MODULES.forEach(m => {
    perms[m.key] = { read: false, write: false, delete: false };
  });
  return perms;
};

export const createFullPermissions = () => {
  const perms = {};
  PERMISSION_MODULES.forEach(m => {
    perms[m.key] = { read: true, write: true, delete: true };
  });
  return perms;
};

export const DEFAULT_ROLE_PERMISSIONS = {
  'system administrator': createFullPermissions(),
  'admin': {
    events: { read: true, write: true, delete: true },
    certificates: { read: true, write: true, delete: false },
    quizzes: { read: true, write: true, delete: true },
    analytics: { read: true, write: false, delete: false },
    users: { read: true, write: true, delete: false },
    departments: { read: false, write: false, delete: false },
    roles: { read: false, write: false, delete: false }
  },
  'instructor': {
    events: { read: true, write: true, delete: false },
    certificates: { read: true, write: true, delete: false },
    quizzes: { read: true, write: true, delete: false },
    analytics: { read: true, write: false, delete: false },
    users: { read: false, write: false, delete: false },
    departments: { read: false, write: false, delete: false },
    roles: { read: false, write: false, delete: false }
  },
  'chairman': {
    events: { read: true, write: true, delete: false },
    certificates: { read: false, write: false, delete: false },
    quizzes: { read: false, write: false, delete: false },
    analytics: { read: false, write: false, delete: false },
    users: { read: false, write: false, delete: false },
    departments: { read: false, write: false, delete: false },
    roles: { read: false, write: false, delete: false }
  }
};

/**
 * Normalizes a role's permissions object so every module has explicit boolean read/write/delete flags.
 */
export const normalizeRolePermissions = (roleName = '', rawPermissions = null) => {
  const lower = String(roleName).trim().toLowerCase();
  if (lower === 'system administrator') {
    return createFullPermissions();
  }

  const fallback = DEFAULT_ROLE_PERMISSIONS[lower] || createEmptyPermissions();
  const hasRaw = rawPermissions && typeof rawPermissions === 'object' && Object.keys(rawPermissions).length > 0;
  const source = hasRaw ? rawPermissions : fallback;

  const normalized = {};
  PERMISSION_MODULES.forEach(m => {
    const mod = source[m.key] || fallback[m.key] || { read: false, write: false, delete: false };
    normalized[m.key] = {
      read: Boolean(mod.read || mod.write || mod.delete),
      write: Boolean(mod.write),
      delete: Boolean(mod.delete)
    };
  });
  return normalized;
};

/**
 * Computes the effective merged permissions (logical OR) for a user across all their assigned multi_roles.
 */
export const computeEffectivePermissions = (userMultiRoles = [], allRoles = []) => {
  const cleanRoles = (userMultiRoles || []).filter(r => r && !r.startsWith('dept:'));

  if (cleanRoles.some(r => r.toLowerCase() === 'system administrator')) {
    return createFullPermissions();
  }

  const roleLookup = {};
  (allRoles || []).forEach(r => {
    if (r?.role_name) {
      roleLookup[r.role_name.toLowerCase()] = normalizeRolePermissions(r.role_name, r.permissions);
    }
  });

  const merged = createEmptyPermissions();

  cleanRoles.forEach(roleName => {
    const lower = roleName.toLowerCase();
    const rolePerms = roleLookup[lower] || normalizeRolePermissions(roleName, null);
    PERMISSION_MODULES.forEach(m => {
      if (rolePerms[m.key]?.read) merged[m.key].read = true;
      if (rolePerms[m.key]?.write) merged[m.key].write = true;
      if (rolePerms[m.key]?.delete) merged[m.key].delete = true;
    });
  });

  return merged;
};

/**
 * Checks whether a user has a specific permission (moduleKey + 'read' | 'write' | 'delete').
 */
export const hasPermission = (user, moduleKey, action = 'read') => {
  if (!user) return false;
  if (user.multi_roles?.some(r => r.toLowerCase() === 'system administrator')) {
    return true;
  }
  const perms = user.permissions || computeEffectivePermissions(user.multi_roles, []);
  return Boolean(perms?.[moduleKey]?.[action]);
};
