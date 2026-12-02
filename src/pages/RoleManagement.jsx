import React, { useState, useEffect, useMemo } from 'react';
import {
  Shield,
  Plus,
  Edit2,
  Trash2,
  Users,
  Search,
  X,
  Save,
  CheckCircle2,
  AlertTriangle,
  Lock,
  UserCheck,
  RefreshCw,
  KeyRound,
  Eye,
  Pencil,
  Trash
} from 'lucide-react';
import {
  getAllRoles,
  addRole,
  updateRole,
  updateRolePermissions,
  deleteRole,
  getAllUsers,
  getAllDepartments,
  updateUserRoles,
  getCurrentUser,
  CORE_SYSTEM_ROLES
} from '../db';
import {
  PERMISSION_MODULES,
  normalizeRolePermissions,
  createEmptyPermissions,
  createFullPermissions,
  hasPermission
} from '../utils/permissionUtils';

const isCoreRole = (roleName = '') =>
  CORE_SYSTEM_ROLES.some(r => r.toLowerCase() === roleName.trim().toLowerCase());

const isSuperAdminRole = (roleName = '') =>
  roleName.trim().toLowerCase() === 'system administrator';

const countRolePerms = (perms = {}) => {
  let read = 0;
  let write = 0;
  let del = 0;
  PERMISSION_MODULES.forEach(m => {
    if (perms?.[m.key]?.read) read += 1;
    if (perms?.[m.key]?.write) write += 1;
    if (perms?.[m.key]?.delete) del += 1;
  });
  return { read, write, del };
};

