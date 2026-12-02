import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  CheckCircle2,
  Clock,
  Users,
  Search,
  FileDown,
  ExternalLink,
  RefreshCw,
  Calendar,
  Download,
  Layers,
  ListChecks
} from 'lucide-react';
import {
  getCertificateTrackerData,
  getCertificateSettings,
  getCurrentUser,
  DEFAULT_CERTIFICATE_SETTINGS
} from '../db';
import { canAdminAccessDepartment } from '../utils/departmentUtils';
import { hasPermission } from '../utils/permissionUtils';
import { downloadSingleCertificatePdf } from '../utils/certificatePdfExport';

const CertificateTracker = () => {
  const [loading, setLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState(null);
  const [allRows, setAllRows] = useState([]);
  const [allEvents, setAllEvents] = useState([]);
  const [certSettings, setCertSettings] = useState({
    training: { ...DEFAULT_CERTIFICATE_SETTINGS.training },
    appreciation: { ...DEFAULT_CERTIFICATE_SETTINGS.appreciation }
  });

  // View & Filter states
  const [viewMode, setViewMode] = useState('participants'); // 'participants' | 'events'
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'PENDING' | 'ISSUED'
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [eventFilter, setEventFilter] = useState('ALL');
  const [searchKeyword, setSearchKeyword] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [downloadingId, setDownloadingId] = useState('');

  const loadData = async () => {
    setLoading(true);
    try {
      const [user, trackerRes, settingsRes] = await Promise.all([
        getCurrentUser(),
        getCertificateTrackerData(),
        getCertificateSettings()
      ]);

      setCurrentUser(user);
      setCertSettings(settingsRes.data);

      // Apply role/department scoping
      const isSysAdmin = user?.multi_roles?.some(r => r.toLowerCase() === 'system administrator');
      const isAdmin = user?.multi_roles?.some(r => r.toLowerCase() === 'admin');
      const isInstructorOnly =
        !isSysAdmin &&
        !isAdmin &&
        user?.multi_roles?.some(r => r.toLowerCase() === 'instructor');

      const deptRole = user?.multi_roles?.find(r => r.startsWith('dept:'));
      const userDept = deptRole ? deptRole.split(':')[1] : null;

      let scopedEvents = trackerRes.events || [];
      let scopedRows = trackerRes.rows || [];

      if (!isSysAdmin) {
        if (isAdmin && userDept) {
          scopedEvents = scopedEvents.filter(e => canAdminAccessDepartment(userDept, e.department));
          const allowedIds = new Set(scopedEvents.map(e => e.id));
          scopedRows = scopedRows.filter(r => allowedIds.has(r.eventId));
        } else if (isInstructorOnly) {
          scopedEvents = scopedEvents.filter(
            e => e.leaders?.includes(user?.full_name) || e.leaders?.includes(user?.name)
          );
          const allowedIds = new Set(scopedEvents.map(e => e.id));
          scopedRows = scopedRows.filter(r => allowedIds.has(r.eventId));
        }
      }

      setAllEvents(scopedEvents);
      setAllRows(scopedRows);
    } catch (err) {
      console.error('Error loading certificate tracker:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, departmentFilter, eventFilter, searchKeyword, viewMode]);

  const canWriteCerts = hasPermission(currentUser, 'certificates', 'write');

  // Unique departments from scoped training events
  const departments = useMemo(() => {
    const set = new Set(allEvents.map(e => e.department).filter(Boolean));
    return Array.from(set).sort();
  }, [allEvents]);

  // Training events matching department filter
  const eventsForDropdown = useMemo(() => {
    if (departmentFilter === 'ALL') return allEvents;
    return allEvents.filter(e => e.department === departmentFilter);
  }, [allEvents, departmentFilter]);

  // Filtered participant rows
  const filteredRows = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    return allRows.filter(row => {
      if (statusFilter === 'ISSUED' && !row.hasCertificate) return false;
      if (statusFilter === 'PENDING' && row.hasCertificate) return false;
      if (departmentFilter !== 'ALL' && row.department !== departmentFilter) return false;
      if (eventFilter !== 'ALL' && row.eventId !== eventFilter) return false;

      if (kw) {
        const certNos = (row.certificates || []).map(c => c.certificate_no).join(' ').toLowerCase();
        const match =
          row.participantName?.toLowerCase().includes(kw) ||
          row.staffId?.toLowerCase().includes(kw) ||
          row.eventName?.toLowerCase().includes(kw) ||
          row.rank?.toLowerCase().includes(kw) ||
          certNos.includes(kw);
        if (!match) return false;
      }
      return true;
    });
  }, [allRows, statusFilter, departmentFilter, eventFilter, searchKeyword]);

  // Filtered events for By-Event view
  const filteredEvents = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    return allEvents.filter(ev => {
      if (departmentFilter !== 'ALL' && ev.department !== departmentFilter) return false;
      if (eventFilter !== 'ALL' && ev.id !== eventFilter) return false;
      if (statusFilter === 'PENDING' && ev.pendingCount === 0) return false;
      if (statusFilter === 'ISSUED' && ev.issuedCount === 0) return false;
      if (kw) {
        const match =
          ev.name?.toLowerCase().includes(kw) ||
          ev.department?.toLowerCase().includes(kw) ||
          ev.date?.toLowerCase().includes(kw);
        if (!match) return false;
      }
      return true;
    });
  }, [allEvents, statusFilter, departmentFilter, eventFilter, searchKeyword]);

  // KPI totals (reflecting department & event filter, before status filter so cards stay informative)
  const kpiStats = useMemo(() => {
    const baseRows = allRows.filter(r => {
      if (departmentFilter !== 'ALL' && r.department !== departmentFilter) return false;
      if (eventFilter !== 'ALL' && r.eventId !== eventFilter) return false;
      return true;
    });
    const totalAttendees = baseRows.length;
    const issued = baseRows.filter(r => r.hasCertificate).length;
    const pending = totalAttendees - issued;
    const pct = totalAttendees > 0 ? Math.round((issued / totalAttendees) * 100) : 0;
    return {
      totalAttendees,
      issued,
      pending,
      pct,
      totalTrainings: eventsForDropdown.length
    };
  }, [allRows, departmentFilter, eventFilter, eventsForDropdown.length]);

  const itemsPerPage = 15;
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / itemsPerPage));
  const paginatedRows = filteredRows.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  // Direct PDF download for an already-issued certificate
  const handleDownloadCert = async (row, cert) => {
    if (!cert) return;
    setDownloadingId(cert.id);
    try {
      const tplType = cert.template_type || 'training';
      const settings = certSettings[tplType] || DEFAULT_CERTIFICATE_SETTINGS[tplType];
      await downloadSingleCertificatePdf(
        {
          participantName: cert.participant_name || row.participantName,
          staffId: cert.staff_id || row.staffId,
          certificateNo: cert.certificate_no,
          trainingTitle: cert.training_title || row.eventName,
          trainingStatus: cert.training_status || row.trainingType,
          durationHours: cert.duration_hours ?? 0,
          datePassed: cert.date_passed || row.eventDate,
          syllabusContent: cert.syllabus_content || '',
          evaluationStatus: cert.evaluation_status || 'Pass',
          citationText: cert.citation_text || ''
        },
        tplType,
        settings
      );
    } catch (err) {
      console.error('Error downloading certificate:', err);
      alert('Failed to generate PDF for this certificate.');
    } finally {
      setDownloadingId('');
    }
  };

  // Export filtered tracker rows to CSV
  const handleExportCsv = () => {
    if (filteredRows.length === 0) return;
    const headers = [
      'Participant Name',
      'Staff ID',
      'Rank',
      'HUB',
      'Training Event',
      'Training Date',
      'Department',
      'Training Type',
      'Certificate Status',
      'Certificate No',
      'Template Type',
      'Evaluation Status',
      'Issued At',
      'Issued By'
    ];

    const escapeCsv = (val) => {
      const str = String(val ?? '');
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const lines = [headers.join(',')];
    filteredRows.forEach(r => {
      const c = r.primaryCertificate;
      lines.push(
        [
          r.participantName,
          r.staffId,
          r.rank,
          r.hub,
          r.eventName,
          r.eventDate,
          r.department,
          r.trainingType,
          r.hasCertificate ? 'Issued' : 'Not Yet Issued',
          c?.certificate_no || '',
          c?.template_type || '',
          c?.evaluation_status || '',
          c?.issued_at ? new Date(c.issued_at).toLocaleDateString('en-GB') : '',
          c?.issued_by_name || ''
        ]
          .map(escapeCsv)
          .join(',')
      );
    });

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Certificate_Tracker_${statusFilter}_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  return (
    <div className="animate-fade-in" style={{ width: '100%', margin: '0 auto', paddingBottom: '2.5rem' }}>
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
            <Award size={26} />
          </div>
          <div>
            <h2 style={{ fontSize: '1.5rem', margin: 0 }}>Training Certificate Tracker</h2>
            <p style={{ color: 'var(--text-secondary)', margin: '0.2rem 0 0 0', fontSize: '0.86rem' }}>
              Track who has received a certificate and who is still pending across all training events
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button onClick={loadData} className="btn btn-outline" style={{ padding: '0.6rem 0.9rem' }} title="Refresh">
            <RefreshCw size={16} />
          </button>
          <button
            onClick={handleExportCsv}
            disabled={filteredRows.length === 0}
            className="btn btn-success"
            style={{ padding: '0.6rem 1.05rem' }}
          >
            <Download size={16} /> Export CSV ({filteredRows.length})
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '1rem',
          marginBottom: '1.25rem'
        }}
      >
        <button
          type="button"
          onClick={() => setStatusFilter('ALL')}
          className="glass-card"
          style={{
            textAlign: 'left',
            padding: '1.1rem 1.25rem',
            cursor: 'pointer',
            border: statusFilter === 'ALL' ? '1.5px solid #3B82F6' : '1px solid var(--border-color)'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 700 }}>
              Total Attendees
            </span>
            <Users size={17} style={{ color: '#60A5FA' }} />
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--aa-white)' }}>{kpiStats.totalAttendees}</div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
            Across {kpiStats.totalTrainings} training event(s)
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('ISSUED')}
          className="glass-card"
          style={{
            textAlign: 'left',
            padding: '1.1rem 1.25rem',
            cursor: 'pointer',
            border: statusFilter === 'ISSUED' ? '1.5px solid #10B981' : '1px solid var(--border-color)'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
            <span style={{ fontSize: '0.76rem', color: '#6EE7B7', textTransform: 'uppercase', fontWeight: 700 }}>
              Certificates Issued
            </span>
            <CheckCircle2 size={17} style={{ color: '#10B981' }} />
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: '#6EE7B7' }}>{kpiStats.issued}</div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
            {kpiStats.pct}% completion rate
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('PENDING')}
          className="glass-card"
          style={{
            textAlign: 'left',
            padding: '1.1rem 1.25rem',
            cursor: 'pointer',
            border: statusFilter === 'PENDING' ? '1.5px solid #F59E0B' : '1px solid var(--border-color)'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
            <span style={{ fontSize: '0.76rem', color: '#FDE68A', textTransform: 'uppercase', fontWeight: 700 }}>
              Not Yet Issued
            </span>
            <Clock size={17} style={{ color: '#F59E0B' }} />
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: '#FBBF24' }}>{kpiStats.pending}</div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
            Click to view pending participants
          </div>
        </button>

        <div className="glass-card" style={{ padding: '1.1rem 1.25rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 700 }}>
              Training Sessions
            </span>
            <Calendar size={17} style={{ color: 'var(--aa-red)' }} />
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--aa-white)' }}>{kpiStats.totalTrainings}</div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
            Training events with tracking
          </div>
        </div>
      </div>

      {/* Filters & View Mode Toolbar */}
      <div className="glass-card" style={{ marginBottom: '1.25rem', padding: '1.1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.9rem' }}>
          {/* View Mode Toggle */}
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setViewMode('participants')}
              className={`btn ${viewMode === 'participants' ? 'btn-primary' : 'btn-outline'}`}
              style={{ padding: '0.5rem 0.95rem', fontSize: '0.84rem' }}
            >
              <ListChecks size={16} /> By Participant ({filteredRows.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('events')}
              className={`btn ${viewMode === 'events' ? 'btn-primary' : 'btn-outline'}`}
              style={{ padding: '0.5rem 0.95rem', fontSize: '0.84rem' }}
            >
              <Layers size={16} /> By Training Event ({filteredEvents.length})
            </button>
          </div>

          {/* Status Filter Pills */}
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            {[
              { id: 'ALL', label: 'All Status' },
              { id: 'PENDING', label: `Not Yet Issued (${kpiStats.pending})` },
              { id: 'ISSUED', label: `Issued (${kpiStats.issued})` }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                style={{
                  padding: '0.42rem 0.85rem',
                  borderRadius: '999px',
                  fontSize: '0.78rem',
                  fontWeight: statusFilter === tab.id ? 700 : 500,
                  cursor: 'pointer',
                  border: statusFilter === tab.id ? '1.5px solid var(--aa-red)' : '1px solid var(--border-color)',
                  background: statusFilter === tab.id ? 'rgba(226, 22, 41, 0.2)' : 'rgba(255,255,255,0.03)',
                  color: statusFilter === tab.id ? '#fff' : 'var(--text-secondary)'
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search + Dropdowns */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', padding: '0.5rem 0.9rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.03)' }}>
            <Search size={16} style={{ color: 'var(--text-secondary)', marginRight: '0.55rem', flexShrink: 0 }} />
            <input
              type="text"
              placeholder="Search name, staff ID, training, cert no..."
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              style={{ width: '100%', background: 'transparent', border: 'none', color: '#fff', fontSize: '0.88rem', outline: 'none' }}
            />
          </div>

          <select
            className="form-control"
            value={departmentFilter}
            onChange={(e) => {
              setDepartmentFilter(e.target.value);
              setEventFilter('ALL');
            }}
            style={{ fontSize: '0.86rem' }}
          >
            <option value="ALL">All Departments</option>
            {departments.map(d => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>

          <select
            className="form-control"
            value={eventFilter}
            onChange={(e) => setEventFilter(e.target.value)}
            style={{ fontSize: '0.86rem' }}
          >
            <option value="ALL">All Training Events ({eventsForDropdown.length})</option>
            {eventsForDropdown.map(ev => (
              <option key={ev.id} value={ev.id}>
                {ev.date} — {ev.name} ({ev.issuedCount}/{ev.attendedCount})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* VIEW 1: PARTICIPANT-LEVEL ROSTER */}
      {viewMode === 'participants' && (
        <div className="glass-card">
          <div style={{ background: '#ffffff', borderRadius: '12px', padding: '0.5rem', color: '#111827', overflow: 'hidden' }}>
            <div className="table-container" style={{ background: '#ffffff', border: 'none' }}>
              {loading ? (
                <div style={{ textAlign: 'center', padding: '2.5rem', color: '#6B7280' }}>
                  Loading training certificate records...
                </div>
              ) : paginatedRows.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2.5rem', color: '#6B7280' }}>
                  No participant records match the current filters.
                </div>
              ) : (
                <table style={{ width: '100%', color: '#111827', minWidth: '880px' }}>
                  <thead>
                    <tr>
                      <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Participant</th>
                      <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Staff ID</th>
                      <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Training Event</th>
                      <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Status</th>
                      <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Certificate No</th>
                      <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Issued Date</th>
                      <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB', textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedRows.map(row => {
                      const cert = row.primaryCertificate;
                      return (
                        <tr key={row.id}>
                          <td style={{ borderBottom: '1px solid #E5E7EB' }}>
                            <div style={{ fontWeight: 600, color: '#111827' }}>{row.participantName}</div>
                            <div style={{ fontSize: '0.76rem', color: '#6B7280' }}>
                              {[row.rank, row.hub].filter(Boolean).join(' • ') || '—'}
                            </div>
                          </td>
                          <td style={{ borderBottom: '1px solid #E5E7EB', color: '#4B5563', whiteSpace: 'nowrap' }}>
                            {row.staffId}
                          </td>
                          <td style={{ borderBottom: '1px solid #E5E7EB' }}>
                            <div style={{ fontWeight: 600, color: '#111827', fontSize: '0.88rem' }}>{row.eventName}</div>
                            <div style={{ fontSize: '0.75rem', color: '#6B7280' }}>
                              {row.eventDate} • {row.department} • {row.trainingType}
                            </div>
                          </td>
                          <td style={{ borderBottom: '1px solid #E5E7EB', whiteSpace: 'nowrap' }}>
                            {row.hasCertificate ? (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.3rem',
                                  background: '#ECFDF5',
                                  color: '#047857',
                                  border: '1px solid #A7F3D0',
                                  padding: '0.22rem 0.6rem',
                                  borderRadius: '999px',
                                  fontSize: '0.75rem',
                                  fontWeight: 700
                                }}
                              >
                                <CheckCircle2 size={12} /> Issued
                              </span>
                            ) : (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.3rem',
                                  background: '#FFFBEB',
                                  color: '#B45309',
                                  border: '1px solid #FDE68A',
                                  padding: '0.22rem 0.6rem',
                                  borderRadius: '999px',
                                  fontSize: '0.75rem',
                                  fontWeight: 700
                                }}
                              >
                                <Clock size={12} /> Not Yet Issued
                              </span>
                            )}
                          </td>
                          <td style={{ borderBottom: '1px solid #E5E7EB', fontFamily: 'monospace', fontSize: '0.82rem', color: row.hasCertificate ? '#047857' : '#9CA3AF' }}>
                            {row.hasCertificate ? (
                              <div>
                                <div>{cert?.certificate_no}</div>
                                <div style={{ fontFamily: 'sans-serif', fontSize: '0.72rem', color: '#6B7280' }}>
                                  {cert?.template_type === 'appreciation'
                                    ? 'Appreciation'
                                    : `Training • ${cert?.evaluation_status || 'Pass'}`}
                                  {row.certificates.length > 1 ? ` (+${row.certificates.length - 1} more)` : ''}
                                </div>
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td style={{ borderBottom: '1px solid #E5E7EB', fontSize: '0.82rem', color: '#4B5563', whiteSpace: 'nowrap' }}>
                            {cert?.issued_at
                              ? new Date(cert.issued_at).toLocaleDateString('en-GB', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric'
                                })
                              : '—'}
                          </td>
                          <td style={{ borderBottom: '1px solid #E5E7EB', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                              {row.hasCertificate && cert && (
                                <button
                                  type="button"
                                  disabled={downloadingId === cert.id}
                                  onClick={() => handleDownloadCert(row, cert)}
                                  style={{
                                    padding: '0.35rem 0.65rem',
                                    borderRadius: '8px',
                                    border: '1px solid #10B981',
                                    background: '#ECFDF5',
                                    color: '#047857',
                                    fontSize: '0.76rem',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.3rem'
                                  }}
                                >
                                  <FileDown size={13} />
                                  {downloadingId === cert.id ? 'Generating...' : 'PDF'}
                                </button>
                              )}
                              <Link
                                to={`/certificates/${row.eventId}`}
                                style={{
                                  padding: '0.35rem 0.7rem',
                                  borderRadius: '8px',
                                  border: 'none',
                                  background: row.hasCertificate ? '#F3F4F6' : '#E21629',
                                  color: row.hasCertificate ? '#374151' : '#FFFFFF',
                                  fontSize: '0.76rem',
                                  fontWeight: 600,
                                  textDecoration: 'none',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '0.3rem'
                                }}
                              >
                                <ExternalLink size={13} />
                                {row.hasCertificate ? 'Studio' : (canWriteCerts ? 'Generate' : 'View')}
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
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
                Page {currentPage} of {totalPages} ({filteredRows.length} records)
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

      {/* VIEW 2: BY TRAINING EVENT SUMMARY */}
      {viewMode === 'events' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: '1rem' }}>
          {loading ? (
            <div className="glass-card" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>
              Loading training events...
            </div>
          ) : filteredEvents.length === 0 ? (
            <div className="glass-card" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>
              No training events match the current filters.
            </div>
          ) : (
            filteredEvents.map(ev => {
              const pct = ev.attendedCount > 0 ? Math.round((ev.issuedCount / ev.attendedCount) * 100) : 0;
              const isComplete = ev.attendedCount > 0 && ev.pendingCount === 0;
              return (
                <div key={ev.id} className="glass-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.85rem' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginBottom: '0.45rem', flexWrap: 'wrap' }}>
                      <span className="badge badge-purple" style={{ fontSize: '0.72rem' }}>
                        {ev.trainingType}
                      </span>
                      {ev.attendedCount === 0 ? (
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>No Attendees</span>
                      ) : isComplete ? (
                        <span style={{ fontSize: '0.74rem', color: '#6EE7B7', fontWeight: 700 }}>✓ All Issued</span>
                      ) : (
                        <span style={{ fontSize: '0.74rem', color: '#FBBF24', fontWeight: 700 }}>
                          {ev.pendingCount} Pending
                        </span>
                      )}
                    </div>

                    <h3 style={{ margin: '0 0 0.35rem 0', fontSize: '1.05rem', color: 'var(--aa-white)' }}>{ev.name}</h3>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      {ev.date} • {ev.department}
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', marginBottom: '0.35rem' }}>
                      <span style={{ color: 'var(--text-secondary)' }}>Issued Progress</span>
                      <strong style={{ color: 'var(--aa-white)' }}>
                        {ev.issuedCount} / {ev.attendedCount} ({pct}%)
                      </strong>
                    </div>
                    <div style={{ width: '100%', height: '8px', borderRadius: '999px', background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          borderRadius: '999px',
                          background: isComplete ? '#10B981' : 'var(--aa-red)',
                          transition: 'width 0.3s ease'
                        }}
                      />
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setEventFilter(ev.id);
                        setViewMode('participants');
                      }}
                      className="btn btn-outline"
                      style={{ flex: 1, padding: '0.45rem 0.65rem', fontSize: '0.8rem' }}
                    >
                      View Roster
                    </button>
                    <Link
                      to={`/certificates/${ev.id}`}
                      className="btn btn-primary"
                      style={{ flex: 1.2, padding: '0.45rem 0.65rem', fontSize: '0.8rem', justifyContent: 'center' }}
                    >
                      <Award size={14} /> Open Studio
                    </Link>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};

export default CertificateTracker;
