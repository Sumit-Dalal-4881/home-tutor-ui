import React, { useState, useRef, useEffect, useCallback } from 'react';
import mermaid from 'mermaid';
import './App.css';

// const API_BASE = 'http://localhost:8000';
const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/$/, '');
const IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes inactivity timeout
const SUMMARY_POLL_INTERVAL_MS = 3000;

// Configurable PDF upload limits (in KB and count per session) via Vite env vars
const DEFAULT_MAX_PDF_SIZE_KB = 100; // 10,000 KB (~10 MB)
const DEFAULT_MAX_PDF_FILES = 2; // Max 2 PDFs per session

// Configuration for Summary and QUestion Regeneration Retires
const MAX_SUMMARY_REGENERATIONS = 1;
const MAX_QUESTION_REGENERATIONS = 1;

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

let mermaidInitialized = false;
function ensureMermaidInitialized() {
  if (mermaidInitialized) return;
  try {
    mermaid.initialize({
      startOnLoad: false,
      theme: 'default',
      securityLevel: 'loose',
    });
    mermaidInitialized = true;
  } catch (err) {
    console.warn('Mermaid initialize warning:', err);
  }
}

function normalizeNodeKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// Error Boundary so a runtime error never causes a blank white screen
class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || String(error) || 'Unexpected UI error',
    };
  }

  componentDidCatch(error, info) {
    console.error('UI ErrorBoundary caught:', error, info);
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            background: '#f4f7fb',
            color: '#1e293b',
            fontFamily: 'system-ui, sans-serif',
          }}
        >
          <div
            style={{
              maxWidth: '520px',
              width: '100%',
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '16px',
              padding: '24px',
              boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
            }}
          >
            <h2 style={{ marginBottom: '8px', color: '#dc2626' }}>UI Render Error Caught</h2>
            <p style={{ fontSize: '0.9rem', color: '#475569', marginBottom: '14px' }}>
              Something threw an error during rendering instead of crashing to a blank screen:
            </p>
            <pre
              style={{
                background: '#f8fafc',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                padding: '12px',
                fontSize: '0.8rem',
                overflowX: 'auto',
                marginBottom: '16px',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {this.state.errorMessage}
            </pre>
            <button
              type="button"
              onClick={this.handleReset}
              style={{
                background: '#4f46e5',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                padding: '8px 16px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Recover UI
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Mermaid Mind Map Renderer Component with Click-to-Speak on Nodes
function MermaidDiagram({
  chart,
  concepts = [],
  edges = [],
  activeConceptId = null,
  onNodeClick,
}) {
  const [svg, setSvg] = useState('');
  const [renderError, setRenderError] = useState(null);
  const [tooltip, setTooltip] = useState(null);
  const containerRef = useRef(null);
  const clickTimerRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    if (!chart || typeof chart !== 'string' || !chart.trim()) {
      setSvg('');
      setRenderError(null);
      return;
    }

    ensureMermaidInitialized();

    const renderChart = async () => {
      try {
        const uniqueId = `mermaid-map-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
        const result = await mermaid.render(uniqueId, chart.trim());
        const renderedSvg = typeof result === 'string' ? result : result?.svg;
        if (!cancelled && renderedSvg) {
          setSvg(renderedSvg);
          setRenderError(null);
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Mermaid render error:', err);
          setSvg('');
          setRenderError('Could not render mind map diagram.');
        }
      }
    };

    renderChart();
    return () => {
      cancelled = true;
    };
  }, [chart]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !svg) return;

    const cleanups = [];
    const nodeElements = Array.from(container.querySelectorAll('g.node'));
    const edgeElements = Array.from(container.querySelectorAll('g.edgeLabel, path.flowchart-link'));

    const resolveConceptForElement = (el) => {
      const rawDomId = (el.getAttribute('id') || '').replace(/^flowchart-/, '');
      const domNorm = normalizeNodeKey(rawDomId);
      const labelText = (el.textContent || '').trim();
      const labelNorm = normalizeNodeKey(labelText);

      let matched = (concepts || []).find((c) => {
        const cid = String(c.id || '');
        const cNorm = normalizeNodeKey(cid);
        return (
          domNorm === normalizeNodeKey(`n_${cid}`) ||
          domNorm === cNorm ||
          domNorm.startsWith(`${normalizeNodeKey(`n_${cid}`)}_`)
        );
      });

      if (!matched && labelNorm) {
        matched = (concepts || []).find((c) => {
          const titleNorm = normalizeNodeKey(c.label);
          return titleNorm && (labelNorm.includes(titleNorm) || titleNorm.includes(labelNorm));
        });
      }

      if (matched) return matched;
      if (labelText) {
        return {
          id: rawDomId || labelNorm,
          label: labelText,
          explanation: `${labelText} is a central topic in this study summary.`,
          unique_example: '',
        };
      }
      return null;
    };

    const resolveEdgeForElement = (el, index) => {
      const labelText = (el.textContent || '').trim();
      const labelNorm = normalizeNodeKey(labelText);

      let matched = null;
      if (labelNorm) {
        matched = (edges || []).find((edge) => {
          const relNorm = normalizeNodeKey(edge.relation_label);
          return relNorm && (relNorm.includes(labelNorm) || labelNorm.includes(relNorm));
        });
      }
      if (!matched && edges[index]) {
        matched = edges[index];
      }
      if (!matched) return null;

      const srcNode = (concepts || []).find((c) => c.id === matched.source_id);
      const tgtNode = (concepts || []).find((c) => c.id === matched.target_id);
      return {
        title: `${srcNode?.label || matched.source_id} → ${tgtNode?.label || matched.target_id}`,
        body: matched.relation_label || labelText || 'Related concepts',
        example: tgtNode?.unique_example || srcNode?.unique_example || '',
      };
    };

    const showTooltip = (evt, data) => {
      const tooltipWidth = Math.min(280, window.innerWidth - 24);
      const x = Math.min(evt.clientX + 14, window.innerWidth - tooltipWidth - 12);
      const y = Math.min(evt.clientY + 14, window.innerHeight - 140);
      setTooltip({ x: Math.max(12, x), y: Math.max(12, y), ...data });
    };

    const hideTooltip = () => setTooltip(null);

    // Node click + hover
    nodeElements.forEach((el) => {
      el.classList.add('clickable-mermaid-node');
      const matched = resolveConceptForElement(el);
      if (activeConceptId && matched && matched.id === activeConceptId) {
        el.classList.add('mermaid-node--active');
      } else {
        el.classList.remove('mermaid-node--active');
      }

      // const handleClick = (evt) => {
      //   evt.stopPropagation();
      //   if (matched && typeof onNodeClick === 'function') onNodeClick(matched);
      // };
      const handleSingleClick = (evt) => {
        evt.stopPropagation();
        if (!matched) return;

        const rect = container.getBoundingClientRect();
        const x = Math.min(
          Math.max(12, (evt.clientX || rect.left + 40) + 12),
          window.innerWidth - 292
        );
        const y = Math.min(
          Math.max(12, (evt.clientY || rect.top + 40) + 12),
          window.innerHeight - 160
        );

        setSelectedConceptId?.(matched.id || null);
        setTooltip({
          x,
          y,
          title: matched.label,
          body: matched.explanation,
          example: matched.unique_example || '',
          pinned: true,
        });

        if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
        clickTimerRef.current = setTimeout(() => {
          clickTimerRef.current = null;
        }, 260);
      };
      const handleDoubleClick = (evt) => {
        evt.stopPropagation();
        if (!matched) return;
        if (clickTimerRef.current) {
          clearTimeout(clickTimerRef.current);
          clickTimerRef.current = null;
        }
        if (typeof onNodeClick === 'function') {
          onNodeClick(matched);
        }
      };
      const handleMove = (evt) => {
        if (!matched) return;
        showTooltip(evt, {
          title: matched.label,
          body: matched.explanation,
          example: matched.unique_example || '',
        });
      };

      // el.addEventListener('click', handleClick);
      el.addEventListener('click', handleSingleClick);
      el.addEventListener('dblclick', handleDoubleClick);
      el.addEventListener('mousemove', handleMove);
      el.addEventListener('mouseleave', hideTooltip);
      cleanups.push(() => {
        // el.removeEventListener('click', handleClick);
        el.removeEventListener('click', handleSingleClick);
        el.removeEventListener('dblclick', handleDoubleClick);
        el.removeEventListener('mousemove', handleMove);
        el.removeEventListener('mouseleave', hideTooltip);
      });
    });

    // Edge hover + single-click pin + double-click speak
    edgeElements.forEach((el, idx) => {
      const labelGroup = el.closest?.('g.edgeLabel');
      (labelGroup || el).classList.add('hoverable-mermaid-edge');

      const edgeInfo = resolveEdgeForElement(el, idx);
      if (!edgeInfo) return;

      const handleMove = (evt) => {
        showTooltip(evt, edgeInfo);
      };

      const handleEdgeClick = (evt) => {
        evt.stopPropagation();
        const rect = container.getBoundingClientRect();
        const clientX = evt.clientX || rect.left + 40;
        const clientY = evt.clientY || rect.top + 40;
        const tooltipWidth = Math.min(280, window.innerWidth - 24);
        const x = Math.min(Math.max(12, clientX + 12), window.innerWidth - tooltipWidth - 12);
        const y = Math.min(Math.max(12, clientY + 12), window.innerHeight - 160);

        setTooltip({
          x,
          y,
          ...edgeInfo,
          pinned: true,
        });
      };

      // const handleEdgeDoubleClick = (evt) => {
      //   evt.stopPropagation();
      //   if (typeof triggerSpeak !== 'function') return;
      //   const speechText = [
      //     edgeInfo.body,
      //     edgeInfo.example ? `Example: ${edgeInfo.example}` : '',
      //   ]
      //     .filter(Boolean)
      //     .join('. ');
      //   triggerSpeak(speechText, `edge_${idx}`);
      // };

      el.addEventListener('mousemove', handleMove);
      el.addEventListener('mouseleave', hideTooltip);
      el.addEventListener('click', handleEdgeClick);
      // el.addEventListener('dblclick', handleEdgeDoubleClick);
      cleanups.push(() => {
        el.removeEventListener('mousemove', handleMove);
        el.removeEventListener('mouseleave', hideTooltip);
        el.removeEventListener('click', handleEdgeClick);
        // el.removeEventListener('dblclick', handleEdgeDoubleClick);
      });
    });

    return () => {
      cleanups.forEach((fn) => fn());
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
    };
  }, [svg, concepts, edges, activeConceptId, onNodeClick]);

  if (!chart || typeof chart !== 'string' || !chart.trim()) return null;

  if (renderError) {
    return (
      <div className="mermaid-fallback">
        <p>{renderError}</p>
        <pre>{chart}</pre>
      </div>
    );
  }

  if (!svg) return <div className="mermaid-canvas">Rendering mind map...</div>;

  return (
    <div className="mermaid-wrapper" onClick={() => setTooltip(null)}>
      <div
        ref={containerRef}
        className="mermaid-canvas"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      {tooltip && (
        <div
          className="graph-hover-tooltip"
          onClick={(e) => e.stopPropagation()}
          style={{ left: `${tooltip.x}px`, top: `${tooltip.y}px` }}
          role="tooltip"
        >
          <div className="graph-hover-tooltip-title">{tooltip.title}</div>
          {tooltip.body && <p className="graph-hover-tooltip-body">{tooltip.body}</p>}
          {tooltip.example && (
            <p className="graph-hover-tooltip-example">
              <strong>Example:</strong> {tooltip.example}
            </p>
          )}
        </div>
      )}
    </div>
  );
}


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

  useEffect(() => {
    let isMounted = true;
    fetch(`${API_BASE}/api/get_ads`)
      .then((res) => res.json())
      .then((data) => {
        if (isMounted && data && Array.isArray(data.ads) && data.ads.length > 0) {
          setAds(data.ads);
        }
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (ads.length === 0) return;
    const currentAd = ads[currentIndex] || ads[0];
    const timer = setTimeout(() => {
      setCurrentIndex((prev) => (prev + 1) % ads.length);
    }, currentAd?.interval || 8000);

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
  const [statusStep, setStatusStep] = useState('idle');
  const [speakingId, setSpeakingId] = useState(null);
  const [isSummarizing, setIsSummarizing] = useState(false);

  // Document Summarization (Mind Map) States
  const [docSummaryStatus, setDocSummaryStatus] = useState('idle');
  const [docSummaryData, setDocSummaryData] = useState(null);
  const [docSummaryError, setDocSummaryError] = useState('');
  const [showDocSummaryView, setShowDocSummaryView] = useState(false);
  const [selectedConceptId, setSelectedConceptId] = useState(null);

  // Question Generation States (Simple, Medium, Very Conceptual)
  const [questionsStatus, setQuestionsStatus] = useState('idle');
  const [questionsData, setQuestionsData] = useState(null);
  const [questionsError, setQuestionsError] = useState('');
  const [showQuestionsView, setShowQuestionsView] = useState(false);
  const [revealedAnswers, setRevealedAnswers] = useState({});

  // Left Study Materials Panel collapse state while chatting
  const [isLibraryCollapsed, setIsLibraryCollapsed] = useState(false);

  const messagesAreaRef = useRef(null);
  const chatEndRef = useRef(null);
  const lastActivityRef = useRef(Date.now());
  const endSessionFnRef = useRef(null);
  const summaryPollRef = useRef(null);
  const questionsPollRef = useRef(null);

  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordingTimeoutRef = useRef(null);
  const activeAudioPlayerRef = useRef(null);

  const resetIdleTimer = useCallback(() => {
    lastActivityRef.current = Date.now();
    setIdleTimeRemaining(IDLE_TIMEOUT_MS);
  }, []);

  const stopSummaryPolling = useCallback(() => {
    if (summaryPollRef.current) {
      clearInterval(summaryPollRef.current);
      summaryPollRef.current = null;
    }
  }, []);

  const stopQuestionsPolling = useCallback(() => {
    if (questionsPollRef.current) {
      clearInterval(questionsPollRef.current);
      questionsPollRef.current = null;
    }
  }, []);

  const [summaryRegenCount, setSummaryRegenCount] = useState(0);
  const [questionRegenCount, setQuestionRegenCount] = useState(0);

  // Logic for Speak controlling i.e. to stop the speaking once needed
  const speakRequestSeqRef = useRef(0);
  const speakAbortControllerRef = useRef(null);
  const isSessionActiveRef = useRef(isSessionActive);
  const sessionIdRef = useRef(sessionId);

  useEffect(() => {
    isSessionActiveRef.current = isSessionActive;
    sessionIdRef.current = sessionId;
  }, [isSessionActive, sessionId]);

  const stopSpeaking = useCallback(() => {
    speakRequestSeqRef.current += 1;

    if (speakAbortControllerRef.current) {
      speakAbortControllerRef.current.abort();
      speakAbortControllerRef.current = null;
    }

    if (activeAudioPlayerRef.current) {
      const player = activeAudioPlayerRef.current;
      activeAudioPlayerRef.current = null;
      player.pause();
      player.currentTime = 0;
      if (player.dataset?.blobUrl) {
        URL.revokeObjectURL(player.dataset.blobUrl);
      }
    }

    setSpeakingId(null);
  }, []);

  // useEffect(() => {
  //   if (
  //     isSessionActive &&
  //     (messages.length > 1 || statusStep !== 'idle' || showDocSummaryView || showQuestionsView)
  //   ) {
  //     setIsLibraryCollapsed(true);
  //   }
  // }, [isSessionActive, messages.length, statusStep, showDocSummaryView, showQuestionsView]);

  useEffect(() => {
    if (isSessionActive && (showDocSummaryView || showQuestionsView)) {
      setIsLibraryCollapsed(true);
    }
  }, [isSessionActive, showDocSummaryView, showQuestionsView]);
  
  useEffect(() => {
    if (showDocSummaryView || showQuestionsView) {
      if (messagesAreaRef.current) {
        messagesAreaRef.current.scrollTop = 0;
      }
    } else {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, statusStep, showDocSummaryView, showQuestionsView]);

  useEffect(() => {
    return () => {
      stopSummaryPolling();
      stopQuestionsPolling();
      if (recordingTimeoutRef.current) clearTimeout(recordingTimeoutRef.current);
      if (activeAudioPlayerRef.current) {
        activeAudioPlayerRef.current.pause();
      }
    };
  }, [stopSummaryPolling, stopQuestionsPolling]);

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

  useEffect(() => {
    if (!isSessionActive) return;

    const interval = setInterval(() => {
      const idleElapsed = Date.now() - lastActivityRef.current;
      const left = IDLE_TIMEOUT_MS - idleElapsed;

      if (left <= 0) {
        clearInterval(interval);
        if (endSessionFnRef.current) {
          endSessionFnRef.current(true);
        }
      } else {
        setIdleTimeRemaining(left);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [isSessionActive]);

  const formatTimeLeft = (ms) => {
    const totalSecs = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const handleStartSession = async (e) => {
    if (e) e.preventDefault();
    setIsCreatingSession(true);
    stopSummaryPolling();
    stopQuestionsPolling();
    setSummaryRegenCount(0);
    setQuestionRegenCount(0);

    try {
      const res = await fetch(`${API_BASE}/api/create_session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kid_name: kidNameInput || 'Buddy' }),
      });
      const data = await res.json();

      const newSessionId = data?.session_id || `session_${Date.now()}`;
      setSessionId(newSessionId);
      resetIdleTimer();
      setIsSessionActive(true);
      setIsLibraryCollapsed(false);
      setDocSummaryStatus('idle');
      setDocSummaryData(null);
      setDocSummaryError('');
      setShowDocSummaryView(false);
      setSelectedConceptId(null);
      setQuestionsStatus('idle');
      setQuestionsData(null);
      setQuestionsError('');
      setShowQuestionsView(false);
      setRevealedAnswers({});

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
      setDocSummaryStatus('idle');
      setDocSummaryData(null);
      setDocSummaryError('');
      setShowDocSummaryView(false);
      setSelectedConceptId(null);
      setQuestionsStatus('idle');
      setQuestionsData(null);
      setQuestionsError('');
      setShowQuestionsView(false);
      setRevealedAnswers({});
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

  const triggerChatSummary = async () => {
    resetIdleTimer();
    if (chatHistory.length === 0 && uploadedFiles.length === 0) return;
    setShowDocSummaryView(false);
    setShowQuestionsView(false);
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
      setChatSummary(data?.chat_summary || '');

      const tutorMsgId = Date.now() + 1;
      setMessages((prev) => [
        ...prev,
        {
          id: tutorMsgId,
          sender: 'tutor',
          answer: data?.chat_summary || 'Summary unavailable.',
        },
      ]);
      setStatusStep('idle');
      resetIdleTimer();
    } catch (err) {
      console.error('Summary error:', err);
      setStatusStep('idle');
    } finally {
      setIsSummarizing(false);
    }
  };

  const pollDocSummaryStatus = useCallback(
    (activeSessionId, onReadyCallback = null) => {
      stopSummaryPolling();

      const checkStatus = async () => {
        try {
          const res = await fetch(
            `${API_BASE}/api/doc_summary/status/${encodeURIComponent(activeSessionId)}`
          );
          if (!res.ok) throw new Error('Status check failed');
          const data = await res.json();

          if (data?.status === 'ready' && data?.data) {
            stopSummaryPolling();
            setDocSummaryData(data.data);
            setDocSummaryStatus('ready');
            setDocSummaryError('');
            resetIdleTimer();
            if (typeof onReadyCallback === 'function') {
              onReadyCallback(data.data);
            }
          } else if (data?.status === 'error') {
            stopSummaryPolling();
            setDocSummaryStatus('error');
            setDocSummaryError(data?.error || 'Document summarization failed.');
          }
        } catch (err) {
          console.error('Doc summary poll error:', err);
        }
      };

      summaryPollRef.current = setInterval(checkStatus, SUMMARY_POLL_INTERVAL_MS);
    },
    [resetIdleTimer, stopSummaryPolling]
  );

  const startDocSummaryJob = useCallback(
    async (activeSessionId, filesList, onReadyCallback = null) => {
      setDocSummaryStatus('in_progress');
      setDocSummaryError('');

      try {
        const res = await fetch(`${API_BASE}/api/doc_summary/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: activeSessionId,
            files: filesList,
          }),
        });

        if (!res.ok) throw new Error('Failed to start document summary');
        const data = await res.json();

        if (data?.status === 'ready' && data?.data) {
          setDocSummaryData(data.data);
          setDocSummaryStatus('ready');
          if (typeof onReadyCallback === 'function') {
            onReadyCallback(data.data);
          }
        } else {
          pollDocSummaryStatus(activeSessionId, onReadyCallback);
        }
      } catch (err) {
        console.error('Doc summary start error:', err);
        setDocSummaryStatus('error');
        setDocSummaryError('Could not start document summarization. Check backend.');
      }
    },
    [pollDocSummaryStatus]
  );

  const handleRegenerateSummary = async () => {
    if (!isSessionActive || !sessionId || uploadedFiles.length === 0) return;
    if (summaryRegenCount >= MAX_SUMMARY_REGENERATIONS) return;
    resetIdleTimer();
    setSummaryRegenCount((c) => c + 1);
    setDocSummaryStatus('in_progress');
    setDocSummaryData(null);
    setDocSummaryError('');
    await fetch(`${API_BASE}/api/doc_summary/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        files: uploadedFiles.map((f) => f.name),
        force_regenerate: true,
      }),
    });
    pollDocSummaryStatus(sessionId);
  };

  const handleDocSummaryButtonClick = async () => {
    if (!isSessionActive || !sessionId) return;
    resetIdleTimer();

    if (docSummaryStatus === 'ready') {
      setShowQuestionsView(false);
      setShowDocSummaryView((prev) => !prev);
      return;
    }

    if (docSummaryStatus === 'in_progress') return;

    if (uploadedFiles.length === 0) {
      alert('Please upload at least one PDF before generating a document summary.');
      return;
    }

    await startDocSummaryJob(
      sessionId,
      uploadedFiles.map((f) => f.name)
    );
  };

  const pollQuestionsStatus = useCallback(
    (activeSessionId) => {
      stopQuestionsPolling();

      const checkStatus = async () => {
        try {
          const res = await fetch(
            `${API_BASE}/api/questions/status/${encodeURIComponent(activeSessionId)}`
          );
          if (!res.ok) throw new Error('Questions status check failed');
          const data = await res.json();

          if (data?.status === 'ready' && data?.data) {
            stopQuestionsPolling();
            setQuestionsData(data.data);
            setQuestionsStatus('ready');
            setQuestionsError('');
            resetIdleTimer();
          } else if (data?.status === 'error') {
            stopQuestionsPolling();
            setQuestionsStatus('error');
            setQuestionsError(data?.error || 'Question generation failed.');
          }
        } catch (err) {
          console.error('Questions poll error:', err);
        }
      };

      questionsPollRef.current = setInterval(checkStatus, SUMMARY_POLL_INTERVAL_MS);
    },
    [resetIdleTimer, stopQuestionsPolling]
  );

  const triggerQuestionsGeneration = useCallback(
    async (activeSessionId, filesList) => {
      setQuestionsStatus('in_progress');
      setQuestionsError('');
      setRevealedAnswers({});

      try {
        const res = await fetch(`${API_BASE}/api/questions/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: activeSessionId,
            files: filesList,
          }),
        });

        if (!res.ok) throw new Error('Failed to start question generation');
        const data = await res.json();

        if (data?.status === 'ready' && data?.data) {
          setQuestionsData(data.data);
          setQuestionsStatus('ready');
        } else {
          pollQuestionsStatus(activeSessionId);
        }
      } catch (err) {
        console.error('Questions start error:', err);
        setQuestionsStatus('error');
        setQuestionsError('Could not generate questions. Check backend.');
      }
    },
    [pollQuestionsStatus]
  );

  const handleRegenerateQuestions = async () => {
    if (!isSessionActive || !sessionId || uploadedFiles.length === 0) return;
    if (questionRegenCount >= MAX_QUESTION_REGENERATIONS) return;
    resetIdleTimer();
    setQuestionRegenCount((c) => c + 1);
    setQuestionsStatus('in_progress');
    setQuestionsData(null);
    setQuestionsError('');
    setRevealedAnswers({});
    const fileNames = uploadedFiles.map((f) => f.name);
    await fetch(`${API_BASE}/api/questions/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        files: fileNames,
        force_regenerate: true,
      }),
    });
    pollQuestionsStatus(sessionId);
  };

  const handleGenQuestionsButtonClick = async () => {
    if (!isSessionActive || !sessionId) return;
    resetIdleTimer();

    if (questionsStatus === 'ready') {
      setShowDocSummaryView(false);
      setShowQuestionsView((prev) => !prev);
      return;
    }

    if (questionsStatus === 'in_progress' || docSummaryStatus === 'in_progress') return;

    if (uploadedFiles.length === 0) {
      alert('Please upload at least one PDF before generating questions.');
      return;
    }

    const fileNames = uploadedFiles.map((f) => f.name);

    if (docSummaryStatus !== 'ready' || !docSummaryData) {
      setQuestionsStatus('in_progress');
      setQuestionsError('');
      await startDocSummaryJob(sessionId, fileNames, () => {
        triggerQuestionsGeneration(sessionId, fileNames);
      });
      return;
    }

    await triggerQuestionsGeneration(sessionId, fileNames);
  };

  const handleEndSession = async (isIdleTimeout = false) => {
    stopSummaryPolling();
    stopQuestionsPolling();
    setSummaryRegenCount(0);
    setQuestionRegenCount(0);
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
    setDocSummaryStatus('idle');
    setDocSummaryData(null);
    setDocSummaryError('');
    setShowDocSummaryView(false);
    setSelectedConceptId(null);
    setQuestionsStatus('idle');
    setQuestionsData(null);
    setQuestionsError('');
    setShowQuestionsView(false);
    setRevealedAnswers({});
  };

  useEffect(() => {
    endSessionFnRef.current = handleEndSession;
  });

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

      if (data?.status === 'success') {
        const newEntry = { id: Date.now(), name: file.name, status: 'Ready' };
        setUploadedFiles((prev) =>
          ingestMode === 'overwrite' ? [newEntry] : [newEntry, ...prev]
        );
        if (ingestMode === 'overwrite') {
          setChatHistory([]);
        }
        stopSummaryPolling();
        stopQuestionsPolling();
        setDocSummaryStatus('idle');
        setDocSummaryData(null);
        setShowDocSummaryView(false);
        setSelectedConceptId(null);
        setQuestionsStatus('idle');
        setQuestionsData(null);
        setShowQuestionsView(false);
      }
    } catch (err) {
      alert('Could not upload PDF. Make sure FastAPI is running on port 8000.');
    } finally {
      setIsUploading(false);
      resetIdleTimer();
      resetInput();
    }
  };

  const triggerSpeak = useCallback(
    async (text, msgId) => {
      if (!text || !isSessionActiveRef.current) return;

      stopSpeaking();
      resetIdleTimer();

      const requestId = ++speakRequestSeqRef.current;
      const targetSessionId = sessionIdRef.current;
      const controller = new AbortController();
      speakAbortControllerRef.current = controller;

      setSpeakingId(msgId);

      try {
        const res = await fetch(`${API_BASE}/api/speak`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, session_id: targetSessionId }),
          signal: controller.signal,
        });

        if (!res.ok) throw new Error('TTS request failed');
        const audioBlob = await res.blob();

        if (
          requestId !== speakRequestSeqRef.current ||
          !isSessionActiveRef.current ||
          sessionIdRef.current !== targetSessionId
        ) {
          return;
        }

        const audioUrl = URL.createObjectURL(audioBlob);
        const audio = new Audio(audioUrl);
        audio.dataset.blobUrl = audioUrl;
        activeAudioPlayerRef.current = audio;

        audio.onended = () => {
          URL.revokeObjectURL(audioUrl);
          if (activeAudioPlayerRef.current === audio) {
            activeAudioPlayerRef.current = null;
          }
          if (requestId === speakRequestSeqRef.current) {
            setSpeakingId(null);
            resetIdleTimer();
          }
        };

        audio.onerror = () => {
          URL.revokeObjectURL(audioUrl);
          if (activeAudioPlayerRef.current === audio) {
            activeAudioPlayerRef.current = null;
          }
          if (requestId === speakRequestSeqRef.current) {
            setSpeakingId(null);
          }
        };

        await audio.play();
      } catch (err) {
        if (err?.name === 'AbortError') return;
        console.error('TTS playback error:', err);
        if (requestId === speakRequestSeqRef.current) {
          setSpeakingId(null);
        }
      } finally {
        if (speakAbortControllerRef.current === controller) {
          speakAbortControllerRef.current = null;
        }
      }
    },
    [resetIdleTimer, stopSpeaking]
  );


  const handleMermaidNodeClick = useCallback(
    (concept) => {
      if (!concept) return;
      setSelectedConceptId(concept.id || null);
      const speechText = [
        concept.label,
        concept.explanation,
        concept.unique_example ? `For example: ${concept.unique_example}` : '',
      ]
        .filter(Boolean)
        .join('. ');
      triggerSpeak(speechText, `node_${concept.id || concept.label}`);
    },
    [triggerSpeak]
  );

  const submitQuestionToRag = async (questionText, sourceLabel) => {
    if (!isSessionActive || !questionText.trim()) return;
    resetIdleTimer();
    setShowDocSummaryView(false);
    setShowQuestionsView(false);
    stopSpeaking();

    const kidMsg = {
      id: Date.now(),
      sender: 'kid',
      question: questionText,
      source: sourceLabel,
    };
    setMessages((prev) => [...prev, kidMsg]);

    if (
      questionText.trim().toLowerCase() ===
      '[could not understand the audio clearly, please come again]'
    ) {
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

      if (Array.isArray(data?.chat_history)) {
        setChatHistory(data.chat_history);
      }

      const tutorMsgId = Date.now() + 1;
      setMessages((prev) => [
        ...prev,
        {
          id: tutorMsgId,
          sender: 'tutor',
          answer: data?.answer || 'No response received.',
        },
      ]);
      setStatusStep('idle');
      resetIdleTimer();

      if (data?.answer) {
        await triggerSpeak(data.answer, tutorMsgId);
      }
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

          if (data?.transcription) {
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

      recordingTimeoutRef.current = setTimeout(() => {
        stopRecordingAndSend();
      }, 10000);
    } catch (err) {
      setStatusStep('idle');
      alert('Microphone permission denied or no microphone found in browser.');
    }
  };

  const handleTypedSubmit = async (e) => {
    e.preventDefault();
    if (!isSessionActive || !typedQuestion.trim() || statusStep !== 'idle') return;
    const q = typedQuestion;
    setTypedQuestion('');
    await submitQuestionToRag(q, 'Typed Question');
  };

  const toggleAnswerVisibility = (idx) => {
    setRevealedAnswers((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const isIdleWarning = idleTimeRemaining <= 2 * 60 * 1000;
  const hasReachedMaxFiles =
    isSessionActive && ingestMode === 'insert' && uploadedFiles.length >= MAX_PDF_FILES;

  const getDocSummaryButtonLabel = () => {
    if (docSummaryStatus === 'in_progress') return '⏳ Summarizing...';
    if (docSummaryStatus === 'ready') {
      return showDocSummaryView ? '💬 Back to Chat' : '✨ View Summary';
    }
    if (docSummaryStatus === 'error') return '⚠️ Retry Summary';
    return '🗺️ Doc Summary';
  };

  const getGenQuestionsButtonLabel = () => {
    if (questionsStatus === 'in_progress') return '⏳ Gen Questions...';
    if (questionsStatus === 'ready') {
      return showQuestionsView ? '💬 Back to Chat' : '❓ View Questions';
    }
    if (questionsStatus === 'error') return '⚠️ Retry Questions';
    return '🧠 Gen Questions';
  };

  return (
    <div className="app-shell">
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
                className={`doc-summary-btn doc-summary-btn--${docSummaryStatus}`}
                onClick={handleDocSummaryButtonClick}
                disabled={
                  docSummaryStatus === 'in_progress' ||
                  (docSummaryStatus === 'idle' && uploadedFiles.length === 0)
                }
                title={
                  docSummaryError ||
                  (uploadedFiles.length === 0
                    ? 'Upload a PDF to generate a Mind Map summary'
                    : 'Generate or view Document Mind Map & Summary')
                }
              >
                {getDocSummaryButtonLabel()}
              </button>

              <button
                type="button"
                className={`gen-questions-btn gen-questions-btn--${questionsStatus}`}
                onClick={handleGenQuestionsButtonClick}
                disabled={
                  questionsStatus === 'in_progress' ||
                  docSummaryStatus === 'in_progress' ||
                  (questionsStatus === 'idle' && uploadedFiles.length === 0)
                }
                title={
                  questionsError ||
                  (uploadedFiles.length === 0
                    ? 'Upload a PDF to generate questions'
                    : 'Generate summary (if needed) and create 3 questions (Simple, Medium, Very Conceptual)')
                }
              >
                {getGenQuestionsButtonLabel()}
              </button>

              <button
                type="button"
                className="summarize-btn"
                onClick={triggerChatSummary}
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

      <AdTicker />

      <main className={`workspace ${isSessionActive && isLibraryCollapsed ? 'workspace--chat-active' : ''}`}>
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

        <section className="chat-panel">
          <div ref={messagesAreaRef} className="messages-area">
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
            ) : showDocSummaryView && docSummaryData ? (
              <div className="doc-summary-view">
                <div className="doc-summary-header">
                  <div>
                    <span className="doc-summary-eyebrow">
                      🗺️ Document Mind Map & Summary • Tap any node to hear it
                    </span>
                    <h2>{docSummaryData.central_topic}</h2>
                    {docSummaryData.truncated && (
                      <p className="doc-summary-cap-note">
                        Summarized first {Number(docSummaryData.word_count || 0).toLocaleString()} words
                        (limit: {Number(docSummaryData.max_words || 0).toLocaleString()} words). Full
                        PDF remains searchable in Q&A.
                      </p>
                    )}
                  </div>
                  <div className="doc-summary-header-actions">
                    <button
                      type="button"
                      className="doc-summary-close-btn"
                      onClick={() => setShowDocSummaryView(false)}
                    >
                      ← Back to Chat
                    </button>
                    <button
                      type="button"
                      className="regen-btn"
                      onClick={handleRegenerateSummary}
                      disabled={
                        docSummaryStatus === 'in_progress' ||
                        summaryRegenCount >= MAX_SUMMARY_REGENERATIONS
                      }
                    >
                      ↻ Regenerate ({Math.max(0, MAX_SUMMARY_REGENERATIONS - summaryRegenCount)} left)
                    </button>
                  </div>
                </div>
                
                {docSummaryData.overall_summary && (
                  <div className="overall-summary-card">
                    <div className="overall-summary-header">
                      <h3>📝 Overall Document Summary</h3>
                      <button
                        type="button"
                        className="concept-action-btn"
                        onClick={() => triggerSpeak(docSummaryData.overall_summary, 'overall_summary')}
                        disabled={speakingId === 'overall_summary'}
                      >
                        🔊 {speakingId === 'overall_summary' ? 'Speaking...' : 'Read Aloud'}
                      </button>
                    </div>
                    <p>{docSummaryData.overall_summary}</p>
                  </div>
                )}

                <div className="mermaid-card">
                  <MermaidDiagram
                    chart={docSummaryData.mermaid}
                    concepts={Array.isArray(docSummaryData.concepts) ? docSummaryData.concepts : []}
                    edges={Array.isArray(docSummaryData.edges) ? docSummaryData.edges : []}
                    activeConceptId={selectedConceptId}
                    onNodeClick={handleMermaidNodeClick}
                  />
                </div>

                <div className="concepts-section">
                  <h3>Key Concepts & Examples</h3>
                  <div className="concepts-grid">
                    {(Array.isArray(docSummaryData.concepts) ? docSummaryData.concepts : []).map(
                      (concept, cIdx) => {
                        const speakKey = `concept_${concept.id || cIdx}`;
                        const isSelected = selectedConceptId === concept.id;
                        return (
                          <article
                            key={concept.id || cIdx}
                            className={`concept-card ${isSelected ? 'concept-card--selected' : ''}`}
                            onClick={() => setSelectedConceptId(concept.id || null)}
                          >
                            <div className="concept-card-header">
                              <h4>{concept.label}</h4>
                              <div className="concept-card-actions">
                                <button
                                  type="button"
                                  className="concept-action-btn"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleMermaidNodeClick(concept);
                                  }}
                                  disabled={speakingId === speakKey}
                                >
                                  🔊 {speakingId === speakKey ? 'Speaking...' : 'Read'}
                                </button>
                                <button
                                  type="button"
                                  className="concept-action-btn concept-ask-btn"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    submitQuestionToRag(
                                      `Explain "${concept.label}" from my document in simple terms.`,
                                      'From Mind Map'
                                    );
                                  }}
                                  disabled={statusStep !== 'idle'}
                                >
                                  💬 Ask Tutor
                                </button>
                              </div>
                            </div>
                            <p className="concept-explanation">{concept.explanation}</p>
                            {concept.unique_example && (
                              <p className="concept-example">
                                <strong>Example:</strong> {concept.unique_example}
                              </p>
                            )}
                          </article>
                        );
                      }
                    )}
                  </div>
                </div>
              </div>
            ) : showQuestionsView && questionsData ? (
              <div className="questions-view">
                <div className="doc-summary-header">
                  <div>
                    <span className="doc-summary-eyebrow">
                      ❓ Summary Study Questions • Simple, Medium & Conceptual
                    </span>
                    <h2>
                      {questionsData.central_topic ||
                        docSummaryData?.central_topic ||
                        'Study Questions'}
                    </h2>
                  </div>
                  <div className="ques-doc-summary-header-actions">
                    <button
                      type="button"
                      className="doc-summary-close-btn"
                      onClick={() => setShowQuestionsView(false)}
                    >
                      ← Back to Chat
                    </button>
                    <button
                      type="button"
                      className="regen-btn"
                      onClick={handleRegenerateQuestions}
                      disabled={
                        questionsStatus === 'in_progress' ||
                        questionRegenCount >= MAX_QUESTION_REGENERATIONS
                      }
                    >
                      ↻ Regenerate ({Math.max(0, MAX_QUESTION_REGENERATIONS - questionRegenCount)} left)
                    </button>
                  </div>
                </div>

                <div className="questions-list">
                  {(Array.isArray(questionsData.questions) ? questionsData.questions : []).map(
                    (qItem, idx) => {
                      const diffKey = (qItem.difficulty || 'simple').toLowerCase();
                      const speakKey = `q_${idx}`;
                      const isRevealed = Boolean(revealedAnswers[idx]);

                      return (
                        <article key={idx} className={`question-card question-card--${diffKey}`}>
                          <div className="question-card-top">
                            <span className={`difficulty-badge difficulty-badge--${diffKey}`}>
                              {qItem.difficulty_label || qItem.difficulty || `Question ${idx + 1}`}
                            </span>
                            {qItem.related_concept && (
                              <span className="question-concept-tag">
                                Concept: {qItem.related_concept}
                              </span>
                            )}
                          </div>

                          <p className="question-text">{qItem.question}</p>

                          {isRevealed && qItem.key_answer && (
                            <div className="question-answer-box">
                              <strong>Key Answer:</strong> {qItem.key_answer}
                            </div>
                          )}

                          <div className="question-card-actions">
                            <button
                              type="button"
                              className="concept-action-btn"
                              onClick={() => toggleAnswerVisibility(idx)}
                            >
                              {isRevealed ? '🙈 Hide Answer' : '👁️ Show Answer'}
                            </button>
                            <button
                              type="button"
                              className="concept-action-btn"
                              onClick={() =>
                                triggerSpeak(
                                  `${qItem.difficulty_label || ''} question: ${qItem.question}`,
                                  speakKey
                                )
                              }
                              disabled={speakingId === speakKey}
                            >
                              🔊 {speakingId === speakKey ? 'Speaking...' : 'Read Question'}
                            </button>
                            <button
                              type="button"
                              className="concept-action-btn concept-ask-btn"
                              onClick={() =>
                                submitQuestionToRag(
                                  `Help me answer to this question in the precise required words only please: ${qItem.question}`,
                                  'From Study Questions'
                                )
                              }
                              disabled={statusStep !== 'idle'}
                            >
                              💬 Discuss with Tutor
                            </button>
                          </div>
                        </article>
                      );
                    }
                  )}
                </div>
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

            {statusStep === 'thinking' && !showDocSummaryView && !showQuestionsView && (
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
                    ? 'Type a question about your PDF or Mind Map...'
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

export default function App() {
  return (
    <AppErrorBoundary>
      <TutorAppSkin />
    </AppErrorBoundary>
  );
}