const RoleManagement = () => {
  const [activeTab, setActiveTab] = useState('permissions'); // 'permissions' | 'matrix' | 'roles'
  const [roles, setRoles] = useState([]);
  const [users, setUsers] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [savingStaffId, setSavingStaffId] = useState('');
  const [toast, setToast] = useState(null);

  // Role Permissions Matrix state
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [draftPerms, setDraftPerms] = useState(createEmptyPermissions());
  const [permsDirty, setPermsDirty] = useState(false);
  const [savingPerms, setSavingPerms] = useState(false);

  // User Matrix filters & pagination
  const [searchKeyword, setSearchKeyword] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  // Add / Edit Role modal
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState(null);
  const [roleForm, setRoleForm] = useState({
    role_name: '',
    role_description: '',
    permissions: createEmptyPermissions()
  });
  const [savingRole, setSavingRole] = useState(false);

  // Bulk Assign Members to a Role modal
  const [membersModalRole, setMembersModalRole] = useState(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberSelection, setMemberSelection] = useState({});
  const [savingMembers, setSavingMembers] = useState(false);

  const canWriteRoles = hasPermission(currentUser, 'roles', 'write');
  const canDeleteRoles = hasPermission(currentUser, 'roles', 'delete');

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast(prev => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const loadData = async (force = false) => {
    setLoading(true);
    try {
      const [fetchedRoles, fetchedUsers, fetchedDepts, me] = await Promise.all([
        getAllRoles(force),
        getAllUsers(force),
        getAllDepartments(force),
        getCurrentUser(force)
      ]);
      const roleList = fetchedRoles || [];
      setRoles(roleList);
      setUsers(fetchedUsers || []);
      setDepartments(fetchedDepts || []);
      setCurrentUser(me);

      if (roleList.length > 0) {
        const existingSelected = roleList.find(r => r.id === selectedRoleId);
        const defaultRole = existingSelected || roleList.find(r => !isSuperAdminRole(r.role_name)) || roleList[0];
        setSelectedRoleId(defaultRole.id);
        setDraftPerms(normalizeRolePermissions(defaultRole.role_name, defaultRole.permissions));
        setPermsDirty(false);
      }
    } catch (err) {
      console.error('Error loading roles management data:', err);
      showToast('error', 'Failed to load roles and users.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(true);
  }, []);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchKeyword, roleFilter]);

  const selectedRole = useMemo(
    () => roles.find(r => r.id === selectedRoleId) || null,
    [roles, selectedRoleId]
  );

  const handleSelectRoleForPerms = (role) => {
    setSelectedRoleId(role.id);
    setDraftPerms(normalizeRolePermissions(role.role_name, role.permissions));
    setPermsDirty(false);
  };

  // Toggle Read / Write / Delete with smart dependency rules
  const applyPermToggle = (prevPerms, moduleKey, action) => {
    const current = prevPerms[moduleKey] || { read: false, write: false, delete: false };
    const nextVal = !current[action];
    const updated = { ...current, [action]: nextVal };

    if ((action === 'write' || action === 'delete') && nextVal) {
      updated.read = true;
    }
    if (action === 'read' && !nextVal) {
      updated.write = false;
      updated.delete = false;
    }

    return {
      ...prevPerms,
      [moduleKey]: updated
    };
  };

  const handleToggleDraftPerm = (moduleKey, action) => {
    if (!selectedRole || isSuperAdminRole(selectedRole.role_name) || !canWriteRoles) return;
    setDraftPerms(prev => applyPermToggle(prev, moduleKey, action));
    setPermsDirty(true);
  };

  const handleApplyPreset = (preset) => {
    if (!selectedRole || isSuperAdminRole(selectedRole.role_name) || !canWriteRoles) return;
    if (preset === 'full') {
      setDraftPerms(createFullPermissions());
    } else if (preset === 'readonly') {
      const ro = {};
      PERMISSION_MODULES.forEach(m => {
        ro[m.key] = { read: true, write: false, delete: false };
      });
      setDraftPerms(ro);
    } else {
      setDraftPerms(createEmptyPermissions());
    }
    setPermsDirty(true);
  };

  const handleSavePermissions = async () => {
    if (!selectedRole || !canWriteRoles) return;
    setSavingPerms(true);
    try {
      const { error } = await updateRolePermissions(selectedRole.id, selectedRole.role_name, draftPerms);
      if (error) {
        showToast(
          'error',
          `Could not save permissions (${error.message}). Make sure you have run 04_role_permissions.sql in Supabase SQL Editor.`
        );
      } else {
        setRoles(prev =>
          prev.map(r =>
            r.id === selectedRole.id
              ? { ...r, permissions: normalizeRolePermissions(r.role_name, draftPerms) }
              : r
          )
        );
        setPermsDirty(false);
        showToast('success', `Saved Read / Write / Delete permissions for "${selectedRole.role_name}".`);
      }
    } finally {
      setSavingPerms(false);
    }
  };

  // Count how many users hold each role
  const roleMemberCounts = useMemo(() => {
    const counts = {};
    roles.forEach(r => {
      counts[r.role_name.toLowerCase()] = 0;
    });
    users.forEach(u => {
      (u.multi_roles || [])
        .filter(r => !r.startsWith('dept:'))
        .forEach(r => {
          const key = r.toLowerCase();
          counts[key] = (counts[key] || 0) + 1;
        });
    });
    return counts;
  }, [roles, users]);

  // Filtered users for Quick Role Matrix
  const filteredUsers = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    return users.filter(u => {
      const matchesSearch =
        !kw ||
        u.name?.toLowerCase().includes(kw) ||
        u.staff_id?.toLowerCase().includes(kw) ||
        u.email?.toLowerCase().includes(kw);

      const userRoles = (u.multi_roles || []).filter(r => !r.startsWith('dept:'));
      const matchesRole =
        roleFilter === 'ALL' ||
        userRoles.some(r => r.toLowerCase() === roleFilter.toLowerCase());

      return matchesSearch && matchesRole;
    });
  }, [users, searchKeyword, roleFilter]);

  const itemsPerPage = 12;
  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / itemsPerPage));
  const paginatedUsers = filteredUsers.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  // --- Quick Matrix: Toggle a role for a user ---
  const handleToggleUserRole = async (user, roleName) => {
    if (!canWriteRoles) return;
    const currentRoles = user.multi_roles || [];
    const deptTag = currentRoles.find(r => r.startsWith('dept:'));
    const plainRoles = currentRoles.filter(r => !r.startsWith('dept:'));
    const hasRole = plainRoles.some(r => r.toLowerCase() === roleName.toLowerCase());

    if (
      hasRole &&
      roleName.toLowerCase() === 'system administrator' &&
      (user.staff_id === currentUser?.staff_id || user.staff_id === 'ADMIN-01')
    ) {
      showToast('error', 'You cannot remove System Administrator from your own or primary admin account.');
      return;
    }

    let nextPlainRoles;
    if (hasRole) {
      nextPlainRoles = plainRoles.filter(r => r.toLowerCase() !== roleName.toLowerCase());
      if (nextPlainRoles.length === 0) {
        showToast('error', 'Every user must keep at least one role.');
        return;
      }
    } else {
      nextPlainRoles = [...plainRoles, roleName];
    }

    const nextMultiRoles = [...nextPlainRoles];
    const hasAdmin = nextPlainRoles.some(r => r.toLowerCase() === 'admin');
    if (hasAdmin) {
      const defaultDept = departments[0]?.name || 'Flight Operation';
      nextMultiRoles.push(deptTag || `dept:${defaultDept}`);
    }

    setSavingStaffId(user.staff_id);
    const { error } = await updateUserRoles(user.staff_id, nextMultiRoles);
    setSavingStaffId('');

    if (error) {
      showToast('error', `Failed to update roles for ${user.name}: ${error.message}`);
      return;
    }

    setUsers(prev =>
      prev.map(u =>
        u.staff_id === user.staff_id
          ? { ...u, multi_roles: nextMultiRoles, role: nextPlainRoles[0] }
          : u
      )
    );
    showToast('success', `Updated roles for ${user.name}.`);
  };

  // --- Quick Matrix: Change Admin Department inline ---
  const handleAdminDeptChange = async (user, newDept) => {
    if (!canWriteRoles) return;
    const plainRoles = (user.multi_roles || []).filter(r => !r.startsWith('dept:'));
    const nextMultiRoles = [...plainRoles, `dept:${newDept}`];

    setSavingStaffId(user.staff_id);
    const { error } = await updateUserRoles(user.staff_id, nextMultiRoles);
    setSavingStaffId('');

    if (error) {
      showToast('error', `Failed to update department for ${user.name}: ${error.message}`);
      return;
    }

    setUsers(prev =>
      prev.map(u =>
        u.staff_id === user.staff_id ? { ...u, multi_roles: nextMultiRoles } : u
      )
    );
    showToast('success', `Updated Admin department for ${user.name} to ${newDept}.`);
  };

  // --- System Roles CRUD ---
  const openAddRoleModal = () => {
    setEditingRole(null);
    setRoleForm({
      role_name: '',
      role_description: '',
      permissions: createEmptyPermissions()
    });
    setRoleModalOpen(true);
  };

  const openEditRoleModal = (role) => {
    setEditingRole(role);
    setRoleForm({
      role_name: role.role_name,
      role_description: role.role_description || '',
      permissions: normalizeRolePermissions(role.role_name, role.permissions)
    });
    setRoleModalOpen(true);
  };

  const handleSaveRole = async (e) => {
    e.preventDefault();
    if (!roleForm.role_name.trim() || !canWriteRoles) return;

    setSavingRole(true);
    try {
      let res;
      if (editingRole) {
        res = await updateRole(editingRole.id, roleForm, editingRole.role_name);
      } else {
        res = await addRole(roleForm);
      }

      if (res.error) {
        showToast('error', res.error.message || 'Could not save role.');
      } else {
        showToast('success', editingRole ? `Updated role "${roleForm.role_name}".` : `Created role "${roleForm.role_name}".`);
        setRoleModalOpen(false);
        await loadData(true);
        if (res.data?.id) {
          setSelectedRoleId(res.data.id);
        }
      }
    } finally {
      setSavingRole(false);
    }
  };

  const handleDeleteRole = async (role) => {
    if (!canDeleteRoles) return;
    if (isCoreRole(role.role_name)) {
      showToast('error', `Core system role "${role.role_name}" is protected and cannot be deleted.`);
      return;
    }
    const count = roleMemberCounts[role.role_name.toLowerCase()] || 0;
    const msg = count > 0
      ? `Delete role "${role.role_name}"? It will be removed from ${count} user(s).`
      : `Are you sure you want to delete role "${role.role_name}"?`;

    if (!window.confirm(msg)) return;

    const { error } = await deleteRole(role.id, role.role_name);
    if (error) {
      showToast('error', error.message || 'Failed to delete role.');
    } else {
      showToast('success', `Deleted role "${role.role_name}".`);
      await loadData(true);
    }
  };

  // --- Bulk Assign Members Modal ---
  const openMembersModal = (role) => {
    setMembersModalRole(role);
    setMemberSearch('');
    const sel = {};
    users.forEach(u => {
      const has = (u.multi_roles || []).some(
        r => r.toLowerCase() === role.role_name.toLowerCase()
      );
      sel[u.staff_id] = has;
    });
    setMemberSelection(sel);
  };

  const handleSaveMembers = async () => {
    if (!membersModalRole || !canWriteRoles) return;
    setSavingMembers(true);
    const targetRole = membersModalRole.role_name;
    let updatedCount = 0;

    try {
      for (const u of users) {
        const currentRoles = u.multi_roles || [];
        const deptTag = currentRoles.find(r => r.startsWith('dept:'));
        const plainRoles = currentRoles.filter(r => !r.startsWith('dept:'));
        const hadRole = plainRoles.some(r => r.toLowerCase() === targetRole.toLowerCase());
        const wantsRole = !!memberSelection[u.staff_id];

        if (hadRole === wantsRole) continue;

        if (
          hadRole &&
          !wantsRole &&
          targetRole.toLowerCase() === 'system administrator' &&
          (u.staff_id === currentUser?.staff_id || u.staff_id === 'ADMIN-01')
        ) {
          continue;
        }

        let nextPlain;
        if (wantsRole) {
          nextPlain = [...plainRoles, targetRole];
        } else {
          nextPlain = plainRoles.filter(r => r.toLowerCase() !== targetRole.toLowerCase());
          if (nextPlain.length === 0) continue;
        }

        const nextMulti = [...nextPlain];
        if (nextPlain.some(r => r.toLowerCase() === 'admin')) {
          nextMulti.push(deptTag || `dept:${departments[0]?.name || 'Flight Operation'}`);
        }

        const { error } = await updateUserRoles(u.staff_id, nextMulti);
        if (!error) updatedCount += 1;
      }

      setMembersModalRole(null);
      await loadData(true);
      showToast('success', `Updated "${targetRole}" assignments for ${updatedCount} staff member(s).`);
    } finally {
      setSavingMembers(false);
    }
  };

  const modalFilteredUsers = useMemo(() => {
    const kw = memberSearch.trim().toLowerCase();
    return users.filter(
      u =>
        !kw ||
        u.name?.toLowerCase().includes(kw) ||
        u.staff_id?.toLowerCase().includes(kw) ||
        u.email?.toLowerCase().includes(kw)
    );
  }, [users, memberSearch]);

  const renderPermPill = (enabled, disabled, onClick, label, accent) => {
    const colors = {
      read: { bg: 'rgba(59, 130, 246, 0.2)', border: '#3B82F6', text: '#93C5FD' },
      write: { bg: 'rgba(16, 185, 129, 0.2)', border: '#10B981', text: '#6EE7B7' },
      delete: { bg: 'rgba(239, 68, 68, 0.2)', border: '#EF4444', text: '#FCA5A5' }
    }[accent];

    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        style={{
          minWidth: '88px',
          padding: '0.42rem 0.75rem',
          borderRadius: '999px',
          fontSize: '0.78rem',
          fontWeight: enabled ? 700 : 500,
          cursor: disabled ? 'not-allowed' : 'pointer',
          border: `1.5px solid ${enabled ? colors.border : 'var(--border-color)'}`,
          background: enabled ? colors.bg : 'rgba(255,255,255,0.02)',
          color: enabled ? colors.text : 'var(--text-secondary)',
          opacity: disabled ? 0.65 : 1,
          transition: 'all 0.15s ease'
        }}
      >
        {enabled ? '✓ ' : '✕ '}
        {label}
      </button>
    );
  };

  return (
    <div className="animate-fade-in" style={{ width: '100%', margin: '0 auto', paddingBottom: '2rem' }}>
      {/* Header */}
      <div
        className="glass-card"
        style={{
          marginBottom: '1.25rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '1rem'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
          <div style={{ padding: '0.8rem', background: 'rgba(226, 22, 41, 0.15)', borderRadius: '14px', color: 'var(--aa-red)' }}>
            <Shield size={26} />
          </div>
          <div>
            <h2 style={{ fontSize: '1.5rem', margin: 0 }}>Roles &amp; Access Management</h2>
            <p style={{ color: 'var(--text-secondary)', margin: '0.2rem 0 0 0', fontSize: '0.86rem' }}>
              Configure custom Read, Write, and Delete permissions per role and assign staff members
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button
            onClick={() => loadData(true)}
            className="btn btn-outline"
            style={{ padding: '0.6rem 0.9rem' }}
            title="Refresh roles & users"
          >
            <RefreshCw size={16} />
          </button>
          {canWriteRoles && (
            <button
              onClick={openAddRoleModal}
              className="btn btn-primary"
              style={{ padding: '0.6rem 1.15rem' }}
            >
              <Plus size={18} /> Add New Role
            </button>
          )}
        </div>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          style={{
            background: toast.type === 'error' ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.14)',
            border: toast.type === 'error' ? '1px solid rgba(239, 68, 68, 0.35)' : '1px solid rgba(16, 185, 129, 0.35)',
            borderRadius: '12px',
            padding: '0.8rem 1.1rem',
            marginBottom: '1.25rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            color: toast.type === 'error' ? '#FCA5A5' : '#6EE7B7',
            fontSize: '0.88rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {toast.type === 'error' ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
            <span>{toast.text}</span>
          </div>
          <button
            onClick={() => setToast(null)}
            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Mode Switcher Tabs */}
      <div style={{ display: 'flex', gap: '0.6rem', marginBottom: '1.15rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setActiveTab('permissions')}
          className={`btn ${activeTab === 'permissions' ? 'btn-primary' : 'btn-outline'}`}
          style={{ padding: '0.6rem 1.15rem' }}
        >
          <KeyRound size={17} /> Role Permissions (Read / Write / Delete)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('matrix')}
          className={`btn ${activeTab === 'matrix' ? 'btn-primary' : 'btn-outline'}`}
          style={{ padding: '0.6rem 1.15rem' }}
        >
          <UserCheck size={17} /> User Role Assignment
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('roles')}
          className={`btn ${activeTab === 'roles' ? 'btn-primary' : 'btn-outline'}`}
          style={{ padding: '0.6rem 1.15rem' }}
        >
          <Shield size={17} /> System Roles ({roles.length})
        </button>
      </div>

      {/* TAB 1: ROLE PERMISSIONS MATRIX (READ / WRITE / DELETE) */}
      {activeTab === 'permissions' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1.25rem', alignItems: 'start' }}>
          {/* Left Panel: Role List */}
          <div className="glass-card" style={{ padding: '1.15rem', gridColumn: 'span 1' }}>
            <h3 style={{ margin: '0 0 0.85rem 0', fontSize: '0.98rem', color: 'var(--aa-white)' }}>
              Select Role to Configure
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
              {roles.map(role => {
                const isSelected = role.id === selectedRoleId;
                const counts = countRolePerms(role.permissions);
                const memberCount = roleMemberCounts[role.role_name.toLowerCase()] || 0;

                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => handleSelectRoleForPerms(role)}
                    style={{
                      textAlign: 'left',
                      padding: '0.85rem 1rem',
                      borderRadius: '12px',
                      cursor: 'pointer',
                      border: isSelected ? '1.5px solid var(--aa-red)' : '1px solid var(--border-color)',
                      background: isSelected ? 'rgba(226, 22, 41, 0.14)' : 'rgba(255,255,255,0.02)',
                      color: 'var(--aa-white)',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
                      <strong style={{ fontSize: '0.94rem' }}>{role.role_name}</strong>
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                        {memberCount} staff
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', fontSize: '0.72rem' }}>
                      <span style={{ color: '#93C5FD' }}>R: {counts.read}/{PERMISSION_MODULES.length}</span>
                      <span style={{ color: 'var(--text-secondary)' }}>•</span>
                      <span style={{ color: '#6EE7B7' }}>W: {counts.write}/{PERMISSION_MODULES.length}</span>
                      <span style={{ color: 'var(--text-secondary)' }}>•</span>
                      <span style={{ color: '#FCA5A5' }}>D: {counts.del}/{PERMISSION_MODULES.length}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Panel: Module x Read/Write/Delete Matrix */}
          <div className="glass-card" style={{ gridColumn: 'span 2', minWidth: 0 }}>
            {selectedRole ? (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.85rem', marginBottom: '1.1rem', paddingBottom: '1rem', borderBottom: '1px solid var(--border-color)' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap' }}>
                      <h3 style={{ margin: 0, fontSize: '1.25rem' }}>{selectedRole.role_name}</h3>
                      {isSuperAdminRole(selectedRole.role_name) && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.74rem', background: 'rgba(59,130,246,0.16)', color: '#93C5FD', border: '1px solid rgba(59,130,246,0.35)', padding: '0.2rem 0.6rem', borderRadius: '999px' }}>
                          <Lock size={11} /> Full System Access (Locked)
                        </span>
                      )}
                      {permsDirty && (
                        <span style={{ fontSize: '0.74rem', background: 'rgba(245,158,11,0.16)', color: '#FDE68A', border: '1px solid rgba(245,158,11,0.35)', padding: '0.2rem 0.6rem', borderRadius: '999px' }}>
                          Unsaved Changes
                        </span>
                      )}
                    </div>
                    <p style={{ margin: '0.3rem 0 0 0', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                      {selectedRole.role_description || 'Toggle Read, Write, and Delete access for each module below.'}
                    </p>
                  </div>

                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {canWriteRoles && (
                      <button
                        type="button"
                        onClick={() => openMembersModal(selectedRole)}
                        className="btn btn-outline"
                        style={{ padding: '0.45rem 0.8rem', fontSize: '0.8rem' }}
                      >
                        <Users size={14} /> Assign Users ({roleMemberCounts[selectedRole.role_name.toLowerCase()] || 0})
                      </button>
                    )}
                    {canWriteRoles && !isSuperAdminRole(selectedRole.role_name) && (
                      <button
                        type="button"
                        onClick={handleSavePermissions}
                        disabled={savingPerms || !permsDirty}
                        className="btn btn-primary"
                        style={{ padding: '0.45rem 1rem', fontSize: '0.82rem' }}
                      >
                        <Save size={15} /> {savingPerms ? 'Saving...' : 'Save Permissions'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Quick Presets */}
                {canWriteRoles && !isSuperAdminRole(selectedRole.role_name) && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.9rem' }}>
                    <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      Enabling <strong>Write</strong> or <strong>Delete</strong> automatically enables <strong>Read</strong>.
                    </span>
                    <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                      <button type="button" onClick={() => handleApplyPreset('full')} className="btn btn-outline" style={{ padding: '0.3rem 0.65rem', fontSize: '0.75rem' }}>
                        Allow All
                      </button>
                      <button type="button" onClick={() => handleApplyPreset('readonly')} className="btn btn-outline" style={{ padding: '0.3rem 0.65rem', fontSize: '0.75rem' }}>
                        Read Only All
                      </button>
                      <button type="button" onClick={() => handleApplyPreset('clear')} className="btn btn-outline" style={{ padding: '0.3rem 0.65rem', fontSize: '0.75rem' }}>
                        Revoke All
                      </button>
                    </div>
                  </div>
                )}

                {/* Permissions Table */}
                <div className="table-container">
                  <table style={{ minWidth: '580px' }}>
                    <thead>
                      <tr>
                        <th>System Module</th>
                        <th style={{ textAlign: 'center' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                            <Eye size={14} /> Read
                          </span>
                        </th>
                        <th style={{ textAlign: 'center' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                            <Pencil size={14} /> Write
                          </span>
                        </th>
                        <th style={{ textAlign: 'center' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                            <Trash size={14} /> Delete
                          </span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {PERMISSION_MODULES.map(mod => {
                        const modPerm = draftPerms?.[mod.key] || { read: false, write: false, delete: false };
                        const locked = isSuperAdminRole(selectedRole.role_name) || !canWriteRoles;

                        return (
                          <tr key={mod.key}>
                            <td>
                              <div style={{ fontWeight: 700, color: 'var(--aa-white)', fontSize: '0.92rem' }}>
                                {mod.label}
                              </div>
                              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
                                {mod.description}
                              </div>
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              {renderPermPill(
                                modPerm.read,
                                locked,
                                () => handleToggleDraftPerm(mod.key, 'read'),
                                'Read',
                                'read'
                              )}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              {renderPermPill(
                                modPerm.write,
                                locked,
                                () => handleToggleDraftPerm(mod.key, 'write'),
                                'Write',
                                'write'
                              )}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              {renderPermPill(
                                modPerm.delete,
                                locked,
                                () => handleToggleDraftPerm(mod.key, 'delete'),
                                'Delete',
                                'delete'
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>
                Select a role to view or configure its permissions.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: QUICK USER ROLE ASSIGNMENT MATRIX */}
      {activeTab === 'matrix' && (
        <div className="glass-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap', marginBottom: '1.15rem' }}>
            <div style={{ flex: '1 1 280px', display: 'flex', alignItems: 'center', padding: '0.55rem 1rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.03)' }}>
              <Search size={17} style={{ color: 'var(--text-secondary)', marginRight: '0.6rem', flexShrink: 0 }} />
              <input
                type="text"
                placeholder="Search staff by name, staff ID, or email..."
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                style={{ width: '100%', background: 'transparent', border: 'none', color: '#fff', fontSize: '0.9rem', outline: 'none' }}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <label style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0 }}>Filter Role:</label>
              <select
                className="form-control"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                style={{ minWidth: '180px', padding: '0.5rem 0.75rem', fontSize: '0.86rem' }}
              >
                <option value="ALL">All Roles ({users.length})</option>
                {roles.map(r => (
                  <option key={r.id} value={r.role_name}>
                    {r.role_name} ({roleMemberCounts[r.role_name.toLowerCase()] || 0})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <p style={{ margin: '0 0 1rem 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            Click any role pill below to instantly grant or revoke that role for a staff member.
          </p>

          <div className="table-container">
            <table style={{ minWidth: '760px' }}>
              <thead>
                <tr>
                  <th>Staff Member</th>
                  <th>Staff ID</th>
                  <th>Assigned Roles (Click to Toggle)</th>
                  <th>Admin Dept</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan="4" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>
                      Loading staff roles...
                    </td>
                  </tr>
                ) : paginatedUsers.length === 0 ? (
                  <tr>
                    <td colSpan="4" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>
                      No staff found matching your filter.
                    </td>
                  </tr>
                ) : (
                  paginatedUsers.map(user => {
                    const userRoles = (user.multi_roles || []).filter(r => !r.startsWith('dept:'));
                    const deptTag = (user.multi_roles || []).find(r => r.startsWith('dept:'));
                    const currentAdminDept = deptTag ? deptTag.split(':')[1] : (departments[0]?.name || 'Flight Operation');
                    const isAdminRole = userRoles.some(r => r.toLowerCase() === 'admin');
                    const isBusy = savingStaffId === user.staff_id;

                    return (
                      <tr key={user.staff_id} style={{ opacity: isBusy ? 0.6 : 1 }}>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--aa-white)' }}>{user.name}</div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>{user.email || 'No email'}</div>
                        </td>
                        <td style={{ color: 'var(--text-secondary)', fontSize: '0.86rem', whiteSpace: 'nowrap' }}>
                          {user.staff_id}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                            {roles.map(role => {
                              const active = userRoles.some(
                                ur => ur.toLowerCase() === role.role_name.toLowerCase()
                              );
                              return (
                                <button
                                  key={role.id}
                                  type="button"
                                  disabled={isBusy || !canWriteRoles}
                                  onClick={() => handleToggleUserRole(user, role.role_name)}
                                  style={{
                                    padding: '0.32rem 0.68rem',
                                    borderRadius: '999px',
                                    fontSize: '0.76rem',
                                    fontWeight: active ? 700 : 500,
                                    cursor: (isBusy || !canWriteRoles) ? 'not-allowed' : 'pointer',
                                    border: active ? '1px solid var(--aa-red)' : '1px solid var(--border-color)',
                                    background: active ? 'rgba(226, 22, 41, 0.22)' : 'rgba(255, 255, 255, 0.03)',
                                    color: active ? '#FFFFFF' : 'var(--text-secondary)',
                                    transition: 'all 0.15s ease'
                                  }}
                                >
                                  {active ? '✓ ' : '+ '}
                                  {role.role_name}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                        <td>
                          {isAdminRole ? (
                            <select
                              className="form-control"
                              disabled={isBusy || !canWriteRoles}
                              value={currentAdminDept}
                              onChange={(e) => handleAdminDeptChange(user, e.target.value)}
                              style={{ padding: '0.35rem 0.6rem', fontSize: '0.8rem', minWidth: '155px' }}
                            >
                              {departments.map(d => (
                                <option key={d.id} value={d.name}>{d.name}</option>
                              ))}
                            </select>
                          ) : (
                            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.75rem', marginTop: '1.25rem' }}>
              <button
                className="btn btn-outline"
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                style={{ padding: '0.45rem 0.9rem', fontSize: '0.84rem' }}
              >
                Previous
              </button>
              <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                Page {currentPage} of {totalPages} ({filteredUsers.length} staff)
              </span>
              <button
                className="btn btn-outline"
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                style={{ padding: '0.45rem 0.9rem', fontSize: '0.84rem' }}
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SYSTEM ROLES CRUD */}
      {activeTab === 'roles' && (
        <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="table-container">
            <table style={{ minWidth: '720px' }}>
              <thead>
                <tr>
                  <th>Role Name</th>
                  <th>Description</th>
                  <th>Access Summary</th>
                  <th>Assigned Staff</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan="5" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>
                      Loading roles...
                    </td>
                  </tr>
                ) : (
                  roles.map(role => {
                    const core = isCoreRole(role.role_name);
                    const count = roleMemberCounts[role.role_name.toLowerCase()] || 0;
                    const pCounts = countRolePerms(role.permissions);
                    return (
                      <tr key={role.id}>
                        <td style={{ fontWeight: 700, color: 'var(--aa-white)' }}>
                          <div>{role.role_name}</div>
                          <span style={{ fontSize: '0.7rem', color: core ? '#93C5FD' : '#C4B5FD' }}>
                            {core ? 'Core Role' : 'Custom Role'}
                          </span>
                        </td>
                        <td style={{ color: 'var(--text-secondary)', fontSize: '0.84rem', maxWidth: '280px' }}>
                          {role.role_description || 'No description'}
                        </td>
                        <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>
                          <span style={{ color: '#93C5FD', marginRight: '0.5rem' }}>Read: {pCounts.read}</span>
                          <span style={{ color: '#6EE7B7', marginRight: '0.5rem' }}>Write: {pCounts.write}</span>
                          <span style={{ color: '#FCA5A5' }}>Delete: {pCounts.del}</span>
                        </td>
                        <td>
                          <span className="badge badge-blue">{count} users</span>
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                            <button
                              onClick={() => {
                                handleSelectRoleForPerms(role);
                                setActiveTab('permissions');
                              }}
                              className="btn btn-outline"
                              style={{ padding: '0.35rem 0.65rem', fontSize: '0.76rem' }}
                              title="Configure Read/Write/Delete permissions"
                            >
                              <KeyRound size={13} /> Permissions
                            </button>
                            {canWriteRoles && (
                              <button
                                onClick={() => openMembersModal(role)}
                                className="btn btn-outline"
                                style={{ padding: '0.35rem 0.65rem', fontSize: '0.76rem' }}
                                title="Assign / Remove Users"
                              >
                                <Users size={13} /> Users
                              </button>
                            )}
                            {canWriteRoles && (
                              <button
                                onClick={() => openEditRoleModal(role)}
                                className="btn btn-outline"
                                style={{ padding: '0.35rem 0.5rem', border: 'none' }}
                                title="Edit Role"
                              >
                                <Edit2 size={15} />
                              </button>
                            )}
                            {canDeleteRoles && (
                              <button
                                onClick={() => handleDeleteRole(role)}
                                disabled={core}
                                className="btn btn-outline"
                                style={{
                                  padding: '0.35rem 0.5rem',
                                  border: 'none',
                                  color: core ? 'var(--text-secondary)' : '#F87171',
                                  opacity: core ? 0.3 : 1,
                                  cursor: core ? 'not-allowed' : 'pointer'
                                }}
                                title={core ? 'Core roles cannot be deleted' : 'Delete Role'}
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Role Modal (with initial R/W/D toggles) */}
      {roleModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.75)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 1000,
            padding: '1rem',
            overflowY: 'auto'
          }}
          onClick={() => setRoleModalOpen(false)}
        >
          <div
            className="glass-card"
            style={{ width: '100%', maxWidth: '640px', maxHeight: '90vh', overflowY: 'auto', padding: '1.6rem' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
              <h3 style={{ margin: 0 }}>{editingRole ? 'Edit Role' : 'Create Custom Role'}</h3>
              <button onClick={() => setRoleModalOpen(false)} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveRole}>
              <div className="form-group">
                <label>Role Name</label>
                <input
                  required
                  type="text"
                  className="form-control"
                  value={roleForm.role_name}
                  disabled={editingRole && isCoreRole(editingRole.role_name)}
                  onChange={(e) => setRoleForm({ ...roleForm, role_name: e.target.value })}
                  placeholder="e.g. Training Auditor, Certificate Officer"
                />
                {editingRole && isCoreRole(editingRole.role_name) && (
                  <small style={{ color: 'var(--text-secondary)', display: 'block', marginTop: '0.35rem', fontSize: '0.75rem' }}>
                    Core system role names are locked; you can still update the description and permissions.
                  </small>
                )}
              </div>

              <div className="form-group">
                <label>Role Description</label>
                <textarea
                  className="form-control"
                  style={{ minHeight: '72px' }}
                  value={roleForm.role_description}
                  onChange={(e) => setRoleForm({ ...roleForm, role_description: e.target.value })}
                  placeholder="Describe what this role can access..."
                />
              </div>

              {/* Initial Read / Write / Delete Permissions */}
              {(!editingRole || !isSuperAdminRole(editingRole.role_name)) && (
                <div style={{ marginTop: '1rem' }}>
                  <label style={{ display: 'block', marginBottom: '0.5rem', fontWeight: 700, fontSize: '0.84rem' }}>
                    Module Access Permissions (Read / Write / Delete)
                  </label>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {PERMISSION_MODULES.map(mod => {
                      const mp = roleForm.permissions?.[mod.key] || { read: false, write: false, delete: false };
                      return (
                        <div
                          key={mod.key}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '0.5rem',
                            padding: '0.6rem 0.85rem',
                            borderRadius: '10px',
                            border: '1px solid var(--border-color)',
                            background: 'rgba(255,255,255,0.02)'
                          }}
                        >
                          <span style={{ fontWeight: 600, fontSize: '0.85rem' }}>{mod.label}</span>
                          <div style={{ display: 'flex', gap: '0.4rem' }}>
                            {renderPermPill(mp.read, false, () => setRoleForm(prev => ({ ...prev, permissions: applyPermToggle(prev.permissions, mod.key, 'read') })), 'Read', 'read')}
                            {renderPermPill(mp.write, false, () => setRoleForm(prev => ({ ...prev, permissions: applyPermToggle(prev.permissions, mod.key, 'write') })), 'Write', 'write')}
                            {renderPermPill(mp.delete, false, () => setRoleForm(prev => ({ ...prev, permissions: applyPermToggle(prev.permissions, mod.key, 'delete') })), 'Delete', 'delete')}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.4rem' }}>
                <button type="button" onClick={() => setRoleModalOpen(false)} className="btn btn-outline" style={{ flex: 1 }}>
                  Cancel
                </button>
                <button type="submit" disabled={savingRole} className="btn btn-primary" style={{ flex: 1.4 }}>
                  <Save size={16} /> {savingRole ? 'Saving...' : (editingRole ? 'Save Changes' : 'Create Role')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Assign Users to Role Modal */}
      {membersModalRole && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.75)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 1000,
            padding: '1rem'
          }}
          onClick={() => setMembersModalRole(null)}
        >
          <div
            className="glass-card"
            style={{ width: '100%', maxWidth: '620px', maxHeight: '86vh', display: 'flex', flexDirection: 'column', padding: '1.5rem' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.2rem' }}>Assign Users — {membersModalRole.role_name}</h3>
                <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  Check or uncheck staff members to update their &ldquo;{membersModalRole.role_name}&rdquo; role in bulk.
                </p>
              </div>
              <button onClick={() => setMembersModalRole(null)} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <X size={20} />
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', padding: '0.5rem 0.9rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.03)', marginBottom: '0.9rem' }}>
              <Search size={16} style={{ color: 'var(--text-secondary)', marginRight: '0.55rem' }} />
              <input
                type="text"
                placeholder="Filter staff by name or ID..."
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                style={{ width: '100%', background: 'transparent', border: 'none', color: '#fff', fontSize: '0.88rem', outline: 'none' }}
              />
            </div>

            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.4rem', paddingRight: '0.25rem' }}>
              {modalFilteredUsers.map(u => {
                const checked = !!memberSelection[u.staff_id];
                const lockedSelf =
                  membersModalRole.role_name.toLowerCase() === 'system administrator' &&
                  (u.staff_id === currentUser?.staff_id || u.staff_id === 'ADMIN-01');
                return (
                  <label
                    key={u.staff_id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '0.65rem 0.85rem',
                      borderRadius: '10px',
                      border: checked ? '1px solid rgba(226, 22, 41, 0.45)' : '1px solid var(--border-color)',
                      background: checked ? 'rgba(226, 22, 41, 0.1)' : 'rgba(255,255,255,0.02)',
                      cursor: lockedSelf ? 'not-allowed' : 'pointer',
                      opacity: lockedSelf ? 0.65 : 1
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={lockedSelf}
                        onChange={(e) =>
                          setMemberSelection(prev => ({ ...prev, [u.staff_id]: e.target.checked }))
                        }
                        style={{ width: '16px', height: '16px', accentColor: 'var(--aa-red)' }}
                      />
                      <div>
                        <div style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--aa-white)' }}>{u.name}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{u.staff_id} • {u.email || 'No email'}</div>
                      </div>
                    </div>
                    {lockedSelf && <Lock size={14} style={{ color: 'var(--text-secondary)' }} />}
                  </label>
                );
              })}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', marginTop: '1rem', paddingTop: '0.9rem', borderTop: '1px solid var(--border-color)' }}>
              <button type="button" onClick={() => setMembersModalRole(null)} className="btn btn-outline">
                Cancel
              </button>
              <button type="button" onClick={handleSaveMembers} disabled={savingMembers} className="btn btn-primary">
                <Save size={16} /> {savingMembers ? 'Saving...' : 'Save Assignments'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RoleManagement;
