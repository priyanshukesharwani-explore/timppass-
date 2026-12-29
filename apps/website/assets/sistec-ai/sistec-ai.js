(function () {
  "use strict";

  // Automatically determine the backend API URL (probe port 8001 first, then 8000):
  let BACKEND_URL = "http://127.0.0.1:8001/api";

  async function resolveBackendUrl() {
    if (typeof window === "undefined" || !window.location) return;
    const loc = window.location;
    const isLocalHost =
      loc.hostname === "localhost" ||
      loc.hostname === "127.0.0.1" ||
      loc.hostname === "";
    if (!isLocalHost || loc.port === "8001" || loc.port === "8000") {
      BACKEND_URL = `${loc.origin}/api`;
      return;
    }
    try {
      const res = await fetch("http://127.0.0.1:8001/api/health", { signal: AbortSignal.timeout(1000) });
      const data = await res.json();
      if (data.langgraph_workflow_active) {
        BACKEND_URL = "http://127.0.0.1:8001/api";
        return;
      }
    } catch {}

    try {
      const res = await fetch("http://127.0.0.1:8000/api/health", { signal: AbortSignal.timeout(1000) });
      const data = await res.json();
      if (data.langgraph_workflow_active) {
        BACKEND_URL = "http://127.0.0.1:8000/api";
        return;
      }
    } catch {}

    BACKEND_URL = "http://127.0.0.1:8001/api";
  }

  const SCRIPT_BASE =
    document.currentScript && document.currentScript.src
      ? document.currentScript.src.replace(/sistec-ai\.js.*$/, "")
      : "assets/sistec-ai/";
  const SpeechRecognition =
    typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

  let chatHistory = [];
  let recognition = null;
  let isListening = false;
  let isSpeaking = false;
  let activeTranscript = "";

  function stripMarkdownForSpeech(text) {
    return String(text || "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[#*_`>~]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function pickVoice() {
    if (typeof window === "undefined" || !window.speechSynthesis) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    const preferred = ["Google हिन्दी", "Microsoft Neerja", "Microsoft Heera", "en-IN", "hi-IN"];
    for (const key of preferred) {
      const hit = voices.find((v) => (v.name && v.name.includes(key)) || v.lang === key);
      if (hit) return hit;
    }
    return voices[0] || null;
  }

  async function initWidget() {
    if (document.getElementById("saiCollapsedBar")) return;
    await resolveBackendUrl();
    fetch(`${BACKEND_URL}/health`).catch(() => {});
    setInterval(() => fetch(`${BACKEND_URL}/health`).catch(() => {}), 600000);

    const root = document.createElement("div");
    root.innerHTML = `
      <!-- Collapsed Bottom-Right Pill + Launcher -->
      <div class="sai-collapsed-bar" id="saiCollapsedBar">
        <div class="sai-mini-pill">
          <input type="text" id="saiMiniInput" class="sai-mini-input" placeholder="Write a message..." />
          <button type="button" id="saiMiniSend" class="sai-arrow-btn" title="Send">↑</button>
        </div>
        <button type="button" id="saiLauncherBtn" class="sai-launcher-circle" title="Chat with SISTec AI" aria-label="Chat with SISTec AI">
          <svg width="28" height="28" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <line x1="18" y1="3" x2="18" y2="7.5" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>
            <circle cx="18" cy="2.8" r="2.2" fill="#fe553c" stroke="#ffffff" stroke-width="1.2"/>
            <rect x="3.5" y="14.5" width="3.5" height="8" rx="1.75" fill="#ffffff" opacity="0.9"/>
            <rect x="29" y="14.5" width="3.5" height="8" rx="1.75" fill="#ffffff" opacity="0.9"/>
            <rect x="6.5" y="7.5" width="23" height="20" rx="8.5" fill="#ffffff"/>
            <path d="M13 27.5L10.5 32.2L17.5 27.5H13Z" fill="#ffffff"/>
            <rect x="10" y="12.5" width="16" height="9.5" rx="4.75" fill="#1b1536"/>
            <circle cx="14.2" cy="17.2" r="1.8" fill="#5eead4"/>
            <circle cx="21.8" cy="17.2" r="1.8" fill="#5eead4"/>
            <path d="M15.8 20.2C16.8 21.1 19.2 21.1 20.2 20.2" stroke="#ffffff" stroke-width="1.3" stroke-linecap="round" opacity="0.7"/>
          </svg>
        </button>
      </div>

      <!-- Dim Backdrop -->
      <div class="sai-backdrop" id="saiBackdrop"></div>

      <!-- Expanded Chat Card -->
      <div class="sai-card" id="saiCard" role="dialog" aria-label="SISTec AI Assistant">
        <div class="sai-top-bar">
          <div class="sai-header-pill" title="SISTec AI Support">
            <img src="${SCRIPT_BASE}white-logo.png" alt="SISTec AI Support" class="sai-brand-logo" />
            <span class="sai-brand-tag"><span class="sai-online-dot"></span>AI</span>
          </div>
          <div class="sai-top-right">
            <button type="button" id="saiExpandBtn" class="sai-icon-btn" title="Expand / Collapse" aria-label="Expand or Collapse">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="15 3 21 3 21 9"></polyline>
                <polyline points="9 21 3 21 3 15"></polyline>
                <line x1="21" y1="3" x2="14" y2="10"></line>
                <line x1="3" y1="21" x2="10" y2="14"></line>
              </svg>
            </button>
            <button type="button" id="saiClearBtn" class="sai-icon-btn" title="Clear Chat" aria-label="Clear Chat">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                <path d="M10 11v6"></path>
                <path d="M14 11v6"></path>
              </svg>
            </button>
            <button type="button" id="saiCloseBtn" class="sai-icon-btn" title="Close" aria-label="Close">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>
        </div>

        <div class="sai-messages" id="saiMessages">
          <div class="sai-bot-row" id="saiWelcomeRow">
            <div class="sai-mini-avatar"><img src="${SCRIPT_BASE}sistec-crest.png" alt="SISTec" class="sai-mini-avatar-img" /></div>
            <div class="sai-bubble bot">
              <div>Welcome to <strong>SISTec-GN</strong>! Ask anything about admissions, placements, courses, or campus life — type or tap <strong>Vocal AI</strong>.</div>
              <div class="sai-quick-actions">
                <button type="button" class="sai-pill-coral" data-q="What is the admission process and eligibility for B.Tech 2027?">Admissions 2027</button>
                <button type="button" class="sai-pill-dark" data-q="What are the placement packages and top recruiters at SISTec?">Placements &amp; Fees</button>
              </div>
            </div>
          </div>
        </div>

        <div class="sai-prompts-tray" id="saiPromptsTray" hidden>
          <button type="button" class="sai-tray-chip" data-q="Tell me about B.Tech CSE & AI programs at SISTec.">🎓 Courses</button>
          <button type="button" class="sai-tray-chip" data-q="What are the hostel and mess facilities?">🏠 Hostel</button>
          <button type="button" class="sai-tray-chip" data-q="What scholarships are available at SISTec?">🏅 Scholarships</button>
          <button type="button" class="sai-tray-chip" data-q="How can I contact SISTec admission cell?">📞 Contact</button>
        </div>

        <!-- Compact Vocal AI live bar -->
        <div class="sai-voice-bar" id="saiVoiceBar" hidden>
          <div class="sai-voice-waves" id="saiVoiceWaves" aria-hidden="true">
            <span></span><span></span><span></span><span></span>
          </div>
          <div class="sai-voice-status" id="saiVoiceStatus">Listening...</div>
          <button type="button" id="saiVoiceStopBtn" class="sai-voice-stop">Stop</button>
        </div>

        <div class="sai-input-wrap">
          <div class="sai-input-pill">
            <button type="button" id="saiVoiceBtn" class="sai-plus-btn sai-voice-btn" title="Vocal AI — Speak your question" aria-label="Vocal AI" aria-pressed="false">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"></path>
                <path d="M19 10v2a7 7 0 0 1-14 0v-2"></path>
                <line x1="12" y1="19" x2="12" y2="22"></line>
              </svg>
            </button>
            <input type="text" id="saiChatInput" class="sai-chat-input" placeholder="Write or speak a message..." />
            <button type="button" id="saiSendBtn" class="sai-arrow-btn" title="Send">↑</button>
          </div>
          <div class="sai-powered">Powered by <b>SISTec AI</b></div>
        </div>
      </div>
    `;
    document.body.appendChild(root);

    const collapsedBar = document.getElementById("saiCollapsedBar");
    const backdrop = document.getElementById("saiBackdrop");
    const card = document.getElementById("saiCard");
    const miniInput = document.getElementById("saiMiniInput");
    const miniSend = document.getElementById("saiMiniSend");
    const chatInput = document.getElementById("saiChatInput");
    const sendBtn = document.getElementById("saiSendBtn");
    const promptsTray = document.getElementById("saiPromptsTray");
    const voiceBtn = document.getElementById("saiVoiceBtn");
    const voiceBar = document.getElementById("saiVoiceBar");
    const voiceWaves = document.getElementById("saiVoiceWaves");
    const voiceStatus = document.getElementById("saiVoiceStatus");
    const voiceStopBtn = document.getElementById("saiVoiceStopBtn");

    const setVoiceUI = (mode, text) => {
      if (!voiceBar || !voiceBtn || !voiceWaves || !voiceStatus) return;
      const active = mode !== "idle";
      voiceBar.hidden = !active;
      voiceBar.dataset.state = mode;
      voiceWaves.classList.toggle("active", mode === "listening" || mode === "speaking");
      voiceBtn.classList.toggle("active", mode === "listening");
      voiceBtn.setAttribute("aria-pressed", String(mode === "listening"));
      if (text) voiceStatus.textContent = text;
    };

    const stopSpeech = () => {
      isSpeaking = false;
      if (typeof window !== "undefined" && window.speechSynthesis) {
        try {
          window.speechSynthesis.cancel();
        } catch {}
      }
    };

    const stopListening = () => {
      isListening = false;
      activeTranscript = "";
      if (recognition) {
        try {
          recognition.onend = null;
          recognition.onerror = null;
          recognition.onresult = null;
          recognition.abort();
        } catch {}
        recognition = null;
      }
    };

    const stopAllVoice = () => {
      stopListening();
      stopSpeech();
      setVoiceUI("idle", "");
    };

    const speakReply = (rawText) => {
      const clean = stripMarkdownForSpeech(rawText);
      if (!clean || typeof window === "undefined" || !window.speechSynthesis) {
        setVoiceUI("idle", "");
        return;
      }
      stopSpeech();
      const utterance = new SpeechSynthesisUtterance(clean);
      const voice = pickVoice();
      if (voice) utterance.voice = voice;
      utterance.rate = 1.05;
      isSpeaking = true;
      setVoiceUI("speaking", "Speaking reply...");
      utterance.onend = () => {
        isSpeaking = false;
        if (!isListening) setVoiceUI("idle", "");
      };
      utterance.onerror = () => {
        isSpeaking = false;
        if (!isListening) setVoiceUI("idle", "");
      };
      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        isSpeaking = false;
        setVoiceUI("idle", "");
      }
    };

    const startListening = () => {
      stopSpeech();
      if (!SpeechRecognition) {
        setVoiceUI("error", "Voice input needs Chrome or Edge.");
        return;
      }
      stopListening();

      try {
        recognition = new SpeechRecognition();
        recognition.continuous = false;
        recognition.interimResults = true;
        recognition.lang = "en-IN";
        recognition.maxAlternatives = 1;

        recognition.onstart = () => {
          isListening = true;
          activeTranscript = "";
          setVoiceUI("listening", "Vocal AI listening... Speak now");
        };

        recognition.onresult = (event) => {
          let text = "";
          for (let i = 0; i < event.results.length; i += 1) {
            text += event.results[i][0].transcript;
          }
          activeTranscript = text.trim();
          if (activeTranscript) {
            setVoiceUI("listening", `"${activeTranscript}"`);
          }
        };

        recognition.onerror = (event) => {
          isListening = false;
          if (event.error === "not-allowed") {
            setVoiceUI("error", "Allow microphone permission to use Vocal AI.");
          } else if (event.error === "no-speech") {
            setVoiceUI("idle", "");
          } else if (event.error !== "aborted") {
            setVoiceUI("error", "Could not hear clearly. Tap mic to retry.");
          }
        };

        recognition.onend = () => {
          const spoken = activeTranscript;
          isListening = false;
          activeTranscript = "";
          recognition = null;
          if (spoken) {
            promptsTray.hidden = true;
            setVoiceUI("thinking", "Thinking...");
            void sendMessage(spoken, { speak: true, onVoiceDone: speakReply, onVoiceIdle: () => setVoiceUI("idle", "") });
          } else if (voiceBar.dataset.state === "listening") {
            setVoiceUI("idle", "");
          }
        };

        recognition.start();
      } catch {
        setVoiceUI("error", "Could not start microphone.");
      }
    };

    const toggleVoice = () => {
      if (isListening || isSpeaking) {
        stopAllVoice();
      } else {
        startListening();
      }
    };

    const openCard = (startVoiceAfterOpen = false) => {
      collapsedBar.style.display = "none";
      backdrop.classList.add("open");
      card.classList.add("open");
      document.body.style.overflow = "hidden";
      if (startVoiceAfterOpen) {
        startListening();
      } else {
        chatInput.focus();
      }
    };

    const closeCard = () => {
      stopAllVoice();
      card.classList.remove("open");
      backdrop.classList.remove("open");
      document.body.style.overflow = "";
      collapsedBar.style.display = "flex";
    };

    backdrop.addEventListener("click", closeCard);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && card.classList.contains("open")) closeCard();
    });
    document.addEventListener("click", (e) => {
      const fixedVoice = document.getElementById("fixedVoiceBtn");
      const mobileVoice = document.getElementById("mobileVoiceBtn");
      if (
        card.classList.contains("open") &&
        !card.contains(e.target) &&
        !collapsedBar.contains(e.target) &&
        !fixedVoice?.contains(e.target) &&
        !mobileVoice?.contains(e.target)
      ) {
        closeCard();
      }
    });

    document.getElementById("saiLauncherBtn").addEventListener("click", () => openCard(false));
    document.getElementById("saiCloseBtn").addEventListener("click", closeCard);
    document.getElementById("saiExpandBtn").addEventListener("click", () => {
      card.classList.toggle("expanded");
    });
    document.getElementById("saiClearBtn").addEventListener("click", () => {
      stopAllVoice();
      chatHistory = [];
      const msgs = document.getElementById("saiMessages");
      const welcome = document.getElementById("saiWelcomeRow");
      msgs.innerHTML = "";
      if (welcome) msgs.appendChild(welcome);
    });

    voiceBtn.addEventListener("click", toggleVoice);
    voiceStopBtn.addEventListener("click", stopAllVoice);

    // Wire old sidebar/mobile mail slots to Vocal AI
    const launchVocalFromOutside = (e) => {
      e.preventDefault();
      if (card.classList.contains("open") && (isListening || isSpeaking)) {
        stopAllVoice();
      } else {
        openCard(true);
      }
    };
    document.getElementById("fixedVoiceBtn")?.addEventListener("click", launchVocalFromOutside);
    document.getElementById("mobileVoiceBtn")?.addEventListener("click", launchVocalFromOutside);

    miniInput.addEventListener("input", () => {
      miniSend.classList.toggle("active", miniInput.value.trim().length > 0);
    });
    chatInput.addEventListener("input", () => {
      sendBtn.classList.toggle("active", chatInput.value.trim().length > 0);
    });

    const handleMiniSend = () => {
      const text = miniInput.value.trim();
      openCard(false);
      if (text) {
        miniInput.value = "";
        miniSend.classList.remove("active");
        void sendMessage(text);
      }
    };

    miniSend.addEventListener("click", handleMiniSend);
    miniInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleMiniSend();
    });

    const handleMainSend = () => {
      const text = chatInput.value.trim();
      if (!text) return;
      stopAllVoice();
      chatInput.value = "";
      sendBtn.classList.remove("active");
      promptsTray.hidden = true;
      void sendMessage(text);
    };

    sendBtn.addEventListener("click", handleMainSend);
    chatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleMainSend();
    });

    card.querySelectorAll("[data-q]").forEach((btn) => {
      btn.addEventListener("click", () => {
        stopAllVoice();
        promptsTray.hidden = true;
        void sendMessage(btn.getAttribute("data-q"));
      });
    });
  }

  function formatMarkdown(text) {
    const escaped = text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    return escaped
      .replace(/^#{1,3}\s+(.+)$/gm, '<div class="sai-md-h">$1</div>')
      .replace(/^\s*[-*]\s+(.+)$/gm, '<div class="sai-md-li">• $1</div>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.*?)\*/g, "<em>$1</em>")
      .replace(/\n/g, "<br>");
  }

  function appendBubble(role, text, meta = null) {
    const container = document.getElementById("saiMessages");
    const html = formatMarkdown(text);

    if (role === "user") {
      const div = document.createElement("div");
      div.className = "sai-bubble user";
      div.innerHTML = html;
      container.appendChild(div);
    } else {
      const row = document.createElement("div");
      row.className = "sai-bot-row";
      let citationsHtml = "";
      if (meta && meta.citations && meta.citations.length) {
        const uniqueSources = [...new Set(meta.citations.map((c) => c.domain_name || c.source_file).filter(Boolean))].slice(0, 3);
        if (uniqueSources.length) {
          citationsHtml = `<div class="sai-sources">📚 ${uniqueSources.join(" • ")}</div>`;
        }
      }
      row.innerHTML = `<div class="sai-mini-avatar"><img src="${SCRIPT_BASE}sistec-crest.png" alt="SISTec" class="sai-mini-avatar-img" /></div><div class="sai-bubble bot">${html}${citationsHtml}</div>`;
      container.appendChild(row);
      row.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    container.scrollTop = container.scrollHeight;
  }

  async function sendMessage(query, voiceOpts = null) {
    appendBubble("user", query);
    chatHistory.push({ role: "user", content: query });

    const container = document.getElementById("saiMessages");
    const typingRow = document.createElement("div");
    typingRow.className = "sai-bot-row";
    typingRow.innerHTML = `<div class="sai-mini-avatar"><img src="${SCRIPT_BASE}sistec-crest.png" alt="SISTec" class="sai-mini-avatar-img" /></div><div class="sai-bubble bot">Thinking...</div>`;
    container.appendChild(typingRow);
    container.scrollTop = container.scrollHeight;

    const slowTimer = setTimeout(() => {
      const b = typingRow.querySelector(".sai-bubble");
      if (b) b.textContent = "Connecting to SISTec Multi-RAG AI, please wait...";
    }, 3500);

    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), 60000);

    const doChatFetch = () =>
      fetch(`${BACKEND_URL}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, chat_history: chatHistory }),
        signal: controller.signal
      });

    try {
      let res = await doChatFetch();
      if (res.status === 502 || res.status === 503) {
        await new Promise((r) => setTimeout(r, 3000));
        res = await doChatFetch();
      }
      clearTimeout(abortTimer);
      clearTimeout(slowTimer);
      typingRow.remove();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const reply = data.answer || "Sorry, I couldn't find an answer.";
      appendBubble("bot", reply, { citations: data.citations || [] });
      chatHistory.push({ role: "assistant", content: reply });
      if (voiceOpts?.speak) voiceOpts.onVoiceDone?.(reply);
    } catch {
      clearTimeout(abortTimer);
      clearTimeout(slowTimer);
      typingRow.remove();
      const fallback = offlineReply(query);
      appendBubble("bot", fallback);
      chatHistory.push({ role: "assistant", content: fallback });
      if (voiceOpts?.speak) voiceOpts.onVoiceDone?.(fallback);
      else voiceOpts?.onVoiceIdle?.();
    }
  }

  function offlineReply(query) {
    const q = query.toLowerCase();
    if (q.includes("placement") || q.includes("package") || q.includes("fee")) {
      return "SISTec offers strong placements with **100+ recruiters** (TCS, Infosys, Cognizant, Wipro) and packages reaching **₹26 LPA**. Check the Placements page for branch-wise details.";
    }
    if (q.includes("admission") || q.includes("eligib")) {
      return "For **Admissions 2027**, B.Tech applicants need 10+2 with PCM via MP DTE Counselling / JEE Mains. Click **Admissions - 2027** or call **9109975760**!";
    }
    if (q.includes("hostel") || q.includes("mess")) {
      return "SISTec has separate on-campus **AC & Non-AC Hostels** for boys and girls with 24x7 Wi-Fi, mess, and sports facilities.";
    }
    if (q.includes("contact") || q.includes("phone") || q.includes("call")) {
      return "You can reach SISTec-GN Admissions at **9109975760** or visit the **Contact** page.";
    }
    return "SISTec AI backend is currently unreachable. Please call **9109975760** or try again shortly.";
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initWidget);
  } else {
    initWidget();
  }
})();
