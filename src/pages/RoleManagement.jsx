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
  RefreshCw
} from 'lucide-react';
import {
  getAllRoles,
  addRole,
  updateRole,
  deleteRole,
  getAllUsers,
  getAllDepartments,
  updateUserRoles,
  getCurrentUser,
  CORE_SYSTEM_ROLES
} from '../db';

const isCoreRole = (roleName = '') =>
  CORE_SYSTEM_ROLES.some(r => r.toLowerCase() === roleName.trim().toLowerCase());

const RoleManagement = () => {
  const [activeTab, setActiveTab] = useState('matrix'); // 'matrix' | 'roles'
  const [roles, setRoles] = useState([]);
  const [users, setUsers] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [savingStaffId, setSavingStaffId] = useState('');
  const [toast, setToast] = useState(null);

  // Matrix filters & pagination
  const [searchKeyword, setSearchKeyword] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  // Add / Edit Role modal
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState(null);
  const [roleForm, setRoleForm] = useState({ role_name: '', role_description: '' });
  const [savingRole, setSavingRole] = useState(false);

  // Bulk Assign Members to a Role modal
  const [membersModalRole, setMembersModalRole] = useState(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberSelection, setMemberSelection] = useState({});
  const [savingMembers, setSavingMembers] = useState(false);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast(prev => (prev?.text === text ? null : prev));
    }, 4000);
  };

  const loadData = async (force = false) => {
    setLoading(true);
    try {
      const [fetchedRoles, fetchedUsers, fetchedDepts, me] = await Promise.all([
        getAllRoles(force),
        getAllUsers(force),
        getAllDepartments(force),
        getCurrentUser()
      ]);
      setRoles(fetchedRoles || []);
      setUsers(fetchedUsers || []);
      setDepartments(fetchedDepts || []);
      setCurrentUser(me);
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
    const currentRoles = user.multi_roles || [];
    const deptTag = currentRoles.find(r => r.startsWith('dept:'));
    const plainRoles = currentRoles.filter(r => !r.startsWith('dept:'));
    const hasRole = plainRoles.some(r => r.toLowerCase() === roleName.toLowerCase());

    // Safety guard: prevent removing System Administrator from self or primary ADMIN-01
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
    setRoleForm({ role_name: '', role_description: '' });
    setRoleModalOpen(true);
  };

  const openEditRoleModal = (role) => {
    setEditingRole(role);
    setRoleForm({
      role_name: role.role_name,
      role_description: role.role_description || ''
    });
    setRoleModalOpen(true);
  };

  const handleSaveRole = async (e) => {
    e.preventDefault();
    if (!roleForm.role_name.trim()) return;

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
      }
    } finally {
      setSavingRole(false);
    }
  };

  const handleDeleteRole = async (role) => {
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
    if (!membersModalRole) return;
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

        // Protect self / primary ADMIN-01 from losing System Administrator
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
          if (nextPlain.length === 0) continue; // Keep at least 1 role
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
            <h2 style={{ fontSize: '1.5rem', margin: 0 }}>Roles Management</h2>
            <p style={{ color: 'var(--text-secondary)', margin: '0.2rem 0 0 0', fontSize: '0.86rem' }}>
              Manage system roles and assign or revoke staff permissions in one place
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
          <button
            onClick={openAddRoleModal}
            className="btn btn-primary"
            style={{ padding: '0.6rem 1.15rem' }}
          >
            <Plus size={18} /> Add New Role
          </button>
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

      {/* Role Summary Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: '0.9rem',
          marginBottom: '1.25rem'
        }}
      >
        {roles.map(role => {
          const count = roleMemberCounts[role.role_name.toLowerCase()] || 0;
          const active = activeTab === 'matrix' && roleFilter.toLowerCase() === role.role_name.toLowerCase();
          return (
            <button
              key={role.id}
              type="button"
              onClick={() => {
                setActiveTab('matrix');
                setRoleFilter(active ? 'ALL' : role.role_name);
              }}
              className="glass-card"
              style={{
                textAlign: 'left',
                padding: '1rem 1.15rem',
                cursor: 'pointer',
                border: active ? '1.5px solid var(--aa-red)' : '1px solid var(--border-color)',
                background: active ? 'rgba(226, 22, 41, 0.12)' : undefined,
                transition: 'all 0.2s ease'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 700 }}>
                  {isCoreRole(role.role_name) ? 'Core Role' : 'Custom Role'}
                </span>
                <Users size={15} style={{ color: 'var(--aa-red)' }} />
              </div>
              <div style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--aa-white)', marginBottom: '0.2rem' }}>
                {role.role_name}
              </div>
              <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                <strong style={{ color: 'var(--aa-white)' }}>{count}</strong> staff assigned
              </div>
            </button>
          );
        })}
      </div>

      {/* Mode Switcher Tabs */}
      <div style={{ display: 'flex', gap: '0.6rem', marginBottom: '1.15rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setActiveTab('matrix')}
          className={`btn ${activeTab === 'matrix' ? 'btn-primary' : 'btn-outline'}`}
          style={{ padding: '0.6rem 1.15rem' }}
        >
          <UserCheck size={17} /> Quick User Role Matrix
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

      {/* TAB 1: QUICK USER ROLE MATRIX */}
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
                                  disabled={isBusy}
                                  onClick={() => handleToggleUserRole(user, role.role_name)}
                                  style={{
                                    padding: '0.32rem 0.68rem',
                                    borderRadius: '999px',
                                    fontSize: '0.76rem',
                                    fontWeight: active ? 700 : 500,
                                    cursor: isBusy ? 'wait' : 'pointer',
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
                              disabled={isBusy}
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

      {/* TAB 2: SYSTEM ROLES CRUD */}
      {activeTab === 'roles' && (
        <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="table-container">
            <table style={{ minWidth: '640px' }}>
              <thead>
                <tr>
                  <th>Role Name</th>
                  <th>Description</th>
                  <th>Assigned Staff</th>
                  <th>Type</th>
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
                    return (
                      <tr key={role.id}>
                        <td style={{ fontWeight: 700, color: 'var(--aa-white)' }}>{role.role_name}</td>
                        <td style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', maxWidth: '320px' }}>
                          {role.role_description || 'No description'}
                        </td>
                        <td>
                          <span className="badge badge-blue">{count} users</span>
                        </td>
                        <td>
                          {core ? (
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.3rem',
                                fontSize: '0.74rem',
                                color: '#93C5FD',
                                background: 'rgba(59, 130, 246, 0.14)',
                                border: '1px solid rgba(59, 130, 246, 0.3)',
                                padding: '0.2rem 0.55rem',
                                borderRadius: '999px'
                              }}
                            >
                              <Lock size={11} /> Core
                            </span>
                          ) : (
                            <span className="badge badge-purple" style={{ fontSize: '0.74rem' }}>Custom</span>
                          )}
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                            <button
                              onClick={() => openMembersModal(role)}
                              className="btn btn-outline"
                              style={{ padding: '0.35rem 0.7rem', fontSize: '0.78rem' }}
                              title="Assign / Remove Users"
                            >
                              <Users size={14} /> Assign Users
                            </button>
                            <button
                              onClick={() => openEditRoleModal(role)}
                              className="btn btn-outline"
                              style={{ padding: '0.35rem 0.55rem', border: 'none' }}
                              title="Edit Role"
                            >
                              <Edit2 size={15} />
                            </button>
                            <button
                              onClick={() => handleDeleteRole(role)}
                              disabled={core}
                              className="btn btn-outline"
                              style={{
                                padding: '0.35rem 0.55rem',
                                border: 'none',
                                color: core ? 'var(--text-secondary)' : '#F87171',
                                opacity: core ? 0.3 : 1,
                                cursor: core ? 'not-allowed' : 'pointer'
                              }}
                              title={core ? 'Core roles cannot be deleted' : 'Delete Role'}
                            >
                              <Trash2 size={15} />
                            </button>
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

      {/* Add / Edit Role Modal */}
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
            padding: '1rem'
          }}
          onClick={() => setRoleModalOpen(false)}
        >
          <div
            className="glass-card"
            style={{ width: '100%', maxWidth: '500px', padding: '1.6rem' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
              <h3 style={{ margin: 0 }}>{editingRole ? 'Edit Role' : 'Add New Role'}</h3>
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
                  placeholder="e.g. Training Auditor"
                />
                {editingRole && isCoreRole(editingRole.role_name) && (
                  <small style={{ color: 'var(--text-secondary)', display: 'block', marginTop: '0.35rem', fontSize: '0.75rem' }}>
                    Core system role names are locked to preserve access rules; you can still update the description.
                  </small>
                )}
              </div>

              <div className="form-group">
                <label>Role Description</label>
                <textarea
                  className="form-control"
                  style={{ minHeight: '85px' }}
                  value={roleForm.role_description}
                  onChange={(e) => setRoleForm({ ...roleForm, role_description: e.target.value })}
                  placeholder="Describe the responsibilities and permissions for this role..."
                />
              </div>

              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.25rem' }}>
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
