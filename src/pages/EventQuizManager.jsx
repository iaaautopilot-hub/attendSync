import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  ClipboardCheck,
  ArrowLeft,
  Save,
  Plus,
  Trash2,
  QrCode,
  Award,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Clock,
  ShieldCheck,
  Search,
  X,
  Copy,
  BookOpen,
  FileEdit,
  PlusCircle,
  AlertTriangle
} from 'lucide-react';
import {
  getEvent,
  getParticipants,
  getCurrentUser,
  getQuizBank,
  getEventQuizConfig,
  saveEventQuizConfig,
  getEventQuizAttempts,
  updateEventQuizParticipantOverride,
  gradeQuizTextAnswers,
  deleteEventQuiz,
  deleteParticipantQuizAttempts
} from '../db';
import { hasPermission } from '../utils/permissionUtils';

const EventQuizManager = () => {
  const { eventId } = useParams();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [event, setEvent] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [quizBank, setQuizBank] = useState([]);
  const [tableMissing, setTableMissing] = useState(false);

  const [activeTab, setActiveTab] = useState('setup'); // 'setup' | 'results'
  const [savedQuiz, setSavedQuiz] = useState(null);
  const [quizConfig, setQuizConfig] = useState({
    title: '',
    is_required: true,
    is_active: false,
    passing_score: 70,
    max_attempts: 3,
    shuffle_questions: false
  });
  const [selectedQuestions, setSelectedQuestions] = useState([]);
  const [attempts, setAttempts] = useState([]);

  // Bank picker filters
  const [bankSearch, setBankSearch] = useState('');
  const [bankCategory, setBankCategory] = useState('ALL');
  const [randomCount, setRandomCount] = useState('5');

  // UI states
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [gradingModal, setGradingModal] = useState({ open: false, attempt: null, scores: {} });
  const [savingGrade, setSavingGrade] = useState(false);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(prev => (prev?.text === text ? null : prev)), 4500);
  };

  const loadAll = async (forceBank = false) => {
    setLoading(true);
    try {
      const [ev, parts, me, bankRes, quizRes] = await Promise.all([
        getEvent(eventId),
        getParticipants(eventId),
        getCurrentUser(),
        getQuizBank(forceBank),
        getEventQuizConfig(eventId)
      ]);

      setEvent(ev);
      setParticipants(parts || []);
      setCurrentUser(me);
      setQuizBank(bankRes.data || []);
      setTableMissing(Boolean(bankRes.tableMissing || quizRes.tableMissing));

      if (quizRes.quiz) {
        setSavedQuiz(quizRes.quiz);
        setQuizConfig({
          title: quizRes.quiz.title || `${ev?.name || 'Training'} Quiz`,
          is_required: quizRes.quiz.is_required !== false,
          is_active: Boolean(quizRes.quiz.is_active),
          passing_score: quizRes.quiz.passing_score ?? 70,
          max_attempts: quizRes.quiz.max_attempts ?? 3,
          shuffle_questions: Boolean(quizRes.quiz.shuffle_questions)
        });
        setSelectedQuestions(quizRes.questions || []);

        // Load attempts (include answers only if this quiz has text questions to save egress!)
        const hasText = (quizRes.questions || []).some(q => q.question_type === 'text');
        const attRes = await getEventQuizAttempts(quizRes.quiz.id, hasText);
        setAttempts(attRes.data || []);
      } else if (ev) {
        setQuizConfig(prev => ({ ...prev, title: `${ev.name} Quiz` }));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll(false);
  }, [eventId]);

  const canWrite = hasPermission(currentUser, 'quizzes', 'write');
  const isSuperAdmin = currentUser?.multi_roles?.some(r => r.toLowerCase() === 'system administrator');

  const totalPoints = useMemo(
    () => selectedQuestions.reduce((acc, q) => acc + (Number(q.points ?? q.default_points) || 0), 0),
    [selectedQuestions]
  );

  const passingPct = totalPoints > 0
    ? Math.min(100, Math.round(((Number(quizConfig.passing_score) || 0) / totalPoints) * 100))
    : 0;

  const bankCategories = useMemo(() => {
    const set = new Set(quizBank.map(q => q.category).filter(Boolean));
    return Array.from(set).sort();
  }, [quizBank]);

  const selectedSourceIds = useMemo(
    () => new Set(selectedQuestions.map(q => q.question_id || q.id)),
    [selectedQuestions]
  );

  const filteredBank = useMemo(() => {
    const kw = bankSearch.trim().toLowerCase();
    return quizBank.filter(q => {
      if (bankCategory !== 'ALL' && q.category !== bankCategory) return false;
      if (kw && !q.question_text?.toLowerCase().includes(kw) && !q.category?.toLowerCase().includes(kw)) {
        return false;
      }
      return true;
    });
  }, [quizBank, bankSearch, bankCategory]);

  const addQuestionFromBank = (bankItem) => {
    if (selectedSourceIds.has(bankItem.id)) return;
    setSelectedQuestions(prev => [
      ...prev,
      {
        question_id: bankItem.id,
        question_text: bankItem.question_text,
        question_image: bankItem.question_image || null,
        question_type: bankItem.question_type,
        allow_multiple: Boolean(bankItem.allow_multiple),
        options: bankItem.options || [],
        correct_options: bankItem.correct_options || [],
        sample_answer: bankItem.sample_answer || '',
        points: Number(bankItem.default_points) || 10
      }
    ]);
  };

  const handlePickRandomQuestions = () => {
    const count = Math.max(1, parseInt(randomCount, 10) || 1);
    const available = filteredBank.filter(item => !selectedSourceIds.has(item.id));
    if (available.length === 0) {
      showToast('error', 'No unselected questions available in the current Quiz Bank filter.');
      return;
    }
    const shuffled = [...available];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const picked = shuffled.slice(0, Math.min(count, shuffled.length));
    setSelectedQuestions(prev => [
      ...prev,
      ...picked.map(bankItem => ({
        question_id: bankItem.id,
        question_text: bankItem.question_text,
        question_image: bankItem.question_image || null,
        question_type: bankItem.question_type,
        allow_multiple: Boolean(bankItem.allow_multiple),
        options: bankItem.options || [],
        correct_options: bankItem.correct_options || [],
        sample_answer: bankItem.sample_answer || '',
        points: Number(bankItem.default_points) || 10
      }))
    ]);
    showToast('success', `Randomly added ${picked.length} question(s) from the filtered Quiz Bank.`);
  };

  const removeQuestionAt = (idx) => {
    setSelectedQuestions(prev => prev.filter((_, i) => i !== idx));
  };

  const updateQuestionPoints = (idx, pts) => {
    setSelectedQuestions(prev =>
      prev.map((q, i) => (i === idx ? { ...q, points: pts } : q))
    );
  };

  const handleSaveQuiz = async () => {
    if (!canWrite) return;
    if (selectedQuestions.length === 0) {
      alert('Please select at least 1 question from the Quiz Bank before saving.');
      return;
    }
    if (Number(quizConfig.passing_score) > totalPoints) {
      alert(`Passing score (${quizConfig.passing_score} pts) cannot exceed total quiz points (${totalPoints} pts).`);
      return;
    }

    setSaving(true);
    try {
      const { quiz, questions, error } = await saveEventQuizConfig({
        eventId: event.id,
        config: quizConfig,
        questions: selectedQuestions,
        createdBy: currentUser?.staff_id || currentUser?.name || null
      });
      if (error) {
        showToast('error', error.message || 'Failed to save quiz configuration.');
      } else {
        setSavedQuiz(quiz);
        setSelectedQuestions(questions);
        showToast('success', 'Quiz configuration & questions saved successfully.');
      }
    } finally {
      setSaving(false);
    }
  };

  const refreshResultsOnly = async () => {
    if (!savedQuiz) return;
    const hasText = selectedQuestions.some(q => q.question_type === 'text');
    const [quizRes, attRes] = await Promise.all([
      getEventQuizConfig(eventId),
      getEventQuizAttempts(savedQuiz.id, hasText)
    ]);
    if (quizRes.quiz) setSavedQuiz(quizRes.quiz);
    setAttempts(attRes.data || []);
    showToast('success', 'Quiz results refreshed.');
  };

  // Group attempts by staff_id
  const attemptsByStaff = useMemo(() => {
    const map = {};
    attempts.forEach(a => {
      if (!map[a.staff_id]) map[a.staff_id] = [];
      map[a.staff_id].push(a);
    });
    Object.keys(map).forEach(k => {
      map[k].sort((a, b) => b.attempt_number - a.attempt_number);
    });
    return map;
  }, [attempts]);

  const handleGrantExtraAttempt = async (staffId, name) => {
    if (!savedQuiz || !canWrite) return;
    const overrides = savedQuiz.participant_overrides || {};
    const currentExtra = Number(overrides[staffId]?.extra_attempts) || 0;
    const { data, error } = await updateEventQuizParticipantOverride(
      savedQuiz.id,
      overrides,
      staffId,
      { extra_attempts: currentExtra + 1 }
    );
    if (error) {
      showToast('error', error.message || 'Could not grant extra attempt.');
    } else {
      setSavedQuiz(prev => ({ ...prev, participant_overrides: data.participant_overrides }));
      showToast('success', `Granted +1 extra quiz chance to ${name}.`);
    }
  };

  const handleToggleBypass = async (staffId, name) => {
    if (!savedQuiz || !canWrite) return;
    const overrides = savedQuiz.participant_overrides || {};
    const currentlyBypassed = Boolean(overrides[staffId]?.bypassed);
    const { data, error } = await updateEventQuizParticipantOverride(
      savedQuiz.id,
      overrides,
      staffId,
      {
        bypassed: !currentlyBypassed,
        bypassed_by: !currentlyBypassed ? (currentUser?.name || currentUser?.staff_id) : null,
        bypassed_at: !currentlyBypassed ? new Date().toISOString() : null
      }
    );
    if (error) {
      showToast('error', error.message || 'Could not update bypass status.');
    } else {
      setSavedQuiz(prev => ({ ...prev, participant_overrides: data.participant_overrides }));
      showToast('success', !currentlyBypassed ? `Bypassed quiz requirement for ${name}.` : `Removed quiz bypass for ${name}.`);
    }
  };

  // Free-text grading modal
  const textQuestions = useMemo(
    () => selectedQuestions.filter(q => q.question_type === 'text'),
    [selectedQuestions]
  );

  const openGradingModal = (attempt) => {
    const initialScores = {};
    textQuestions.forEach(q => {
      initialScores[q.id] = attempt.manual_scores?.[q.id] ?? 0;
    });
    setGradingModal({ open: true, attempt, scores: initialScores });
  };

  const handleSaveManualGrade = async () => {
    if (!gradingModal.attempt || !savedQuiz) return;
    setSavingGrade(true);
    try {
      const { data, error } = await gradeQuizTextAnswers({
        attemptId: gradingModal.attempt.id,
        autoScore: gradingModal.attempt.auto_score,
        manualScores: gradingModal.scores,
        passingScore: savedQuiz.passing_score,
        gradedBy: currentUser?.name || currentUser?.staff_id
      });
      if (error) {
        showToast('error', error.message || 'Failed to save manual grade.');
      } else {
        setAttempts(prev => prev.map(a => (a.id === data.id ? { ...a, ...data } : a)));
        setGradingModal({ open: false, attempt: null, scores: {} });
        showToast('success', `Saved grade for ${gradingModal.attempt.participant_name} (${data.total_score}/${data.max_points} pts — ${data.is_passed ? 'PASSED' : 'FAILED'}).`);
      }
    } finally {
      setSavingGrade(false);
    }
  };

  const handleDeleteEventQuiz = async () => {
    if (!isSuperAdmin || !savedQuiz) return;
    const confirmed = window.confirm(
      `Permanently delete the quiz "${savedQuiz.title}"?\n\nThis will remove its event questions and all ${attempts.length} participant attempt(s). Your master Quiz Bank questions will NOT be affected.`
    );
    if (!confirmed) return;

    const { error } = await deleteEventQuiz(savedQuiz.id, event?.name);
    if (error) {
      showToast('error', error.message || 'Failed to delete event quiz.');
    } else {
      setSavedQuiz(null);
      setSelectedQuestions([]);
      setAttempts([]);
      setQuizConfig({
        title: `${event?.name || 'Training'} Quiz`,
        is_required: true,
        is_active: false,
        passing_score: 70,
        max_attempts: 3,
        shuffle_questions: false
      });
      setActiveTab('setup');
      showToast('success', 'Event quiz and all its attempts have been permanently deleted.');
    }
  };

  const handleResetParticipantAttempts = async (staffId, name) => {
    if (!isSuperAdmin || !savedQuiz) return;
    if (!window.confirm(`Delete all quiz attempts for ${name} (${staffId}) so they can start fresh?`)) {
      return;
    }

    const { error } = await deleteParticipantQuizAttempts(savedQuiz.id, staffId);
    if (error) {
      showToast('error', error.message || 'Failed to reset participant attempts.');
    } else {
      setAttempts(prev => prev.filter(a => a.staff_id !== staffId));
      showToast('success', `Cleared all quiz attempts for ${name}.`);
    }
  };

  const quizUrl = `${window.location.origin}/quiz/${eventId}`;

  if (loading) {
    return (
      <div className="empty-state animate-fade-in">
        <ClipboardCheck size={42} style={{ color: 'var(--aa-red)', marginBottom: '0.75rem' }} />
        <h3>Loading Quiz Manager...</h3>
      </div>
    );
  }

  if (!event || event.type !== 'Training') {
    return (
      <div className="empty-state animate-fade-in">
        <AlertTriangle size={42} style={{ color: '#F59E0B', marginBottom: '0.75rem' }} />
        <h2>Training Events Only</h2>
        <button onClick={() => navigate('/events')} className="btn btn-primary" style={{ marginTop: '1rem' }}>
          Back to All Events
        </button>
      </div>
    );
  }

  const pendingReviewCount = attempts.filter(a => a.status === 'pending_review').length;

  return (
    <div className="animate-fade-in" style={{ width: '100%', margin: '0 auto', paddingBottom: '2.5rem' }}>
      {/* Header */}
      <div className="glass-card" style={{ marginBottom: '1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <button onClick={() => navigate(`/dashboard/${event.id}`)} className="btn btn-outline" style={{ padding: '0.35rem 0.75rem', fontSize: '0.8rem', marginBottom: '0.65rem' }}>
            <ArrowLeft size={14} /> Back to Event Dashboard
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <ClipboardCheck size={25} style={{ color: 'var(--aa-red)' }} />
            <h2 style={{ margin: 0, fontSize: '1.5rem' }}>Event Quiz Manager</h2>
            {savedQuiz?.is_active ? (
              <span className="badge" style={{ background: 'rgba(16,185,129,0.18)', color: '#6EE7B7', border: '1px solid rgba(16,185,129,0.35)' }}>Quiz Open</span>
            ) : (
              <span className="badge" style={{ background: 'rgba(255,255,255,0.06)', color: 'var(--text-secondary)' }}>Quiz Closed</span>
            )}
          </div>
          <p style={{ margin: '0.25rem 0 0 0', color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
            {event.name} • {event.date} • {participants.length} Attended
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap' }}>
          <Link to="/quiz-bank" className="btn btn-outline" style={{ padding: '0.55rem 0.9rem', fontSize: '0.84rem' }}>
            <BookOpen size={15} /> Quiz Bank
          </Link>
          {savedQuiz && (
            <button onClick={() => setQrModalOpen(true)} className="btn btn-outline" style={{ padding: '0.55rem 0.9rem', fontSize: '0.84rem' }}>
              <QrCode size={15} /> Quiz QR / Link
            </button>
          )}
          {isSuperAdmin && savedQuiz && (
            <button
              type="button"
              onClick={handleDeleteEventQuiz}
              className="btn btn-outline"
              style={{ padding: '0.55rem 0.9rem', fontSize: '0.84rem', borderColor: 'rgba(239, 68, 68, 0.45)', color: '#F87171' }}
              title="Delete this Event Quiz (System Administrator Only)"
            >
              <Trash2 size={15} /> Delete Quiz
            </button>
          )}
          <Link to={`/certificates/${event.id}`} className="btn btn-primary" style={{ padding: '0.55rem 0.95rem', fontSize: '0.84rem' }}>
            <Award size={15} /> Certificates
          </Link>
        </div>
      </div>

      {tableMissing && (
        <div style={{ background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)', borderRadius: '12px', padding: '0.9rem 1.1rem', marginBottom: '1.25rem', color: '#FDE68A', fontSize: '0.86rem' }}>
          <strong>Database tables missing.</strong> Please run <code>database_migration/05_quiz_system.sql</code> in Supabase SQL Editor.
        </div>
      )}

      {toast && (
        <div style={{
          background: toast.type === 'error' ? 'rgba(239,68,68,0.14)' : 'rgba(16,185,129,0.14)',
          border: toast.type === 'error' ? '1px solid rgba(239,68,68,0.35)' : '1px solid rgba(16,185,129,0.35)',
          borderRadius: '12px', padding: '0.8rem 1rem', marginBottom: '1.15rem',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          color: toast.type === 'error' ? '#FCA5A5' : '#6EE7B7', fontSize: '0.88rem'
        }}>
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}><X size={15} /></button>
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '0.6rem', marginBottom: '1.15rem', flexWrap: 'wrap' }}>
        <button type="button" onClick={() => setActiveTab('setup')} className={`btn ${activeTab === 'setup' ? 'btn-primary' : 'btn-outline'}`}>
          1. Quiz Setup &amp; Questions ({selectedQuestions.length})
        </button>
        <button type="button" onClick={() => setActiveTab('results')} className={`btn ${activeTab === 'results' ? 'btn-primary' : 'btn-outline'}`}>
          2. Participant Results &amp; Grading ({attempts.length} attempts{pendingReviewCount > 0 ? ` • ${pendingReviewCount} to grade` : ''})
        </button>
      </div>

      {/* TAB 1: SETUP & QUESTION PICKER */}
      {activeTab === 'setup' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {/* Quiz Settings Card */}
          <div className="glass-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.08rem' }}>Quiz Settings &amp; Pass Criteria</h3>
              {canWrite && (
                <button onClick={handleSaveQuiz} disabled={saving} className="btn btn-primary" style={{ padding: '0.55rem 1.15rem' }}>
                  <Save size={16} /> {saving ? 'Saving...' : 'Save Quiz Configuration'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-3" style={{ gap: '0.9rem', marginBottom: '1rem' }}>
              <div>
                <label className="form-label">Quiz Title</label>
                <input type="text" className="form-control" value={quizConfig.title} onChange={(e) => setQuizConfig({ ...quizConfig, title: e.target.value })} />
              </div>
              <div>
                <label className="form-label">Passing Points (Total: {totalPoints} pts • {passingPct}%)</label>
                <input type="number" min="0" step="0.5" className="form-control" value={quizConfig.passing_score} onChange={(e) => setQuizConfig({ ...quizConfig, passing_score: e.target.value })} />
              </div>
              <div>
                <label className="form-label">Max Retry Chances</label>
                <input type="number" min="1" max="20" className="form-control" value={quizConfig.max_attempts} onChange={(e) => setQuizConfig({ ...quizConfig, max_attempts: e.target.value })} />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '1.25rem', flexWrap: 'wrap', padding: '0.85rem 1rem', borderRadius: '10px', background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-color)' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', cursor: 'pointer', fontSize: '0.86rem', margin: 0 }}>
                <input type="checkbox" checked={quizConfig.is_required} onChange={(e) => setQuizConfig({ ...quizConfig, is_required: e.target.checked })} style={{ width: '16px', height: '16px', accentColor: 'var(--aa-red)' }} />
                <span><strong>Require Quiz</strong> before generating certificate</span>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', cursor: 'pointer', fontSize: '0.86rem', margin: 0 }}>
                <input type="checkbox" checked={quizConfig.is_active} onChange={(e) => setQuizConfig({ ...quizConfig, is_active: e.target.checked })} style={{ width: '16px', height: '16px', accentColor: '#10B981' }} />
                <span><strong>Quiz Active</strong> (Participants can scan &amp; submit)</span>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', cursor: 'pointer', fontSize: '0.86rem', margin: 0 }}>
                <input type="checkbox" checked={quizConfig.shuffle_questions} onChange={(e) => setQuizConfig({ ...quizConfig, shuffle_questions: e.target.checked })} style={{ width: '16px', height: '16px' }} />
                <span>Shuffle question order</span>
              </label>
            </div>
          </div>

          {/* Two-Column Selected Questions vs Quiz Bank */}
          <div className="grid grid-cols-2" style={{ gap: '1.25rem', alignItems: 'start' }}>
            {/* Selected Questions */}
            <div className="glass-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.9rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0, fontSize: '1.02rem' }}>Selected Questions ({selectedQuestions.length})</h3>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span className="badge badge-blue">Total: {totalPoints} pts</span>
                  {selectedQuestions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedQuestions([])}
                      className="btn btn-outline"
                      style={{ padding: '0.25rem 0.55rem', fontSize: '0.74rem', color: '#F87171' }}
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {selectedQuestions.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2rem 1rem', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                  No questions selected yet. Pick questions from the Quiz Bank on the right.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                  {selectedQuestions.map((q, idx) => (
                    <div key={q.id || q.question_id || idx} style={{ padding: '0.8rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.02)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.6rem' }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginBottom: '0.2rem' }}>
                            #{idx + 1} • {q.question_type === 'multiple_choice' ? (q.allow_multiple ? 'A/B/C/D Multi' : 'A/B/C/D Single') : q.question_type === 'true_false' ? 'True / False' : 'Free Text (Manual)'}
                          </div>
                          <div style={{ fontSize: '0.88rem', color: 'var(--aa-white)', fontWeight: 600 }}>{q.question_text}</div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                          <input
                            type="number"
                            min="1"
                            step="0.5"
                            value={q.points ?? q.default_points ?? 10}
                            onChange={(e) => updateQuestionPoints(idx, e.target.value)}
                            className="form-control"
                            style={{ width: '68px', padding: '0.3rem 0.45rem', fontSize: '0.82rem', textAlign: 'center' }}
                            title="Points for this question"
                          />
                          <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>pts</span>
                          <button type="button" onClick={() => removeQuestionAt(idx)} className="btn btn-outline" style={{ padding: '0.3rem 0.45rem', color: '#F87171', border: 'none' }}>
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Quiz Bank Picker */}
            <div className="glass-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
                <h3 style={{ margin: 0, fontSize: '1.02rem' }}>Pick from Quiz Bank</h3>
                <Link to="/quiz-bank" style={{ fontSize: '0.78rem', color: '#93C5FD' }}>+ Manage Bank</Link>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: '0.5rem', marginBottom: '0.65rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', padding: '0.4rem 0.75rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.03)' }}>
                  <Search size={14} style={{ color: 'var(--text-secondary)', marginRight: '0.45rem' }} />
                  <input type="text" placeholder="Search bank..." value={bankSearch} onChange={(e) => setBankSearch(e.target.value)} style={{ width: '100%', background: 'transparent', border: 'none', color: '#fff', fontSize: '0.84rem', outline: 'none' }} />
                </div>
                <select className="form-control" value={bankCategory} onChange={(e) => setBankCategory(e.target.value)} style={{ fontSize: '0.8rem', padding: '0.4rem 0.5rem' }}>
                  <option value="ALL">All Categories</option>
                  {bankCategories.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.85rem', padding: '0.55rem 0.75rem', borderRadius: '10px', background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-color)', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Random Pick from filtered bank:</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={randomCount}
                    onChange={(e) => setRandomCount(e.target.value)}
                    className="form-control"
                    style={{ width: '64px', padding: '0.3rem 0.45rem', fontSize: '0.8rem', textAlign: 'center' }}
                  />
                  <button
                    type="button"
                    onClick={handlePickRandomQuestions}
                    className="btn btn-primary"
                    style={{ padding: '0.35rem 0.75rem', fontSize: '0.76rem' }}
                  >
                    Pick Random
                  </button>
                </div>
              </div>

              <div style={{ maxHeight: '460px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                {filteredBank.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                    No questions in Quiz Bank match this filter.
                  </div>
                ) : (
                  filteredBank.map(item => {
                    const added = selectedSourceIds.has(item.id);
                    return (
                      <div key={item.id} style={{ padding: '0.7rem 0.85rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: added ? 'rgba(16,185,129,0.08)' : 'rgba(255,255,255,0.02)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem' }}>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: '0.15rem' }}>
                            {item.category} • {item.question_type} • {item.default_points} pts
                          </div>
                          <div style={{ fontSize: '0.84rem', color: 'var(--aa-white)' }}>{item.question_text}</div>
                        </div>
                        <button
                          type="button"
                          disabled={added}
                          onClick={() => addQuestionFromBank(item)}
                          className={`btn ${added ? 'btn-outline' : 'btn-primary'}`}
                          style={{ padding: '0.35rem 0.65rem', fontSize: '0.76rem', opacity: added ? 0.55 : 1 }}
                        >
                          {added ? 'Added' : <><Plus size={13} /> Add</>}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PARTICIPANT RESULTS, GRADING & OVERRIDES */}
      {activeTab === 'results' && (
        <div className="glass-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.08rem' }}>Participant Quiz Progress &amp; Overrides</h3>
              <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                Passing Score: <strong>{savedQuiz?.passing_score ?? quizConfig.passing_score} / {totalPoints} pts</strong> • Base Chances: <strong>{savedQuiz?.max_attempts ?? quizConfig.max_attempts}</strong>
              </p>
            </div>
            <button onClick={refreshResultsOnly} className="btn btn-outline" style={{ padding: '0.5rem 0.9rem', fontSize: '0.84rem' }}>
              <RefreshCw size={15} /> Refresh Results
            </button>
          </div>

          <div style={{ background: '#ffffff', borderRadius: '12px', padding: '0.5rem', color: '#111827', overflow: 'hidden' }}>
            <div className="table-container" style={{ background: '#ffffff', border: 'none' }}>
              <table style={{ width: '100%', color: '#111827', minWidth: '860px' }}>
                <thead>
                  <tr>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Participant</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Attempts</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Latest Score</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Status</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB', textAlign: 'right' }}>Instructor Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {participants.map(p => {
                    const pAtts = attemptsByStaff[p.staffId] || [];
                    const latest = pAtts[0] || null;
                    const bestPassed = pAtts.find(a => a.is_passed);
                    const ov = savedQuiz?.participant_overrides?.[p.staffId] || {};
                    const maxAllowed = (savedQuiz?.max_attempts || quizConfig.max_attempts || 3) + (Number(ov.extra_attempts) || 0);
                    const isBypassed = Boolean(ov.bypassed);

                    return (
                      <tr key={p.id || p.staffId}>
                        <td style={{ borderBottom: '1px solid #E5E7EB' }}>
                          <div style={{ fontWeight: 600 }}>{p.name}</div>
                          <div style={{ fontSize: '0.76rem', color: '#6B7280' }}>{p.staffId} • {p.rank || '—'}</div>
                        </td>
                        <td style={{ borderBottom: '1px solid #E5E7EB', color: '#374151' }}>
                          {pAtts.length} / {maxAllowed}
                          {ov.extra_attempts > 0 && (
                            <span style={{ marginLeft: '0.35rem', fontSize: '0.72rem', color: '#2563EB', fontWeight: 700 }}>
                              (+{ov.extra_attempts} extra)
                            </span>
                          )}
                        </td>
                        <td style={{ borderBottom: '1px solid #E5E7EB', fontWeight: 700 }}>
                          {latest ? `${latest.total_score} / ${latest.max_points} pts` : '—'}
                        </td>
                        <td style={{ borderBottom: '1px solid #E5E7EB' }}>
                          {isBypassed ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', background: '#EEF2FF', color: '#4338CA', border: '1px solid #C7D2FE', padding: '0.2rem 0.6rem', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700 }}>
                              <ShieldCheck size={12} /> Bypassed (Eligible)
                            </span>
                          ) : bestPassed ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', background: '#ECFDF5', color: '#047857', border: '1px solid #A7F3D0', padding: '0.2rem 0.6rem', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700 }}>
                              <CheckCircle2 size={12} /> Passed
                            </span>
                          ) : latest?.status === 'pending_review' ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', background: '#FFFBEB', color: '#B45309', border: '1px solid #FDE68A', padding: '0.2rem 0.6rem', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700 }}>
                              <Clock size={12} /> Needs Text Grading
                            </span>
                          ) : latest ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA', padding: '0.2rem 0.6rem', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700 }}>
                              <XCircle size={12} /> Failed
                            </span>
                          ) : (
                            <span style={{ fontSize: '0.75rem', color: '#6B7280' }}>Not Taken</span>
                          )}
                        </td>
                        <td style={{ borderBottom: '1px solid #E5E7EB', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', gap: '0.35rem' }}>
                            {latest && textQuestions.length > 0 && (
                              <button
                                type="button"
                                onClick={() => openGradingModal(latest)}
                                style={{ padding: '0.32rem 0.6rem', borderRadius: '8px', border: '1px solid #F59E0B', background: '#FFFBEB', color: '#B45309', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                              >
                                <FileEdit size={13} /> Grade Text
                              </button>
                            )}
                            {savedQuiz && canWrite && !bestPassed && !isBypassed && (
                              <button
                                type="button"
                                onClick={() => handleGrantExtraAttempt(p.staffId, p.name)}
                                style={{ padding: '0.32rem 0.6rem', borderRadius: '8px', border: '1px solid #3B82F6', background: '#EFF6FF', color: '#1D4ED8', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                              >
                                <PlusCircle size={13} /> +1 Chance
                              </button>
                            )}
                            {savedQuiz && canWrite && !bestPassed && (
                              <button
                                type="button"
                                onClick={() => handleToggleBypass(p.staffId, p.name)}
                                style={{ padding: '0.32rem 0.6rem', borderRadius: '8px', border: '1px solid #6366F1', background: isBypassed ? '#4338CA' : '#EEF2FF', color: isBypassed ? '#FFFFFF' : '#4338CA', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                              >
                                {isBypassed ? 'Remove Bypass' : 'Bypass'}
                              </button>
                            )}
                            {isSuperAdmin && savedQuiz && pAtts.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handleResetParticipantAttempts(p.staffId, p.name)}
                                style={{ padding: '0.32rem 0.55rem', borderRadius: '8px', border: '1px solid #FECACA', background: '#FEF2F2', color: '#DC2626', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                                title="Reset all quiz attempts for this participant (System Administrator Only)"
                              >
                                <Trash2 size={12} /> Reset
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Quiz QR Modal */}
      {qrModalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(6px)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '1rem' }} onClick={() => setQrModalOpen(false)}>
          <div className="glass-card" style={{ width: '100%', maxWidth: '460px', textAlign: 'center', padding: '1.75rem' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0 }}>Participant Quiz QR Code</h3>
              <button onClick={() => setQrModalOpen(false)} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}><X size={20} /></button>
            </div>
            <div style={{ background: '#ffffff', padding: '1.25rem', borderRadius: '16px', display: 'inline-block', marginBottom: '1rem' }}>
              <QRCodeSVG value={quizUrl} size={230} />
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: '0.85rem' }}>
              Participants scan this QR code after attending to take <strong>{quizConfig.title}</strong>.
            </p>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input readOnly type="text" className="form-control" value={quizUrl} style={{ fontSize: '0.8rem' }} />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(quizUrl);
                  showToast('success', 'Quiz link copied to clipboard.');
                }}
                className="btn btn-primary"
                style={{ padding: '0.5rem 0.85rem' }}
              >
                <Copy size={15} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Free-Text Grading Modal */}
      {gradingModal.open && gradingModal.attempt && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(6px)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '1rem', overflowY: 'auto' }} onClick={() => setGradingModal({ open: false, attempt: null, scores: {} })}>
          <div className="glass-card" style={{ width: '100%', maxWidth: '660px', maxHeight: '88vh', overflowY: 'auto', padding: '1.5rem' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
              <div>
                <h3 style={{ margin: 0 }}>Grade Free-Text Answers</h3>
                <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  {gradingModal.attempt.participant_name} ({gradingModal.attempt.staff_id}) • Attempt #{gradingModal.attempt.attempt_number} • Auto Score: {gradingModal.attempt.auto_score} pts
                </p>
              </div>
              <button onClick={() => setGradingModal({ open: false, attempt: null, scores: {} })} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}><X size={20} /></button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {textQuestions.map((q, i) => (
                <div key={q.id} style={{ padding: '1rem', borderRadius: '12px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.03)' }}>
                  <div style={{ fontWeight: 700, marginBottom: '0.4rem', fontSize: '0.92rem' }}>
                    Q{i + 1}: {q.question_text}
                  </div>
                  {q.sample_answer && (
                    <div style={{ fontSize: '0.78rem', color: '#93C5FD', marginBottom: '0.5rem' }}>
                      Reference Guide: {q.sample_answer}
                    </div>
                  )}
                  <div style={{ padding: '0.7rem', borderRadius: '8px', background: 'rgba(0,0,0,0.25)', color: '#fff', fontSize: '0.88rem', marginBottom: '0.65rem', whiteSpace: 'pre-wrap' }}>
                    {gradingModal.attempt.answers?.[q.id] || '(No answer submitted)'}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                    <label style={{ margin: 0, fontSize: '0.82rem', fontWeight: 600 }}>Assigned Points (Max {q.points}):</label>
                    <input
                      type="number"
                      min="0"
                      max={q.points}
                      step="0.5"
                      className="form-control"
                      style={{ width: '90px', padding: '0.4rem 0.6rem' }}
                      value={gradingModal.scores[q.id] ?? 0}
                      onChange={(e) => {
                        const val = Math.min(Number(q.points), Math.max(0, Number(e.target.value) || 0));
                        setGradingModal(prev => ({
                          ...prev,
                          scores: { ...prev.scores, [q.id]: val }
                        }));
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', marginTop: '1.25rem' }}>
              <button type="button" onClick={() => setGradingModal({ open: false, attempt: null, scores: {} })} className="btn btn-outline">Cancel</button>
              <button type="button" onClick={handleSaveManualGrade} disabled={savingGrade} className="btn btn-primary">
                <Save size={16} /> {savingGrade ? 'Saving Grade...' : 'Save & Finalize Score'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EventQuizManager;
