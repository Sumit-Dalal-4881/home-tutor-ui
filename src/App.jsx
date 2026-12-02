import React, { useState, useRef, useEffect, useCallback } from 'react';
import './App.css';

// const API_BASE = 'http://localhost:8000';
const API_BASE = (import.meta.env.VITE_API_BASE_URL || "http://localhost:8000").replace(/\/$/, "");
const IDLE_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes inactivity timeout

// Configurable PDF upload limits (in KB and count per session) via Vite env vars
const DEFAULT_MAX_PDF_SIZE_KB = 10000; // 10,000 KB (~10 MB)
const DEFAULT_MAX_PDF_FILES = 2; // Max 2 PDFs per session

const parsedMaxPdfSizeKb = Number(import.meta.env.VITE_MAX_PDF_SIZE_KB);
const MAX_PDF_SIZE_KB =
  Number.isFinite(parsedMaxPdfSizeKb) && parsedMaxPdfSizeKb > 0
    ? parsedMaxPdfSizeKb
    : DEFAULT_MAX_PDF_SIZE_KB;
const MAX_PDF_SIZE_BYTES = MAX_PDF_SIZE_KB * 1024;

const parsedMaxPdfFiles = Number(import.meta.env.VITE_MAX_PDF_FILES);
const MAX_PDF_FILES =
  Number.isInteger(parsedMaxPdfFiles) && parsedMaxPdfFiles > 0
    ? parsedMaxPdfFiles
    : DEFAULT_MAX_PDF_FILES;

// Ad Ticker Component for rotating links/courses
function AdTicker() {
  const [ads, setAds] = useState([
    {
      message: '🚀 Explore Advanced Python & AI Engineering Tracks',
      url: 'https://example.com/courses/ai-engineering',
      icon: '💡',
      interval: 8000,
    },
    {
      message: '📚 Master Cloud Architecture & GCP Dataproc Pipelines',
      url: 'https://example.com/courses/gcp-cloud',
      icon: '☁️',
      interval: 8000,
    },
  ]);
  const [currentIndex, setCurrentIndex] = useState(0);

  // Fetch custom ads from Python backend if available
  useEffect(() => {
    let isMounted = true;
    fetch(`${API_BASE}/api/get_ads`)
      .then((res) => res.json())
      .then((data) => {
        if (isMounted && data && Array.isArray(data.ads) && data.ads.length > 0) {
          setAds(data.ads);
        }
      })
      .catch(() => {
        // Fallback silently to default ads
      });
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (ads.length === 0) return;
    const currentAd = ads[currentIndex] || ads[0];
    const timer = setTimeout(() => {
      setCurrentIndex((prev) => (prev + 1) % ads.length);
    }, currentAd.interval || 8000);

    return () => clearTimeout(timer);
  }, [currentIndex, ads]);

  if (ads.length === 0) return null;
  const activeAd = ads[currentIndex] || ads[0];

  return (
    <div className="ad-ticker-bar">
      <a
        href={activeAd.url}
        target="_blank"
        rel="noopener noreferrer"
        className="ad-ticker-link"
      >
        <span className="ad-icon" aria-hidden="true">{activeAd.icon || '✨'}</span>
        <span className="ad-text">{activeAd.message}</span>
        <span className="ad-cta">Check it out →</span>
      </a>
    </div>
  );
}

