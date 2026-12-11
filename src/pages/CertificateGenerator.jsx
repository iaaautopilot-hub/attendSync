import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Award,
  ArrowLeft,
  Settings,
  FileDown,
  FolderArchive,
  Eye,
  CheckCircle2,
  X,
  Upload,
  RotateCcw,
  Save,
  AlertTriangle,
  Sparkles,
  FileCheck2,
  Users,
  ShieldCheck,
  BookOpen,
  Plus,
  Trash2
} from 'lucide-react';
import {
  getEvent,
  getParticipants,
  getCurrentUser,
  getCertificateSettings,
  saveCertificateSetting,
  getCertificatesByEvent,
  getNextCertificateSequence,
  issueCertificatesBatch,
  formatCertificateNumber,
  DEFAULT_CERTIFICATE_SETTINGS,
  getEventQuizGateForCertificates,
  getSyllabusBank,
  addSyllabusBankItem,
  updateSyllabusBankItem,
  deleteSyllabusBankItem
} from '../db';
import { parseEventTime } from '../utils/timeUtils';
import { hasPermission } from '../utils/permissionUtils';
import {
  buildCertificatePreviewUrl,
  downloadSingleCertificatePdf,
  downloadCombinedCertificatesPdf,
  downloadCertificatesZip
} from '../utils/certificatePdfExport';

const MAX_UPLOAD_BYTES = 1.5 * 1024 * 1024; // 1.5 MB

const fileToDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

