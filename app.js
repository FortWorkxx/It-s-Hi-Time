(() => {
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

  const views = $$('.view');
  const navItems = $$('.nav-item, .mobile-nav-item');
  const PROFILE_STORAGE_KEY = 'hi-time-profile-v1';
  const MAX_PROFILE_IMAGE_BYTES = 3 * 1024 * 1024;
  const PROFILE_IMAGE_PATTERN = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
  const supportedProfileImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const defaultProfile = {
    displayName: 'Amara Miles',
    username: 'amaramiles',
    bio: 'Collecting small joys and making space for better conversations. ✦',
    visibility: 'public',
    avatarData: '',
    location: 'Lagos, Nigeria',
    joined: '2025'
  };
  const profileInitials = (displayName) => String(displayName || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || 'AM';
  const readStoredProfile = () => {
    try {
      const stored = JSON.parse(localStorage.getItem(PROFILE_STORAGE_KEY) || 'null');
      if (!stored || typeof stored !== 'object') return { ...defaultProfile };
      const avatarData = typeof stored.avatarData === 'string' && PROFILE_IMAGE_PATTERN.test(stored.avatarData)
        ? stored.avatarData
        : '';
      return {
        ...defaultProfile,
        displayName: String(stored.displayName || defaultProfile.displayName).trim().slice(0, 80) || defaultProfile.displayName,
        bio: String(stored.bio ?? defaultProfile.bio).trim().slice(0, 280),
        visibility: stored.visibility === 'private' ? 'private' : 'public',
        avatarData
      };
    } catch (error) {
      return { ...defaultProfile };
    }
  };
  let profile = readStoredProfile();
  let pendingProfileAvatar = profile.avatarData;
  let toastTimer;
  let feedIndex = 0;
  let createTimerId = null;
  let createSeconds = 0;
  let commentTimerId = null;
  let commentSeconds = 0;
  let isRecordingComment = false;
  let hasVoiceRecording = false;
  let activeConversation = 'maya';
  let avatarViewerTrigger = null;
  let pendingMedia = { type: 'demo', url: '', name: 'Camera preview' };
  let pendingPrompt = '';
  let postCount = 0;
  let activeCommentCount = 436;
  let activeCommentTarget = null;
  let replyingTo = '';
  let commentSortMode = 'top';
  let voiceCommentAccess = 'everyone';
  let commentTrigger = null;
  let selectedMusic = null;
  let musicSource = 'library';
  let musicGenre = 'all';
  let musicPreviewTrackId = '';
  let musicPreviewTimerId = null;
  let soundEnabled = false;
  let commentRecorder = null;
  let commentRecorderStream = null;
  let commentAudioChunks = [];
  let cameraStream = null;
  let cameraRecorder = null;
  let cameraChunks = [];
  let cameraFacingMode = 'user';
  let cameraShouldCapture = false;
  let cameraAccessPromise = null;
  let lastVoiceRecordingUrl = '';
  let voicePlaybackSequence = 0;
  const voicePlaybackTimers = new WeakMap();
  const voiceAccessLabels = { everyone: 'Everyone', followers: 'Followers', off: 'Off' };
  const musicLibrary = [
    { id: 'lagos-after-rain', title: 'Lagos After Rain', artist: 'Kemi Ade', genre: 'afrobeats', region: 'Nigeria', duration: '2:48', mood: 'Warm' },
    { id: 'midnight-accra', title: 'Midnight in Accra', artist: 'Kojo Waves', genre: 'afrobeats', region: 'Ghana', duration: '3:12', mood: 'Late night' },
    { id: 'neon-kyoto', title: 'Neon Kyoto', artist: 'Hana Mori', genre: 'pop', region: 'Japan', duration: '2:36', mood: 'Bright' },
    { id: 'golden-hour-radio', title: 'Golden Hour Radio', artist: 'Luma Sol', genre: 'pop', region: 'Brazil', duration: '2:59', mood: 'Sunlit' },
    { id: 'marrakech-moon', title: 'Marrakech Moon', artist: 'Yara Nouri', genre: 'global', region: 'Morocco', duration: '3:41', mood: 'Cinematic' },
    { id: 'cape-town-calling', title: 'Cape Town Calling', artist: 'The Coastline', genre: 'afrobeats', region: 'South Africa', duration: '2:44', mood: 'Moving' },
    { id: 'soft-static', title: 'Soft Static', artist: 'Nia Bloom', genre: 'rnb', region: 'United Kingdom', duration: '3:08', mood: 'Slow' },
    { id: 'monsoon-letters', title: 'Monsoon Letters', artist: 'Arjun Vale', genre: 'global', region: 'India', duration: '3:27', mood: 'Reflective' },
    { id: 'nordic-light', title: 'Nordic Light', artist: 'Freja Bloom', genre: 'electronic', region: 'Sweden', duration: '3:18', mood: 'Airy' },
    { id: 'island-static', title: 'Island Static', artist: 'Mako & Blue', genre: 'global', region: 'Jamaica', duration: '2:52', mood: 'Easy' },
    { id: 'silk-road-sunrise', title: 'Silk Road Sunrise', artist: 'Aylin K', genre: 'global', region: 'Türkiye', duration: '3:36', mood: 'Open' },
    { id: 'quiet-orbit', title: 'Quiet Orbit', artist: 'Nova Sunday', genre: 'electronic', region: 'Canada', duration: '2:40', mood: 'Dreamy' },
    { id: 'concrete-poetry', title: 'Concrete Poetry', artist: 'Dami Verse', genre: 'hiphop', region: 'Nigeria', duration: '2:57', mood: 'Confident' },
    { id: 'paper-planes', title: 'Paper Planes', artist: 'The Sunday Club', genre: 'rock', region: 'Ireland', duration: '3:22', mood: 'Uplifting' },
    { id: 'blue-note-dawn', title: 'Blue Note Dawn', artist: 'Amara Keys', genre: 'jazz', region: 'France', duration: '4:02', mood: 'Velvet' },
    { id: 'a-thousand-rooms', title: 'A Thousand Rooms', artist: 'Solenne', genre: 'classical', region: 'France', duration: '3:48', mood: 'Piano' },
    { id: 'night-market', title: 'Night Market', artist: 'DJ Kairo', genre: 'house', region: 'Germany', duration: '3:05', mood: 'Dance' },
    { id: 'kora-sky', title: 'Kora Sky', artist: 'Sira Faye', genre: 'folk', region: 'Senegal', duration: '3:14', mood: 'Earthy' }
  ];

  const showToast = (message) => {
    const toast = $('#toast');
    const text = $('#toastMessage');
    if (!toast || !text) return;
    text.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
  };

  const setProfileAvatarElement = (avatar, imageData, initials) => {
    if (!avatar) return;
    const hasPhoto = Boolean(imageData);
    avatar.textContent = hasPhoto ? '' : initials;
    avatar.classList.toggle('profile-photo-active', hasPhoto);
    if (hasPhoto) avatar.style.backgroundImage = `url("${imageData}")`;
    else avatar.style.removeProperty('background-image');
  };

  const applyProfileToUI = () => {
    const initials = profileInitials(profile.displayName);
    $$('[data-profile-avatar]').forEach((avatar) => {
      setProfileAvatarElement(avatar, profile.avatarData, initials);
      if (avatar.hasAttribute('aria-label')) avatar.setAttribute('aria-label', `${profile.displayName} profile photo`);
    });
    $$('.profile-display-name').forEach((element) => { element.textContent = profile.displayName; });
    $$('.profile-username').forEach((element) => { element.textContent = `@${profile.username}`; });
    $$('[data-profile-bio]').forEach((element) => { element.textContent = profile.bio || 'No bio yet. Add a little about yourself.'; });
    $$('.profile-location-text').forEach((element) => { element.textContent = `${profile.location} · Joined ${profile.joined}`; });
  };

  const persistProfile = () => {
    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
      return true;
    } catch (error) {
      return false;
    }
  };

  const makeAvatarsInteractive = (scope = document) => {
    $$('.avatar:not(.avatar-group)', scope).forEach((avatar) => {
      avatar.setAttribute('role', 'button');
      avatar.tabIndex = 0;
      avatar.removeAttribute('aria-hidden');
      if (!avatar.hasAttribute('aria-label')) avatar.setAttribute('aria-label', 'View profile picture');
    });
  };

  applyProfileToUI();
  makeAvatarsInteractive();

  const audioOutput = {
    context: null,
    masterGain: null,
    media: null,
    activeKey: '',
    sequence: 0,
    demoNodes: [],
    endTimer: null,
    async unlock() {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass && !this.context) {
        try {
          this.context = new AudioContextClass();
          this.masterGain = this.context.createGain();
          this.masterGain.gain.value = .16;
          this.masterGain.connect(this.context.destination);
        } catch (error) {
          this.context = null;
          this.masterGain = null;
        }
      }
      try {
        if (this.context?.state === 'suspended') await this.context.resume();
      } catch (error) {
        /* The browser may require another user gesture before resuming audio. */
      }
      const outputAvailable = Boolean(this.context || window.Audio);
      soundEnabled = outputAvailable;
      updateSoundUI();
      return outputAvailable;
    },
    stop() {
      this.sequence += 1;
      clearTimeout(this.endTimer);
      this.endTimer = null;
      this.demoNodes.forEach((node) => {
        try { node.stop(); } catch (error) { /* already stopped */ }
        try { node.disconnect(); } catch (error) { /* already disconnected */ }
      });
      this.demoNodes = [];
      if (this.media) {
        this.media.onended = null;
        this.media.onerror = null;
        this.media.pause();
        this.media.src = '';
        this.media = null;
      }
      this.activeKey = '';
    },
    async playDemo(track, key, onEnd) {
      this.stop();
      const request = this.sequence;
      const ready = await this.unlock();
      if (request !== this.sequence) return false;
      if (!ready || !this.context || !this.masterGain || this.context.state !== 'running') return false;
      this.activeKey = key;
      const seed = [...String(track?.id || track?.title || 'hi-time')].reduce((sum, character) => sum + character.charCodeAt(0), 0);
      const root = 190 + (seed % 90);
      const notes = [1, 1.18, 1.33, 1.5, 1.33, 1.18, 1.67, 1.5];
      const start = this.context.currentTime + .04;
      notes.forEach((multiplier, index) => {
        const oscillator = this.context.createOscillator();
        const envelope = this.context.createGain();
        const noteStart = start + index * .35;
        oscillator.type = track?.genre === 'electronic' || track?.genre === 'house' ? 'triangle' : 'sine';
        oscillator.frequency.setValueAtTime(root * multiplier, noteStart);
        envelope.gain.setValueAtTime(.0001, noteStart);
        envelope.gain.exponentialRampToValueAtTime(.12, noteStart + .035);
        envelope.gain.exponentialRampToValueAtTime(.0001, noteStart + .31);
        oscillator.connect(envelope);
        envelope.connect(this.masterGain);
        oscillator.start(noteStart);
        oscillator.stop(noteStart + .34);
        this.demoNodes.push(oscillator);
      });
      this.endTimer = setTimeout(() => {
        if (this.activeKey !== key) return;
        this.stop();
        onEnd?.();
      }, 3100);
      return true;
    },
    async playMedia(url, key, onEnd) {
      this.stop();
      const request = this.sequence;
      if (!url || !window.Audio) return false;
      // Start HTMLAudioElement playback in the click task. Awaiting an
      // unrelated permission/resume promise first can lose transient user
      // activation on some mobile browsers.
      void this.unlock();
      if (request !== this.sequence) return false;
      const media = new window.Audio(url);
      media.preload = 'auto';
      media.volume = .85;
      media.setAttribute('playsinline', '');
      media.onended = () => {
        if (this.activeKey !== key) return;
        this.activeKey = '';
        this.media = null;
        onEnd?.();
        updateSoundUI();
      };
      media.onerror = () => {
        if (this.activeKey === key) {
          this.activeKey = '';
          this.media = null;
          showToast('This audio file could not be played');
          onEnd?.();
          updateSoundUI();
        }
      };
      this.media = media;
      this.activeKey = key;
      try {
        await media.play();
        return true;
      } catch (error) {
        this.stop();
        showToast('Tap Sound on to allow audio playback');
        return false;
      }
    },
    isPlaying(key) { return this.activeKey === key; }
  };

  const themeLabels = { dark: 'Dark mode', light: 'Light mode', system: 'System mode' };
  const THEME_STORAGE_KEY = 'hi-time-theme-preference-v3';
  const systemThemeQuery = window.matchMedia?.('(prefers-color-scheme: light)');

  const resolveTheme = (mode) => {
    if (mode === 'system') return systemThemeQuery?.matches ? 'light' : 'dark';
    return mode === 'light' ? 'light' : 'dark';
  };

  const applyTheme = (mode = 'dark', notify = false) => {
    const selectedMode = ['dark', 'light', 'system'].includes(mode) ? mode : 'dark';
    const resolvedTheme = resolveTheme(selectedMode);
    const root = document.documentElement;
    root.dataset.themeMode = selectedMode;
    root.dataset.theme = resolvedTheme;
    try { localStorage.setItem(THEME_STORAGE_KEY, selectedMode); } catch (error) { /* storage can be unavailable in private browsing */ }

    $$('[data-theme-option]').forEach((option) => {
      const selected = option.dataset.themeOption === selectedMode;
      option.classList.toggle('active', selected);
      option.dataset.selected = String(selected);
      option.setAttribute('aria-pressed', String(selected));
    });
    const status = $('#themeStatus');
    if (status) status.textContent = themeLabels[selectedMode];
    const metaTheme = $('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', resolvedTheme === 'dark' ? '#07152d' : '#eef5fc');
    if (notify) showToast(`${themeLabels[selectedMode]} enabled`);
  };

  let savedTheme = 'dark';
  try { savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || 'dark'; } catch (error) { /* use dark as the safe default */ }
  applyTheme(savedTheme);
  systemThemeQuery?.addEventListener?.('change', () => {
    if (document.documentElement.dataset.themeMode === 'system') applyTheme('system');
  });

  $$('[data-theme-option]').forEach((option) => {
    option.addEventListener('click', () => applyTheme(option.dataset.themeOption, true));
  });

  const setBodyLock = (locked) => {
    document.body.style.overflow = locked ? 'hidden' : '';
  };

  const showView = (name) => {
    views.forEach((view) => view.classList.toggle('active', view.dataset.view === name));
    navItems.forEach((item) => {
      const active = item.dataset.nav === name;
      item.classList.toggle('active', active);
      if (active) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    if (name === 'home') updateFeedCard(feedIndex);
    const scrollContainer = $('.main-content');
    if (scrollContainer) {
      if (typeof scrollContainer.scrollTo === 'function') scrollContainer.scrollTo({ top: 0, behavior: 'auto' });
      else scrollContainer.scrollTop = 0;
    } else if (typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  $$('[data-nav]').forEach((button) => {
    button.addEventListener('click', () => {
      const destination = button.dataset.nav;
      if (destination) showView(destination);
    });
  });

  const getFeedCards = () => $$('.video-card');
  const updateFeedCard = (nextIndex) => {
    const feedCards = getFeedCards();
    if (!feedCards.length) return;
    const previousIndex = feedIndex;
    feedIndex = (nextIndex + feedCards.length) % feedCards.length;
    if (previousIndex !== feedIndex) {
      audioOutput.stop();
      resetCardAudioStates();
      updateSoundUI();
    }
    feedCards.forEach((card, index) => card.classList.toggle('active', index === feedIndex));
  };

  $('#nextVideo')?.addEventListener('click', () => updateFeedCard(feedIndex + 1));
  $('#previousVideo')?.addEventListener('click', () => updateFeedCard(feedIndex - 1));
  $$('.feed-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      $$('.feed-tab').forEach((item) => {
        const active = item === tab;
        item.classList.toggle('active', active);
        item.setAttribute('aria-selected', String(active));
      });
      showToast(tab.dataset.feed === 'following' ? 'Following feed selected' : 'Your For You feed is ready');
    });
  });

  let wheelLocked = false;
  $('#feedStage')?.addEventListener('wheel', (event) => {
    if (Math.abs(event.deltaY) < 20 || wheelLocked) return;
    wheelLocked = true;
    updateFeedCard(feedIndex + (event.deltaY > 0 ? 1 : -1));
    setTimeout(() => { wheelLocked = false; }, 500);
  }, { passive: true });

  let touchStartY = null;
  $('#feedStage')?.addEventListener('touchstart', (event) => {
    touchStartY = event.changedTouches[0].clientY;
  }, { passive: true });
  $('#feedStage')?.addEventListener('touchmove', (event) => {
    if (touchStartY !== null) event.preventDefault();
  }, { passive: false });
  $('#feedStage')?.addEventListener('touchend', (event) => {
    if (touchStartY === null) return;
    const distance = event.changedTouches[0].clientY - touchStartY;
    if (Math.abs(distance) > 45) updateFeedCard(feedIndex + (distance < 0 ? 1 : -1));
    touchStartY = null;
  }, { passive: false });
  $('#feedStage')?.addEventListener('touchcancel', () => {
    touchStartY = null;
  }, { passive: true });

  const getModal = (name) => $(`#${name === 'comments' ? 'commentModal' : `${name}Modal`}`);
  const openModal = (name) => {
    const modal = getModal(name);
    if (!modal) return;
    modal.hidden = false;
    setBodyLock(true);
  };

  const closeModal = (name) => {
    const modal = getModal(name);
    if (!modal) return;
    modal.hidden = true;
    if (name === 'comments') {
      resetCommentRecorder();
      clearReplyTarget();
      hideCommentActions();
      const trigger = commentTrigger;
      commentTrigger = null;
      if (trigger instanceof HTMLElement && document.contains(trigger)) setTimeout(() => trigger.focus(), 0);
    }
    if (name === 'music') stopMusicPreview();
    if (name === 'avatarViewer') {
      const trigger = avatarViewerTrigger;
      avatarViewerTrigger = null;
      if (trigger instanceof HTMLElement && document.contains(trigger)) setTimeout(() => trigger.focus(), 0);
    }
    if (!$$('.modal-layer:not([hidden])').length) setBodyLock(false);
  };

  const avatarColorClasses = ['avatar-sage', 'avatar-coral', 'avatar-lilac', 'avatar-blue', 'avatar-peach'];
  const getAvatarViewerDetails = (avatar) => {
    const isOwnAvatar = avatar.matches('[data-profile-avatar], [data-profile-edit-avatar]');
    const isEditingAvatar = avatar.matches('[data-profile-edit-avatar]');
    let name = isOwnAvatar ? (isEditingAvatar ? ($('#profileDisplayName')?.value.trim() || profile.displayName) : profile.displayName) : '';
    let handle = isOwnAvatar ? `@${profile.username}` : '';
    let imageData = isOwnAvatar ? (isEditingAvatar ? pendingProfileAvatar : profile.avatarData) : '';

    const card = avatar.closest('.video-card');
    const comment = avatar.closest('.comment');
    const creator = avatar.closest('.creator-row');
    const conversation = avatar.closest('.conversation');
    const chatPerson = avatar.closest('.chat-person');
    if (!isOwnAvatar && card) {
      name = card.dataset.author || 'Hi Time creator';
      handle = card.dataset.handle ? `@${card.dataset.handle}` : '';
    } else if (!isOwnAvatar && comment) {
      name = $('.comment-meta strong', comment)?.textContent?.replace(/\s+VOICE$/i, '').trim() || 'Hi Time member';
    } else if (!isOwnAvatar && creator) {
      name = $('strong', creator)?.textContent?.trim() || 'Hi Time creator';
      handle = $('small', creator)?.textContent?.trim() || '';
    } else if (!isOwnAvatar && conversation) {
      name = $('.conversation-copy strong', conversation)?.textContent?.trim() || 'Hi Time member';
    } else if (!isOwnAvatar && chatPerson) {
      name = $('strong', chatPerson)?.textContent?.trim() || 'Hi Time member';
    } else if (!isOwnAvatar && avatar.closest('.message')) {
      name = 'Conversation participant';
    }

    if (!imageData && name === profile.displayName) imageData = profile.avatarData;
    const initials = avatar.textContent.replace(/\s+/g, '').slice(0, 3).toUpperCase() || profileInitials(name);
    return {
      name: name || 'Hi Time member',
      handle,
      imageData,
      initials,
      colors: avatarColorClasses.filter((className) => avatar.classList.contains(className))
    };
  };

  const openAvatarViewer = (avatar) => {
    if (!avatar || avatar.classList.contains('avatar-group')) return;
    const details = getAvatarViewerDetails(avatar);
    const title = $('#avatarViewerTitle');
    const handle = $('#avatarViewerHandle');
    const photo = $('#avatarViewerPhoto');
    const image = $('#avatarViewerImage');
    const note = $('#avatarViewerNote');
    if (!photo) return;
    photo.className = ['avatar-viewer-photo', ...details.colors].join(' ');
    setProfileAvatarElement(photo, '', details.initials);
    photo.hidden = Boolean(details.imageData);
    photo.setAttribute('aria-label', `${details.name} profile picture`);
    if (image) {
      image.hidden = !details.imageData;
      image.alt = details.imageData ? `${details.name} profile picture` : '';
      if (details.imageData) image.src = details.imageData;
      else image.removeAttribute('src');
    }
    if (title) title.textContent = details.name;
    if (handle) {
      handle.textContent = details.handle;
      handle.hidden = !details.handle;
    }
    if (note) note.textContent = details.imageData ? 'Tap outside to close' : 'No profile photo yet — showing initials';
    avatarViewerTrigger = avatar;
    openModal('avatarViewer');
    setTimeout(() => $('#avatarViewerClose')?.focus(), 0);
  };

  const updateProfileEditPhotoControls = () => {
    const avatar = $('[data-profile-edit-avatar]');
    setProfileAvatarElement(avatar, pendingProfileAvatar, profileInitials(profile.displayName));
    const removeButton = $('#removeProfileAvatar');
    if (removeButton) removeButton.hidden = !pendingProfileAvatar;
  };

  const syncProfileEditor = () => {
    const displayName = $('#profileDisplayName');
    const username = $('#profileUsername');
    const bio = $('#profileBio');
    const visibility = $('#profileVisibility');
    pendingProfileAvatar = profile.avatarData || '';
    if (displayName) displayName.value = profile.displayName;
    if (username) username.value = `@${profile.username}`;
    if (bio) bio.value = profile.bio;
    if (visibility) visibility.value = profile.visibility;
    const count = $('#profileBioCount');
    if (count) count.textContent = String(profile.bio.length);
    updateProfileEditPhotoControls();
  };

  const openProfileEditor = () => {
    closeModal('settings');
    syncProfileEditor();
    openModal('profileEdit');
    setTimeout(() => $('#profileDisplayName')?.focus(), 180);
  };

  $$('[data-modal]').forEach((button) => {
    button.addEventListener('click', () => openModal(button.dataset.modal));
  });
  $$('[data-close]').forEach((button) => {
    button.addEventListener('click', () => closeModal(button.dataset.close));
  });

  const activeCard = () => $('.video-card.active');
  const setButtonIcon = (button, iconId) => {
    const use = $('use', button);
    if (use) use.setAttribute('href', `#${iconId}`);
  };
  const updateSoundUI = () => {
    $$('[data-action="enableSound"]').forEach((button) => {
      button.classList.toggle('active', soundEnabled);
      button.setAttribute('aria-pressed', String(soundEnabled));
      button.setAttribute('aria-label', soundEnabled ? 'Sound enabled. Tap to unlock audio again' : 'Enable app sound');
    });
    $$('.sound-disc').forEach((button) => {
      const card = button.closest('.video-card');
      const playing = card?.dataset.audioPlaying === 'true';
      button.classList.toggle('muted', !playing);
      button.setAttribute('aria-pressed', String(playing));
      button.setAttribute('aria-label', playing ? 'Pause moment sound' : 'Play moment sound through device speakers');
      setButtonIcon(button, playing ? 'icon-pause' : 'icon-volume');
    });
  };
  const resetCardAudioStates = () => {
    $$('.video-card').forEach((card) => { card.dataset.audioPlaying = 'false'; });
  };
  const enableAppSound = async () => {
    const ready = await audioOutput.unlock();
    soundEnabled = ready;
    updateSoundUI();
    showToast(ready ? 'Sound enabled — audio will play through your device output' : 'This browser does not support app audio output');
  };
  const toggleCardAudio = async (button) => {
    const card = button.closest('.video-card');
    if (!card) return;
    const key = `card:${card.dataset.feedCard || card.dataset.author || card.dataset.caption || 'moment'}`;
    if (audioOutput.isPlaying(key)) {
      audioOutput.stop();
      card.dataset.audioPlaying = 'false';
      updateSoundUI();
      showToast('Moment sound paused');
      return;
    }
    resetCardAudioStates();
    audioOutput.stop();
    soundEnabled = true;
    card.dataset.audioPlaying = 'true';
    updateSoundUI();
    const onEnd = () => {
      card.dataset.audioPlaying = 'false';
      updateSoundUI();
    };
    const track = { id: key, title: card.dataset.musicTitle || 'Moment sound', artist: card.dataset.musicArtist || card.dataset.author || 'Hi Time', genre: 'global' };
    let playback;
    if (card.dataset.musicUrl) {
      playback = audioOutput.playMedia(card.dataset.musicUrl, key, onEnd);
    } else if (card.dataset.mediaType === 'video' && card.dataset.mediaUrl) {
      playback = audioOutput.playMedia(card.dataset.mediaUrl, key, onEnd);
    } else {
      playback = audioOutput.playDemo(track, key, onEnd);
    }
    const started = await playback;
    if (!started) {
      card.dataset.audioPlaying = 'false';
      updateSoundUI();
    } else {
      showToast(`Playing ${track.title} through your device speakers`);
    }
  };
  const parseCompactCount = (value) => {
    const raw = String(value || '').trim().toLowerCase();
    const number = Number.parseFloat(raw.replace(/[^0-9.]/g, '')) || 0;
    return raw.includes('k') ? Math.round(number * 1000) : Math.round(number);
  };
  const formatCompactCount = (value) => value >= 1000 ? `${(value / 1000).toFixed(value >= 10000 ? 0 : 1).replace('.0', '')}k` : String(value);
  const updateCommentCount = (delta = 0) => {
    activeCommentCount = Math.max(0, activeCommentCount + delta);
    const titleCount = $('#commentsTitle span');
    if (titleCount) titleCount.textContent = formatCompactCount(activeCommentCount);
    const cardCount = $('button[data-action="comments"] b', activeCard() || document);
    if (cardCount) cardCount.textContent = formatCompactCount(activeCommentCount);
  };
  const clearReplyTarget = () => {
    replyingTo = '';
    const bar = $('#replyingBar');
    const input = $('#commentInput');
    if (bar) bar.hidden = true;
    if (input) {
      input.placeholder = 'Add to the conversation…';
      input.removeAttribute('aria-label');
    }
  };
  const setReplyTarget = (comment) => {
    const author = $('.comment-meta strong', comment)?.textContent?.replace(/\s+VOICE$/, '') || 'this creator';
    replyingTo = author;
    const bar = $('#replyingBar');
    const label = $('#replyingTo');
    const input = $('#commentInput');
    if (bar) bar.hidden = false;
    if (label) label.textContent = author;
    if (input) {
      input.placeholder = `Reply to ${author}…`;
      input.setAttribute('aria-label', `Reply to ${author}`);
      input.focus();
    }
  };
  const hideCommentActions = () => {
    activeCommentTarget = null;
    const menu = $('#commentActionsMenu');
    if (menu) menu.hidden = true;
  };
  const commentLikeButton = (comment) => $('[data-action="commentLike"]', comment);
  const getCommentLikeCount = (comment) => parseCompactCount(commentLikeButton(comment)?.textContent || '0');
  const setCommentLikeCount = (comment, count) => {
    const button = commentLikeButton(comment);
    if (!button) return;
    const textNode = [...button.childNodes].reverse().find((node) => node.nodeType === Node.TEXT_NODE);
    if (textNode) textNode.nodeValue = ` ${formatCompactCount(Math.max(0, count))}`;
    else button.append(` ${formatCompactCount(Math.max(0, count))}`);
  };
  const commentAgeMinutes = (comment) => {
    if (comment.dataset.created) return Number(comment.dataset.created);
    const age = $('.comment-meta small', comment)?.textContent?.trim().toLowerCase() || '';
    const amount = Number.parseInt(age, 10) || 0;
    if (age === 'now') return Date.now();
    if (age.includes('h')) return Date.now() - amount * 60 * 60 * 1000;
    if (age.includes('d')) return Date.now() - amount * 24 * 60 * 60 * 1000;
    return Date.now() - amount * 60 * 1000;
  };
  const prepareCommentMetadata = () => {
    $$('#commentList article.comment').forEach((comment, index) => {
      if (!comment.dataset.created) {
        const age = $('.comment-meta small', comment)?.textContent?.trim().toLowerCase() || '';
        const amount = Number.parseInt(age, 10) || 0;
        const ageMilliseconds = age === 'now' ? 0 : age.includes('d') ? amount * 24 * 60 * 60 * 1000 : age.includes('h') ? amount * 60 * 60 * 1000 : amount * 60 * 1000;
        comment.dataset.created = String(Date.now() - ageMilliseconds);
      }
      if (!comment.dataset.originalOrder) comment.dataset.originalOrder = String(index);
      comment.dataset.likes = String(getCommentLikeCount(comment));
    });
  };
  const sortComments = (mode = 'top', notify = false) => {
    const list = $('#commentList');
    if (!list) return;
    prepareCommentMetadata();
    commentSortMode = mode === 'newest' ? 'newest' : 'top';
    const comments = $$('#commentList article.comment');
    comments.sort((a, b) => {
      if (commentSortMode === 'newest') return commentAgeMinutes(b) - commentAgeMinutes(a);
      return Number(b.dataset.likes || 0) - Number(a.dataset.likes || 0) || Number(a.dataset.originalOrder || 0) - Number(b.dataset.originalOrder || 0);
    });
    comments.forEach((comment) => list.appendChild(comment));
    $$('[data-comment-sort]').forEach((button) => {
      const selected = button.dataset.commentSort === commentSortMode;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    if (notify) showToast(commentSortMode === 'newest' ? 'Newest comments first' : 'Top comments first');
  };
  const updateVoiceAccessUI = () => {
    const button = $('.comment-privacy');
    const label = $('.comment-privacy span');
    const voiceButton = $('#voiceButton');
    const helper = $('.voice-helper span');
    const accessLabel = voiceAccessLabels[voiceCommentAccess];
    if (label) label.textContent = `Voice notes: ${accessLabel}`;
    if (button) {
      button.setAttribute('aria-label', `Voice comments: ${accessLabel}. Change who can leave voice comments`);
      button.dataset.voiceAccess = voiceCommentAccess;
    }
    if (voiceButton) {
      voiceButton.disabled = voiceCommentAccess === 'off';
      voiceButton.setAttribute('aria-label', voiceCommentAccess === 'off' ? 'Voice comments are off for this moment' : 'Record voice comment');
    }
    if (helper) helper.textContent = voiceCommentAccess === 'off' ? 'Voice comments are off for this moment' : 'Tap the mic to leave a voice note';
  };
  const syncCommentViewport = () => {
    const viewport = window.visualViewport;
    if (!viewport || window.innerWidth > 700) return;
    document.documentElement.style.setProperty('--comment-viewport-height', `${Math.round(viewport.height)}px`);
  };
  const voicePlaybackKey = (button) => {
    if (!button.dataset.voicePlaybackKey) {
      voicePlaybackSequence += 1;
      button.dataset.voicePlaybackKey = `voice:${voicePlaybackSequence}`;
    }
    return button.dataset.voicePlaybackKey;
  };
  const stopVoicePlayback = (button, announce = false) => {
    const key = button.dataset.voicePlaybackKey;
    const timer = voicePlaybackTimers.get(button);
    if (timer) clearTimeout(timer);
    voicePlaybackTimers.delete(button);
    if (key && audioOutput.isPlaying(key)) audioOutput.stop();
    button.classList.remove('playing');
    setButtonIcon(button, 'icon-play');
    button.setAttribute('aria-label', button.closest('.comment-voice-player') ? 'Play voice comment' : 'Play voice note');
    button.closest('.comment-voice-player, .voice-message')?.classList.remove('playing');
    if (announce) showToast('Voice note paused');
  };
  const toggleVoicePlayback = async (button) => {
    const wasPlaying = button.classList.contains('playing');
    $$('.voice-play.playing').forEach((playingButton) => stopVoicePlayback(playingButton));
    if (wasPlaying) {
      showToast('Voice note paused');
      return;
    }
    const player = button.closest('.comment-voice-player, .voice-message');
    const durationText = $('.voice-duration', player)?.textContent || $('strong', player)?.textContent || '0:08';
    const durationParts = durationText.trim().split(':').map(Number);
    const duration = (durationParts.length > 1 ? durationParts[0] * 60 + durationParts[1] : durationParts[0]) || 8;
    const key = voicePlaybackKey(button);
    const audioUrl = player?.dataset.audioUrl || player?.closest('.comment, .voice-message')?.dataset.audioUrl || '';
    audioOutput.stop();
    resetCardAudioStates();
    updateSoundUI();
    button.classList.add('playing');
    setButtonIcon(button, 'icon-pause');
    button.setAttribute('aria-label', 'Pause voice comment');
    player?.classList.add('playing');
    const onEnd = () => stopVoicePlayback(button);
    const started = audioUrl
      ? await audioOutput.playMedia(audioUrl, key, onEnd)
      : await audioOutput.playDemo({ id: key, title: 'Voice note demo', artist: 'Hi Time', genre: 'global' }, key, onEnd);
    if (started) {
      showToast(audioUrl ? 'Playing voice note through your device speakers' : 'Playing a prototype voice-note preview through your device speakers');
      return;
    }
    // Keep the interaction understandable when Web Audio is unavailable, but
    // be explicit that this is only a visual prototype state and no sound ran.
    const fallbackTimer = setTimeout(() => stopVoicePlayback(button), Math.min(duration * 1000, 15000));
    voicePlaybackTimers.set(button, fallbackTimer);
    showToast('Audio output is unavailable in this browser; showing a playback preview');
  };

  const openComments = () => {
    const card = activeCard();
    const title = $('#commentsTitle');
    const context = $('.comment-context');
    const sortTop = $('[data-comment-sort="top"]');
    const sortNewest = $('[data-comment-sort="newest"]');
    const countText = $('button[data-action="comments"] b', card || document)?.textContent || '436';
    activeCommentCount = parseCompactCount(countText);
    commentTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    clearReplyTarget();
    hideCommentActions();
    commentSortMode = 'top';
    if (sortTop && sortNewest) {
      sortTop.classList.add('active');
      sortNewest.classList.remove('active');
      sortTop.setAttribute('aria-selected', 'true');
      sortNewest.setAttribute('aria-selected', 'false');
      sortTop.tabIndex = 0;
      sortNewest.tabIndex = -1;
    }
    if (title) title.innerHTML = `Comments <span>${formatCompactCount(activeCommentCount)}</span>`;
    if (card && context) {
      const author = card.dataset.author || 'Leila Okafor';
      const initials = author.split(' ').map((part) => part[0]).join('').slice(0, 2);
      const avatar = $('.avatar', context);
      const name = $('strong', context);
      const caption = $('small', context);
      if (avatar) avatar.textContent = initials;
      if (name) name.textContent = author;
      if (caption) caption.textContent = card.dataset.caption || 'Join the conversation…';
    }
    sortComments('top');
    updateVoiceAccessUI();
    syncCommentViewport();
    openModal('comments');
    if (window.matchMedia?.('(min-width: 701px)').matches) setTimeout(() => $('#commentInput')?.focus(), 250);
  };

  $$('[data-comment-sort]').forEach((button) => {
    button.addEventListener('click', () => sortComments(button.dataset.commentSort, true));
  });
  window.visualViewport?.addEventListener?.('resize', syncCommentViewport);
  window.visualViewport?.addEventListener?.('scroll', syncCommentViewport);

  const toggleFollow = (button) => {
    const isFollowing = button.classList.toggle('following');
    if (button.classList.contains('follow-link')) button.textContent = isFollowing ? 'Following' : '+ Follow';
    else if (button.classList.contains('mini-follow')) button.textContent = isFollowing ? 'Following' : 'Follow';
    else if (button.classList.contains('orbit-plus')) button.textContent = isFollowing ? '✓' : '+';
    showToast(isFollowing ? 'You are now following this creator' : 'Creator removed from your following list');
  };

  const escapeHtml = (value) => value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' })[character]);

  const appendTextComment = (value) => {
    const list = $('#commentList');
    if (!list || !value.trim()) return;
    const article = document.createElement('article');
    article.className = `comment new-comment${replyingTo ? ' reply-comment' : ''}`;
    article.dataset.own = 'true';
    article.dataset.created = String(Date.now());
    const replyReference = replyingTo ? `<small class="reply-reference">Replying to ${escapeHtml(replyingTo)}</small>` : '';
    article.innerHTML = `<span class="avatar avatar-sage">AM</span><div class="comment-body"><div class="comment-meta"><strong>Amara Miles</strong><small>now</small></div>${replyReference}<p>${escapeHtml(value.trim())}</p><div class="comment-tools"><button data-action="commentLike" aria-label="Like comment" aria-pressed="false"><svg><use href="#icon-heart"></use></svg> 0</button><button data-action="reply">Reply</button><button data-action="commentMore" aria-label="More options for your comment"><svg><use href="#icon-more"></use></svg></button></div></div>`;
    list.appendChild(article);
    updateCommentCount(1);
    clearReplyTarget();
    sortComments(commentSortMode);
    list.scrollTop = commentSortMode === 'newest' ? 0 : list.scrollHeight;
  };

  const appendVoiceComment = () => {
    const list = $('#commentList');
    if (!list) return;
    const audioUrl = lastVoiceRecordingUrl;
    const article = document.createElement('article');
    article.className = `comment voice-comment new-comment${replyingTo ? ' reply-comment' : ''}`;
    article.dataset.own = 'true';
    article.dataset.created = String(Date.now());
    if (audioUrl) article.dataset.audioUrl = audioUrl;
    const replyReference = replyingTo ? `<small class="reply-reference">Replying to ${escapeHtml(replyingTo)}</small>` : '';
    const playerAudioAttribute = audioUrl ? ` data-audio-url="${escapeHtml(audioUrl)}"` : '';
    article.innerHTML = `<span class="avatar avatar-sage">AM</span><div class="comment-body"><div class="comment-meta"><strong>Amara Miles <span class="voice-tag">VOICE</span></strong><small>now</small></div>${replyReference}<div class="comment-voice-player"${playerAudioAttribute}><button class="voice-play" data-action="playVoice" aria-label="Play voice comment"><svg><use href="#icon-play"></use></svg></button><span class="voice-wave"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span><span class="voice-duration">${formatTime(commentSeconds || 8)}</span></div><div class="comment-tools"><button data-action="commentLike" aria-label="Like comment" aria-pressed="false"><svg><use href="#icon-heart"></use></svg> 0</button><button data-action="reply">Reply</button><button data-action="transcribeVoice" aria-pressed="false">Transcript</button><button data-action="commentMore" aria-label="More options for your comment"><svg><use href="#icon-more"></use></svg></button></div></div>`;
    lastVoiceRecordingUrl = '';
    list.appendChild(article);
    updateCommentCount(1);
    clearReplyTarget();
    sortComments(commentSortMode);
    list.scrollTop = commentSortMode === 'newest' ? 0 : list.scrollHeight;
  };

  const formatTime = (seconds) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

  const updateCommentRecorderUI = (recording) => {
    const bar = $('#recordingBar');
    const mic = $('#voiceButton');
    if (!bar || !mic) return;
    bar.hidden = false;
    bar.classList.toggle('is-recording', recording);
    bar.classList.toggle('is-ready', !recording);
    mic.classList.toggle('recording', recording);
    const description = bar.querySelector('.recording-label');
    const done = $('#stopRecording');
    if (description) description.textContent = recording ? 'Recording voice note' : 'Voice note ready to send';
    if (done) done.textContent = recording ? 'Done' : 'Send';
    bar.setAttribute('aria-label', recording ? 'Recording voice note' : 'Voice note ready to send');
  };

  const requestCommentAudioRecording = async () => {
    const mediaDevices = navigator.mediaDevices;
    const Recorder = window.MediaRecorder;
    if (!mediaDevices?.getUserMedia || !Recorder) {
      showToast('Microphone capture is not supported; this prototype will use a demo voice-note preview');
      return;
    }
    try {
      const stream = await mediaDevices.getUserMedia({ audio: true });
      if (!isRecordingComment) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      commentRecorderStream = stream;
      commentAudioChunks = [];
      const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((type) => Recorder.isTypeSupported?.(type));
      commentRecorder = mimeType ? new Recorder(stream, { mimeType }) : new Recorder(stream);
      commentRecorder.addEventListener('dataavailable', (event) => {
        if (event.data?.size) commentAudioChunks.push(event.data);
      });
      commentRecorder.addEventListener('stop', () => {
        const chunks = commentAudioChunks;
        const type = commentRecorder?.mimeType || mimeType || 'audio/webm';
        commentRecorder = null;
        commentAudioChunks = [];
        commentRecorderStream?.getTracks().forEach((track) => track.stop());
        commentRecorderStream = null;
        if (!chunks.length || !hasVoiceRecording) return;
        try {
          if (lastVoiceRecordingUrl) URL.revokeObjectURL(lastVoiceRecordingUrl);
          lastVoiceRecordingUrl = URL.createObjectURL(new Blob(chunks, { type }));
          showToast('Voice note captured — it will play through your device speakers');
        } catch (error) {
          showToast('Voice note captured as a prototype preview');
        }
      });
      commentRecorder.addEventListener('error', () => showToast('The microphone stopped unexpectedly; using a prototype preview'));
      commentRecorder.start();
    } catch (error) {
      commentRecorder = null;
      commentRecorderStream?.getTracks().forEach((track) => track.stop());
      commentRecorderStream = null;
      showToast('Microphone access was unavailable; using a prototype voice-note preview');
    }
  };

  const startCommentRecording = () => {
    if (voiceCommentAccess === 'off') {
      showToast('Voice comments are off for this moment');
      return;
    }
    isRecordingComment = true;
    hasVoiceRecording = false;
    commentSeconds = 0;
    updateCommentRecorderUI(true);
    const time = $('#recordingTime');
    if (time) time.textContent = formatTime(commentSeconds);
    clearInterval(commentTimerId);
    commentTimerId = setInterval(() => {
      commentSeconds += 1;
      if (time) time.textContent = formatTime(commentSeconds);
      if (commentSeconds >= 60) stopCommentRecording();
    }, 1000);
    void requestCommentAudioRecording();
    showToast('Recording your voice note…');
  };

  const stopCommentRecording = () => {
    if (!isRecordingComment) return;
    isRecordingComment = false;
    hasVoiceRecording = true;
    clearInterval(commentTimerId);
    commentTimerId = null;
    if (commentRecorder?.state === 'recording') {
      try { commentRecorder.stop(); } catch (error) { /* recorder already stopped */ }
    }
    updateCommentRecorderUI(false);
  };

  const cancelCommentRecording = () => {
    isRecordingComment = false;
    hasVoiceRecording = false;
    clearInterval(commentTimerId);
    commentTimerId = null;
    if (commentRecorder?.state === 'recording') {
      try { commentRecorder.stop(); } catch (error) { /* recorder already stopped */ }
    }
    commentRecorderStream?.getTracks().forEach((track) => track.stop());
    commentRecorderStream = null;
    if (lastVoiceRecordingUrl) {
      URL.revokeObjectURL(lastVoiceRecordingUrl);
      lastVoiceRecordingUrl = '';
    }
    const bar = $('#recordingBar');
    const mic = $('#voiceButton');
    if (bar) {
      bar.hidden = true;
      bar.classList.remove('is-recording', 'is-ready');
    }
    if (mic) mic.classList.remove('recording');
  };

  const resetCommentRecorder = () => {
    cancelCommentRecording();
    commentSeconds = 0;
    const time = $('#recordingTime');
    if (time) time.textContent = '00:00';
    const done = $('#stopRecording');
    if (done) done.textContent = 'Done';
  };
  const cycleVoiceCommentAccess = () => {
    const modes = ['everyone', 'followers', 'off'];
    const next = modes[(modes.indexOf(voiceCommentAccess) + 1) % modes.length];
    voiceCommentAccess = next;
    if (next === 'off' && (isRecordingComment || hasVoiceRecording)) resetCommentRecorder();
    updateVoiceAccessUI();
    showToast(next === 'everyone' ? 'Everyone can leave voice comments' : next === 'followers' ? 'Only followers can leave voice comments' : 'Voice comments turned off for this moment');
  };

  $('#cancelReply')?.addEventListener('click', () => {
    clearReplyTarget();
    showToast('Reply cancelled');
    $('#commentInput')?.focus();
  });
  $('#voiceButton')?.addEventListener('click', () => {
    if (isRecordingComment) stopCommentRecording();
    else if (hasVoiceRecording) {
      appendVoiceComment();
      cancelCommentRecording();
      showToast('Voice comment added to the conversation');
    } else startCommentRecording();
  });
  $('#stopRecording')?.addEventListener('click', () => {
    if (isRecordingComment) stopCommentRecording();
    else if (hasVoiceRecording) {
      appendVoiceComment();
      cancelCommentRecording();
      showToast('Voice comment added to the conversation');
    }
  });
  $('#cancelRecording')?.addEventListener('click', cancelCommentRecording);
  $('#sendComment')?.addEventListener('click', () => {
    const input = $('#commentInput');
    if (!input) return;
    if (input.value.trim()) {
      appendTextComment(input.value);
      input.value = '';
      showToast('Comment added to the conversation');
    } else if (hasVoiceRecording) {
      appendVoiceComment();
      cancelCommentRecording();
      showToast('Voice comment added to the conversation');
    } else {
      input.focus();
    }
  });
  $('#commentInput')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      $('#sendComment')?.click();
    }
  });

  const openCommentActions = (button) => {
    const menu = $('#commentActionsMenu');
    const comment = button.closest('.comment');
    if (!menu || !comment) return;
    if (activeCommentTarget === comment && !menu.hidden) {
      hideCommentActions();
      return;
    }
    activeCommentTarget = comment;
    const deleteButton = $('[data-action="commentMenuDelete"]', menu);
    if (deleteButton) {
      deleteButton.classList.toggle('is-disabled', !comment.dataset.own);
      deleteButton.setAttribute('aria-disabled', String(!comment.dataset.own));
      deleteButton.setAttribute('aria-label', comment.dataset.own ? 'Delete your comment' : 'Delete comment, unavailable for someone else\'s comment');
    }
    menu.hidden = false;
    menu.setAttribute('aria-label', `Options for ${$('.comment-meta strong', comment)?.textContent?.replace(/\s+VOICE$/, '') || 'comment'}`);
  };
  const deleteActiveComment = () => {
    const comment = activeCommentTarget;
    if (!comment) return;
    if (!comment.dataset.own) {
      hideCommentActions();
      showToast('You can only delete your own comments');
      return;
    }
    const confirmed = typeof window.confirm !== 'function' || window.confirm('Delete this comment?');
    if (!confirmed) {
      hideCommentActions();
      showToast('Comment kept');
      return;
    }
    const playing = $('.voice-play.playing', comment);
    if (playing) stopVoicePlayback(playing);
    if (comment.dataset.audioUrl) URL.revokeObjectURL(comment.dataset.audioUrl);
    comment.remove();
    updateCommentCount(-1);
    hideCommentActions();
    showToast('Comment deleted');
  };
  const reportActiveComment = () => {
    const comment = activeCommentTarget;
    if (!comment) return;
    if (comment.dataset.reported === 'true') {
      hideCommentActions();
      showToast('This comment is already with moderation');
      return;
    }
    comment.dataset.reported = 'true';
    comment.classList.add('reported-comment');
    hideCommentActions();
    showToast('Thanks — comment sent to moderation');
  };
  const toggleCommentTranscript = (button) => {
    const comment = button.closest('.voice-comment');
    if (!comment) return;
    let transcript = $('.voice-transcript', comment);
    if (!transcript) {
      transcript = document.createElement('p');
      transcript.className = 'voice-transcript';
      const author = $('.comment-meta strong', comment)?.textContent?.replace(/\s+VOICE$/, '') || 'This creator';
      transcript.textContent = author === 'Nia Rowe' ? 'This moment feels like a little exhale. I hope you get to keep some of that light today.' : `${author} shared a voice note for this moment.`;
      $('.comment-voice-player', comment)?.after(transcript);
    }
    const visible = !transcript.hidden;
    transcript.hidden = visible;
    button.setAttribute('aria-pressed', String(!visible));
    button.textContent = visible ? 'Transcript' : 'Hide transcript';
    showToast(visible ? 'Transcript hidden' : 'Transcript shown');
  };
  const toggleCommentLike = (button) => {
    const comment = button.closest('.comment');
    if (!comment) return;
    const liked = button.classList.toggle('liked');
    const current = getCommentLikeCount(comment);
    setCommentLikeCount(comment, current + (liked ? 1 : -1));
    comment.dataset.likes = String(getCommentLikeCount(comment));
    button.setAttribute('aria-pressed', String(liked));
    showToast(liked ? 'Comment liked' : 'Like removed');
  };

  const filterMosaic = () => {
    const query = ($('#discoverSearch')?.value || '').trim().toLowerCase();
    const selected = $('.filter-chip.active')?.dataset.discoverFilter || 'all';
    let visible = 0;
    $$('.mosaic-card').forEach((card) => {
      const searchable = (card.dataset.search || '').toLowerCase();
      const queryMatch = !query || searchable.includes(query.replace('#', ''));
      const filterMatch = selected === 'all' || selected === 'trending' || selected === 'creators' || (selected === 'voice' && searchable.includes('voice')) || (selected === 'lagos' && searchable.includes('lagos'));
      const show = queryMatch && filterMatch;
      card.hidden = !show;
      if (show) visible += 1;
    });
    const empty = $('#emptySearch');
    if (empty) empty.hidden = visible !== 0;
  };
  $('#discoverSearch')?.addEventListener('input', filterMosaic);
  $$('.filter-chip').forEach((chip) => chip.addEventListener('click', () => {
    $$('.filter-chip').forEach((item) => item.classList.toggle('active', item === chip));
    filterMosaic();
  }));
  $$('[data-search-fill]').forEach((button) => button.addEventListener('click', () => {
    const input = $('#discoverSearch');
    if (!input) return;
    input.value = button.dataset.searchFill;
    showView('discover');
    filterMosaic();
    input.focus();
  }));

  $$('.profile-tab').forEach((tab) => tab.addEventListener('click', () => {
    $$('.profile-tab').forEach((item) => item.classList.toggle('active', item === tab));
    const tabName = tab.dataset.profileTab;
    showToast(tabName === 'moments' ? 'Showing your moments' : tabName === 'liked' ? 'Showing moments you liked' : 'Showing your saved moments');
  }));
  $('#profileBio')?.addEventListener('input', () => {
    const count = $('#profileBioCount');
    if (count) count.textContent = String($('#profileBio').value.length);
  });
  $('#profileEditForm')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const displayName = $('#profileDisplayName')?.value.trim().slice(0, 80) || '';
    const bio = $('#profileBio')?.value.trim().slice(0, 280) || '';
    const visibility = $('#profileVisibility')?.value === 'private' ? 'private' : 'public';
    if (!displayName) {
      showToast('Add a display name before saving');
      $('#profileDisplayName')?.focus();
      return;
    }
    profile = { ...profile, displayName, bio, visibility, avatarData: pendingProfileAvatar };
    const persisted = persistProfile();
    applyProfileToUI();
    closeModal('profileEdit');
    showToast(persisted ? 'Profile updated on this device' : 'Profile updated for this session — image storage is unavailable');
  });

  $('#profileAvatarInput')?.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    if (!supportedProfileImageTypes.has(file.type)) {
      showToast('Choose a JPG, PNG, or WebP image');
      return;
    }
    if (file.size > MAX_PROFILE_IMAGE_BYTES) {
      showToast('Profile pictures must be 3 MB or smaller');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const imageData = String(reader.result || '');
      if (!PROFILE_IMAGE_PATTERN.test(imageData)) {
        showToast('That image could not be used as a profile picture');
        return;
      }
      pendingProfileAvatar = imageData;
      updateProfileEditPhotoControls();
      showToast('Profile picture ready — save changes to apply it');
    };
    reader.onerror = () => showToast('That image could not be read');
    reader.readAsDataURL(file);
  });

  $('#removeProfileAvatar')?.addEventListener('click', () => {
    pendingProfileAvatar = '';
    updateProfileEditPhotoControls();
    showToast('Profile picture removed — save changes to apply it');
  });
  $$('.inbox-tab').forEach((tab) => tab.addEventListener('click', () => {
    $$('.inbox-tab').forEach((item) => item.classList.toggle('active', item === tab));
    showToast(`${tab.textContent.trim().replace(/\d+/g, '').trim()} view selected`);
  }));

  $$('.toggle input').forEach((toggle) => toggle.addEventListener('change', () => {
    showToast(toggle.checked ? 'Voice replies enabled' : 'Voice replies disabled');
  }));

  const formatPostTags = (value) => value.trim().split(/\s+/).filter(Boolean).map((tag) => tag.startsWith('#') ? tag : `#${tag}`).join(' ');

  const musicGenreLabels = { all: 'All genres', afrobeats: 'Afrobeats', pop: 'Pop', rnb: 'R&B', electronic: 'Electronic', global: 'Global', hiphop: 'Hip-hop', rock: 'Rock', jazz: 'Jazz', classical: 'Classical', house: 'House', folk: 'Folk', custom: 'Device audio' };
  const musicDisplayLabel = (music) => music ? `${music.title} · ${music.artist}` : '';
  const syncMusicPreviewButtons = () => {
    $$('#musicResults [data-action="previewMusic"]').forEach((button) => {
      const playing = button.dataset.trackId === musicPreviewTrackId;
      setButtonIcon(button, playing ? 'icon-pause' : 'icon-play');
      button.classList.toggle('playing', playing);
      button.setAttribute('aria-label', `${playing ? 'Pause' : 'Play prototype preview tone for'} ${button.dataset.trackTitle || 'music track'}`);
    });
  };
  const stopMusicPreview = () => {
    clearTimeout(musicPreviewTimerId);
    musicPreviewTimerId = null;
    audioOutput.stop();
    resetCardAudioStates();
    updateSoundUI();
    musicPreviewTrackId = '';
    const devicePlay = $('.music-device-play');
    if (devicePlay) {
      devicePlay.classList.remove('playing');
      setButtonIcon(devicePlay, 'icon-play');
      devicePlay.setAttribute('aria-label', 'Preview selected device audio');
    }
    syncMusicPreviewButtons();
  };
  const updateMusicUI = () => {
    const attachmentTitle = $('#musicAttachmentTitle');
    const attachmentMeta = $('#musicAttachmentMeta');
    const pickButton = $('#openMusicPicker');
    const clearButton = $('#clearMusic');
    const editorButton = $('#editorMusicButton');
    const editorLabel = $('#editorMusicLabel');
    const devicePreview = $('#musicDevicePreview');
    const deviceName = $('#musicDeviceName');
    const deviceMeta = $('#musicDeviceMeta');
    const hasMusic = Boolean(selectedMusic);
    if (attachmentTitle) attachmentTitle.textContent = hasMusic ? selectedMusic.title : 'Add a soundtrack';
    if (attachmentMeta) attachmentMeta.textContent = hasMusic ? `${selectedMusic.artist} · ${musicGenreLabels[selectedMusic.genre] || 'Music'} · ${selectedMusic.duration}${selectedMusic.source === 'library' ? ' · prototype preview tone' : ''}` : 'Choose from the Hi Time library or your device.';
    if (pickButton) {
      const label = $('span', pickButton);
      if (label) label.textContent = hasMusic ? 'Change music' : 'Choose music';
      pickButton.classList.toggle('selected', hasMusic);
    }
    if (clearButton) clearButton.hidden = !hasMusic;
    if (editorLabel) editorLabel.textContent = hasMusic ? musicDisplayLabel(selectedMusic) : 'Choose a soundtrack';
    if (editorButton) {
      editorButton.classList.toggle('selected', hasMusic);
      editorButton.setAttribute('aria-label', hasMusic ? `Change attached music: ${musicDisplayLabel(selectedMusic)}` : 'Choose music for this moment');
    }
    if (devicePreview) devicePreview.hidden = selectedMusic?.source !== 'device';
    if (deviceName && selectedMusic?.source === 'device') deviceName.textContent = selectedMusic.name || selectedMusic.title;
    if (deviceMeta && selectedMusic?.source === 'device') deviceMeta.textContent = 'Audio file ready to attach';
  };
  const setSelectedMusic = (music, notify = false, revokeOld = true) => {
    if (revokeOld && selectedMusic?.source === 'device' && selectedMusic.url && selectedMusic.url !== music?.url) URL.revokeObjectURL(selectedMusic.url);
    stopMusicPreview();
    selectedMusic = music;
    updateMusicUI();
    renderEditorPreview();
    if (notify && music) showToast(`Attached ${music.title} · ${music.artist}`);
  };
  const clearSelectedMusic = (notify = true, revokeOld = true) => {
    if (!selectedMusic) return;
    const oldTitle = selectedMusic.title;
    setSelectedMusic(null, false, revokeOld);
    const input = $('#musicDeviceInput');
    if (input) input.value = '';
    if (notify) showToast(`Removed ${oldTitle} from this moment`);
  };
  const renderMusicResults = () => {
    const results = $('#musicResults');
    if (!results) return;
    const query = ($('#musicSearch')?.value || '').trim().toLowerCase();
    const visibleTracks = musicLibrary.filter((track) => {
      const matchesGenre = musicGenre === 'all' || track.genre === musicGenre;
      const searchText = `${track.title} ${track.artist} ${track.genre} ${track.region} ${track.mood}`.toLowerCase();
      return matchesGenre && (!query || searchText.includes(query));
    });
    if (!visibleTracks.length) {
      results.innerHTML = '<div class="music-empty"><svg><use href="#icon-search"></use></svg><strong>No tracks found</strong><span>Try another song, singer or genre.</span></div>';
      return;
    }
    results.innerHTML = visibleTracks.map((track) => {
      const selected = selectedMusic?.id === track.id;
      const genreLabel = musicGenreLabels[track.genre] || track.genre;
      return `<article class="music-track${selected ? ' selected' : ''}" data-track-id="${track.id}" role="listitem"><span class="music-track-art genre-${track.genre}" aria-hidden="true"><svg><use href="#icon-music"></use></svg><i></i></span><span class="music-track-copy"><strong>${escapeHtml(track.title)}</strong><small>${escapeHtml(track.artist)} · ${escapeHtml(track.region)}</small><em>${escapeHtml(genreLabel)} · ${escapeHtml(track.duration)} · ${escapeHtml(track.mood)} · demo preview</em></span><button type="button" class="music-preview-button" data-action="previewMusic" data-track-id="${track.id}" data-track-title="${escapeHtml(track.title)}" aria-label="Play prototype preview tone for ${escapeHtml(track.title)}"><svg><use href="#icon-play"></use></svg></button><button type="button" class="music-use-button" data-action="selectMusic" data-track-id="${track.id}">${selected ? 'Selected' : 'Use'}</button></article>`;
    }).join('');
    syncMusicPreviewButtons();
  };
  const setMusicSource = (source) => {
    musicSource = source === 'device' ? 'device' : 'library';
    $$('[data-music-source]').forEach((button) => {
      const selected = button.dataset.musicSource === musicSource;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    const libraryPanel = $('#musicLibraryPanel');
    const devicePanel = $('#musicDevicePanel');
    if (libraryPanel) libraryPanel.hidden = musicSource !== 'library';
    if (devicePanel) devicePanel.hidden = musicSource !== 'device';
    if (musicSource === 'library') renderMusicResults();
    updateMusicUI();
  };
  const previewMusicTrack = (trackId) => {
    if (musicPreviewTrackId === trackId && audioOutput.isPlaying(`library:${trackId}`)) {
      stopMusicPreview();
      showToast('Music preview paused');
      return;
    }
    const track = musicLibrary.find((item) => item.id === trackId);
    if (!track) return;
    stopMusicPreview();
    musicPreviewTrackId = track.id;
    syncMusicPreviewButtons();
    musicPreviewTimerId = setTimeout(() => stopMusicPreview(), 3200);
    audioOutput.playDemo(track, `library:${track.id}`, () => {
      musicPreviewTrackId = '';
      syncMusicPreviewButtons();
    }).then((started) => {
      if (!started) {
        musicPreviewTrackId = '';
        syncMusicPreviewButtons();
        showToast('Audio output is unavailable for this prototype preview');
        return;
      }
      showToast(`Playing a prototype preview tone for ${track.title} · ${track.artist}`);
    });
  };
  const previewDeviceMusic = () => {
    if (selectedMusic?.source !== 'device' || !selectedMusic.url) {
      showToast('Choose an audio file from your device first');
      return;
    }
    const key = `device:${selectedMusic.id}`;
    const button = $('.music-device-play');
    if (audioOutput.isPlaying(key)) {
      stopMusicPreview();
      showToast('Device music preview paused');
      return;
    }
    stopMusicPreview();
    if (button) {
      button.classList.add('playing');
      setButtonIcon(button, 'icon-pause');
      button.setAttribute('aria-label', 'Pause selected device audio');
    }
    audioOutput.playMedia(selectedMusic.url, key, () => { updateMusicUI(); stopMusicPreview(); }).then((started) => {
      if (started) showToast(`Playing ${selectedMusic.title} through your device speakers`);
      else if (button) {
        button.classList.remove('playing');
        setButtonIcon(button, 'icon-play');
      }
    });
  };
  const selectMusicTrack = (trackId) => {
    const track = musicLibrary.find((item) => item.id === trackId);
    if (!track) return;
    setSelectedMusic({ ...track, source: 'library' }, true);
    closeModal('music');
  };
  const openMusicPicker = () => {
    setMusicSource(selectedMusic?.source === 'device' ? 'device' : 'library');
    renderMusicResults();
    openModal('music');
    if (musicSource === 'library' && window.matchMedia?.('(min-width: 701px)').matches) setTimeout(() => $('#musicSearch')?.focus(), 150);
  };
  const handleDeviceMusic = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      event.target.value = '';
      showToast('That audio file is larger than 20 MB');
      return;
    }
    const url = URL.createObjectURL(file);
    const title = file.name.replace(/\.[^/.]+$/, '') || 'Device audio';
    setSelectedMusic({ id: `device-${Date.now()}`, source: 'device', title, artist: 'From your device', genre: 'custom', region: 'Your device', duration: 'Audio file', name: file.name, url }, true);
    setMusicSource('device');
  };
  $$('[data-music-source]').forEach((button) => button.addEventListener('click', () => setMusicSource(button.dataset.musicSource)));
  $$('[data-music-genre]').forEach((button) => button.addEventListener('click', () => {
    musicGenre = button.dataset.musicGenre || 'all';
    $$('[data-music-genre]').forEach((item) => {
      const selected = item === button;
      item.classList.toggle('active', selected);
      item.setAttribute('aria-selected', String(selected));
    });
    renderMusicResults();
  }));
  $('#musicSearch')?.addEventListener('input', renderMusicResults);
  $('#musicDeviceInput')?.addEventListener('change', handleDeviceMusic);
  $('#openMusicPicker')?.addEventListener('click', openMusicPicker);
  $('#editorMusicButton')?.addEventListener('click', openMusicPicker);
  $('#clearMusic')?.addEventListener('click', () => clearSelectedMusic());
  renderMusicResults();

  const renderEditorPreview = () => {
    const preview = $('#editorPreview');
    if (!preview) return;
    const caption = $('#postCaption')?.value.trim() || 'Your next moment starts here.';
    const tags = formatPostTags($('#postTags')?.value || '#hTime') || '#hTime';
    const safeCaption = escapeHtml(caption);
    const safeTags = escapeHtml(tags);
    let art = '<div class="editor-preview-art editor-demo-art"><span class="editor-preview-mark">HI TIME</span><span class="editor-preview-status"><svg><use href="#icon-sparkle"></use></svg> READY TO SHARE</span></div>';
    if (pendingMedia.type === 'image' && pendingMedia.url) {
      art = `<div class="editor-preview-art"><img class="editor-media" src="${escapeHtml(pendingMedia.url)}" alt="Selected moment preview" /><span class="editor-preview-status"><svg><use href="#icon-image"></use></svg> PHOTO</span></div>`;
    } else if (pendingMedia.type === 'video' && pendingMedia.url) {
      art = `<div class="editor-preview-art"><video class="editor-media" src="${escapeHtml(pendingMedia.url)}" autoplay muted loop playsinline></video><span class="editor-preview-status"><svg><use href="#icon-video"></use></svg> VIDEO</span></div>`;
    } else if (pendingMedia.type === 'recording') {
      art = '<div class="editor-preview-art editor-capture-art"><span class="editor-preview-mark">YOUR MOMENT</span><span class="editor-preview-status"><svg><use href="#icon-video"></use></svg> CAPTURED</span></div>';
    }
    const musicMarkup = selectedMusic ? `<small id="editorPreviewMusic" class="editor-preview-music"><svg><use href="#icon-music"></use></svg><span>${escapeHtml(musicDisplayLabel(selectedMusic))}</span></small>` : '<small id="editorPreviewMusic" class="editor-preview-music" hidden><svg><use href="#icon-music"></use></svg><span></span></small>';
    preview.innerHTML = `${art}<div class="editor-preview-copy"><span class="mini-label"><span class="gold-dot"></span> PREVIEW</span><p id="editorPreviewCaption">${safeCaption}</p><small id="editorPreviewTags">${safeTags}</small>${musicMarkup}</div>`;
  };
  updateMusicUI();

  const openEditor = (prompt = '') => {
    if (prompt && !$('#postCaption')?.value.trim()) {
      pendingPrompt = prompt;
      const caption = $('#postCaption');
      if (caption) caption.value = prompt;
    }
    if (!pendingMedia.type) pendingMedia = { type: 'demo', url: '', name: 'Camera preview' };
    renderEditorPreview();
    openModal('editor');
    setTimeout(() => $('#postCaption')?.focus(), 180);
  };

  const addPublishedMomentToProfile = (media) => {
    const grid = $('#profileGrid');
    if (!grid) return;
    const tile = document.createElement('button');
    tile.className = `profile-tile user-tile ${media.type === 'demo' || media.type === 'recording' ? 'user-tile-demo' : ''}`;
    tile.dataset.action = 'openMoment';
    tile.setAttribute('aria-label', 'Open your newly posted moment');
    if (media.url) tile.style.setProperty('--user-tile-image', `url("${media.url}")`);
    tile.innerHTML = '<span class="tile-play"><svg><use href="#icon-play"></use></svg></span><span class="tile-stat"><svg><use href="#icon-heart"></use></svg> 0</span>';
    grid.prepend(tile);
  };

  const publishMoment = () => {
    const caption = $('#postCaption')?.value.trim() || 'A little moment from today.';
    const tags = formatPostTags($('#postTags')?.value || '#hTime') || '#hTime';
    const privacy = $('#postPrivacy')?.value || 'Everyone';
    const allowComments = $('#postAllowComments')?.checked ?? true;
    const allowDownloads = $('#postAllowDownloads')?.checked ?? false;
    const music = selectedMusic ? { ...selectedMusic } : null;
    const media = { ...pendingMedia };
    const stage = $('#feedStage');
    if (!stage) return;
    const article = document.createElement('article');
    article.className = 'video-card user-post-card';
    article.dataset.author = profile.displayName;
    article.dataset.handle = profile.username;
    article.dataset.caption = caption;
    article.dataset.tags = tags;
    article.dataset.privacy = privacy;
    article.dataset.allowComments = String(allowComments);
    article.dataset.allowDownloads = String(allowDownloads);
    article.dataset.mediaType = media.type || '';
    article.dataset.mediaUrl = media.url || '';
    if (music) {
      article.dataset.musicTitle = music.title;
      article.dataset.musicArtist = music.artist;
      article.dataset.musicSource = music.source;
      article.dataset.musicUrl = music.url || '';
    }
    let art = '<div class="video-art user-post-media user-post-demo"><div class="user-post-orbit"></div><span class="user-post-wordmark">HI TIME</span><span class="scene-location"><svg><use href="#icon-pin"></use></svg> Lagos, NG</span></div>';
    if (media.type === 'image' && media.url) art = `<div class="video-art user-post-media"><img class="user-media" src="${escapeHtml(media.url)}" alt="${escapeHtml(caption)}" /><span class="scene-location"><svg><use href="#icon-pin"></use></svg> Lagos, NG</span></div>`;
    if (media.type === 'video' && media.url) art = `<div class="video-art user-post-media"><video class="user-media" src="${escapeHtml(media.url)}" autoplay muted loop playsinline></video><span class="scene-location"><svg><use href="#icon-pin"></use></svg> Lagos, NG</span></div>`;
    if (media.type === 'recording') art = '<div class="video-art user-post-media user-post-capture"><div class="user-post-orbit"></div><span class="user-post-wordmark">CAPTURED<br /><em>in the moment</em></span><span class="scene-location"><svg><use href="#icon-pin"></use></svg> Lagos, NG</span></div>';
    article.innerHTML = `${art}<div class="video-vignette"></div><div class="video-topline"><span class="live-signal"><i></i> JUST NOW</span><button class="video-more" data-action="more" aria-label="More options"><svg><use href="#icon-more"></use></svg></button></div><div class="video-caption"><div class="creator-line"><button class="avatar avatar-sage avatar-small" data-profile-avatar data-action="author" aria-label="Open ${escapeHtml(profile.displayName)} profile">${escapeHtml(profileInitials(profile.displayName))}</button><button class="creator-name" data-action="author">${escapeHtml(profile.displayName)}</button><button class="follow-link following" data-action="follow">Following</button></div><p>${escapeHtml(caption)}</p><div class="tag-line">${tags.split(' ').map((tag) => `<span>${escapeHtml(tag)}</span>`).join('')}</div><div class="audio-line"><svg><use href="#icon-music"></use></svg><span>${music ? `${escapeHtml(music.title)} · ${escapeHtml(music.artist)}` : `Original sound · ${escapeHtml(profile.displayName)}`}</span><span class="equalizer"><i></i><i></i><i></i></span></div></div><div class="video-actions"><button class="video-action like-button" data-action="like" aria-label="Like video"><span class="action-bubble"><svg><use href="#icon-heart"></use></svg></span><b>0</b></button><button class="video-action" data-action="comments" aria-label="Open comments"><span class="action-bubble"><svg><use href="#icon-comment"></use></svg></span><b>0</b></button><button class="video-action" data-action="save" aria-label="Save video"><span class="action-bubble"><svg><use href="#icon-bookmark"></use></svg></span><b>Save</b></button><button class="video-action" data-action="share" aria-label="Share video"><span class="action-bubble"><svg><use href="#icon-share"></use></svg></span><b>Share</b></button><button class="sound-disc" data-action="mute" aria-label="Mute video"><svg><use href="#icon-volume"></use></svg></button></div>`;
    stage.prepend(article);
    applyProfileToUI();
    makeAvatarsInteractive(article);
    addPublishedMomentToProfile(media);
    postCount += 1;
    feedIndex = 0;
    closeModal('editor');
    showView('home');
    updateFeedCard(0);
    updateSoundUI();
    showToast(`Moment posted to ${privacy.toLowerCase()} · ${postCount} shared`);
    clearSelectedMusic(false, false);
    pendingMedia = { type: 'demo', url: '', name: 'Camera preview' };
    pendingPrompt = '';
    const form = $('#editorForm');
    form?.reset();
    const count = $('#captionCount');
    if (count) count.textContent = '0';
  };

  $('#postCaption')?.addEventListener('input', () => {
    const count = $('#captionCount');
    if (count) count.textContent = String($('#postCaption').value.length);
    renderEditorPreview();
  });
  $('#postTags')?.addEventListener('input', renderEditorPreview);
  $('#coverPicker')?.addEventListener('click', () => showToast('Cover picker preview is ready'));
  $('#saveDraft')?.addEventListener('click', () => {
    closeModal('editor');
    showToast('Draft saved — finish it whenever you are ready');
  });
  $('#editorForm')?.addEventListener('submit', (event) => {
    event.preventDefault();
    publishMoment();
  });

  $$('.panel-tab').forEach((tab) => tab.addEventListener('click', () => {
    $$('.panel-tab').forEach((item) => item.classList.toggle('active', item === tab));
    const record = $('#recordPanel');
    const upload = $('#uploadPanel');
    if (record) record.hidden = tab.dataset.createPanel !== 'record';
    if (upload) upload.hidden = tab.dataset.createPanel !== 'upload';
  }));
  $$('.creation-mode').forEach((mode) => mode.addEventListener('click', () => {
    $$('.creation-mode').forEach((item) => item.classList.toggle('active', item === mode));
    if (mode.dataset.createMode === 'photo') showToast('Photo mode selected');
    if (mode.dataset.createMode === 'text') showToast('Text moment mode selected');
  }));

  const cameraStage = $('#cameraStage');
  const cameraPreview = $('#cameraPreview');
  const recordButton = $('#recordButton');
  const recordTimer = $('#recordTimer');
  const cameraTip = cameraStage?.querySelector('.camera-tip');
  const cameraFlashButton = cameraStage?.querySelector('[data-action="flash"]');

  const setCameraTip = (message, icon = 'icon-sparkle') => {
    if (cameraTip) cameraTip.innerHTML = `<svg><use href="#${icon}"></use></svg> ${message}`;
  };

  const stopCameraStream = () => {
    cameraStream?.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    if (cameraPreview) {
      if (cameraPreview.srcObject) cameraPreview.pause?.();
      cameraPreview.srcObject = null;
      cameraPreview.hidden = true;
    }
    cameraStage?.classList.remove('has-live-camera', 'front-camera');
    cameraFlashButton?.classList.remove('active');
    if (!cameraStage?.classList.contains('recording')) setCameraTip('Tap record to enable camera');
  };

  const attachCameraStream = async (stream) => {
    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) {
      stream.getTracks().forEach((track) => track.stop());
      return false;
    }
    cameraStream = stream;
    if (cameraPreview) {
      cameraPreview.srcObject = stream;
      cameraPreview.hidden = false;
      cameraPreview.muted = true;
      try { await cameraPreview.play(); } catch (error) { /* autoplay can wait for the next gesture */ }
    }
    cameraStage?.classList.toggle('has-live-camera', true);
    cameraStage?.classList.toggle('front-camera', cameraFacingMode === 'user');
    setCameraTip('Live camera preview', 'icon-video');
    return true;
  };

  const cameraConstraints = (withAudio = true) => ({
    video: {
      facingMode: { ideal: cameraFacingMode },
      width: { ideal: 1080 },
      height: { ideal: 1920 },
    },
    audio: withAudio ? { echoCancellation: true, noiseSuppression: true } : false,
  });

  const requestCameraAccess = async () => {
    const liveVideo = cameraStream?.getVideoTracks().some((track) => track.readyState === 'live');
    if (liveVideo) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('Camera access needs a secure HTTPS connection and a supported browser');
      return false;
    }
    if (cameraAccessPromise) return cameraAccessPromise;
    cameraAccessPromise = (async () => {
      let stream;
      let hasAudio = true;
      try {
        stream = await navigator.mediaDevices.getUserMedia(cameraConstraints(true));
      } catch (error) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(cameraConstraints(false));
          hasAudio = false;
        } catch (cameraError) {
          const denied = cameraError?.name === 'NotAllowedError' || error?.name === 'NotAllowedError';
          showToast(denied ? 'Camera permission was denied. Enable it in your browser settings and try again.' : 'The camera could not be opened on this device');
          return false;
        }
      }
      const attached = await attachCameraStream(stream);
      if (attached && !hasAudio) showToast('Camera is ready. Microphone access was unavailable, so this capture will be silent.');
      return attached;
    })();
    try {
      return await cameraAccessPromise;
    } finally {
      cameraAccessPromise = null;
    }
  };

  const cameraRecordingType = () => {
    const Recorder = window.MediaRecorder;
    if (!Recorder) return '';
    return [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/mp4;codecs=h264,aac',
      'video/mp4',
      'video/webm',
    ].find((type) => !Recorder.isTypeSupported || Recorder.isTypeSupported(type)) || '';
  };

  const saveCameraCapture = (chunks, mimeType) => {
    if (!chunks.length) {
      showToast('No camera data was captured. Please try recording again.');
      return;
    }
    const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
    const url = URL.createObjectURL(blob);
    if (pendingMedia.url?.startsWith('blob:')) URL.revokeObjectURL(pendingMedia.url);
    const extension = blob.type.includes('mp4') ? 'mp4' : 'webm';
    pendingMedia = { type: 'video', url, name: `Camera capture.${extension}` };
    setCameraTip('Video captured — continue to edit', 'icon-video');
    showToast('Video captured. Continue to edit it before posting.');
  };

  const startCameraRecording = () => {
    const Recorder = window.MediaRecorder;
    if (!cameraStream) return false;
    if (!Recorder) {
      showToast('Live camera preview is ready, but this browser cannot record video. Choose Gallery instead.');
      return false;
    }
    const mimeType = cameraRecordingType();
    try {
      const recorder = mimeType ? new Recorder(cameraStream, { mimeType }) : new Recorder(cameraStream);
      cameraRecorder = recorder;
      cameraChunks = [];
      cameraShouldCapture = false;
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data?.size) cameraChunks.push(event.data);
      });
      recorder.addEventListener('stop', () => {
        const chunks = cameraChunks.slice();
        const shouldCapture = cameraShouldCapture;
        const type = recorder.mimeType || mimeType || 'video/webm';
        cameraRecorder = null;
        cameraChunks = [];
        cameraShouldCapture = false;
        if (shouldCapture) saveCameraCapture(chunks, type);
        stopCameraStream();
        if (shouldCapture && chunks.length) setCameraTip('Video captured — continue to edit', 'icon-video');
      });
      recorder.addEventListener('error', () => {
        cameraShouldCapture = false;
        showToast('The camera recording stopped unexpectedly. Please try again.');
      });
      recorder.start(250);
    } catch (error) {
      cameraRecorder = null;
      cameraChunks = [];
      showToast('This browser could not start a camera recording');
      return false;
    }
    cameraStage?.classList.add('recording');
    createSeconds = 0;
    if (recordButton) recordButton.setAttribute('aria-label', 'Stop recording');
    if (recordTimer) recordTimer.textContent = formatTime(createSeconds);
    clearInterval(createTimerId);
    createTimerId = setInterval(() => {
      createSeconds += 1;
      if (recordTimer) recordTimer.textContent = formatTime(createSeconds);
      if (createSeconds >= 60) stopCameraRecording(true);
    }, 1000);
    showToast('Recording started — tap again to finish');
    return true;
  };

  const stopCameraRecording = (captured = false) => {
    cameraStage?.classList.remove('recording');
    clearInterval(createTimerId);
    createTimerId = null;
    if (recordButton) recordButton.setAttribute('aria-label', 'Start recording');
    cameraShouldCapture = captured;
    if (cameraRecorder?.state === 'recording') {
      try {
        cameraRecorder.stop();
        return;
      } catch (error) { /* fall through to cleanup */ }
    }
    cameraShouldCapture = false;
    stopCameraStream();
  };

  const flipCamera = async () => {
    if (cameraStage?.classList.contains('recording')) {
      showToast('Finish the current recording before flipping the camera');
      return;
    }
    cameraFacingMode = cameraFacingMode === 'user' ? 'environment' : 'user';
    const hadCamera = Boolean(cameraStream);
    stopCameraStream();
    if (hadCamera) {
      const opened = await requestCameraAccess();
      if (opened) showToast(cameraFacingMode === 'user' ? 'Front camera active' : 'Rear camera active');
    } else {
      showToast(cameraFacingMode === 'user' ? 'Front camera selected' : 'Rear camera selected');
    }
  };

  const toggleCameraFlash = async (button) => {
    const track = cameraStream?.getVideoTracks()[0];
    const capabilities = track?.getCapabilities?.();
    if (!track || !capabilities?.torch || typeof track.applyConstraints !== 'function') {
      showToast('Flash control is unavailable until a compatible camera is active');
      return;
    }
    const enabled = !button.classList.contains('active');
    try {
      await track.applyConstraints({ advanced: [{ torch: enabled }] });
      button.classList.toggle('active', enabled);
      showToast(enabled ? 'Camera light on' : 'Camera light off');
    } catch (error) {
      showToast('This camera does not support the flash control');
    }
  };

  recordButton?.addEventListener('click', async () => {
    if (cameraStage?.classList.contains('recording')) {
      stopCameraRecording(true);
      return;
    }
    if (recordButton) recordButton.disabled = true;
    const opened = await requestCameraAccess();
    if (recordButton) recordButton.disabled = false;
    if (opened) startCameraRecording();
  });

  $$('[data-nav]').forEach((button) => button.addEventListener('click', () => {
    if (button.dataset.nav !== 'create') {
      if (cameraStage?.classList.contains('recording')) stopCameraRecording(false);
      else stopCameraStream();
    }
  }));
  window.addEventListener('pagehide', () => {
    if (cameraStage?.classList.contains('recording')) stopCameraRecording(false);
    else stopCameraStream();
  });
  $('#galleryButton')?.addEventListener('click', () => $('#mediaUpload')?.click());
  $('#mediaUpload')?.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (pendingMedia.url?.startsWith('blob:')) URL.revokeObjectURL(pendingMedia.url);
    const url = URL.createObjectURL(file);
    pendingMedia = { type: file.type.startsWith('video/') ? 'video' : 'image', url, name: file.name };
    const preview = $('#uploadPreview');
    const name = $('#uploadName');
    const continueButton = $('#uploadContinue');
    if (preview) preview.hidden = false;
    if (name) name.textContent = file.name;
    if (continueButton) continueButton.disabled = false;
    if (cameraStage && file.type.startsWith('image/')) {
      cameraStage.querySelector('.camera-art').style.backgroundImage = `linear-gradient(180deg, rgba(8,12,20,.05), rgba(8,12,20,.4)), url(\"${url}\")`;
      cameraStage.querySelector('.camera-art').style.backgroundSize = 'cover';
      cameraStage.querySelector('.camera-art').style.backgroundPosition = 'center';
      $$('.camera-art > *').forEach((item) => { item.style.opacity = '.25'; });
    }
    if (cameraStage && file.type.startsWith('video/')) {
      cameraStage.querySelector('.camera-tip').innerHTML = '<svg><use href="#icon-video"></use></svg> Video ready to edit';
    }
    showToast(`${file.name} is ready to edit`);
  });
  $('#clearUpload')?.addEventListener('click', () => {
    const input = $('#mediaUpload');
    const preview = $('#uploadPreview');
    const continueButton = $('#uploadContinue');
    if (pendingMedia.url?.startsWith('blob:')) URL.revokeObjectURL(pendingMedia.url);
    pendingMedia = { type: 'demo', url: '', name: 'Camera preview' };
    if (input) input.value = '';
    if (preview) preview.hidden = true;
    if (continueButton) continueButton.disabled = true;
    showToast('Upload removed');
  });
  $('#uploadContinue')?.addEventListener('click', () => openEditor());
  $('#openEditor')?.addEventListener('click', () => openEditor());
  $$('.prompt-item').forEach((prompt) => prompt.addEventListener('click', () => {
    pendingPrompt = prompt.dataset.prompt || '';
    const caption = $('#postCaption');
    if (caption) caption.value = pendingPrompt;
    showToast(`Prompt selected: ${pendingPrompt}`);
  }));

  const appendMessage = (text) => {
    const messages = $('#chatMessages');
    if (!messages || !text.trim()) return;
    const message = document.createElement('div');
    message.className = 'message sent';
    message.innerHTML = `<div><p>${escapeHtml(text.trim())}</p><small>now <svg><use href="#icon-check-double"></use></svg></small></div>`;
    messages.appendChild(message);
    messages.scrollTop = messages.scrollHeight;
  };
  $('#sendMessage')?.addEventListener('click', () => {
    const input = $('#chatInput');
    if (input?.value.trim()) {
      appendMessage(input.value);
      input.value = '';
      showToast('Message sent');
    }
  });
  $('#chatInput')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      $('#sendMessage')?.click();
    }
  });
  $$('.conversation').forEach((conversation) => conversation.addEventListener('click', () => {
    $$('.conversation').forEach((item) => item.classList.toggle('active', item === conversation));
    activeConversation = conversation.dataset.conversation;
    if (activeConversation !== 'maya') showToast('Conversation preview selected');
  }));

  const setAuthMode = (mode) => {
    $$('.auth-switch-button').forEach((button) => button.classList.toggle('active', button.dataset.authMode === mode));
    const title = $('#authTitle');
    const submit = $('#authSubmitText');
    const eyebrow = $('.auth-form > .eyebrow');
    if (mode === 'signup') {
      if (eyebrow) eyebrow.textContent = 'JOIN THE COMMUNITY';
      if (title) title.innerHTML = 'Make room for<br /><em>what matters.</em>';
      if (submit) submit.textContent = 'Create my account';
    } else {
      if (eyebrow) eyebrow.textContent = 'WELCOME BACK';
      if (title) title.innerHTML = 'Make room for<br /><em>what matters.</em>';
      if (submit) submit.textContent = 'Log in to Hi Time';
    }
  };
  $$('.auth-switch-button').forEach((button) => button.addEventListener('click', () => setAuthMode(button.dataset.authMode)));
  $('#authForm')?.addEventListener('submit', (event) => {
    event.preventDefault();
    closeModal('auth');
    showToast('Welcome to your Hi Time');
  });

  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!button || button.disabled) return;
    button.classList.remove('button-clicked');
    void button.offsetWidth;
    button.classList.add('button-clicked');
    window.setTimeout(() => button.classList.remove('button-clicked'), 360);
  }, true);

  document.addEventListener('click', (event) => {
    const clickedElement = event.target instanceof Element ? event.target : null;
    if (activeCommentTarget && !clickedElement?.closest('#commentActionsMenu') && !clickedElement?.closest('[data-action="commentMore"]')) hideCommentActions();
    const target = clickedElement?.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    switch (action) {
      case 'comments': openComments(); break;
      case 'like': {
        target.classList.toggle('liked');
        const count = target.querySelector('b');
        if (count && target.classList.contains('liked')) count.textContent = '18.5k';
        showToast(target.classList.contains('liked') ? 'Added to your likes' : 'Removed from your likes');
        break;
      }
      case 'save':
        target.classList.toggle('saved');
        showToast(target.classList.contains('saved') ? 'Saved to your moments' : 'Removed from saved moments');
        break;
      case 'follow': toggleFollow(target); break;
      case 'share':
      case 'shareProfile':
        if (navigator.clipboard && action === 'shareProfile') navigator.clipboard.writeText(window.location.href).catch(() => {});
        showToast(action === 'shareProfile' ? 'Profile link copied to clipboard' : 'Share options are ready');
        break;
      case 'enableSound':
        enableAppSound();
        break;
      case 'mute':
        toggleCardAudio(target);
        break;
      case 'author':
        if (target.classList.contains('avatar')) openAvatarViewer(target);
        else {
          showView('profile');
          showToast('Creator profile preview');
        }
        break;
      case 'browse':
        showView('discover');
        break;
      case 'openMoment':
        closeModal('comments');
        showView('home');
        showToast('Opening moment in your feed');
        break;
      case 'previewMusic':
        previewMusicTrack(target.dataset.trackId);
        break;
      case 'previewDeviceMusic':
        previewDeviceMusic();
        break;
      case 'selectMusic':
        selectMusicTrack(target.dataset.trackId);
        break;
      case 'clearDeviceMusic':
        clearSelectedMusic();
        break;
      case 'openMusicDevice':
        $('#musicDeviceInput')?.click();
        break;
      case 'more':
      case 'conversationMore':
        showToast('More options are coming to the prototype');
        break;
      case 'commentMore':
        openCommentActions(target);
        break;
      case 'commentMenuDelete':
        deleteActiveComment();
        break;
      case 'commentMenuReport':
        reportActiveComment();
        break;
      case 'closeCommentMenu':
        hideCommentActions();
        break;
      case 'voicePrivacy':
        cycleVoiceCommentAccess();
        break;
      case 'moreTrending':
        showToast('Trending options are ready to explore');
        break;
      case 'browseCreators':
        showView('discover');
        $$('.filter-chip').forEach((chip) => chip.classList.toggle('active', chip.dataset.discoverFilter === 'creators'));
        filterMosaic();
        showToast('Showing creators to know');
        break;
      case 'voiceCall':
        target.classList.toggle('calling');
        showToast(target.classList.contains('calling') ? 'Starting a voice call preview' : 'Voice call preview ended');
        break;
      case 'forgotPassword':
        showToast('Password recovery instructions are ready for your email');
        break;
      case 'socialLogin':
        showToast(`${target.dataset.provider} sign-in is ready for the prototype`);
        break;
      case 'settingsRow':
        $$('.settings-row').forEach((row) => row.classList.toggle('selected', row === target));
        showToast(`${target.dataset.setting} selected`);
        break;
      case 'commentLike':
        toggleCommentLike(target);
        break;
      case 'reply': {
        const comment = target.closest('.comment');
        if (comment) {
          setReplyTarget(comment);
          showToast(`Replying to ${$('.comment-meta strong', comment)?.textContent?.replace(/\s+VOICE$/, '') || 'this comment'}`);
        }
        break;
      }
      case 'transcribeVoice':
        toggleCommentTranscript(target);
        break;
      case 'emoji': {
        const input = $('#commentInput');
        if (input) { input.value += ' ✦'; input.focus(); }
        break;
      }
      case 'playVoice':
        toggleVoicePlayback(target);
        break;
      case 'compose':
        showView('inbox');
        setTimeout(() => $('#chatInput')?.focus(), 150);
        showToast('Start a new conversation');
        break;
      case 'attach':
        showToast('Media picker opened');
        break;
      case 'chatVoice':
        showToast('Voice message recording is ready');
        break;
      case 'flipCamera':
        void flipCamera();
        break;
      case 'flash':
        void toggleCameraFlash(target);
        break;
      case 'timer':
        showToast('3 second timer selected');
        break;
      case 'editProfile':
        openProfileEditor();
        break;
      case 'analytics':
        showToast('Analytics preview: 24% more profile visits this week');
        break;
      case 'logout':
        closeModal('settings');
        openModal('auth');
        setAuthMode('login');
        break;
      default: break;
    }
  });

  document.addEventListener('click', (event) => {
    const clickedElement = event.target instanceof Element ? event.target : null;
    const avatar = clickedElement?.closest('.avatar');
    if (!avatar || avatar.classList.contains('avatar-group') || avatar.closest('#avatarViewerModal') || avatar.closest('[data-action="author"]')) return;
    openAvatarViewer(avatar);
  });

  document.addEventListener('keydown', (event) => {
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    const focusedAvatar = document.activeElement instanceof Element ? document.activeElement.closest('.avatar') : null;
    if (!typing && focusedAvatar && !focusedAvatar.classList.contains('avatar-group') && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      openAvatarViewer(focusedAvatar);
      return;
    }
    const shortcutViews = { h: 'home', d: 'discover', c: 'create', i: 'inbox', p: 'profile' };
    if (!typing && !event.metaKey && !event.ctrlKey && shortcutViews[event.key.toLowerCase()]) {
      event.preventDefault();
      showView(shortcutViews[event.key.toLowerCase()]);
      showToast(`${shortcutViews[event.key.toLowerCase()].replace(/^./, (letter) => letter.toUpperCase())} opened`);
      return;
    }
    if (!typing && event.key === '/') {
      event.preventDefault();
      showView('discover');
      $('#discoverSearch')?.focus();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      showView('discover');
      $('#discoverSearch')?.focus();
    }
    if (event.key === 'Escape') {
      if ($('#avatarViewerModal') && !$('#avatarViewerModal').hidden) {
        closeModal('avatarViewer');
        event.preventDefault();
        return;
      }
      if (activeCommentTarget && $('#commentModal') && !$('#commentModal').hidden) {
        hideCommentActions();
        event.preventDefault();
        return;
      }
      ['comments', 'editor', 'auth', 'settings', 'profileEdit', 'avatarViewer'].forEach((name) => {
        const modal = $(`#${name}Modal`);
        if (modal && !modal.hidden) closeModal(name);
      });
    }
    if (event.key === 'ArrowDown' && $('#homeView')?.classList.contains('active')) updateFeedCard(feedIndex + 1);
    if (event.key === 'ArrowUp' && $('#homeView')?.classList.contains('active')) updateFeedCard(feedIndex - 1);
  });

  window.addEventListener('online', () => showToast('You are back online'));
  window.addEventListener('offline', () => showToast('You are offline — the prototype is still available'));

  updateFeedCard(0);
  updateSoundUI();
})();
