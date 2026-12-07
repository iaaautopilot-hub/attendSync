import React, { useState, useEffect, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import {
  ClipboardCheck,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Send,
  RotateCcw,
  ShieldCheck,
  UserCheck
} from 'lucide-react';
import {
  getEvent,
  getEventQuizConfig,
  getParticipantAttendanceAndQuizStatus,
  submitQuizAttempt
} from '../db';

const shuffleArray = (arr) => {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const TakeQuiz = () => {
  const { eventId } = useParams();

  const [loading, setLoading] = useState(true);
  const [event, setEvent] = useState(null);
  const [quiz, setQuiz] = useState(null);
  const [questions, setQuestions] = useState([]);

  // Step: 'verify' | 'quiz' | 'result'
  const [step, setStep] = useState('verify');
  const [staffIdInput, setStaffIdInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState('');

  const [participant, setParticipant] = useState(null);
  const [attempts, setAttempts] = useState([]);
  const [answers, setAnswers] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [latestResult, setLatestResult] = useState(null);
  const [zoomedImage, setZoomedImage] = useState('');

  useEffect(() => {
    const init = async () => {
      setLoading(true);
      try {
        const [ev, quizRes] = await Promise.all([
          getEvent(eventId),
          getEventQuizConfig(eventId)
        ]);
        setEvent(ev);
        setQuiz(quizRes.quiz);
        const qList = quizRes.questions || [];
        setQuestions(quizRes.quiz?.shuffle_questions ? shuffleArray(qList) : qList);
      } finally {
        setLoading(false);
      }
    };
    init();
  }, [eventId]);

  const override = useMemo(() => {
    if (!quiz || !participant) return {};
    return quiz.participant_overrides?.[participant.staff_id] || {};
  }, [quiz, participant]);

  const maxAllowedAttempts = (quiz?.max_attempts || 3) + (Number(override.extra_attempts) || 0);
  const remainingAttempts = Math.max(0, maxAllowedAttempts - attempts.length);
  const hasPassedAttempt = attempts.some(a => a.is_passed);
  const pendingAttempt = attempts.find(a => a.status === 'pending_review');

  const handleVerifyStaff = async (e) => {
    e.preventDefault();
    const cleanId = staffIdInput.trim();
    if (!cleanId) return;

    setVerifying(true);
    setVerifyError('');
    try {
      const status = await getParticipantAttendanceAndQuizStatus(eventId, cleanId);
      if (!status.attended) {
        setVerifyError('Staff ID not found in this training attendance list. Please scan the Attendance QR first.');
        return;
      }

      setParticipant(status.participant);
      setAttempts(status.attempts || []);

      const ov = quiz?.participant_overrides?.[status.participant.staff_id] || {};
      const maxTries = (quiz?.max_attempts || 3) + (Number(ov.extra_attempts) || 0);
      const passed = (status.attempts || []).find(a => a.is_passed);
      const pending = (status.attempts || []).find(a => a.status === 'pending_review');

      if (ov.bypassed || passed || pending || (status.attempts || []).length >= maxTries) {
        setLatestResult(passed || pending || status.attempts[status.attempts.length - 1] || null);
        setStep('result');
      } else {
        setAnswers({});
        setStep('quiz');
      }
    } finally {
      setVerifying(false);
    }
  };

  const setAnswer = (questionId, value) => {
    setAnswers(prev => ({ ...prev, [questionId]: value }));
  };

  const toggleMultiOption = (questionId, key) => {
    setAnswers(prev => {
      const curr = Array.isArray(prev[questionId]) ? prev[questionId] : [];
      const exists = curr.includes(key);
      return {
        ...prev,
        [questionId]: exists ? curr.filter(k => k !== key) : [...curr, key]
      };
    });
  };

  const isQuestionAnswered = (q) => {
    const val = answers[q.id];
    if (q.question_type === 'text') return typeof val === 'string' && val.trim().length > 0;
    if (Array.isArray(val)) return val.length > 0;
    return typeof val === 'string' && val.trim().length > 0;
  };

  const unansweredCount = useMemo(
    () => questions.filter(q => !isQuestionAnswered(q)).length,
    [questions, answers]
  );

  const handleSubmitQuiz = async (e) => {
    e.preventDefault();
    if (unansweredCount > 0) {
      alert(`All questions are mandatory. Please answer the remaining ${unansweredCount} question(s) before submitting.`);
      return;
    }

    setSubmitting(true);
    try {
      const nextAttemptNumber = attempts.length + 1;
      const { data, error } = await submitQuizAttempt({
        eventQuiz: quiz,
        questions,
        staffId: participant.staff_id,
        participantName: participant.participant_name,
        attemptNumber: nextAttemptNumber,
        answers
      });

      if (error) {
        alert(`Submission failed: ${error.message}`);
        return;
      }

      setAttempts(prev => [...prev, data]);
      setLatestResult(data);
      setStep('result');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = () => {
    setAnswers({});
    if (quiz?.shuffle_questions) {
      setQuestions(prev => shuffleArray(prev));
    }
    setStep('quiz');
  };

  if (loading) {
    return (
      <div className="empty-state animate-fade-in">
        <ClipboardCheck size={42} style={{ color: 'var(--aa-red)', marginBottom: '0.75rem' }} />
        <h3>Loading Training Quiz...</h3>
      </div>
    );
  }

  if (!event || !quiz) {
    return (
      <div className="empty-state animate-fade-in">
        <AlertTriangle size={44} style={{ color: '#F59E0B', marginBottom: '0.75rem' }} />
        <h2>Quiz Not Available</h2>
        <p style={{ color: 'var(--text-secondary)', maxWidth: '380px' }}>
          No quiz has been configured for this training event yet.
        </p>
      </div>
    );
  }

  if (!quiz.is_active) {
    return (
      <div className="empty-state animate-fade-in">
        <Clock size={44} style={{ color: '#F59E0B', marginBottom: '0.75rem' }} />
        <h2>Quiz Currently Closed</h2>
        <p style={{ color: 'var(--text-secondary)', maxWidth: '380px' }}>
          <strong>{quiz.title}</strong> is not active right now. Please wait for your Instructor to open the quiz.
        </p>
      </div>
    );
  }

  return (
    <div className="animate-fade-in" style={{ maxWidth: '760px', margin: '0 auto', paddingBottom: '3rem' }}>
      {/* Quiz Banner */}
      <div className="glass-card" style={{ marginBottom: '1.25rem', textAlign: 'center' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', color: 'var(--aa-red)', fontWeight: 700, fontSize: '0.82rem', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.4rem' }}>
          <ClipboardCheck size={16} /> Training Assessment
        </div>
        <h2 style={{ margin: '0 0 0.35rem 0', fontSize: '1.45rem' }}>{quiz.title}</h2>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
          {event.name} • {event.date} • Passing Score: <strong style={{ color: 'var(--aa-white)' }}>{quiz.passing_score} pts</strong>
        </p>
      </div>

      {/* STEP 1: STAFF VERIFICATION */}
      {step === 'verify' && (
        <div className="glass-card" style={{ maxWidth: '480px', margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '1rem' }}>
            <UserCheck size={22} style={{ color: 'var(--aa-red)' }} />
            <h3 style={{ margin: 0, fontSize: '1.15rem' }}>Verify Your Attendance</h3>
          </div>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '1.1rem' }}>
            Enter your Staff ID to begin. Only participants who signed in to this training event can take the quiz.
          </p>

          <form onSubmit={handleVerifyStaff}>
            <div className="form-group">
              <label>Staff ID</label>
              <input
                required
                type="text"
                className="form-control"
                value={staffIdInput}
                onChange={(e) => setStaffIdInput(e.target.value)}
                placeholder="Enter your Staff ID (e.g. 1003668)"
                autoFocus
              />
            </div>

            {verifyError && (
              <div style={{ padding: '0.7rem 0.9rem', borderRadius: '10px', background: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.35)', color: '#FCA5A5', fontSize: '0.84rem', marginBottom: '1rem' }}>
                {verifyError}
              </div>
            )}

            <button type="submit" disabled={verifying} className="btn btn-primary" style={{ width: '100%', padding: '0.8rem' }}>
              {verifying ? 'Verifying...' : 'Continue to Quiz'}
            </button>
          </form>
        </div>
      )}

      {/* STEP 2: QUIZ QUESTIONS (ALL MANDATORY) */}
      {step === 'quiz' && participant && (
        <form onSubmit={handleSubmitQuiz}>
          <div className="glass-card" style={{ marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', padding: '0.9rem 1.15rem' }}>
            <div>
              <strong style={{ color: 'var(--aa-white)' }}>{participant.participant_name}</strong>
              <span style={{ color: 'var(--text-secondary)', fontSize: '0.84rem' }}> ({participant.staff_id})</span>
            </div>
            <div style={{ display: 'flex', gap: '0.6rem', fontSize: '0.82rem' }}>
              <span className="badge badge-blue">Attempt {attempts.length + 1} of {maxAllowedAttempts}</span>
              <span className="badge" style={{ background: unansweredCount === 0 ? 'rgba(16,185,129,0.2)' : 'rgba(245,158,11,0.2)', color: unansweredCount === 0 ? '#6EE7B7' : '#FDE68A' }}>
                {questions.length - unansweredCount} / {questions.length} Answered
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '1.25rem' }}>
            {questions.map((q, idx) => {
              const answered = isQuestionAnswered(q);
              return (
                <div
                  key={q.id}
                  className="glass-card"
                  style={{
                    border: answered ? '1px solid rgba(16,185,129,0.35)' : '1px solid var(--border-color)'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                    <span style={{ fontSize: '0.76rem', color: 'var(--aa-red)', fontWeight: 700, textTransform: 'uppercase' }}>
                      Question {idx + 1} of {questions.length} *
                    </span>
                    <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>{q.points} pts</span>
                  </div>

                  <div style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--aa-white)', marginBottom: '0.85rem', whiteSpace: 'pre-wrap' }}>
                    {q.question_text}
                  </div>

                  {q.question_image && (
                    <div style={{ marginBottom: '0.9rem', textAlign: 'center' }}>
                      <img
                        src={q.question_image}
                        alt={`Diagram for Question ${idx + 1}`}
                        onClick={() => setZoomedImage(q.question_image)}
                        style={{
                          maxWidth: '100%',
                          maxHeight: '320px',
                          borderRadius: '10px',
                          border: '1px solid var(--border-color)',
                          objectFit: 'contain',
                          background: '#000',
                          cursor: 'zoom-in'
                        }}
                      />
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                        Tap diagram to zoom
                      </div>
                    </div>
                  )}

                  {q.question_type === 'multiple_choice' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      {q.allow_multiple && (
                        <div style={{ fontSize: '0.76rem', color: '#93C5FD', marginBottom: '0.2rem' }}>
                          Select all that apply
                        </div>
                      )}
                      {(q.options || []).map(opt => {
                        const selected = q.allow_multiple
                          ? (Array.isArray(answers[q.id]) && answers[q.id].includes(opt.key))
                          : answers[q.id] === opt.key;

                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => q.allow_multiple ? toggleMultiOption(q.id, opt.key) : setAnswer(q.id, opt.key)}
                            style={{
                              textAlign: 'left',
                              padding: '0.75rem 1rem',
                              borderRadius: '10px',
                              cursor: 'pointer',
                              border: selected ? '2px solid var(--aa-red)' : '1px solid var(--border-color)',
                              background: selected ? 'rgba(226,22,41,0.16)' : 'rgba(255,255,255,0.03)',
                              color: selected ? '#fff' : 'var(--text-primary)',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.65rem',
                              fontSize: '0.92rem'
                            }}
                          >
                            <span style={{
                              width: '26px', height: '26px', borderRadius: q.allow_multiple ? '6px' : '50%',
                              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                              background: selected ? 'var(--aa-red)' : 'rgba(255,255,255,0.08)',
                              color: '#fff', fontWeight: 700, fontSize: '0.78rem', flexShrink: 0
                            }}>
                              {opt.key}
                            </span>
                            <span>{opt.text}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {q.question_type === 'true_false' && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                      {['True', 'False'].map(val => {
                        const selected = answers[q.id] === val;
                        return (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setAnswer(q.id, val)}
                            style={{
                              padding: '0.8rem',
                              borderRadius: '10px',
                              cursor: 'pointer',
                              border: selected ? '2px solid var(--aa-red)' : '1px solid var(--border-color)',
                              background: selected ? 'rgba(226,22,41,0.18)' : 'rgba(255,255,255,0.03)',
                              color: selected ? '#fff' : 'var(--text-primary)',
                              fontWeight: selected ? 700 : 500,
                              fontSize: '0.95rem'
                            }}
                          >
                            {val}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {q.question_type === 'text' && (
                    <textarea
                      required
                      className="form-control"
                      style={{ minHeight: '95px' }}
                      value={answers[q.id] || ''}
                      onChange={(e) => setAnswer(q.id, e.target.value)}
                      placeholder="Write your answer here..."
                    />
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="submit"
            disabled={submitting || unansweredCount > 0}
            className="btn btn-primary"
            style={{ width: '100%', padding: '0.95rem', fontSize: '1.02rem' }}
          >
            <Send size={18} />
            {submitting
              ? 'Submitting Quiz...'
              : unansweredCount > 0
                ? `Answer All Questions to Submit (${unansweredCount} remaining)`
                : 'Submit Quiz Answers'}
          </button>
        </form>
      )}

      {/* STEP 3: RESULT (SCORE + REMAINING CHANCES ONLY — NO ANSWER LEAKAGE) */}
      {step === 'result' && participant && (
        <div className="glass-card" style={{ textAlign: 'center', padding: '2rem 1.5rem' }}>
          {override.bypassed ? (
            <>
              <ShieldCheck size={52} style={{ color: '#818CF8', marginBottom: '0.75rem' }} />
              <h2 style={{ margin: '0 0 0.4rem 0' }}>Quiz Requirement Bypassed</h2>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.92rem' }}>
                <strong>{participant.participant_name}</strong> ({participant.staff_id}) has been approved by the Instructor to proceed to certificate generation.
              </p>
            </>
          ) : hasPassedAttempt ? (
            <>
              <CheckCircle2 size={54} style={{ color: '#10B981', marginBottom: '0.75rem' }} />
              <h2 style={{ margin: '0 0 0.4rem 0', color: '#6EE7B7' }}>Congratulations! You Passed</h2>
              <p style={{ color: 'var(--text-secondary)', marginBottom: '1rem' }}>
                {participant.participant_name} ({participant.staff_id})
              </p>
              {latestResult && (
                <div style={{ display: 'inline-block', padding: '0.85rem 1.75rem', borderRadius: '14px', background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.35)', marginBottom: '1rem' }}>
                  <div style={{ fontSize: '0.78rem', color: '#6EE7B7', textTransform: 'uppercase', fontWeight: 700 }}>Final Score</div>
                  <div style={{ fontSize: '2rem', fontWeight: 800, color: '#fff' }}>
                    {latestResult.total_score} / {latestResult.max_points} pts
                  </div>
                </div>
              )}
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', margin: 0 }}>
                You are now eligible for your Training Certificate. Your Instructor/Admin can generate it from the system.
              </p>
            </>
          ) : pendingAttempt ? (
            <>
              <Clock size={52} style={{ color: '#F59E0B', marginBottom: '0.75rem' }} />
              <h2 style={{ margin: '0 0 0.4rem 0', color: '#FDE68A' }}>Submitted — Pending Instructor Grading</h2>
              <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', maxWidth: '460px', margin: '0 auto 1rem' }}>
                Your quiz contains free-text answers that require Instructor review. Your auto-graded points so far:
              </p>
              <div style={{ display: 'inline-block', padding: '0.75rem 1.5rem', borderRadius: '12px', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.35)' }}>
                <strong style={{ fontSize: '1.4rem', color: '#fff' }}>
                  {pendingAttempt.total_score} / {pendingAttempt.max_points} pts
                </strong>
                <div style={{ fontSize: '0.76rem', color: '#FDE68A', marginTop: '0.2rem' }}>
                  Attempt {pendingAttempt.attempt_number} of {maxAllowedAttempts}
                </div>
              </div>
            </>
          ) : (
            <>
              <XCircle size={54} style={{ color: '#EF4444', marginBottom: '0.75rem' }} />
              <h2 style={{ margin: '0 0 0.4rem 0', color: '#FCA5A5' }}>Did Not Reach Passing Score</h2>
              <p style={{ color: 'var(--text-secondary)', marginBottom: '1rem' }}>
                {participant.participant_name} ({participant.staff_id})
              </p>

              {latestResult && (
                <div style={{ display: 'inline-block', padding: '0.85rem 1.75rem', borderRadius: '14px', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', marginBottom: '1.15rem' }}>
                  <div style={{ fontSize: '0.78rem', color: '#FCA5A5', textTransform: 'uppercase', fontWeight: 700 }}>Your Score</div>
                  <div style={{ fontSize: '2rem', fontWeight: 800, color: '#fff' }}>
                    {latestResult.total_score} / {latestResult.max_points} pts
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                    Passing Score Required: {quiz.passing_score} pts
                  </div>
                </div>
              )}

              <div style={{ marginBottom: '1.25rem', fontSize: '0.92rem', color: 'var(--aa-white)' }}>
                Remaining Retry Chances: <strong style={{ color: remainingAttempts > 0 ? '#6EE7B7' : '#F87171' }}>{remainingAttempts}</strong> (Used {attempts.length} of {maxAllowedAttempts})
              </div>

              {remainingAttempts > 0 ? (
                <button type="button" onClick={handleRetry} className="btn btn-primary" style={{ padding: '0.8rem 1.75rem', fontSize: '0.98rem' }}>
                  <RotateCcw size={17} /> Try Again ({remainingAttempts} left)
                </button>
              ) : (
                <p style={{ color: '#FCA5A5', fontSize: '0.88rem', maxWidth: '440px', margin: '0 auto' }}>
                  You have used all available retry chances. Please contact your Instructor to request an extra chance or review.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {/* Tap-to-Zoom Lightbox for Cockpit/ND Diagrams */}
      {zoomedImage && (
        <div
          onClick={() => setZoomedImage('')}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.88)',
            zIndex: 1100,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            cursor: 'zoom-out'
          }}
        >
          <img
            src={zoomedImage}
            alt="Zoomed quiz diagram"
            style={{ maxWidth: '95vw', maxHeight: '90vh', borderRadius: '12px', objectFit: 'contain' }}
          />
        </div>
      )}
    </div>
  );
};

export default TakeQuiz;