const CertificateGenerator = () => {
  const { eventId } = useParams();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [event, setEvent] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [templateType, setTemplateType] = useState('training'); // 'training' | 'appreciation'

  // Settings state (for both templates)
  const [allSettings, setAllSettings] = useState({
    training: { ...DEFAULT_CERTIFICATE_SETTINGS.training },
    appreciation: { ...DEFAULT_CERTIFICATE_SETTINGS.appreciation }
  });
  const [dbTableMissing, setDbTableMissing] = useState(false);

  // Issued certificates from DB
  const [issuedCerts, setIssuedCerts] = useState([]);
  const [nextSeq, setNextSeq] = useState(1);
  const [quizGate, setQuizGate] = useState({ quiz: null, attemptsByStaff: {} });

  // Syllabus Bank state
  const [syllabusBank, setSyllabusBank] = useState([]);
  const [selectedSyllabusId, setSelectedSyllabusId] = useState('');
  const [saveBankOpen, setSaveBankOpen] = useState(false);
  const [newSyllabusTitle, setNewSyllabusTitle] = useState('');
  const [savingSyllabus, setSavingSyllabus] = useState(false);
  const [manageBankOpen, setManageBankOpen] = useState(false);

  // Certificate content form state
  const [trainingTitle, setTrainingTitle] = useState('');
  const [trainingStatus, setTrainingStatus] = useState('Initial');
  const [durationHours, setDurationHours] = useState('0');
  const [datePassed, setDatePassed] = useState('');
  const [syllabusContent, setSyllabusContent] = useState('');
  const [citationText, setCitationText] = useState('');

  // Participant selection & per-participant evaluation status
  const [selectedStaffIds, setSelectedStaffIds] = useState({});
  const [evalStatuses, setEvalStatuses] = useState({});

  // UI states
  const [busyAction, setBusyAction] = useState('');
  const [statusMessage, setStatusMessage] = useState(null);
  const [previewModal, setPreviewModal] = useState({ open: false, url: '', title: '' });
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState('training');
  const [draftSettings, setDraftSettings] = useState(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const certYear = useMemo(() => {
    if (datePassed) {
      const y = parseInt(String(datePassed).split('-')[0], 10);
      if (!isNaN(y) && y > 2000) return y;
    }
    return new Date().getFullYear();
  }, [datePassed]);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [ev, parts, user, settingsRes, certsRes, gateRes, syllabusRes] = await Promise.all([
        getEvent(eventId),
        getParticipants(eventId),
        getCurrentUser(),
        getCertificateSettings(),
        getCertificatesByEvent(eventId),
        getEventQuizGateForCertificates(eventId),
        getSyllabusBank(false)
      ]);

      setEvent(ev);
      setParticipants(parts || []);
      setCurrentUser(user);
      setAllSettings(settingsRes.data);
      setIssuedCerts(certsRes.data || []);
      setDbTableMissing(Boolean(settingsRes.tableMissing || certsRes.tableMissing));
      setQuizGate({ quiz: gateRes.quiz || null, attemptsByStaff: gateRes.attemptsByStaff || {} });
      setSyllabusBank(syllabusRes.data || []);

      if (ev) {
        const parsedTime = parseEventTime(ev.time, ev.raw_remarks || ev.remarks || '');
        const existingTraining = (certsRes.data || []).find(c => c.template_type === 'training');
        const existingApprec = (certsRes.data || []).find(c => c.template_type === 'appreciation');

        setTrainingTitle(existingTraining?.training_title || ev.name || '');
        setTrainingStatus(existingTraining?.training_status || ev.training_type || ev.trainingType || 'Initial');
        setDurationHours(
          existingTraining?.duration_hours !== undefined && existingTraining?.duration_hours !== null
            ? String(existingTraining.duration_hours)
            : String(parsedTime.duration || 0)
        );
        const evDate = existingTraining?.date_passed || ev.date || new Date().toISOString().split('T')[0];
        setDatePassed(evDate);
        setSyllabusContent(
          existingTraining?.syllabus_content ||
          ev.remarks ||
          `1. ${ev.name || 'Training Module'}\n2. Regulatory Compliance & Safety Procedures\n3. Operational Evaluation & Assessment`
        );
        setCitationText(
          existingApprec?.citation_text ||
          `For unwavering dedication, outstanding performance, and valuable contribution to ${ev.name || 'Flight Operations Training'}.`
        );

        const yearForSeq = parseInt(String(evDate).split('-')[0], 10) || new Date().getFullYear();
        const seq = await getNextCertificateSequence(yearForSeq);
        setNextSeq(seq);
      }

      // Initialize selections & evaluation statuses (respecting Quiz Gate if required)
      const quizReq = Boolean(gateRes.quiz?.is_required);
      const overrides = gateRes.quiz?.participant_overrides || {};
      const selMap = {};
      const evalMap = {};
      (parts || []).forEach(p => {
        const pAtts = gateRes.attemptsByStaff?.[p.staffId] || [];
        const passedQuiz = pAtts.some(a => a.is_passed) || Boolean(overrides[p.staffId]?.bypassed);
        selMap[p.staffId] = quizReq ? passedQuiz : true;

        const existingForP = (certsRes.data || []).find(
          c => c.staff_id === p.staffId && c.template_type === 'training'
        );
        if (existingForP?.evaluation_status) {
          evalMap[p.staffId] = existingForP.evaluation_status;
        } else if (quizReq) {
          evalMap[p.staffId] = passedQuiz ? 'Pass' : 'Failed';
        } else {
          evalMap[p.staffId] = 'Pass';
        }
      });
      setSelectedStaffIds(selMap);
      setEvalStatuses(evalMap);
    } catch (err) {
      console.error('Error loading certificate workspace:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [eventId]);

  useEffect(() => {
    if (!dbTableMissing && certYear) {
      getNextCertificateSequence(certYear).then(seq => setNextSeq(seq));
    }
  }, [certYear, dbTableMissing]);

  // Clean up preview blob URL on close/unmount
  useEffect(() => {
    return () => {
      if (previewModal.url) {
        URL.revokeObjectURL(previewModal.url);
      }
    };
  }, [previewModal.url]);

  // Map issued certificates for active templateType by staff_id
  const issuedMap = useMemo(() => {
    const map = {};
    issuedCerts
      .filter(c => c.template_type === templateType)
      .forEach(c => {
        map[c.staff_id] = c;
      });
    return map;
  }, [issuedCerts, templateType]);

  // Compute preview certificate numbers for unissued participants
  const previewCertNoByStaff = useMemo(() => {
    const map = {};
    let runningSeq = nextSeq;
    participants.forEach(p => {
      if (issuedMap[p.staffId]) {
        map[p.staffId] = issuedMap[p.staffId].certificate_no;
      } else {
        map[p.staffId] = formatCertificateNumber(certYear, runningSeq);
        runningSeq += 1;
      }
    });
    return map;
  }, [participants, issuedMap, nextSeq, certYear]);

  // Role permissions (dynamic Read / Write from RoleManagement)
  const canGenerate = hasPermission(currentUser, 'certificates', 'read');
  const canWriteCertificates = hasPermission(currentUser, 'certificates', 'write');
  const canEditSettings = canWriteCertificates;

  const activeSettings = allSettings[templateType] || DEFAULT_CERTIFICATE_SETTINGS[templateType];

  const isQuizRequired = Boolean(quizGate.quiz?.is_required);

  const getParticipantQuizInfo = (staffId) => {
    const ov = quizGate.quiz?.participant_overrides?.[staffId] || {};
    const atts = quizGate.attemptsByStaff?.[staffId] || [];
    const passedAtt = atts.find(a => a.is_passed);
    const pendingAtt = atts.find(a => a.status === 'pending_review');
    const latestAtt = atts.length > 0 ? atts[atts.length - 1] : null;
    const isBypassed = Boolean(ov.bypassed);
    const isEligible = !isQuizRequired || isBypassed || Boolean(passedAtt);
    return { isBypassed, passedAtt, pendingAtt, latestAtt, attemptsCount: atts.length, isEligible };
  };

  const eligibleParticipants = useMemo(
    () => participants.filter(p => getParticipantQuizInfo(p.staffId).isEligible),
    [participants, quizGate]
  );

  const selectedParticipants = useMemo(
    () => participants.filter(p => selectedStaffIds[p.staffId] && getParticipantQuizInfo(p.staffId).isEligible),
    [participants, selectedStaffIds, quizGate]
  );

  const allSelected = eligibleParticipants.length > 0 && selectedParticipants.length === eligibleParticipants.length;

  const toggleSelectAll = () => {
    const next = {};
    participants.forEach(p => {
      const { isEligible } = getParticipantQuizInfo(p.staffId);
      next[p.staffId] = isEligible ? !allSelected : false;
    });
    setSelectedStaffIds(next);
  };

  const toggleSelectOne = (staffId) => {
    if (!getParticipantQuizInfo(staffId).isEligible) return;
    setSelectedStaffIds(prev => ({ ...prev, [staffId]: !prev[staffId] }));
  };

  const setParticipantEval = (staffId, status) => {
    setEvalStatuses(prev => ({ ...prev, [staffId]: status }));
  };

  // --- Syllabus Bank Handlers ---
  const handleSelectSyllabusFromBank = (bankId) => {
    setSelectedSyllabusId(bankId);
    if (!bankId) return;
    const found = syllabusBank.find(s => s.id === bankId);
    if (found) {
      setSyllabusContent(found.syllabus_content || '');
      if (found.default_hours && (!durationHours || Number(durationHours) === 0)) {
        setDurationHours(String(found.default_hours));
      }
      setStatusMessage({ type: 'success', text: `Loaded syllabus "${found.title}" from Syllabus Bank.` });
    }
  };

  const handleSaveToSyllabusBank = async () => {
    const cleanTitle = (newSyllabusTitle || trainingTitle || '').trim();
    if (!cleanTitle) {
      alert('Please enter a title for this syllabus.');
      return;
    }
    if (!syllabusContent.trim()) {
      alert('Syllabus content cannot be empty.');
      return;
    }

    setSavingSyllabus(true);
    try {
      const existing = syllabusBank.find(s => s.title.toLowerCase() === cleanTitle.toLowerCase());
      const res = existing
        ? await updateSyllabusBankItem(existing.id, {
            title: cleanTitle,
            department: event?.department || 'Flight Operation',
            training_type: trainingStatus || 'Initial',
            default_hours: durationHours,
            syllabus_content: syllabusContent
          })
        : await addSyllabusBankItem(
            {
              title: cleanTitle,
              department: event?.department || 'Flight Operation',
              training_type: trainingStatus || 'Initial',
              default_hours: durationHours,
              syllabus_content: syllabusContent
            },
            currentUser?.staff_id || currentUser?.name || null
          );

      if (res.error) {
        setStatusMessage({
          type: 'error',
          text: `Could not save to Syllabus Bank (${res.error.message}). Make sure 07_syllabus_bank.sql has been run.`
        });
      } else {
        const refreshed = await getSyllabusBank(true);
        setSyllabusBank(refreshed.data || []);
        if (res.data?.id) setSelectedSyllabusId(res.data.id);
        setSaveBankOpen(false);
        setNewSyllabusTitle('');
        setStatusMessage({
          type: 'success',
          text: existing
            ? `Updated "${cleanTitle}" in Syllabus Bank.`
            : `Saved "${cleanTitle}" to Syllabus Bank for future trainings.`
        });
      }
    } finally {
      setSavingSyllabus(false);
    }
  };

  const handleDeleteSyllabusBankItem = async (item) => {
    if (!window.confirm(`Delete syllabus "${item.title}" from the Syllabus Bank?`)) return;
    const { error } = await deleteSyllabusBankItem(item.id);
    if (error) {
      setStatusMessage({ type: 'error', text: error.message || 'Failed to delete syllabus.' });
    } else {
      const refreshed = await getSyllabusBank(true);
      setSyllabusBank(refreshed.data || []);
      if (selectedSyllabusId === item.id) setSelectedSyllabusId('');
      setStatusMessage({ type: 'success', text: `Deleted "${item.title}" from Syllabus Bank.` });
    }
  };

  const buildPdfItem = (participant, certificateNo) => ({
    participantName: participant.name,
    staffId: participant.staffId,
    certificateNo: certificateNo || previewCertNoByStaff[participant.staffId],
    trainingTitle,
    trainingStatus,
    durationHours,
    datePassed,
    syllabusContent,
    evaluationStatus: evalStatuses[participant.staffId] || 'Pass',
    citationText
  });

  const persistAndPrepareItems = async (targetParticipants) => {
    const preparedWithEval = targetParticipants.map(p => ({
      ...p,
      evaluationStatus: evalStatuses[p.staffId] || 'Pass'
    }));

    if (dbTableMissing) {
      return preparedWithEval.map(p => buildPdfItem(p, previewCertNoByStaff[p.staffId]));
    }

    const { data: saved, error } = await issueCertificatesBatch({
      eventId: event.id,
      templateType,
      year: certYear,
      participants: preparedWithEval,
      config: {
        trainingTitle,
        trainingStatus,
        durationHours,
        datePassed,
        syllabusContent,
        citationText
      },
      issuedByUser: currentUser
    });

    if (error) {
      throw new Error(error.message || 'Failed to save certificate records to database.');
    }

    // Refresh issued certificates & next sequence from DB
    const [certsRes, freshSeq] = await Promise.all([
      getCertificatesByEvent(event.id),
      getNextCertificateSequence(certYear)
    ]);
    setIssuedCerts(certsRes.data || []);
    setNextSeq(freshSeq);

    const savedByStaff = {};
    (saved || []).forEach(rec => {
      savedByStaff[rec.staff_id] = rec;
    });

    return preparedWithEval.map(p =>
      buildPdfItem(p, savedByStaff[p.staffId]?.certificate_no || previewCertNoByStaff[p.staffId])
    );
  };

  const handlePreview = async (participant) => {
    setBusyAction(`preview-${participant.staffId}`);
    setStatusMessage(null);
    try {
      const item = buildPdfItem(participant, previewCertNoByStaff[participant.staffId]);
      const url = await buildCertificatePreviewUrl(item, templateType, activeSettings);
      if (previewModal.url) {
        URL.revokeObjectURL(previewModal.url);
      }
      setPreviewModal({
        open: true,
        url,
        title: `${participant.name} — ${item.certificateNo}`
      });
    } catch (err) {
      console.error('Preview error:', err);
      setStatusMessage({ type: 'error', text: 'Failed to render certificate preview.' });
    } finally {
      setBusyAction('');
    }
  };

  const handleDownloadSingle = async (participant) => {
    setBusyAction(`single-${participant.staffId}`);
    setStatusMessage(null);
    try {
      const [item] = await persistAndPrepareItems([participant]);
      await downloadSingleCertificatePdf(item, templateType, activeSettings);
      setStatusMessage({
        type: 'success',
        text: `Issued & downloaded certificate ${item.certificateNo} for ${participant.name}.`
      });
    } catch (err) {
      console.error('Single download error:', err);
      setStatusMessage({ type: 'error', text: err.message || 'Failed to generate certificate.' });
    } finally {
      setBusyAction('');
    }
  };

  const handleBulkCombinedPdf = async () => {
    if (selectedParticipants.length === 0) return;
    setBusyAction('bulk-pdf');
    setStatusMessage(null);
    try {
      const items = await persistAndPrepareItems(selectedParticipants);
      await downloadCombinedCertificatesPdf(items, templateType, activeSettings, event.name);
      setStatusMessage({
        type: 'success',
        text: `Issued & exported combined PDF for ${items.length} participant(s).`
      });
    } catch (err) {
      console.error('Bulk combined PDF error:', err);
      setStatusMessage({ type: 'error', text: err.message || 'Failed to generate combined PDF.' });
    } finally {
      setBusyAction('');
    }
  };

  const handleBulkZip = async () => {
    if (selectedParticipants.length === 0) return;
    setBusyAction('bulk-zip');
    setStatusMessage(null);
    try {
      const items = await persistAndPrepareItems(selectedParticipants);
      await downloadCertificatesZip(items, templateType, activeSettings, event.name);
      setStatusMessage({
        type: 'success',
        text: `Issued & exported ${items.length} individual PDF(s) in ZIP archive.`
      });
    } catch (err) {
      console.error('Bulk ZIP error:', err);
      setStatusMessage({ type: 'error', text: err.message || 'Failed to generate ZIP archive.' });
    } finally {
      setBusyAction('');
    }
  };

  // --- Dynamic Settings Modal Handlers ---
  const openSettingsModal = (initialTab = templateType) => {
    setSettingsTab(initialTab);
    setDraftSettings({
      training: { ...allSettings.training },
      appreciation: { ...allSettings.appreciation }
    });
    setSettingsModalOpen(true);
  };

  const updateDraftField = (tab, field, value) => {
    setDraftSettings(prev => ({
      ...prev,
      [tab]: {
        ...prev[tab],
        [field]: value
      }
    }));
  };

  const handleAssetUpload = async (tab, field, file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      alert('Please upload a PNG or JPEG image file.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      alert('Image file is too large. Please keep signature/stamp images under 1.5 MB.');
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      updateDraftField(tab, field, dataUrl);
    } catch (err) {
      alert('Could not read uploaded image file.');
    }
  };

  const handleSaveSettings = async () => {
    if (!draftSettings) return;
    setSavingSettings(true);
    try {
      const currentTabSettings = draftSettings[settingsTab];
      const { error } = await saveCertificateSetting(
        settingsTab,
        currentTabSettings,
        currentUser?.staff_id || currentUser?.name || null
      );

      if (error) {
        alert(`Could not save to database (${error.message}). Make sure you have run 03_certificates.sql in Supabase SQL Editor.`);
        // Still apply locally for this session so user can test immediately
        setAllSettings(prev => ({
          ...prev,
          [settingsTab]: { ...currentTabSettings }
        }));
      } else {
        setAllSettings(prev => ({
          ...prev,
          [settingsTab]: { ...currentTabSettings }
        }));
        setDbTableMissing(false);
        setStatusMessage({
          type: 'success',
          text: `Saved dynamic settings, stamp & signature for ${settingsTab === 'training' ? 'Certificate of Training' : 'Certificate of Appreciation'}.`
        });
        setSettingsModalOpen(false);
      }
    } finally {
      setSavingSettings(false);
    }
  };

  if (loading) {
    return (
      <div className="empty-state animate-fade-in">
        <Award size={42} style={{ color: 'var(--aa-red)', marginBottom: '0.75rem' }} />
        <h3>Loading Certificate Studio...</h3>
      </div>
    );
  }

  if (!event) {
    return (
      <div className="empty-state animate-fade-in">
        <AlertTriangle size={42} style={{ color: '#F59E0B', marginBottom: '0.75rem' }} />
        <h2>Event Not Found</h2>
        <button onClick={() => navigate('/events')} className="btn btn-primary" style={{ marginTop: '1rem' }}>
          Back to All Events
        </button>
      </div>
    );
  }

  if (event.type !== 'Training') {
    return (
      <div className="empty-state animate-fade-in">
        <Award size={44} style={{ color: 'var(--text-secondary)', marginBottom: '0.75rem' }} />
        <h2>Training Events Only</h2>
        <p style={{ color: 'var(--text-secondary)', maxWidth: '420px' }}>
          Certificate generation is only available for <strong>Training</strong> events. This event is classified as <strong>{event.type}</strong>.
        </p>
        <button onClick={() => navigate(`/dashboard/${event.id}`)} className="btn btn-primary" style={{ marginTop: '1.25rem' }}>
          <ArrowLeft size={16} /> Back to Event Dashboard
        </button>
      </div>
    );
  }

  if (!canGenerate) {
    return (
      <div className="empty-state animate-fade-in">
        <ShieldCheck size={44} style={{ color: '#F87171', marginBottom: '0.75rem' }} />
        <h2>Access Restricted</h2>
        <p style={{ color: 'var(--text-secondary)', maxWidth: '420px' }}>
          Only assigned Instructors, Admins, and System Administrators can generate certificates for this training event.
        </p>
        <button onClick={() => navigate(`/dashboard/${event.id}`)} className="btn btn-outline" style={{ marginTop: '1.25rem' }}>
          <ArrowLeft size={16} /> Back to Event Dashboard
        </button>
      </div>
    );
  }

  const activeDraft = draftSettings?.[settingsTab];

  return (
    <div className="animate-fade-in" style={{ width: '100%', margin: '0 auto', paddingBottom: '2.5rem' }}>
      {/* Top Header */}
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
        <div>
          <button
            onClick={() => navigate(`/dashboard/${event.id}`)}
            className="btn btn-outline"
            style={{ padding: '0.4rem 0.8rem', fontSize: '0.82rem', marginBottom: '0.75rem' }}
          >
            <ArrowLeft size={15} /> Back to Event Dashboard
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <Award size={26} style={{ color: 'var(--aa-red)' }} />
            <h2 style={{ margin: 0, fontSize: '1.55rem' }}>Certificate Generation</h2>
            <span className="badge badge-purple">{event.training_type || trainingStatus}</span>
          </div>
          <p style={{ margin: '0.35rem 0 0 0', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            {event.name} • {event.date} • {event.department} • <strong>{participants.length}</strong> Attended
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
          {canEditSettings && (
            <button
              onClick={() => openSettingsModal(templateType)}
              className="btn btn-outline"
              style={{ padding: '0.65rem 1.05rem' }}
            >
              <Settings size={17} /> Template Settings (Stamp &amp; Signature)
            </button>
          )}
        </div>
      </div>

      {/* Warning banner if SQL migration hasn't been run yet */}
      {dbTableMissing && (
        <div
          style={{
            background: 'rgba(245, 158, 11, 0.12)',
            border: '1px solid rgba(245, 158, 11, 0.35)',
            borderRadius: '12px',
            padding: '0.9rem 1.15rem',
            marginBottom: '1.25rem',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.75rem',
            fontSize: '0.86rem',
            color: '#FDE68A'
          }}
        >
          <AlertTriangle size={20} style={{ flexShrink: 0, marginTop: '2px', color: '#F59E0B' }} />
          <div>
            <strong>Database tables not initialized yet.</strong> Please run{' '}
            <code>database_migration/03_certificates.sql</code> in your Supabase SQL Editor to enable persistent
            auto-incrementing certificate numbers (<code>IAA/FOP/CERT/{certYear}/xxxx</code>) and saved stamp/signature
            settings. You can still preview and export PDFs right now.
          </div>
        </div>
      )}

      {/* Status Toast Banner */}
      {statusMessage && (
        <div
          style={{
            background:
              statusMessage.type === 'error' ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.14)',
            border:
              statusMessage.type === 'error'
                ? '1px solid rgba(239, 68, 68, 0.38)'
                : '1px solid rgba(16, 185, 129, 0.38)',
            borderRadius: '12px',
            padding: '0.85rem 1.1rem',
            marginBottom: '1.25rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            color: statusMessage.type === 'error' ? '#FCA5A5' : '#6EE7B7',
            fontSize: '0.88rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
            {statusMessage.type === 'error' ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
            <span>{statusMessage.text}</span>
          </div>
          <button
            onClick={() => setStatusMessage(null)}
            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '0.2rem' }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Step 1: Template Selection */}
      <div className="glass-card" style={{ marginBottom: '1.25rem' }}>
        <h3 style={{ margin: '0 0 0.85rem 0', fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Sparkles size={18} style={{ color: 'var(--aa-red)' }} />
          1. Select Certificate Template
        </h3>
        <div className="grid grid-cols-2" style={{ gap: '1rem' }}>
          <button
            type="button"
            onClick={() => setTemplateType('training')}
            style={{
              textAlign: 'left',
              padding: '1.1rem 1.25rem',
              borderRadius: '14px',
              cursor: 'pointer',
              border: templateType === 'training' ? '2px solid var(--aa-red)' : '1px solid var(--border-color)',
              background: templateType === 'training' ? 'rgba(226, 22, 41, 0.14)' : 'rgba(255,255,255,0.03)',
              color: 'var(--aa-white)',
              transition: 'all 0.2s ease'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
              <strong style={{ fontSize: '1.02rem' }}>Certificate of Training</strong>
              <span className="badge badge-blue" style={{ fontSize: '0.72rem' }}>
                {allSettings.training.doc_code} • 2 Pages
              </span>
            </div>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
              Official Pilot/Training completion certificate (Front) + Training Syllabus &amp; Pass/Failed Evaluation (Back).
            </p>
          </button>

          <button
            type="button"
            onClick={() => setTemplateType('appreciation')}
            style={{
              textAlign: 'left',
              padding: '1.1rem 1.25rem',
              borderRadius: '14px',
              cursor: 'pointer',
              border: templateType === 'appreciation' ? '2px solid var(--aa-red)' : '1px solid var(--border-color)',
              background: templateType === 'appreciation' ? 'rgba(226, 22, 41, 0.14)' : 'rgba(255,255,255,0.03)',
              color: 'var(--aa-white)',
              transition: 'all 0.2s ease'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
              <strong style={{ fontSize: '1.02rem' }}>Certificate of Appreciation</strong>
              <span className="badge badge-purple" style={{ fontSize: '0.72rem' }}>
                {allSettings.appreciation.doc_code} • 1 Page
              </span>
            </div>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
              AirAsia Allstars appreciation award with custom citation text and dual leadership signatories.
            </p>
          </button>
        </div>
      </div>

      {/* Step 2: Certificate Details Configuration */}
      <div className="glass-card" style={{ marginBottom: '1.25rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <FileCheck2 size={18} style={{ color: 'var(--aa-red)' }} />
            2. Certificate Content Details
          </h3>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            Next Auto-Number: <strong style={{ color: '#6EE7B7' }}>{formatCertificateNumber(certYear, nextSeq)}</strong>
          </span>
        </div>

        {templateType === 'training' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div className="grid grid-cols-2" style={{ gap: '1rem' }}>
              <div>
                <label className="form-label">Type of Training (Title)</label>
                <input
                  type="text"
                  className="form-control"
                  value={trainingTitle}
                  onChange={(e) => setTrainingTitle(e.target.value)}
                  placeholder="e.g. A320 Recurrent Ground Training"
                />
              </div>

              <div>
                <label className="form-label">Training Status</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
                  {['Initial', 'Recurrent'].map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setTrainingStatus(opt)}
                      style={{
                        padding: '0.65rem',
                        borderRadius: '10px',
                        border: trainingStatus === opt ? '2px solid var(--aa-red)' : '1px solid var(--border-color)',
                        background: trainingStatus === opt ? 'rgba(226, 22, 41, 0.16)' : 'rgba(255,255,255,0.03)',
                        color: trainingStatus === opt ? '#fff' : 'var(--text-secondary)',
                        fontWeight: trainingStatus === opt ? 700 : 500,
                        cursor: 'pointer'
                      }}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="form-label">Total Duration (Hours)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  className="form-control"
                  value={durationHours}
                  onChange={(e) => setDurationHours(e.target.value)}
                />
              </div>

              <div>
                <label className="form-label">Date Passed</label>
                <input
                  type="date"
                  className="form-control"
                  value={datePassed}
                  onChange={(e) => setDatePassed(e.target.value)}
                />
              </div>
            </div>

            {/* Syllabus Bank Selector & Editor */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                <label className="form-label" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <BookOpen size={15} style={{ color: 'var(--aa-red)' }} />
                  Syllabus / Subject Breakdown (Printed on Page 2)
                </label>

                {canWriteCertificates && (
                  <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setNewSyllabusTitle(trainingTitle || '');
                        setSaveBankOpen(prev => !prev);
                      }}
                      className="btn btn-outline"
                      style={{ padding: '0.3rem 0.65rem', fontSize: '0.76rem', borderColor: 'rgba(16,185,129,0.45)', color: '#6EE7B7' }}
                    >
                      <Plus size={13} /> Save to Syllabus Bank
                    </button>
                    {syllabusBank.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setManageBankOpen(prev => !prev)}
                        className="btn btn-outline"
                        style={{ padding: '0.3rem 0.65rem', fontSize: '0.76rem' }}
                      >
                        {manageBankOpen ? 'Hide Bank' : `Manage Bank (${syllabusBank.length})`}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Dropdown to pick from Syllabus Bank */}
              <select
                className="form-control"
                value={selectedSyllabusId}
                onChange={(e) => handleSelectSyllabusFromBank(e.target.value)}
                style={{ fontSize: '0.88rem' }}
              >
                <option value="">-- Select from Syllabus Bank (or input custom syllabus below) --</option>
                {syllabusBank.map(item => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                    {item.default_hours ? ` (${item.default_hours} hrs)` : ''} — {item.department}
                  </option>
                ))}
              </select>

              {/* Inline Save to Syllabus Bank Bar */}
              {saveBankOpen && canWriteCertificates && (
                <div
                  style={{
                    display: 'flex',
                    gap: '0.5rem',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    padding: '0.7rem 0.85rem',
                    borderRadius: '10px',
                    background: 'rgba(16, 185, 129, 0.08)',
                    border: '1px solid rgba(16, 185, 129, 0.3)'
                  }}
                >
                  <input
                    type="text"
                    className="form-control"
                    style={{ flex: '1 1 220px', fontSize: '0.86rem' }}
                    value={newSyllabusTitle}
                    onChange={(e) => setNewSyllabusTitle(e.target.value)}
                    placeholder="Enter syllabus template name (e.g. A320 Recurrent Ground)..."
                  />
                  <button
                    type="button"
                    disabled={savingSyllabus}
                    onClick={handleSaveToSyllabusBank}
                    className="btn btn-primary"
                    style={{ padding: '0.45rem 0.9rem', fontSize: '0.82rem' }}
                  >
                    <Save size={14} /> {savingSyllabus ? 'Saving...' : 'Save Template'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSaveBankOpen(false)}
                    className="btn btn-outline"
                    style={{ padding: '0.45rem 0.7rem', fontSize: '0.82rem' }}
                  >
                    Cancel
                  </button>
                </div>
              )}

              {/* Inline Manage Syllabus Bank Panel */}
              {manageBankOpen && (
                <div
                  style={{
                    padding: '0.85rem',
                    borderRadius: '10px',
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid var(--border-color)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.5rem',
                    maxHeight: '240px',
                    overflowY: 'auto'
                  }}
                >
                  <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase' }}>
                    Saved Syllabus Templates ({syllabusBank.length})
                  </div>
                  {syllabusBank.map(item => (
                    <div
                      key={item.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.6rem',
                        padding: '0.55rem 0.75rem',
                        borderRadius: '8px',
                        background: selectedSyllabusId === item.id ? 'rgba(226,22,41,0.12)' : 'rgba(0,0,0,0.2)',
                        border: '1px solid var(--border-color)'
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--aa-white)' }}>
                          {item.title}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {item.department}{item.default_hours ? ` • ${item.default_hours} hrs` : ''} • {item.syllabus_content}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '0.35rem' }}>
                        <button
                          type="button"
                          onClick={() => handleSelectSyllabusFromBank(item.id)}
                          className="btn btn-outline"
                          style={{ padding: '0.28rem 0.55rem', fontSize: '0.74rem' }}
                        >
                          Use
                        </button>
                        {canWriteCertificates && (
                          <button
                            type="button"
                            onClick={() => handleDeleteSyllabusBankItem(item)}
                            className="btn btn-outline"
                            style={{ padding: '0.28rem 0.45rem', color: '#F87171', border: 'none' }}
                            title="Delete from Syllabus Bank"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                className="form-control"
                style={{ minHeight: '115px', lineHeight: 1.5 }}
                value={syllabusContent}
                onChange={(e) => {
                  setSyllabusContent(e.target.value);
                  if (selectedSyllabusId) setSelectedSyllabusId('');
                }}
                placeholder="Select a saved syllabus above or type custom subjects/modules covered during this training..."
              />
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div className="grid grid-cols-2" style={{ gap: '1rem' }}>
              <div>
                <label className="form-label">Given Date</label>
                <input
                  type="date"
                  className="form-control"
                  value={datePassed}
                  onChange={(e) => setDatePassed(e.target.value)}
                />
              </div>
              <div>
                <label className="form-label">Signatories (Configured in Settings)</label>
                <div
                  style={{
                    padding: '0.65rem 0.9rem',
                    borderRadius: '10px',
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid var(--border-color)',
                    fontSize: '0.84rem',
                    color: 'var(--text-secondary)'
                  }}
                >
                  Left: <strong style={{ color: 'var(--aa-white)' }}>{activeSettings.secondary_signatory_name || '-'}</strong>
                  {' • '}
                  Right: <strong style={{ color: 'var(--aa-white)' }}>{activeSettings.primary_signatory_name}</strong>
                </div>
              </div>
            </div>

            <div>
              <label className="form-label">Appreciation Citation Text</label>
              <textarea
                className="form-control"
                style={{ minHeight: '95px', lineHeight: 1.5 }}
                value={citationText}
                onChange={(e) => setCitationText(e.target.value)}
                placeholder="For unwavering dedication, outstanding performance, and valuable contribution..."
              />
            </div>
          </div>
        )}
      </div>

      {/* Step 3: Participant Selection & Export */}
      <div className="glass-card">
        {isQuizRequired && (
          <div
            style={{
              background: 'rgba(59, 130, 246, 0.12)',
              border: '1px solid rgba(59, 130, 246, 0.35)',
              borderRadius: '12px',
              padding: '0.85rem 1.05rem',
              marginBottom: '1rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.65rem',
              fontSize: '0.84rem',
              color: '#BFDBFE'
            }}
          >
            <div>
              <strong>Quiz Gate Active:</strong> Only participants who <strong>Passed</strong> the quiz (or were <strong>Bypassed</strong> by an Instructor) can have certificates generated. ({eligibleParticipants.length} / {participants.length} eligible)
            </div>
            <button
              type="button"
              onClick={() => navigate(`/quiz-manager/${event.id}`)}
              className="btn btn-outline"
              style={{ padding: '0.35rem 0.75rem', fontSize: '0.78rem', borderColor: 'rgba(147,197,253,0.45)', color: '#93C5FD' }}
            >
              Open Quiz Manager
            </button>
          </div>
        )}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.85rem',
            marginBottom: '1.1rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <Users size={19} style={{ color: 'var(--aa-red)' }} />
            <h3 style={{ margin: 0, fontSize: '1.08rem' }}>3. Attended Participants</h3>
            <span className="badge badge-blue">
              {selectedParticipants.length} / {participants.length} Selected
            </span>
          </div>

          <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
            {canWriteCertificates && (
              <>
                <button
                  onClick={handleBulkCombinedPdf}
                  disabled={selectedParticipants.length === 0 || !!busyAction}
                  className="btn btn-primary"
                  style={{ padding: '0.6rem 1.05rem', fontSize: '0.88rem' }}
                >
                  <FileDown size={16} />
                  {busyAction === 'bulk-pdf'
                    ? 'Generating Combined PDF...'
                    : `Bulk Combined PDF (${selectedParticipants.length})`}
                </button>

                <button
                  onClick={handleBulkZip}
                  disabled={selectedParticipants.length === 0 || !!busyAction}
                  className="btn btn-success"
                  style={{ padding: '0.6rem 1.05rem', fontSize: '0.88rem' }}
                >
                  <FolderArchive size={16} />
                  {busyAction === 'bulk-zip'
                    ? 'Bundling ZIP...'
                    : `Bulk Individual ZIP (${selectedParticipants.length})`}
                </button>
              </>
            )}
          </div>
        </div>

        <div style={{ background: '#ffffff', borderRadius: '12px', padding: '0.5rem', color: '#111827', overflow: 'hidden' }}>
          <div className="table-container" style={{ background: '#ffffff', border: 'none' }}>
            {participants.length > 0 ? (
              <table style={{ width: '100%', color: '#111827', minWidth: '820px' }}>
                <thead>
                  <tr>
                    <th style={{ width: '42px', textAlign: 'center', background: '#F9FAFB', borderBottom: '2px solid #E5E7EB' }}>
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={toggleSelectAll}
                        aria-label="Select all participants"
                        style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                      />
                    </th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Name</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Staff ID</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Rank</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Certificate No</th>
                    {isQuizRequired && (
                      <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Quiz Result</th>
                    )}
                    {templateType === 'training' && (
                      <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Evaluation</th>
                    )}
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB' }}>Record Status</th>
                    <th style={{ color: '#4B5563', borderBottom: '2px solid #E5E7EB', background: '#F9FAFB', textAlign: 'right' }}>
                      Individual Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {participants.map((p) => {
                    const issued = issuedMap[p.staffId];
                    const certNo = previewCertNoByStaff[p.staffId];
                    const evalVal = evalStatuses[p.staffId] || 'Pass';
                    const quizInfo = getParticipantQuizInfo(p.staffId);
                    const isChecked = !!selectedStaffIds[p.staffId] && quizInfo.isEligible;

                    return (
                      <tr key={p.id || p.staffId} style={{ background: !quizInfo.isEligible ? '#F3F4F6' : (isChecked ? '#FFFDFD' : '#F9FAFB'), opacity: quizInfo.isEligible ? 1 : 0.72 }}>
                        <td style={{ textAlign: 'center', borderBottom: '1px solid #E5E7EB' }}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={!quizInfo.isEligible}
                            onChange={() => toggleSelectOne(p.staffId)}
                            aria-label={`Select ${p.name}`}
                            style={{ width: '16px', height: '16px', cursor: quizInfo.isEligible ? 'pointer' : 'not-allowed' }}
                          />
                        </td>
                        <td style={{ borderBottom: '1px solid #E5E7EB', fontWeight: 600, color: '#111827' }}>{p.name}</td>
                        <td style={{ borderBottom: '1px solid #E5E7EB', color: '#4B5563' }}>{p.staffId}</td>
                        <td style={{ borderBottom: '1px solid #E5E7EB', color: '#4B5563' }}>{p.rank || '-'}</td>
                        <td style={{ borderBottom: '1px solid #E5E7EB', fontFamily: 'monospace', fontSize: '0.84rem', color: issued ? '#047857' : '#6B7280' }}>
                          {certNo}
                        </td>
                        {isQuizRequired && (
                          <td style={{ borderBottom: '1px solid #E5E7EB', whiteSpace: 'nowrap', fontSize: '0.76rem' }}>
                            {quizInfo.isBypassed ? (
                              <span style={{ background: '#EEF2FF', color: '#4338CA', border: '1px solid #C7D2FE', padding: '0.18rem 0.5rem', borderRadius: '999px', fontWeight: 700 }}>
                                Bypassed
                              </span>
                            ) : quizInfo.passedAtt ? (
                              <span style={{ background: '#ECFDF5', color: '#047857', border: '1px solid #A7F3D0', padding: '0.18rem 0.5rem', borderRadius: '999px', fontWeight: 700 }}>
                                Pass ({quizInfo.passedAtt.total_score}/{quizInfo.passedAtt.max_points})
                              </span>
                            ) : quizInfo.pendingAtt ? (
                              <span style={{ background: '#FFFBEB', color: '#B45309', border: '1px solid #FDE68A', padding: '0.18rem 0.5rem', borderRadius: '999px', fontWeight: 700 }}>
                                Pending Grade
                              </span>
                            ) : quizInfo.latestAtt ? (
                              <span style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA', padding: '0.18rem 0.5rem', borderRadius: '999px', fontWeight: 700 }}>
                                Failed ({quizInfo.latestAtt.total_score}/{quizInfo.latestAtt.max_points})
                              </span>
                            ) : (
                              <span style={{ color: '#6B7280' }}>Not Taken</span>
                            )}
                          </td>
                        )}
                        {templateType === 'training' && (
                          <td style={{ borderBottom: '1px solid #E5E7EB' }}>
                            <div style={{ display: 'inline-flex', gap: '0.3rem' }}>
                              <button
                                type="button"
                                onClick={() => setParticipantEval(p.staffId, 'Pass')}
                                style={{
                                  padding: '0.25rem 0.6rem',
                                  borderRadius: '6px',
                                  border: evalVal === 'Pass' ? '1px solid #059669' : '1px solid #D1D5DB',
                                  background: evalVal === 'Pass' ? '#ECFDF5' : '#FFFFFF',
                                  color: evalVal === 'Pass' ? '#047857' : '#6B7280',
                                  fontWeight: evalVal === 'Pass' ? 700 : 500,
                                  fontSize: '0.78rem',
                                  cursor: 'pointer'
                                }}
                              >
                                Pass
                              </button>
                              <button
                                type="button"
                                onClick={() => setParticipantEval(p.staffId, 'Failed')}
                                style={{
                                  padding: '0.25rem 0.6rem',
                                  borderRadius: '6px',
                                  border: evalVal === 'Failed' ? '1px solid #DC2626' : '1px solid #D1D5DB',
                                  background: evalVal === 'Failed' ? '#FEF2F2' : '#FFFFFF',
                                  color: evalVal === 'Failed' ? '#B91C1C' : '#6B7280',
                                  fontWeight: evalVal === 'Failed' ? 700 : 500,
                                  fontSize: '0.78rem',
                                  cursor: 'pointer'
                                }}
                              >
                                Failed
                              </button>
                            </div>
                          </td>
                        )}
                        <td style={{ borderBottom: '1px solid #E5E7EB' }}>
                          {issued ? (
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.3rem',
                                background: '#ECFDF5',
                                color: '#047857',
                                border: '1px solid #A7F3D0',
                                padding: '0.2rem 0.55rem',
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
                                background: '#F3F4F6',
                                color: '#4B5563',
                                border: '1px solid #E5E7EB',
                                padding: '0.2rem 0.55rem',
                                borderRadius: '999px',
                                fontSize: '0.75rem',
                                fontWeight: 600
                              }}
                            >
                              Pending
                            </span>
                          )}
                        </td>
                        <td style={{ borderBottom: '1px solid #E5E7EB', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                            <button
                              type="button"
                              onClick={() => handlePreview(p)}
                              disabled={!!busyAction}
                              style={{
                                padding: '0.35rem 0.65rem',
                                borderRadius: '8px',
                                border: '1px solid #D1D5DB',
                                background: '#FFFFFF',
                                color: '#374151',
                                fontSize: '0.78rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.3rem'
                              }}
                            >
                              <Eye size={14} /> Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadSingle(p)}
                              disabled={!!busyAction || !quizInfo.isEligible || !canWriteCertificates}
                              style={{
                                padding: '0.35rem 0.7rem',
                                borderRadius: '8px',
                                border: 'none',
                                background: (!quizInfo.isEligible || !canWriteCertificates) ? '#9CA3AF' : '#E21629',
                                color: '#FFFFFF',
                                fontSize: '0.78rem',
                                fontWeight: 600,
                                cursor: (!quizInfo.isEligible || !canWriteCertificates) ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.3rem'
                              }}
                              title={!quizInfo.isEligible ? 'Participant must pass quiz (or be bypassed) first' : 'Issue & download PDF'}
                            >
                              <FileDown size={14} />
                              {busyAction === `single-${p.staffId}` ? 'Saving...' : 'PDF'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: '#6B7280' }}>
                No participants have signed in to this training event yet.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Live PDF Preview Modal */}
      {previewModal.open && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.78)',
            backdropFilter: 'blur(6px)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem'
          }}
          onClick={() => setPreviewModal({ open: false, url: '', title: '' })}
        >
          <div
            className="glass-card"
            style={{
              width: '100%',
              maxWidth: '1040px',
              height: '86vh',
              display: 'flex',
              flexDirection: 'column',
              padding: '1rem'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <strong style={{ fontSize: '1rem' }}>Certificate Preview — {previewModal.title}</strong>
              <button
                onClick={() => setPreviewModal({ open: false, url: '', title: '' })}
                className="btn btn-outline"
                style={{ padding: '0.35rem 0.6rem' }}
              >
                <X size={18} />
              </button>
            </div>
            <iframe
              src={previewModal.url}
              title="Certificate PDF Preview"
              style={{
                flex: 1,
                width: '100%',
                border: '1px solid var(--border-color)',
                borderRadius: '10px',
                background: '#ffffff'
              }}
            />
          </div>
        </div>
      )}

      {/* Dynamic Template Settings Modal (Stamp, Signature & Signatory per Template) */}
      {settingsModalOpen && activeDraft && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.78)',
            backdropFilter: 'blur(6px)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            overflowY: 'auto'
          }}
          onClick={() => setSettingsModalOpen(false)}
        >
          <div
            className="glass-card"
            style={{
              width: '100%',
              maxWidth: '780px',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.5rem'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                <Settings size={21} style={{ color: 'var(--aa-red)' }} />
                <h3 style={{ margin: 0, fontSize: '1.2rem' }}>Dynamic Certificate Template Settings</h3>
              </div>
              <button
                onClick={() => setSettingsModalOpen(false)}
                className="btn btn-outline"
                style={{ padding: '0.35rem 0.6rem' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Template Tabs */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem', marginBottom: '1.25rem' }}>
              <button
                type="button"
                onClick={() => setSettingsTab('training')}
                className={`btn ${settingsTab === 'training' ? 'btn-primary' : 'btn-outline'}`}
              >
                Certificate of Training ({draftSettings.training.doc_code})
              </button>
              <button
                type="button"
                onClick={() => setSettingsTab('appreciation')}
                className={`btn ${settingsTab === 'appreciation' ? 'btn-primary' : 'btn-outline'}`}
              >
                Certificate of Appreciation ({draftSettings.appreciation.doc_code})
              </button>
            </div>

            {/* Document Control Metadata */}
            <div className="grid grid-cols-3" style={{ gap: '0.75rem', marginBottom: '1.25rem' }}>
              <div>
                <label className="form-label">Document Code</label>
                <input
                  type="text"
                  className="form-control"
                  value={activeDraft.doc_code || ''}
                  onChange={(e) => updateDraftField(settingsTab, 'doc_code', e.target.value)}
                />
              </div>
              <div>
                <label className="form-label">Revision Footer</label>
                <input
                  type="text"
                  className="form-control"
                  value={activeDraft.revision_text || ''}
                  onChange={(e) => updateDraftField(settingsTab, 'revision_text', e.target.value)}
                />
              </div>
              <div>
                <label className="form-label">Company Footer</label>
                <input
                  type="text"
                  className="form-control"
                  value={activeDraft.company_name || ''}
                  onChange={(e) => updateDraftField(settingsTab, 'company_name', e.target.value)}
                />
              </div>
            </div>

            {/* Primary Signatory Block */}
            <div
              style={{
                padding: '1rem',
                borderRadius: '12px',
                border: '1px solid var(--border-color)',
                background: 'rgba(255,255,255,0.03)',
                marginBottom: '1rem'
              }}
            >
              <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.95rem', color: 'var(--aa-white)' }}>
                {settingsTab === 'training' ? 'Primary Signatory (Center)' : 'Right Signatory (Primary)'}
              </h4>
              <div className="grid grid-cols-2" style={{ gap: '0.75rem', marginBottom: '0.9rem' }}>
                <div>
                  <label className="form-label">Signatory Name</label>
                  <input
                    type="text"
                    className="form-control"
                    value={activeDraft.primary_signatory_name || ''}
                    onChange={(e) => updateDraftField(settingsTab, 'primary_signatory_name', e.target.value)}
                  />
                </div>
                <div>
                  <label className="form-label">Signatory Title</label>
                  <input
                    type="text"
                    className="form-control"
                    value={activeDraft.primary_signatory_title || ''}
                    onChange={(e) => updateDraftField(settingsTab, 'primary_signatory_title', e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2" style={{ gap: '0.9rem' }}>
                {/* Primary Signature Upload */}
                <div style={{ padding: '0.75rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                    <label style={{ fontSize: '0.82rem', fontWeight: 700, margin: 0 }}>Signature Image</label>
                    <label style={{ fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={activeDraft.show_primary_signature !== false}
                        onChange={(e) => updateDraftField(settingsTab, 'show_primary_signature', e.target.checked)}
                      />
                      Show
                    </label>
                  </div>
                  <div
                    style={{
                      height: '72px',
                      background: '#ffffff',
                      borderRadius: '8px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: '0.55rem',
                      padding: '0.3rem'
                    }}
                  >
                    <img
                      src={activeDraft.primary_signature_data || '/templates/default-sig-director.png'}
                      alt="Primary signature preview"
                      style={{ maxHeight: '62px', maxWidth: '100%', objectFit: 'contain' }}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '0.45rem' }}>
                    <label className="btn btn-outline" style={{ flex: 1, padding: '0.4rem 0.6rem', fontSize: '0.76rem', cursor: 'pointer', justifyContent: 'center' }}>
                      <Upload size={13} /> Upload PNG
                      <input
                        type="file"
                        accept="image/png,image/jpeg"
                        style={{ display: 'none' }}
                        onChange={(e) => handleAssetUpload(settingsTab, 'primary_signature_data', e.target.files?.[0])}
                      />
                    </label>
                    {activeDraft.primary_signature_data && (
                      <button
                        type="button"
                        onClick={() => updateDraftField(settingsTab, 'primary_signature_data', '')}
                        className="btn btn-outline"
                        style={{ padding: '0.4rem 0.55rem', fontSize: '0.76rem' }}
                        title="Reset to default signature"
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Primary Stamp Upload */}
                <div style={{ padding: '0.75rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                    <label style={{ fontSize: '0.82rem', fontWeight: 700, margin: 0 }}>Official Stamp Image</label>
                    <label style={{ fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={activeDraft.show_primary_stamp !== false}
                        onChange={(e) => updateDraftField(settingsTab, 'show_primary_stamp', e.target.checked)}
                      />
                      Show
                    </label>
                  </div>
                  <div
                    style={{
                      height: '72px',
                      background: '#ffffff',
                      borderRadius: '8px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: '0.55rem',
                      padding: '0.3rem'
                    }}
                  >
                    <img
                      src={activeDraft.primary_stamp_data || '/templates/default-stamp.png'}
                      alt="Primary stamp preview"
                      style={{ maxHeight: '58px', maxWidth: '100%', objectFit: 'contain' }}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '0.45rem' }}>
                    <label className="btn btn-outline" style={{ flex: 1, padding: '0.4rem 0.6rem', fontSize: '0.76rem', cursor: 'pointer', justifyContent: 'center' }}>
                      <Upload size={13} /> Upload PNG
                      <input
                        type="file"
                        accept="image/png,image/jpeg"
                        style={{ display: 'none' }}
                        onChange={(e) => handleAssetUpload(settingsTab, 'primary_stamp_data', e.target.files?.[0])}
                      />
                    </label>
                    {activeDraft.primary_stamp_data && (
                      <button
                        type="button"
                        onClick={() => updateDraftField(settingsTab, 'primary_stamp_data', '')}
                        className="btn btn-outline"
                        style={{ padding: '0.4rem 0.55rem', fontSize: '0.76rem' }}
                        title="Reset to default stamp"
                      >
                        <RotateCcw size={13} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Secondary Signatory Block (Appreciation Template Only) */}
            {settingsTab === 'appreciation' && (
              <div
                style={{
                  padding: '1rem',
                  borderRadius: '12px',
                  border: '1px solid var(--border-color)',
                  background: 'rgba(255,255,255,0.03)',
                  marginBottom: '1rem'
                }}
              >
                <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.95rem', color: 'var(--aa-white)' }}>
                  Left Signatory (Secondary)
                </h4>
                <div className="grid grid-cols-2" style={{ gap: '0.75rem', marginBottom: '0.9rem' }}>
                  <div>
                    <label className="form-label">Signatory Name</label>
                    <input
                      type="text"
                      className="form-control"
                      value={activeDraft.secondary_signatory_name || ''}
                      onChange={(e) => updateDraftField('appreciation', 'secondary_signatory_name', e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="form-label">Signatory Title</label>
                    <input
                      type="text"
                      className="form-control"
                      value={activeDraft.secondary_signatory_title || ''}
                      onChange={(e) => updateDraftField('appreciation', 'secondary_signatory_title', e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2" style={{ gap: '0.9rem' }}>
                  {/* Secondary Signature Upload */}
                  <div style={{ padding: '0.75rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                      <label style={{ fontSize: '0.82rem', fontWeight: 700, margin: 0 }}>Signature Image</label>
                      <label style={{ fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={activeDraft.show_secondary_signature !== false}
                          onChange={(e) => updateDraftField('appreciation', 'show_secondary_signature', e.target.checked)}
                        />
                        Show
                      </label>
                    </div>
                    <div
                      style={{
                        height: '72px',
                        background: '#ffffff',
                        borderRadius: '8px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: '0.55rem',
                        padding: '0.3rem'
                      }}
                    >
                      <img
                        src={activeDraft.secondary_signature_data || '/templates/default-sig-chief-pilot.png'}
                        alt="Secondary signature preview"
                        style={{ maxHeight: '62px', maxWidth: '100%', objectFit: 'contain' }}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: '0.45rem' }}>
                      <label className="btn btn-outline" style={{ flex: 1, padding: '0.4rem 0.6rem', fontSize: '0.76rem', cursor: 'pointer', justifyContent: 'center' }}>
                        <Upload size={13} /> Upload PNG
                        <input
                          type="file"
                          accept="image/png,image/jpeg"
                          style={{ display: 'none' }}
                          onChange={(e) => handleAssetUpload('appreciation', 'secondary_signature_data', e.target.files?.[0])}
                        />
                      </label>
                      {activeDraft.secondary_signature_data && (
                        <button
                          type="button"
                          onClick={() => updateDraftField('appreciation', 'secondary_signature_data', '')}
                          className="btn btn-outline"
                          style={{ padding: '0.4rem 0.55rem', fontSize: '0.76rem' }}
                          title="Reset to default signature"
                        >
                          <RotateCcw size={13} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Secondary Stamp Upload */}
                  <div style={{ padding: '0.75rem', borderRadius: '10px', border: '1px solid var(--border-color)', background: 'rgba(0,0,0,0.2)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                      <label style={{ fontSize: '0.82rem', fontWeight: 700, margin: 0 }}>Official Stamp Image</label>
                      <label style={{ fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={activeDraft.show_secondary_stamp !== false}
                          onChange={(e) => updateDraftField('appreciation', 'show_secondary_stamp', e.target.checked)}
                        />
                        Show
                      </label>
                    </div>
                    <div
                      style={{
                        height: '72px',
                        background: '#ffffff',
                        borderRadius: '8px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: '0.55rem',
                        padding: '0.3rem'
                      }}
                    >
                      <img
                        src={activeDraft.secondary_stamp_data || '/templates/default-stamp.png'}
                        alt="Secondary stamp preview"
                        style={{ maxHeight: '58px', maxWidth: '100%', objectFit: 'contain' }}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: '0.45rem' }}>
                      <label className="btn btn-outline" style={{ flex: 1, padding: '0.4rem 0.6rem', fontSize: '0.76rem', cursor: 'pointer', justifyContent: 'center' }}>
                        <Upload size={13} /> Upload PNG
                        <input
                          type="file"
                          accept="image/png,image/jpeg"
                          style={{ display: 'none' }}
                          onChange={(e) => handleAssetUpload('appreciation', 'secondary_stamp_data', e.target.files?.[0])}
                        />
                      </label>
                      {activeDraft.secondary_stamp_data && (
                        <button
                          type="button"
                          onClick={() => updateDraftField('appreciation', 'secondary_stamp_data', '')}
                          className="btn btn-outline"
                          style={{ padding: '0.4rem 0.55rem', fontSize: '0.76rem' }}
                          title="Reset to default stamp"
                        >
                          <RotateCcw size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', marginTop: '1.25rem' }}>
              <button type="button" onClick={() => setSettingsModalOpen(false)} className="btn btn-outline">
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveSettings}
                disabled={savingSettings}
                className="btn btn-primary"
              >
                <Save size={16} /> {savingSettings ? 'Saving...' : 'Save Template Settings'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CertificateGenerator;
