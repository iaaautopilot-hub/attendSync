import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Plus,
  Edit2,
  Trash2,
  Search,
  X,
  Save,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  ArrowLeft,
  CheckSquare,
  ListChecks,
  FileText,
  ImagePlus
} from 'lucide-react';
import { compressQuizImage } from '../utils/imageCompress';
import {
  getQuizBank,
  addQuizBankQuestion,
  updateQuizBankQuestion,
  deleteQuizBankQuestion,
  getAllDepartments,
  getCurrentUser
} from '../db';
import { hasPermission } from '../utils/permissionUtils';

const DEFAULT_MCQ_OPTIONS = [
  { key: 'A', text: '' },
  { key: 'B', text: '' },
  { key: 'C', text: '' },
  { key: 'D', text: '' }
];

const TYPE_META = {
  multiple_choice: { label: 'A/B/C/D Choice', icon: CheckSquare, color: '#60A5FA' },
  true_false: { label: 'True / False', icon: ListChecks, color: '#A78BFA' },
  text: { label: 'Free Text (Manual)', icon: FileText, color: '#FBBF24' }
};

const QuizBank = () => {
  const [questions, setQuestions] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tableMissing, setTableMissing] = useState(false);

  // Filters
  const [searchKeyword, setSearchKeyword] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  // Inline composer state (replaces cramped modal)
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const [form, setForm] = useState({
    category: 'General',
    department: 'Flight Operation',
    question_text: '',
    question_image: '',
    question_type: 'multiple_choice',
    allow_multiple: false,
    options: DEFAULT_MCQ_OPTIONS.map(o => ({ ...o })),
    correct_options: ['A'],
    sample_answer: '',
    default_points: 10
  });
  const [imageMeta, setImageMeta] = useState(null);

  const canWrite = hasPermission(currentUser, 'quizzes', 'write');
  const canDelete = hasPermission(currentUser, 'quizzes', 'delete');

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(prev => (prev?.text === text ? null : prev)), 4000);
  };

  const loadData = async (force = false) => {
    setLoading(true);
    try {
      const [bankRes, depts, me] = await Promise.all([
        getQuizBank(force),
        getAllDepartments(),
        getCurrentUser()
      ]);
      setQuestions(bankRes.data || []);
      setTableMissing(Boolean(bankRes.tableMissing));
      setDepartments(depts || []);
      setCurrentUser(me);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(false);
  }, []);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchKeyword, categoryFilter, typeFilter]);

  const categories = useMemo(() => {
    const set = new Set(questions.map(q => q.category).filter(Boolean));
    return Array.from(set).sort();
  }, [questions]);

  const filteredQuestions = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    return questions.filter(q => {
      if (categoryFilter !== 'ALL' && q.category !== categoryFilter) return false;
      if (typeFilter !== 'ALL' && q.question_type !== typeFilter) return false;
      if (kw) {
        const match =
          q.question_text?.toLowerCase().includes(kw) ||
          q.category?.toLowerCase().includes(kw) ||
          q.department?.toLowerCase().includes(kw);
        if (!match) return false;
      }
      return true;
    });
  }, [questions, searchKeyword, categoryFilter, typeFilter]);

  const itemsPerPage = 10;
  const totalPages = Math.max(1, Math.ceil(filteredQuestions.length / itemsPerPage));
  const paginatedQuestions = filteredQuestions.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const openAddComposer = () => {
    setEditingId(null);
    setImageMeta(null);
    setForm({
      category: form.category || categories[0] || 'General',
      department: form.department || departments[0]?.name || 'Flight Operation',
      question_text: '',
      question_image: '',
      question_type: 'multiple_choice',
      allow_multiple: false,
      options: DEFAULT_MCQ_OPTIONS.map(o => ({ ...o })),
      correct_options: ['A'],
      sample_answer: '',
      default_points: 10
    });
    setComposerOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openEditComposer = (q) => {
    setEditingId(q.id);
    setImageMeta(null);
    const opts = q.question_type === 'multiple_choice'
      ? (q.options && q.options.length > 0 ? q.options : DEFAULT_MCQ_OPTIONS).map(o => ({ ...o }))
      : DEFAULT_MCQ_OPTIONS.map(o => ({ ...o }));

    setForm({
      category: q.category || 'General',
      department: q.department || 'Flight Operation',
      question_text: q.question_text || '',
      question_image: q.question_image || '',
      question_type: q.question_type || 'multiple_choice',
      allow_multiple: Boolean(q.allow_multiple),
      options: opts,
      correct_options: Array.isArray(q.correct_options) ? [...q.correct_options] : [],
      sample_answer: q.sample_answer || '',
      default_points: q.default_points ?? 10
    });
    setComposerOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleImageSelect = async (file) => {
    if (!file) return;
    try {
      const compressed = await compressQuizImage(file);
      setForm(prev => ({ ...prev, question_image: compressed.dataUrl }));
      setImageMeta({ sizeKB: compressed.sizeKB, width: compressed.width, height: compressed.height });
    } catch (err) {
      alert(err.message || 'Could not process image.');
    }
  };

  const handleTypeChange = (nextType) => {
    if (nextType === 'true_false') {
      setForm(prev => ({
        ...prev,
        question_type: 'true_false',
        allow_multiple: false,
        correct_options: ['True']
      }));
    } else if (nextType === 'text') {
      setForm(prev => ({
        ...prev,
        question_type: 'text',
        allow_multiple: false,
        correct_options: []
      }));
    } else {
      setForm(prev => ({
        ...prev,
        question_type: 'multiple_choice',
        options: prev.options?.length ? prev.options : DEFAULT_MCQ_OPTIONS.map(o => ({ ...o })),
        correct_options: prev.correct_options?.length ? prev.correct_options : ['A']
      }));
    }
  };

  const toggleCorrectMcq = (key) => {
    setForm(prev => {
      if (!prev.allow_multiple) {
        return { ...prev, correct_options: [key] };
      }
      const exists = prev.correct_options.includes(key);
      const next = exists
        ? prev.correct_options.filter(k => k !== key)
        : [...prev.correct_options, key];
      return { ...prev, correct_options: next };
    });
  };

  const handleSubmit = async (e, keepOpen = false) => {
    if (e?.preventDefault) e.preventDefault();
    if (!form.question_text.trim()) return;

    let finalOptions = [];
    let finalCorrect = [];

    if (form.question_type === 'multiple_choice') {
      finalOptions = form.options.filter(o => o.text.trim() !== '');
      if (finalOptions.length < 2) {
        alert('Please fill in at least 2 answer options (e.g., A and B).');
        return;
      }
      finalCorrect = form.correct_options.filter(k => finalOptions.some(o => o.key === k));
      if (finalCorrect.length === 0) {
        alert('Please select at least one correct answer option.');
        return;
      }
    } else if (form.question_type === 'true_false') {
      finalOptions = [
        { key: 'True', text: 'True' },
        { key: 'False', text: 'False' }
      ];
      finalCorrect = form.correct_options.length ? [form.correct_options[0]] : ['True'];
    }

    setSaving(true);
    try {
      const payload = {
        ...form,
        options: finalOptions,
        correct_options: finalCorrect,
        allow_multiple: form.question_type === 'multiple_choice' && (form.allow_multiple || finalCorrect.length > 1)
      };

      const res = editingId
        ? await updateQuizBankQuestion(editingId, payload)
        : await addQuizBankQuestion(payload, currentUser?.staff_id || currentUser?.name || null);

      if (res.error) {
        showToast('error', res.error.message || 'Failed to save question.');
      } else {
        showToast('success', editingId ? 'Question updated in Quiz Bank.' : 'New question added to Quiz Bank.');
        if (keepOpen && !editingId) {
          setImageMeta(null);
          setForm(prev => ({
            ...prev,
            question_text: '',
            question_image: '',
            options: DEFAULT_MCQ_OPTIONS.map(o => ({ ...o })),
            correct_options: prev.question_type === 'true_false' ? ['True'] : (prev.question_type === 'multiple_choice' ? ['A'] : []),
            sample_answer: ''
          }));
        } else {
          setComposerOpen(false);
          setEditingId(null);
        }
        await loadData(true);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (q) => {
    if (!canDelete) return;
    if (!window.confirm('Delete this question from the Quiz Bank? Historical event quizzes will keep their snapshot.')) {
      return;
    }
    const { error } = await deleteQuizBankQuestion(q.id);
    if (error) {
      showToast('error', error.message || 'Failed to delete question.');
    } else {
      showToast('success', 'Question removed from Quiz Bank.');
      await loadData(true);
    }
  };

  return (
    <div className="animate-fade-in" style={{ width: '100%', margin: '0 auto', paddingBottom: '2.5rem' }}>
      {/* Header */}
      <div className="glass-card" style={{ marginBottom: '1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <Link to="/quiz-dashboard" className="btn btn-outline" style={{ padding: '0.35rem 0.75rem', fontSize: '0.8rem', marginBottom: '0.6rem' }}>
            <ArrowLeft size={14} /> Quiz Dashboard
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <BookOpen size={25} style={{ color: 'var(--aa-red)' }} />
            <h2 style={{ margin: 0, fontSize: '1.5rem' }}>Quiz Bank</h2>
            <span className="badge badge-blue">{questions.length} Questions</span>
          </div>
          <p style={{ margin: '0.25rem 0 0 0', color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
            Master question library (A/B/C/D Single or Multiple Select, True/False, and Free Text)
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button onClick={() => loadData(true)} className="btn btn-outline" style={{ padding: '0.6rem 0.9rem' }} title="Refresh">
            <RefreshCw size={16} />
          </button>
          {canWrite && (
            <button
              onClick={() => (composerOpen && !editingId ? setComposerOpen(false) : openAddComposer())}
              className="btn btn-primary"
              style={{ padding: '0.6rem 1.15rem' }}
            >
              {composerOpen && !editingId ? <><X size={17} /> Close Form</> : <><Plus size={18} /> Add Question</>}
            </button>
          )}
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

      {toast && (
        <div style={{
          background: toast.type === 'error' ? 'rgba(239,68,68,0.14)' : 'rgba(16,185,129,0.14)',
          border: toast.type === 'error' ? '1px solid rgba(239,68,68,0.35)' : '1px solid rgba(16,185,129,0.35)',
          borderRadius: '12px', padding: '0.8rem 1rem', marginBottom: '1.15rem',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          color: toast.type === 'error' ? '#FCA5A5' : '#6EE7B7', fontSize: '0.88rem'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {toast.type === 'error' ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
            <span>{toast.text}</span>
          </div>
          <button onClick={() => setToast(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}><X size={15} /></button>
        </div>
      )}

      {/* Inline Question Composer Section (No Cramped Modal / No Inner Scrollbar) */}
      {composerOpen && canWrite && (
        <div
          className="glass-card animate-fade-in"
          style={{
            marginBottom: '1.25rem',
            border: editingId ? '1.5px solid rgba(245, 158, 11, 0.55)' : '1.5px solid rgba(226, 22, 41, 0.55)',
            padding: '1.5rem'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.15rem', paddingBottom: '0.8rem', borderBottom: '1px solid var(--border-color)' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.18rem' }}>
                {editingId ? 'Edit Quiz Bank Question' : 'Add New Question to Quiz Bank'}
              </h3>
              <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                {editingId ? 'Update question details and answer key below' : 'Fill out the question and click "Save & Add Another" for fast bulk entry'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => { setComposerOpen(false); setEditingId(null); }}
              className="btn btn-outline"
              style={{ padding: '0.35rem 0.65rem' }}
            >
              <X size={18} />
            </button>
          </div>

          <form onSubmit={(e) => handleSubmit(e, false)}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1.25rem', alignItems: 'start' }}>
              {/* Left Column: Metadata, Type & Question Text */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 100px', gap: '0.65rem' }}>
                  <div>
                    <label className="form-label">Category</label>
                    <input required type="text" className="form-control" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="e.g. A320, EDTO" />
                  </div>
                  <div>
                    <label className="form-label">Department</label>
                    <select className="form-control" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })}>
                      {departments.map(d => <option key={d.id} value={d.name}>{d.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="form-label">Points</label>
                    <input required type="number" min="1" step="0.5" className="form-control" value={form.default_points} onChange={(e) => setForm({ ...form, default_points: e.target.value })} />
                  </div>
                </div>

                <div>
                  <label className="form-label">Answer Method</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.5rem' }}>
                    {[
                      { id: 'multiple_choice', label: 'A/B/C/D Choice' },
                      { id: 'true_false', label: 'True / False' },
                      { id: 'text', label: 'Free Text' }
                    ].map(t => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleTypeChange(t.id)}
                        style={{
                          padding: '0.6rem 0.5rem',
                          borderRadius: '10px',
                          cursor: 'pointer',
                          border: form.question_type === t.id ? '2px solid var(--aa-red)' : '1px solid var(--border-color)',
                          background: form.question_type === t.id ? 'rgba(226,22,41,0.18)' : 'rgba(255,255,255,0.03)',
                          color: form.question_type === t.id ? '#fff' : 'var(--text-secondary)',
                          fontWeight: form.question_type === t.id ? 700 : 500,
                          fontSize: '0.82rem'
                        }}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>Question Text <span style={{ color: 'var(--aa-red)' }}>*</span></label>
                  <textarea
                    required
                    className="form-control"
                    style={{ minHeight: '110px' }}
                    value={form.question_text}
                    onChange={(e) => setForm({ ...form, question_text: e.target.value })}
                    placeholder="Enter the question here..."
                  />
                </div>

                {/* Optional Compressed Diagram / Image Upload */}
                <div style={{ padding: '0.75rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.02)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem' }}>
                    <label style={{ margin: 0, fontSize: '0.8rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                      <ImagePlus size={15} style={{ color: 'var(--aa-red)' }} /> Diagram / Image (Optional)
                    </label>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                      Auto-compressed ≤ 120 KB
                    </span>
                  </div>

                  {form.question_image ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <img
                        src={form.question_image}
                        alt="Question diagram preview"
                        style={{ maxHeight: '110px', maxWidth: '180px', borderRadius: '8px', border: '1px solid var(--border-color)', background: '#000' }}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                        {imageMeta && (
                          <span style={{ fontSize: '0.75rem', color: '#6EE7B7', fontWeight: 600 }}>
                            ✓ {imageMeta.sizeKB} KB ({imageMeta.width}×{imageMeta.height})
                          </span>
                        )}
                        <div style={{ display: 'flex', gap: '0.4rem' }}>
                          <label className="btn btn-outline" style={{ padding: '0.3rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer' }}>
                            Replace
                            <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }} onChange={(e) => handleImageSelect(e.target.files?.[0])} />
                          </label>
                          <button
                            type="button"
                            onClick={() => { setForm(prev => ({ ...prev, question_image: '' })); setImageMeta(null); }}
                            className="btn btn-outline"
                            style={{ padding: '0.3rem 0.6rem', fontSize: '0.75rem', color: '#F87171' }}
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <label className="btn btn-outline" style={{ width: '100%', padding: '0.5rem', fontSize: '0.8rem', cursor: 'pointer', justifyContent: 'center' }}>
                      <ImagePlus size={15} /> Upload Diagram / Screenshot (PNG, JPG, WebP)
                      <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }} onChange={(e) => handleImageSelect(e.target.files?.[0])} />
                    </label>
                  )}
                </div>
              </div>

              {/* Right Column: Answer Options / Key */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                {form.question_type === 'multiple_choice' && (
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.55rem' }}>
                      <label style={{ margin: 0, fontSize: '0.84rem', fontWeight: 700 }}>
                        Answer Options (Click A–D to mark correct)
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', cursor: 'pointer', color: '#93C5FD', margin: 0 }}>
                        <input
                          type="checkbox"
                          checked={form.allow_multiple}
                          onChange={(e) => {
                            const multi = e.target.checked;
                            setForm(prev => ({
                              ...prev,
                              allow_multiple: multi,
                              correct_options: multi ? prev.correct_options : prev.correct_options.slice(0, 1)
                            }));
                          }}
                        />
                        Allow Multiple Select
                      </label>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                      {form.options.map((opt, idx) => {
                        const isCorrect = form.correct_options.includes(opt.key);
                        return (
                          <div key={opt.key} style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                            <button
                              type="button"
                              onClick={() => toggleCorrectMcq(opt.key)}
                              style={{
                                width: '40px',
                                height: '40px',
                                borderRadius: '10px',
                                border: isCorrect ? '2px solid #10B981' : '1px solid var(--border-color)',
                                background: isCorrect ? 'rgba(16,185,129,0.22)' : 'rgba(255,255,255,0.04)',
                                color: isCorrect ? '#6EE7B7' : 'var(--text-secondary)',
                                fontWeight: 800,
                                cursor: 'pointer',
                                flexShrink: 0
                              }}
                              title="Click to toggle as correct answer"
                            >
                              {opt.key}
                            </button>
                            <input
                              type="text"
                              className="form-control"
                              value={opt.text}
                              onChange={(e) => {
                                const nextOpts = [...form.options];
                                nextOpts[idx] = { ...nextOpts[idx], text: e.target.value };
                                setForm({ ...form, options: nextOpts });
                              }}
                              placeholder={`Option ${opt.key} text...`}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {form.question_type === 'true_false' && (
                  <div>
                    <label className="form-label">Select Correct Answer</label>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                      {['True', 'False'].map(val => {
                        const active = form.correct_options[0] === val;
                        return (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setForm({ ...form, correct_options: [val] })}
                            style={{
                              padding: '1rem',
                              borderRadius: '12px',
                              border: active ? '2px solid #10B981' : '1px solid var(--border-color)',
                              background: active ? 'rgba(16,185,129,0.2)' : 'rgba(255,255,255,0.03)',
                              color: active ? '#6EE7B7' : 'var(--text-secondary)',
                              fontWeight: 700,
                              fontSize: '1rem',
                              cursor: 'pointer'
                            }}
                          >
                            {active ? '✓ ' : ''}{val}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {form.question_type === 'text' && (
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label>Reference Answer / Grading Guide (Optional — Instructor Only)</label>
                    <textarea
                      className="form-control"
                      style={{ minHeight: '150px' }}
                      value={form.sample_answer}
                      onChange={(e) => setForm({ ...form, sample_answer: e.target.value })}
                      placeholder="Key points the instructor should check when assigning points to free-text answers..."
                    />
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid var(--border-color)', flexWrap: 'wrap' }}>
              <button type="button" onClick={() => { setComposerOpen(false); setEditingId(null); }} className="btn btn-outline">
                Cancel
              </button>
              {!editingId && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={(e) => handleSubmit(e, true)}
                  className="btn btn-outline"
                  style={{ borderColor: 'rgba(16,185,129,0.5)', color: '#6EE7B7' }}
                >
                  <Plus size={16} /> {saving ? 'Saving...' : 'Save & Add Another'}
                </button>
              )}
              <button type="submit" disabled={saving} className="btn btn-primary">
                <Save size={16} /> {saving ? 'Saving...' : (editingId ? 'Save Changes' : 'Save Question')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Filters */}
      <div className="glass-card" style={{ marginBottom: '1.25rem', padding: '1rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', padding: '0.5rem 0.9rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(255,255,255,0.03)' }}>
            <Search size={16} style={{ color: 'var(--text-secondary)', marginRight: '0.55rem' }} />
            <input
              type="text"
              placeholder="Search questions or category..."
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              style={{ width: '100%', background: 'transparent', border: 'none', color: '#fff', fontSize: '0.88rem', outline: 'none' }}
            />
          </div>

          <select className="form-control" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} style={{ fontSize: '0.86rem' }}>
            <option value="ALL">All Categories</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>

          <select className="form-control" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} style={{ fontSize: '0.86rem' }}>
            <option value="ALL">All Answer Types</option>
            <option value="multiple_choice">A/B/C/D Choice (Single/Multi)</option>
            <option value="true_false">True / False</option>
            <option value="text">Free Text (Manual Grading)</option>
          </select>
        </div>
      </div>

      {/* Question Cards List */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
        {loading ? (
          <div className="glass-card" style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}>Loading Quiz Bank...</div>
        ) : paginatedQuestions.length === 0 ? (
          <div className="glass-card" style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--text-secondary)' }}>
            No questions found. Click <strong>Add Question</strong> to start building your Quiz Bank.
          </div>
        ) : (
          paginatedQuestions.map(q => {
            const meta = TYPE_META[q.question_type] || TYPE_META.multiple_choice;
            const Icon = meta.icon;
            return (
              <div key={q.id} className="glass-card" style={{ padding: '1.1rem 1.25rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: '240px' }}>
                    <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.5rem' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.73rem', fontWeight: 700, padding: '0.2rem 0.6rem', borderRadius: '999px', background: 'rgba(255,255,255,0.06)', color: meta.color }}>
                        <Icon size={12} /> {meta.label}{q.question_type === 'multiple_choice' ? (q.allow_multiple ? ' • Multi' : ' • Single') : ''}
                      </span>
                      <span className="badge badge-blue" style={{ fontSize: '0.72rem' }}>{q.category}</span>
                      <span style={{ fontSize: '0.74rem', color: '#6EE7B7', fontWeight: 700 }}>{q.default_points} pts</span>
                      <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>• {q.department}</span>
                    </div>

                    <div style={{ fontSize: '0.98rem', fontWeight: 600, color: 'var(--aa-white)', marginBottom: '0.6rem', whiteSpace: 'pre-wrap' }}>
                      {q.question_text}
                    </div>

                    {q.question_image && (
                      <div style={{ marginBottom: '0.65rem' }}>
                        <img
                          src={q.question_image}
                          alt="Question diagram"
                          style={{ maxHeight: '135px', maxWidth: '260px', borderRadius: '8px', border: '1px solid var(--border-color)', objectFit: 'contain', background: '#000' }}
                        />
                      </div>
                    )}

                    {q.question_type !== 'text' ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                        {(q.options || []).map(opt => {
                          const isCorrect = (q.correct_options || []).includes(opt.key);
                          return (
                            <span
                              key={opt.key}
                              style={{
                                fontSize: '0.8rem',
                                padding: '0.25rem 0.65rem',
                                borderRadius: '8px',
                                border: isCorrect ? '1px solid #10B981' : '1px solid var(--border-color)',
                                background: isCorrect ? 'rgba(16,185,129,0.16)' : 'rgba(255,255,255,0.02)',
                                color: isCorrect ? '#6EE7B7' : 'var(--text-secondary)',
                                fontWeight: isCorrect ? 700 : 400
                              }}
                            >
                              {q.question_type === 'multiple_choice' ? `${opt.key}. ` : ''}{opt.text}
                            </span>
                          );
                        })}
                      </div>
                    ) : (
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontStyle: 'italic' }}>
                        {q.sample_answer ? `Reference Answer: ${q.sample_answer}` : 'Free-text answer — graded manually by Instructor/Admin.'}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    {canWrite && (
                      <button onClick={() => openEditComposer(q)} className="btn btn-outline" style={{ padding: '0.4rem 0.6rem' }} title="Edit Question">
                        <Edit2 size={15} />
                      </button>
                    )}
                    {canDelete && (
                      <button onClick={() => handleDelete(q)} className="btn btn-outline" style={{ padding: '0.4rem 0.6rem', color: '#F87171' }} title="Delete Question">
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {totalPages > 1 && (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.75rem', marginTop: '1.25rem' }}>
          <button className="btn btn-outline" disabled={currentPage === 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))} style={{ padding: '0.45rem 0.9rem' }}>Previous</button>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>Page {currentPage} of {totalPages}</span>
          <button className="btn btn-outline" disabled={currentPage === totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} style={{ padding: '0.45rem 0.9rem' }}>Next</button>
        </div>
      )}
    </div>
  );
};

export default QuizBank;
