import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  ClipboardCheck,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  RefreshCw,
  Search,
  Award,
  Settings2,
  AlertTriangle,
  Trash2
} from 'lucide-react';
import { getQuizDashboardData, getCurrentUser, deleteEventQuiz } from '../db';
import { canAdminAccessDepartment } from '../utils/departmentUtils';

const QuizDashboard = () => {
  const [loading, setLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState(null);
  const [events, setEvents] = useState([]);
  const [tableMissing, setTableMissing] = useState(false);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [filterMode, setFilterMode] = useState('ALL'); // 'ALL' | 'QUIZ_ON' | 'PENDING_GRADE' | 'NO_QUIZ'

  const loadData = async () => {
    setLoading(true);
    try {
      const [me, res] = await Promise.all([
        getCurrentUser(),
        getQuizDashboardData()
      ]);

      setCurrentUser(me);
      setTableMissing(Boolean(res.tableMissing));

      const isSysAdmin = me?.multi_roles?.some(r => r.toLowerCase() === 'system administrator');
      const isAdmin = me?.multi_roles?.some(r => r.toLowerCase() === 'admin');
      const isInstructorOnly = !isSysAdmin && !isAdmin && me?.multi_roles?.some(r => r.toLowerCase() === 'instructor');
      const deptRole = me?.multi_roles?.find(r => r.startsWith('dept:'));
      const userDept = deptRole ? deptRole.split(':')[1] : null;

      let scoped = res.events || [];
      if (!isSysAdmin) {
        if (isAdmin && userDept) {
          scoped = scoped.filter(e => canAdminAccessDepartment(userDept, e.department));
        } else if (isInstructorOnly) {
          scoped = scoped.filter(e => e.leaders?.includes(me?.full_name) || e.leaders?.includes(me?.name));
        }
      }
      setEvents(scoped);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const isSuperAdmin = currentUser?.multi_roles?.some(r => r.toLowerCase() === 'system administrator');

  const handleDeleteQuizFromDashboard = async (ev) => {
    if (!isSuperAdmin || !ev.quiz) return;
    const confirmed = window.confirm(
      `Permanently delete the quiz for "${ev.name}"?\n\nThis removes the event quiz and all ${ev.attemptsCount} participant attempt(s). Master Quiz Bank questions remain intact.`
    );
    if (!confirmed) return;

    const { error } = await deleteEventQuiz(ev.quiz.id, ev.name);
    if (error) {
      alert(`Failed to delete quiz: ${error.message}`);
    } else {
      await loadData();
    }
  };

  const kpis = useMemo(() => {
    let quizEnabled = 0;
    let passed = 0;
    let pendingGrade = 0;
    let totalAttempts = 0;
    events.forEach(e => {
      if (e.quiz?.is_required) quizEnabled += 1;
      passed += e.passedCount;
      pendingGrade += e.pendingReviewCount;
      totalAttempts += e.attemptsCount;
    });
    return { quizEnabled, passed, pendingGrade, totalAttempts };
  }, [events]);

  const filteredEvents = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    return events.filter(ev => {
      if (filterMode === 'QUIZ_ON' && !ev.quiz?.is_required) return false;
      if (filterMode === 'PENDING_GRADE' && ev.pendingReviewCount === 0) return false;
      if (filterMode === 'NO_QUIZ' && ev.quiz?.is_required) return false;
      if (kw) {
        const match =
          ev.name?.toLowerCase().includes(kw) ||
          ev.department?.toLowerCase().includes(kw) ||
          ev.quiz?.title?.toLowerCase().includes(kw);
        if (!match) return false;
      }
      return true;
    });
  }, [events, searchKeyword, filterMode]);

  return (
    <div className="animate-fade-in" style={{ width: '100%', margin: '0 auto', paddingBottom: '2.5rem' }}>
      {/* Header */}
      <div className="glass-card" style={{ marginBottom: '1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
          <div style={{ padding: '0.8rem', background: 'rgba(226,22,41,0.15)', borderRadius: '14px', color: 'var(--aa-red)' }}>
            <ClipboardCheck size={26} />
          </div>
          <div>
            <h2 style={{ fontSize: '1.5rem', margin: 0 }}>Quiz Dashboard</h2>
            <p style={{ color: 'var(--text-secondary)', margin: '0.2rem 0 0 0', fontSize: '0.86rem' }}>
              Monitor training quizzes, pass progress, and pending free-text grading
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button onClick={loadData} className="btn btn-outline" style={{ padding: '0.6rem 0.9rem' }} title="Refresh">
            <RefreshCw size={16} />
          </button>
          <Link to="/quiz-bank" className="btn btn-primary" style={{ padding: '0.6rem 1.1rem' }}>
            <BookOpen size={17} /> Manage Quiz Bank
          </Link>
        </div>
      </div>

      {tableMissing && (
        <div style={{ background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)', borderRadius: '12px', padding: '0.9rem 1.1rem', marginBottom: '1.25rem', color: '#FDE68A', fontSize: '0.86rem', display: 'flex', gap: '0.65rem' }}>
          <AlertTriangle size={19} style={{ flexShrink: 0, color: '#F59E0B' }} />
          <div>
            <strong>Quiz tables not initialized yet.</strong> Please run <code>database_migration/05_quiz_system.sql</code> in Supabase SQL Editor.
          </div>
        </div>
      )}

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.25rem' }}>
        <div className="glass-card" style={{ padding: '1.1rem 1.25rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 700 }}>Quiz-Required Trainings</span>
            <ClipboardCheck size={17} style={{ color: 'var(--aa-red)' }} />
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--aa-white)' }}>{kpis.quizEnabled}</div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Out of {events.length} training events</div>
        </div>

        <div className="glass-card" style={{ padding: '1.1rem 1.25rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
            <span style={{ fontSize: '0.75rem', color: '#6EE7B7', textTransform: 'uppercase', fontWeight: 700 }}>Participants Passed</span>
            <CheckCircle2 size={17} style={{ color: '#10B981' }} />
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: '#6EE7B7' }}>{kpis.passed}</div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Eligible for certificates</div>
        </div>

        <button
          type="button"
          onClick={() => setFilterMode(filterMode === 'PENDING_GRADE' ? 'ALL' : 'PENDING_GRADE')}
          className="glass-card"
          style={{
            textAlign: 'left',
            padding: '1.1rem 1.25rem',
            cursor: 'pointer',
            border: filterMode === 'PENDING_GRADE' ? '1.5px solid #F59E0B' : '1px solid var(--border-color)'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
            <span style={{ fontSize: '0.75rem', color: '#FDE68A', textTransform: 'uppercase', fontWeight: 700 }}>Pending Text Grading</span>
            <Clock size={17} style={{ color: '#F59E0B' }} />
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: '#FBBF24' }}>{kpis.pendingGrade}</div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Click to filter awaiting review</div>
        </button>

        <div className="glass-card" style={{ padding: '1.1rem 1.25rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 700 }}>Total Submissions</span>
            <FileText size={17} style={{ color: '#60A5FA' }} />
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 800, color: 'var(--aa-white)' }}>{kpis.totalAttempts}</div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Across all quiz attempts</div>
        </div>
      </div>

      {/* Filters */}
      <div className="glass-card" style={{ marginBottom: '1.25rem', padding: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div style={{ flex: '1 1 260px', display: 'flex', alignItems: 'center', padding: '0.5rem 0.9rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.03)' }}>
          <Search size={16} style={{ color: 'var(--text-secondary)', marginRight: '0.55rem' }} />
          <input
            type="text"
            placeholder="Search training event or department..."
            value={searchKeyword}
            onChange={(e) => setSearchKeyword(e.target.value)}
            style={{ width: '100%', background: 'transparent', border: 'none', color: '#fff', fontSize: '0.88rem', outline: 'none' }}
          />
        </div>

        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
          {[
            { id: 'ALL', label: 'All Trainings' },
            { id: 'QUIZ_ON', label: 'Quiz Required' },
            { id: 'PENDING_GRADE', label: 'Needs Grading' },
            { id: 'NO_QUIZ', label: 'Direct Certificate' }
          ].map(f => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterMode(f.id)}
              style={{
                padding: '0.42rem 0.85rem',
                borderRadius: '999px',
                fontSize: '0.78rem',
                fontWeight: filterMode === f.id ? 700 : 500,
                cursor: 'pointer',
                border: filterMode === f.id ? '1.5px solid var(--aa-red)' : '1px solid var(--border-color)',
                background: filterMode === f.id ? 'rgba(226,22,41,0.2)' : 'rgba(255,255,255,0.03)',
                color: filterMode === f.id ? '#fff' : 'var(--text-secondary)'
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Training Events Quiz Table */}
      <div className="glass-card">
        <div style={{ background: '#ffffff', borderRadius: '12px', padding: '0.5rem', color: '#111827', overflow: 'hidden' }}>
          <div className="table-container" style={{ background: '#ffffff', border: 'none' }}>
            {loading ? (
              <div style={{ textAlign: 'center', padding: '2.5rem', color: '#6B7280' }}>Loading Quiz Dashboard...</div>
            ) : filteredEvents.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2.5rem', color: '#6B7280' }}>No training events found.</div>
            ) : (
              <table style={{ width: '100%', color: '#111827', minWidth: '860px' }}>
                <thead>
                  <tr>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Training Event</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Quiz Flow</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Pass Criteria</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Passed / Attended</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Pending Grade</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB', textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEvents.map(ev => (
                    <tr key={ev.id}>
                      <td style={{ borderBottom: '1px solid #E5E7EB' }}>
                        <div style={{ fontWeight: 600 }}>{ev.name}</div>
                        <div style={{ fontSize: '0.76rem', color: '#6B7280' }}>
                          {ev.date} • {ev.department} • {ev.trainingType}
                        </div>
                      </td>
                      <td style={{ borderBottom: '1px solid #E5E7EB', whiteSpace: 'nowrap' }}>
                        {ev.quiz?.is_required ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', background: ev.quiz.is_active ? '#ECFDF5' : '#EFF6FF', color: ev.quiz.is_active ? '#047857' : '#1D4ED8', border: `1px solid ${ev.quiz.is_active ? '#A7F3D0' : '#BFDBFE'}`, padding: '0.2rem 0.55rem', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700 }}>
                            {ev.quiz.is_active ? 'Required • Open' : 'Required • Closed'}
                          </span>
                        ) : (
                          <span style={{ fontSize: '0.75rem', color: '#6B7280' }}>Direct to Certificate</span>
                        )}
                      </td>
                      <td style={{ borderBottom: '1px solid #E5E7EB', fontSize: '0.84rem', color: '#374151' }}>
                        {ev.quiz ? `${ev.quiz.passing_score} pts (${ev.quiz.max_attempts} tries)` : '—'}
                      </td>
                      <td style={{ borderBottom: '1px solid #E5E7EB', fontWeight: 700, color: '#111827' }}>
                        {ev.passedCount} / {ev.attendedCount}
                        {ev.bypassedCount > 0 && (
                          <span style={{ marginLeft: '0.35rem', fontSize: '0.72rem', color: '#4338CA' }}>
                            ({ev.bypassedCount} bypass)
                          </span>
                        )}
                      </td>
                      <td style={{ borderBottom: '1px solid #E5E7EB' }}>
                        {ev.pendingReviewCount > 0 ? (
                          <span style={{ background: '#FFFBEB', color: '#B45309', border: '1px solid #FDE68A', padding: '0.2rem 0.55rem', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700 }}>
                            {ev.pendingReviewCount} to grade
                          </span>
                        ) : (
                          <span style={{ fontSize: '0.78rem', color: '#9CA3AF' }}>0</span>
                        )}
                      </td>
                      <td style={{ borderBottom: '1px solid #E5E7EB', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                          <Link
                            to={`/quiz-manager/${ev.id}`}
                            style={{ padding: '0.35rem 0.7rem', borderRadius: '8px', background: '#E21629', color: '#fff', fontSize: '0.76rem', fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                          >
                            <Settings2 size={13} /> Manage Quiz
                          </Link>
                          <Link
                            to={`/certificates/${ev.id}`}
                            style={{ padding: '0.35rem 0.65rem', borderRadius: '8px', border: '1px solid #D1D5DB', background: '#fff', color: '#374151', fontSize: '0.76rem', fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                          >
                            <Award size={13} /> Certs
                          </Link>
                          {isSuperAdmin && ev.quiz && (
                            <button
                              type="button"
                              onClick={() => handleDeleteQuizFromDashboard(ev)}
                              style={{ padding: '0.35rem 0.55rem', borderRadius: '8px', border: '1px solid #FECACA', background: '#FEF2F2', color: '#DC2626', fontSize: '0.76rem', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
                              title="Delete Event Quiz (System Administrator Only)"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default QuizDashboard;