export function TutorAppSkin() {
  // Session States
  const [isSessionActive, setIsSessionActive] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  const [idleTimeRemaining, setIdleTimeRemaining] = useState(IDLE_TIMEOUT_MS);
  const [kidNameInput, setKidNameInput] = useState('');
  const [isCreatingSession, setIsCreatingSession] = useState(false);
  const [chatSummary, setChatSummary] = useState('');

  // App States
  const [uploadedFiles, setUploadedFiles] = useState([]);
  const [ingestMode, setIngestMode] = useState('insert');
  const [isUploading, setIsUploading] = useState(false);
  const [messages, setMessages] = useState([]);
  const [chatHistory, setChatHistory] = useState([]);
  const [typedQuestion, setTypedQuestion] = useState('');
  const [statusStep, setStatusStep] = useState('idle'); // 'idle' | 'listening' | 'thinking'
  const [speakingId, setSpeakingId] = useState(null);
  const [isSummarizing, setIsSummarizing] = useState(false);

  // Left Study Materials Panel collapse state while chatting
  const [isLibraryCollapsed, setIsLibraryCollapsed] = useState(false);

  const chatEndRef = useRef(null);
  const lastActivityRef = useRef(Date.now());
  const endSessionFnRef = useRef(null);

  // Browser Audio Refs (for cloud-ready recording & playback)
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordingTimeoutRef = useRef(null);
  const activeAudioPlayerRef = useRef(null);

  // Helper to reset the idle timer on any user activity
  const resetIdleTimer = useCallback(() => {
    lastActivityRef.current = Date.now();
    setIdleTimeRemaining(IDLE_TIMEOUT_MS);
  }, []);

  // Collapse left panel automatically once user starts chatting so chat gets full width
  useEffect(() => {
    if (isSessionActive && (messages.length > 1 || statusStep !== 'idle')) {
      setIsLibraryCollapsed(true);
    }
  }, [isSessionActive, messages.length, statusStep]);

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, statusStep]);

  // Cleanup audio streams/players if component unmounts
  useEffect(() => {
    return () => {
      if (recordingTimeoutRef.current) clearTimeout(recordingTimeoutRef.current);
      if (activeAudioPlayerRef.current) {
        activeAudioPlayerRef.current.pause();
      }
    };
  }, []);

  // Listen for user interactions (clicks, typing, mouse movement, touch) to reset idle timer
  useEffect(() => {
    if (!isSessionActive) return;

    const activityEvents = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart'];

    let lastThrottle = 0;
    const handleUserActivity = (e) => {
      if (e.type === 'mousemove') {
        const now = Date.now();
        if (now - lastThrottle < 2000) return;
        lastThrottle = now;
      }
      resetIdleTimer();
    };

    activityEvents.forEach((evt) => window.addEventListener(evt, handleUserActivity));
    return () => {
      activityEvents.forEach((evt) => window.removeEventListener(evt, handleUserActivity));
    };
  }, [isSessionActive, resetIdleTimer]);

  // Idle Countdown Interval
  useEffect(() => {
    if (!isSessionActive) return;

    const interval = setInterval(() => {
      const idleElapsed = Date.now() - lastActivityRef.current;
      const left = IDLE_TIMEOUT_MS - idleElapsed;

      if (left <= 0) {
        clearInterval(interval);
        if (endSessionFnRef.current) {
          endSessionFnRef.current(true); // Auto-end due to inactivity
        }
      } else {
        setIdleTimeRemaining(left);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [isSessionActive]);

  // Format milliseconds to MM:SS
  const formatTimeLeft = (ms) => {
    const totalSecs = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  // --- API 1: Create Session ---
  const handleStartSession = async (e) => {
    if (e) e.preventDefault();
    setIsCreatingSession(true);

    try {
      const res = await fetch(`${API_BASE}/api/create_session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kid_name: kidNameInput || 'Buddy' }),
      });
      const data = await res.json();

      const newSessionId = data.session_id;
      setSessionId(newSessionId);
      resetIdleTimer();
      setIsSessionActive(true);
      setIsLibraryCollapsed(false);

      setMessages([
        {
          id: Date.now(),
          sender: 'tutor',
          answer: `Hi ${kidNameInput || 'there'}! I'm your AI tutor. Upload a PDF on the left and let's start learning!`,
        },
      ]);
      setChatHistory([]);
      setUploadedFiles([]);
    } catch (err) {
      const fallbackId = `session_${Date.now()}`;
      setSessionId(fallbackId);
      resetIdleTimer();
      setIsSessionActive(true);
      setIsLibraryCollapsed(false);
      setMessages([
        {
          id: Date.now(),
          sender: 'tutor',
          answer: 'Hi there! Upload a PDF on the left and let us begin our study session.',
        },
      ]);
    } finally {
      setIsCreatingSession(false);
    }
  };

  // --- API 2: Chat Summary ---
  const triggerChatSummary = async (isAutoEnd = false) => {
    resetIdleTimer();
    if (chatHistory.length === 0 && uploadedFiles.length === 0) return;
    setIsSummarizing(true);
    setStatusStep('thinking');
    try {
      const res = await fetch(`${API_BASE}/api/chat_summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sessionId,
          chat_history: chatHistory,
          files: uploadedFiles.map((f) => f.name),
        }),
      });
      const data = await res.json();
      setChatSummary(data.chat_summary);

      const tutorMsgId = Date.now() + 1;
      const tutorMsg = {
        id: tutorMsgId,
        sender: 'tutor',
        answer: data.chat_summary,
      };
      setMessages((prev) => [...prev, tutorMsg]);
      setStatusStep('idle');
      resetIdleTimer();
    } catch (err) {
      console.error('Summary error:', err);
      setStatusStep('idle');
    } finally {
      setIsSummarizing(false);
    }
  };

  // --- API 3: Clear Session & Wipe Clean Backend/UI ---
  const handleEndSession = async (isIdleTimeout = false) => {
    if (activeAudioPlayerRef.current) {
      activeAudioPlayerRef.current.pause();
    }

    try {
      await fetch(`${API_BASE}/api/clear_session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sessionId,
          files_loaded: uploadedFiles.map((f) => f.name),
          chat_summary: chatSummary,
        }),
      });
    } catch (err) {
      console.error('Clear session error:', err);
    }

    if (isIdleTimeout) {
      alert('💤 Session automatically ended due to inactivity. Great job studying today!');
    }

    setIsSessionActive(false);
    setIsLibraryCollapsed(false);
    setSessionId(null);
    setUploadedFiles([]);
    setMessages([]);
    setChatHistory([]);
    setChatSummary('');
    setTypedQuestion('');
    setStatusStep('idle');
    setSpeakingId(null);
  };

  // Keep latest handleEndSession reference synced for the timer interval
  useEffect(() => {
    endSessionFnRef.current = handleEndSession;
  });

  // --- File Upload (Enforces max file count & max size in KB) ---
  const handleFileUpload = async (event) => {
    if (!isSessionActive) return;
    const file = event.target.files?.[0];
    if (!file) return;

    const resetInput = () => {
      event.target.value = '';
    };

    if (ingestMode === 'insert' && uploadedFiles.length >= MAX_PDF_FILES) {
      alert(`Maximum of ${MAX_PDF_FILES} PDFs allowed per session.`);
      resetInput();
      return;
    }

    if (file.size > MAX_PDF_SIZE_BYTES) {
      const fileSizeKb = Math.round(file.size / 1024);
      alert(
        `"${file.name}" is ${fileSizeKb} KB, which exceeds the ${MAX_PDF_SIZE_KB} KB limit per PDF.`
      );
      resetInput();
      return;
    }

    resetIdleTimer();
    setIsUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    formData.append('mode', ingestMode);
    formData.append('session_id', sessionId);

    try {
      const res = await fetch(`${API_BASE}/api/ingest-rag`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();

      if (data.status === 'success') {
        const newEntry = { id: Date.now(), name: file.name, status: 'Ready' };
        setUploadedFiles((prev) =>
          ingestMode === 'overwrite' ? [newEntry] : [newEntry, ...prev]
        );
        if (ingestMode === 'overwrite') {
          setChatHistory([]);
        }
      }
    } catch (err) {
      alert('Could not upload PDF. Make sure FastAPI is running on port 8000.');
    } finally {
      setIsUploading(false);
      resetIdleTimer();
      resetInput();
    }
  };

  // --- Browser Text-to-Speech (Receives Audio File/Blob from Backend) ---
  const triggerSpeak = async (text, msgId) => {
    if (!text) return;
    resetIdleTimer();

    // Stop any existing playback before starting new audio
    if (activeAudioPlayerRef.current) {
      activeAudioPlayerRef.current.pause();
      activeAudioPlayerRef.current = null;
    }

    setSpeakingId(msgId);
    try {
      const res = await fetch(`${API_BASE}/api/speak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, session_id: sessionId }),
      });

      if (!res.ok) throw new Error('TTS request failed');

      const audioBlob = await res.blob();
      const audioUrl = URL.createObjectURL(audioBlob);
      const audio = new Audio(audioUrl);
      activeAudioPlayerRef.current = audio;

      audio.onended = () => {
        URL.revokeObjectURL(audioUrl);
        setSpeakingId(null);
        activeAudioPlayerRef.current = null;
        resetIdleTimer();
      };

      audio.onerror = () => {
        URL.revokeObjectURL(audioUrl);
        setSpeakingId(null);
        activeAudioPlayerRef.current = null;
      };

      await audio.play();
    } catch (err) {
      console.error('TTS playback error:', err);
      setSpeakingId(null);
    }
  };

  // --- RAG Q&A ---
  const submitQuestionToRag = async (questionText, sourceLabel) => {
    if (!isSessionActive || !questionText.trim()) return;
    resetIdleTimer();

    const kidMsg = {
      id: Date.now(),
      sender: 'kid',
      question: questionText,
      source: sourceLabel,
    };
    setMessages((prev) => [...prev, kidMsg]);

    // Handling unclear audio scenario before making any API call
    if (questionText.trim().toLowerCase() === '[could not understand the audio clearly, please come again]') {
      const tutorMsgId = Date.now() + 1;
      const retryReply = "couldn't catch that! Could you please say it again a little more clearly?";

      setMessages((prev) => [
        ...prev,
        {
          id: tutorMsgId,
          sender: 'tutor',
          answer: retryReply,
        },
      ]);
      setStatusStep('idle');
      resetIdleTimer();

      await triggerSpeak(retryReply, tutorMsgId);
      return;
    }

    setStatusStep('thinking');

    try {
      const res = await fetch(`${API_BASE}/api/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: sessionId,
          question: questionText,
          chat_history: chatHistory,
        }),
      });
      const data = await res.json();

      if (Array.isArray(data.chat_history)) {
        setChatHistory(data.chat_history);
      }

      const tutorMsgId = Date.now() + 1;
      const tutorMsg = {
        id: tutorMsgId,
        sender: 'tutor',
        answer: data.answer,
      };
      setMessages((prev) => [...prev, tutorMsg]);
      setStatusStep('idle');
      resetIdleTimer();

      await triggerSpeak(data.answer, tutorMsgId);
    } catch (err) {
      setStatusStep('idle');
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          sender: 'tutor',
          answer: 'Oops! I could not reach my brain on port 8000. Is the server running?',
        },
      ]);
    }
  };

  // --- Browser Voice Recording Flow (Records in Browser -> Sends Audio File to /api/listen) ---
  const stopRecordingAndSend = () => {
    if (recordingTimeoutRef.current) {
      clearTimeout(recordingTimeoutRef.current);
      recordingTimeoutRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleVoiceAsk = async () => {
    if (!isSessionActive) return;

    // If already recording, clicking again stops and sends immediately
    if (statusStep === 'listening') {
      stopRecordingAndSend();
      return;
    }

    if (statusStep !== 'idle') return;
    resetIdleTimer();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = async () => {
        // Release browser microphone hardware indicator
        stream.getTracks().forEach((track) => track.stop());

        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const formData = new FormData();
        formData.append('audio', audioBlob, 'question.webm');
        formData.append('session_id', sessionId);

        setStatusStep('thinking');
        try {
          const res = await fetch(`${API_BASE}/api/listen`, {
            method: 'POST',
            body: formData,
          });
          const data = await res.json();

          if (data.transcription) {
            await submitQuestionToRag(data.transcription, 'Voice Question');
          } else {
            setStatusStep('idle');
            resetIdleTimer();
          }
        } catch (err) {
          setStatusStep('idle');
          alert('Audio upload error. Check your FastAPI server.');
        }
      };

      mediaRecorder.start();
      setStatusStep('listening');

      // Safety auto-stop after 10 seconds if user doesn't click Stop manually
      recordingTimeoutRef.current = setTimeout(() => {
        stopRecordingAndSend();
      }, 10000);
    } catch (err) {
      setStatusStep('idle');
      alert('Microphone permission denied or no microphone found in browser.');
    }
  };

  // --- Typed Flow ---
  const handleTypedSubmit = async (e) => {
    e.preventDefault();
    if (!isSessionActive || !typedQuestion.trim() || statusStep !== 'idle') return;
    const q = typedQuestion;
    setTypedQuestion('');
    await submitQuestionToRag(q, 'Typed Question');
  };

  // Highlight timer in warning style when under 2 minutes of inactivity remain
  const isIdleWarning = idleTimeRemaining <= 2 * 60 * 1000;
  const hasReachedMaxFiles = isSessionActive && ingestMode === 'insert' && uploadedFiles.length >= MAX_PDF_FILES;

  return (
    <div className="app-shell">
      {/* Sleek Top Header with Inline Session Controls */}
      <header className="top-bar">
        <div className="brand">
          <span className="brand-badge" aria-hidden="true">🦉</span>
          <div>
            <h1>BuddyTutor</h1>
            <p>
              {isSessionActive
                ? `Hello, ${kidNameInput || 'Friend'}! Ready to learn.`
                : 'Your friendly homework helper'}
            </p>
          </div>
        </div>

        {/* Right Side of Header: Start Session Form OR Active Timer/Controls */}
        <div className="header-scroll-group">
          {!isSessionActive ? (
            <form className="inline-session-form" onSubmit={handleStartSession}>
              <input
                type="text"
                className="inline-name-input"
                placeholder="Your name (optional)..."
                value={kidNameInput}
                onChange={(e) => setKidNameInput(e.target.value)}
                aria-label="Student name"
              />
              <button
                type="submit"
                className="start-session-pill-btn"
                disabled={isCreatingSession}
              >
                {isCreatingSession ? 'Starting...' : '🚀 Start Session'}
              </button>
            </form>
          ) : (
            <div className="header-actions">
              <div
                className={`timer-pill ${isIdleWarning ? 'timer-warning' : ''}`}
                title="Resets whenever you interact with the app"
              >
                💤 Idle in {formatTimeLeft(idleTimeRemaining)}
              </div>
              <button
                type="button"
                className="summarize-btn"
                onClick={() => triggerChatSummary(false)}
                disabled={isSummarizing}
              >
                {isSummarizing ? 'Saving...' : '📝 Summarize'}
              </button>
              <button
                type="button"
                className="end-session-btn"
                onClick={() => handleEndSession(false)}
              >
                End Session ✕
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Rotating Minimalistic Ad/Course Ticker */}
      <AdTicker />

      {/* Main Two-Column Workspace */}
      <main className={`workspace ${isSessionActive && isLibraryCollapsed ? 'workspace--chat-active' : ''}`}>
        {/* Left Panel: PDF Upload & File Tracker */}
        <aside
          className={`library-panel ${!isSessionActive ? 'panel-locked' : ''} ${
            isSessionActive && isLibraryCollapsed ? 'library-panel--collapsed' : ''
          }`}
        >
          <div className="panel-top">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
              <h2>📚 Study Materials</h2>
              {isSessionActive && (
                <button
                  type="button"
                  onClick={() => setIsLibraryCollapsed((prev) => !prev)}
                  title={isLibraryCollapsed ? 'Expand Study Materials' : 'Collapse Study Materials'}
                  style={{
                    background: '#f1f5f9',
                    color: '#475569',
                    border: '1px solid #cbd5e1',
                    borderRadius: '6px',
                    padding: '2px 7px',
                    fontSize: '0.72rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  {isLibraryCollapsed ? '▶' : '◀'}
                </button>
              )}
            </div>
            <p className="panel-hint">
              Upload up to {MAX_PDF_FILES} PDFs
            </p>

            {/* Insert vs Overwrite Mode Selector */}
            <div style={{ display: 'flex', gap: '8px', fontSize: '0.8rem' }}>
              <button
                type="button"
                onClick={() => setIngestMode('insert')}
                disabled={!isSessionActive}
                style={{
                  flex: 1,
                  padding: '6px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  background: ingestMode === 'insert' ? '#eef2ff' : '#fff',
                  color: ingestMode === 'insert' ? '#4f46e5' : '#64748b',
                  fontWeight: 600,
                  cursor: isSessionActive ? 'pointer' : 'not-allowed',
                }}
              >
                + Append
              </button>
              <div className="coming-soon-wrapper" data-tooltip="Feature coming soon">
                <button
                  type="button"
                  disabled={true}
                  style={{
                    width: '100%',
                    padding: '6px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    background: '#f1f5f9',
                    color: '#94a3b8',
                    fontWeight: 600,
                    cursor: 'not-allowed',
                  }}
                >
                  ↻ Overwrite - NA
                </button>
              </div>
            </div>

            <label
              className={`upload-box ${
                !isSessionActive || hasReachedMaxFiles ? 'disabled-box' : ''
              }`}
            >
              <input
                type="file"
                accept=".pdf"
                onChange={handleFileUpload}
                disabled={!isSessionActive || isUploading || hasReachedMaxFiles}
                hidden
              />
              <span className="upload-icon" aria-hidden="true">
                {isUploading ? '⏳' : '📄'}
              </span>
              <span className="upload-title">
                {isUploading
                  ? 'Reading PDF...'
                  : hasReachedMaxFiles
                  ? `Limit Reached (${MAX_PDF_FILES} PDFs)`
                  : 'Tap to Add PDF'}
              </span>
              <span className="upload-sub">
                {!isSessionActive
                  ? 'Start session above to upload'
                  : hasReachedMaxFiles
                  ? `Max ${MAX_PDF_FILES} PDFs per session`
                  : `Max ${MAX_PDF_SIZE_KB} KB • Mode: ${ingestMode === 'insert' ? 'Append' : 'Replace'}`}
              </span>
            </label>
          </div>

          {/* Scrollable File List */}
          <div className="file-list-section">
            <h3>
              Uploaded Files ({uploadedFiles.length}/{MAX_PDF_FILES})
            </h3>
            <ul className="file-list">
              {uploadedFiles.length === 0 ? (
                <li className="file-item" style={{ color: '#94a3b8', fontSize: '0.82rem' }}>
                  No PDFs loaded in this session.
                </li>
              ) : (
                uploadedFiles.map((file) => (
                  <li key={file.id} className="file-item">
                    <span className="file-icon" aria-hidden="true">📘</span>
                    <span
                      className="file-name"
                      data-full-name={file.name}
                      title={file.name}
                      tabIndex={0}
                    >
                      {file.name}
                    </span>
                    <span className="file-badge">{file.status}</span>
                  </li>
                ))
              )}
            </ul>
          </div>
        </aside>

        {/* Right Panel: Scrollable Q&A Chat + Fixed Input Dock */}
        <section className="chat-panel">
          <div className="messages-area">
            {!isSessionActive ? (
              <div className="session-prompt-banner">
                <div className="prompt-owl" aria-hidden="true">🦉</div>
                <h3>Ready to start your study session?</h3>
                <p>
                  Enter your name in the top bar (optional) and click{' '}
                  <strong>🚀 Start Session</strong> to unlock PDF uploads, voice Q&A, and your AI tutor.
                </p>
                <button
                  type="button"
                  className="start-session-pill-btn"
                  onClick={() => handleStartSession()}
                  disabled={isCreatingSession}
                >
                  {isCreatingSession ? 'Starting...' : '🚀 Start Session Now'}
                </button>
              </div>
            ) : (
              messages.map((item) =>
                item.sender === 'kid' ? (
                  <div key={item.id} className="bubble-row kid-row">
                    <div className="bubble kid-bubble">
                      <span className="bubble-tag">{item.source}</span>
                      <p>{item.question}</p>
                    </div>
                  </div>
                ) : (
                  <div key={item.id} className="bubble-row tutor-row">
                    <div className="tutor-avatar" aria-hidden="true">🦉</div>
                    <div className="bubble tutor-bubble">
                      <div className="tutor-header">
                        <span className="bubble-tag">Tutor Answer</span>
                        <button
                          type="button"
                          className="replay-audio-btn"
                          onClick={() => triggerSpeak(item.answer, item.id)}
                          disabled={speakingId === item.id}
                        >
                          🔊 {speakingId === item.id ? 'Speaking...' : 'Read Aloud'}
                        </button>
                      </div>
                      <p>{item.answer}</p>
                    </div>
                  </div>
                )
              )
            )}

            {statusStep === 'thinking' && (
              <div className="bubble-row tutor-row">
                <div className="tutor-avatar" aria-hidden="true">🦉</div>
                <div className="bubble tutor-bubble">
                  <p style={{ color: '#64748b', fontStyle: 'italic' }}>
                    Thinking about your question...
                  </p>
                </div>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>

          {/* Fixed Bottom Input Controls */}
          <div className={`input-dock ${!isSessionActive ? 'panel-locked' : ''}`}>
            <div className="voice-controls">
              <button
                type="button"
                className="mic-button"
                onClick={handleVoiceAsk}
                disabled={!isSessionActive || statusStep === 'thinking'}
                style={{
                  background: statusStep === 'listening' ? '#dc2626' : undefined,
                }}
              >
                <span className="mic-icon" aria-hidden="true">
                  {statusStep === 'listening' ? '🔴' : '🎙️'}
                </span>
                <span>
                  {!isSessionActive
                    ? 'Start a session to ask with voice'
                    : statusStep === 'listening'
                    ? 'Listening... Click to Stop & Send'
                    : statusStep === 'thinking'
                    ? 'Tutor is thinking...'
                    : 'Press & Ask with Voice'}
                </span>
              </button>
            </div>

            <div className="divider-label">
              <span>or type your question below</span>
            </div>

            <form className="text-input-bar" onSubmit={handleTypedSubmit}>
              <input
                type="text"
                value={typedQuestion}
                onChange={(e) => setTypedQuestion(e.target.value)}
                placeholder={
                  isSessionActive
                    ? 'Type a question about your PDF...'
                    : 'Start a session first to type questions...'
                }
                disabled={!isSessionActive || statusStep !== 'idle'}
                aria-label="Type a question"
              />
              <button
                type="submit"
                className="send-button"
                disabled={!isSessionActive || statusStep !== 'idle' || !typedQuestion.trim()}
              >
                Ask ✨
              </button>
            </form>
          </div>
        </section>
      </main>

      {/* Left-edge tab to reopen Study Materials whenever collapsed */}
      {isSessionActive && isLibraryCollapsed && (
        <button
          type="button"
          className="library-reopen-tab"
          onClick={() => setIsLibraryCollapsed(false)}
          aria-label="Open Study Materials"
        >
          📚 Materials
        </button>
      )}
    </div>
  );
}

export default TutorAppSkin;