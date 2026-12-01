import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import Hls from 'hls.js';
import { 
  Play, Pause, RotateCcw, RotateCw, Maximize, Minimize, 
  ArrowLeft, Volume2, VolumeX, Server, Check, AlertCircle, RefreshCw,
  Cast, PictureInPicture2, SkipForward, ListVideo, X, Sparkles, Download
} from 'lucide-react';
import { MediaItem, Episode, Season, PlaybackServer } from '../../types';
import { api, isTrailerOrIntroUrl } from '../../services/api';

interface VideoPlayerProps {
  item: MediaItem;
  episode?: Episode;
  initialServer?: PlaybackServer;
  initialTime?: number;
  onBack: () => void;
  onSelectMovie?: (item: MediaItem) => void;
  onPlayEpisode?: (item: MediaItem, episode: Episode) => void;
  onProgressUpdate?: (info: { currentTime: number; duration: number; progress: number; ended?: boolean }) => void;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  item,
  episode,
  initialServer,
  initialTime,
  onBack,
  onSelectMovie,
  onPlayEpisode,
  onProgressUpdate
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hasRestoredTimeRef = useRef<boolean>(false);
  const lastSavedProgressAtRef = useRef<number>(0);
  const latestPlaybackRef = useRef<{ currentTime: number; duration: number }>({ currentTime: 0, duration: 0 });
  const onProgressUpdateRef = useRef(onProgressUpdate);
  onProgressUpdateRef.current = onProgressUpdate;

  // Stateful current episode and series seasons for seamless next episode transitions
  const [currentEpisode, setCurrentEpisode] = useState<Episode | undefined>(episode);
  const [seriesSeasons, setSeriesSeasons] = useState<Season[]>(item.seasons || []);
  const [showEpisodesDrawer, setShowEpisodesDrawer] = useState<boolean>(false);
  const [upNextCountdown, setUpNextCountdown] = useState<number | null>(null);
  const upNextTimerRef = useRef<any>(null);

  // Sync currentEpisode when episode prop changes
  useEffect(() => {
    if (episode) {
      setCurrentEpisode(episode);
    }
  }, [episode]);

  // Ensure full seasons & episodes are loaded for series if not already in item
  useEffect(() => {
    if (item.isSeries && (!seriesSeasons || seriesSeasons.length === 0)) {
      api.getMovieDetails(item.id, item.title).then(details => {
        if (details?.seasons && details.seasons.length > 0) {
          setSeriesSeasons(details.seasons);
        }
      }).catch(() => {});
    }
  }, [item.id, item.title, item.isSeries]);

  // Flatten all episodes in order across all seasons
  const allEpisodes = useMemo(() => {
    const list: { seasonNumber: number; episode: Episode }[] = [];
    if (seriesSeasons && seriesSeasons.length > 0) {
      for (const season of seriesSeasons) {
        if (season.episodes && season.episodes.length > 0) {
          for (const ep of season.episodes) {
            list.push({ seasonNumber: season.seasonNumber, episode: ep });
          }
        }
      }
    }
    return list;
  }, [seriesSeasons]);

  // Determine current episode's index and the next episode
  const currentEpisodeIndex = useMemo(() => {
    if (!currentEpisode || allEpisodes.length === 0) return 0;
    return allEpisodes.findIndex(e =>
      (e.episode.id && currentEpisode.id && e.episode.id === currentEpisode.id) ||
      (e.episode.streamUrl && currentEpisode.streamUrl && e.episode.streamUrl === currentEpisode.streamUrl) ||
      (e.episode.episodeNumber === currentEpisode.episodeNumber && e.episode.title === currentEpisode.title) ||
      (e.episode.episodeNumber === currentEpisode.episodeNumber)
    );
  }, [allEpisodes, currentEpisode]);

  const nextEpisodeInfo = useMemo(() => {
    if (!item.isSeries || allEpisodes.length <= 1) return null;
    const idx = currentEpisodeIndex;
    if (idx >= 0 && idx + 1 < allEpisodes.length) {
      return allEpisodes[idx + 1];
    }
    return null;
  }, [item.isSeries, allEpisodes, currentEpisodeIndex]);

  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [buffered, setBuffered] = useState<number>(0);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showControls, setShowControls] = useState<boolean>(true);
  const [isBuffering, setIsBuffering] = useState<boolean>(true);
  const [showServerMenu, setShowServerMenu] = useState<boolean>(false);
  const [seekRipple, setSeekRipple] = useState<{ text: string; side: 'left' | 'right' | 'center' } | null>(null);

  const [hasError, setHasError] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [alternative, setAlternative] = useState<{ id: string; title: string } | null>(null);
  const [isResolving, setIsResolving] = useState<boolean>(false);

  // Available servers (strictly filtered to eliminate trailers, promos, and preview pages)
  const [availableServers, setAvailableServers] = useState<PlaybackServer[]>(() => {
    return (item.servers && item.servers.length > 0
      ? item.servers
      : (item.streamUrl && !isTrailerOrIntroUrl(item.streamUrl, item.title) ? [
          { id: 's1', name: 'Server 1 (BunnyCDN High-Speed)', quality: '1080p FHD', streamUrl: item.streamUrl, isProxy: false },
          { id: 's2', name: 'Server 2 (Munowatch Web Streamer - CORS Safe)', quality: '1080p FHD', streamUrl: api.getProxyStreamUrl(item.streamUrl), isProxy: true }
        ] : []))
      .filter(s => s.streamUrl && !s.streamUrl.includes('preview.php') && !isTrailerOrIntroUrl(s.streamUrl, item.title));
  });

  const preferredTierRef = useRef<string>(initialServer?.tier || 'fhd');

  const [currentServer, setCurrentServer] = useState<PlaybackServer>(() => {
    if (initialServer && !isTrailerOrIntroUrl(initialServer.streamUrl, item.title) && !initialServer.streamUrl.includes('preview.php')) {
      return initialServer;
    }
    return availableServers.find(s => s.isProxy) || availableServers[0] || {
      id: 'server-fhd-proxy',
      name: '1080p Full HD (CORS Safe)',
      quality: '1080p Full HD',
      tier: 'fhd',
      streamUrl: '',
      isProxy: true
    };
  });

  const [resolvedStreamUrl, setResolvedStreamUrl] = useState<string>('');

  const triggerStreamResolution = useCallback(async () => {
    setHasError(false);
    setIsResolving(true);

    // 0. Offline Local Storage Playback (blob: URL)
    const blobUrl = currentEpisode?.streamUrl?.startsWith('blob:')
      ? currentEpisode.streamUrl
      : (item.streamUrl?.startsWith('blob:') ? item.streamUrl : null);

    if (blobUrl) {
      setResolvedStreamUrl(blobUrl);
      setIsResolving(false);
      return;
    }

    // 1. If series episode has explicit stream URL
    if (currentEpisode?.streamUrl && currentEpisode.streamUrl.length > 10 && !isTrailerOrIntroUrl(currentEpisode.streamUrl, currentEpisode.title || item.title)) {
      if (!currentEpisode.streamUrl.includes('preview.php') && !currentEpisode.streamUrl.includes('id=')) {
        const finalUrl = api.getProxyStreamUrl(currentEpisode.streamUrl);
        setResolvedStreamUrl(finalUrl);
        setIsResolving(false);
        return;
      }
    }

    // 2. Always query verified stream resolver to validate title match and avoid wrong movie playback
    try {
      const targetId = currentEpisode?.id || item.id;
      const targetTitle = currentEpisode?.title || item.title;
      const res = await api.resolveStream(targetId, targetTitle, item.vj);
      if (res.alternative) {
        setAlternative(res.alternative);
      }
      if (res.servers && res.servers.length > 0) {
        const cleanServers = res.servers.filter(s => s.streamUrl && !s.streamUrl.includes('preview.php'));
        if (cleanServers.length > 0) {
          setAvailableServers(cleanServers);
          const matchedServer = cleanServers.find(s => s.tier === preferredTierRef.current && s.isProxy) ||
                               cleanServers.find(s => s.isProxy) ||
                               cleanServers[0];
          if (matchedServer) {
            setCurrentServer(matchedServer);
            setResolvedStreamUrl(matchedServer.streamUrl);
            return;
          }
        }
      }
      if (res.streamUrl && !isTrailerOrIntroUrl(res.streamUrl, targetTitle) && !isTrailerOrIntroUrl(res.directUrl, targetTitle) && !res.streamUrl.includes('preview.php')) {
        const finalUrl = res.streamUrl;
        setResolvedStreamUrl(finalUrl);
      } else if (
        item.streamUrl &&
        !isTrailerOrIntroUrl(item.streamUrl, item.title) &&
        !item.streamUrl.includes('preview.php') &&
        (item.streamUrl.includes('movviez.com') || (item.streamUrl.includes('b-cdn.net') && !item.streamUrl.includes('trailer256')))
      ) {
        const finalUrl = api.getProxyStreamUrl(item.streamUrl);
        setResolvedStreamUrl(finalUrl);
      } else {
        setHasError(true);
        setErrorMessage(
          res.error || `A genuine full-length Ugandan translated stream is not currently available for "${targetTitle}". We do not stream promotional trailers or intro clips.`
        );
      }
    } catch (err: any) {
      if (item.streamUrl && !isTrailerOrIntroUrl(item.streamUrl, item.title) && !item.streamUrl.includes('preview.php')) {
        const finalUrl = api.getProxyStreamUrl(item.streamUrl);
        setResolvedStreamUrl(finalUrl);
      } else {
        setHasError(true);
        setErrorMessage(
          `A genuine full-length Ugandan translated stream is not currently available for "${item.title}". We do not stream promotional trailers or intro clips.`
        );
      }
    } finally {
      setIsResolving(false);
    }
  }, [item.id, item.title, item.streamUrl, currentEpisode?.id, currentEpisode?.streamUrl, item.vj]);

  // Handle advancing to next episode
  const handlePlayNextEpisode = useCallback(() => {
    if (!nextEpisodeInfo) return;
    if (upNextTimerRef.current) {
      clearInterval(upNextTimerRef.current);
      upNextTimerRef.current = null;
    }
    setUpNextCountdown(null);
    setCurrentEpisode(nextEpisodeInfo.episode);
    if (onPlayEpisode) {
      onPlayEpisode(item, nextEpisodeInfo.episode);
    }
  }, [nextEpisodeInfo, item, onPlayEpisode]);

  // Handle jumping to a specific episode from drawer
  const handleSelectSpecificEpisode = useCallback((ep: Episode) => {
    if (upNextTimerRef.current) {
      clearInterval(upNextTimerRef.current);
      upNextTimerRef.current = null;
    }
    setUpNextCountdown(null);
    setShowEpisodesDrawer(false);
    setCurrentEpisode(ep);
    if (onPlayEpisode) {
      onPlayEpisode(item, ep);
    }
  }, [item, onPlayEpisode]);

  // Cancel up next countdown
  const handleCancelUpNext = useCallback(() => {
    if (upNextTimerRef.current) {
      clearInterval(upNextTimerRef.current);
      upNextTimerRef.current = null;
    }
    setUpNextCountdown(null);
  }, []);

  useEffect(() => {
    return () => {
      if (upNextTimerRef.current) {
        clearInterval(upNextTimerRef.current);
        upNextTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    triggerStreamResolution();
  }, [triggerStreamResolution]);

  const activeStreamUrl = resolvedStreamUrl;

  const hideControlsTimer = useRef<any>(null);

  const resetHideTimer = useCallback(() => {
    setShowControls(true);
    if (hideControlsTimer.current) clearTimeout(hideControlsTimer.current);
    hideControlsTimer.current = setTimeout(() => {
      if (isPlaying) setShowControls(false);
    }, 4000);
  }, [isPlaying]);

  // Video stream initialization
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeStreamUrl) return;

    setIsBuffering(true);
    setHasError(false);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const isHls = activeStreamUrl.includes('.m3u8');

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
      });
      hlsRef.current = hls;
      hls.loadSource(activeStreamUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => setIsPlaying(false));
      });

      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              hls.startLoad();
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              hls.recoverMediaError();
              break;
            default:
              hls.destroy();
              setHasError(true);
              setErrorMessage('HLS media stream encountered an error.');
              break;
          }
        }
      });
    } else {
      video.src = activeStreamUrl;
      video.load();
      video.play().catch(() => setIsPlaying(false));
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [activeStreamUrl]);

  // Reset resume seek guard when stream or episode changes
  useEffect(() => {
    hasRestoredTimeRef.current = false;
    latestPlaybackRef.current = { currentTime: 0, duration: 0 };
  }, [activeStreamUrl, currentEpisode?.id]);

  // Video event listeners
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const emitProgress = (force = false, ended = false) => {
      const cur = video.currentTime || latestPlaybackRef.current.currentTime || 0;
      const dur = (isFinite(video.duration) && video.duration > 0 ? video.duration : latestPlaybackRef.current.duration) || 0;
      if (dur <= 0 || cur < 0) return;

      const now = Date.now();
      if (!force && now - lastSavedProgressAtRef.current < 3000) return;
      lastSavedProgressAtRef.current = now;

      const pct = ended ? 100 : Math.min(99, Math.max(1, Math.round((cur / dur) * 100)));
      onProgressUpdateRef.current?.({
        currentTime: cur,
        duration: dur,
        progress: pct,
        ended
      });
    };

    const onTimeUpdate = () => {
      setCurrentTime(video.currentTime);
      latestPlaybackRef.current = {
        currentTime: video.currentTime,
        duration: isFinite(video.duration) ? video.duration : latestPlaybackRef.current.duration
      };
      if (video.buffered.length > 0) {
        setBuffered(video.buffered.end(video.buffered.length - 1));
      }
      emitProgress(false, false);
    };

    const onLoadedMetadata = () => {
      setDuration(video.duration);
      latestPlaybackRef.current.duration = isFinite(video.duration) ? video.duration : 0;
      if (
        !hasRestoredTimeRef.current &&
        initialTime &&
        initialTime > 5 &&
        isFinite(video.duration) &&
        video.duration > 15 &&
        initialTime < video.duration - 10
      ) {
        try {
          video.currentTime = initialTime;
          setCurrentTime(initialTime);
        } catch {}
      }
      hasRestoredTimeRef.current = true;
      setIsBuffering(false);
      setHasError(false);
    };

    const onWaiting = () => setIsBuffering(true);
    const onPlaying = () => {
      setIsBuffering(false);
      setIsPlaying(true);
      setHasError(false);
    };
    const onPause = () => {
      setIsPlaying(false);
      emitProgress(true, false);
    };

    const onEnded = () => {
      setIsPlaying(false);
      emitProgress(true, true);
      if (nextEpisodeInfo) {
        let count = 5;
        setUpNextCountdown(count);
        if (upNextTimerRef.current) clearInterval(upNextTimerRef.current);
        upNextTimerRef.current = setInterval(() => {
          count -= 1;
          if (count <= 0) {
            clearInterval(upNextTimerRef.current);
            upNextTimerRef.current = null;
            setUpNextCountdown(null);
            handlePlayNextEpisode();
          } else {
            setUpNextCountdown(count);
          }
        }, 1000);
      }
    };

    const onError = () => {
      setIsBuffering(false);
      // Automatically attempt proxy failover if direct playback failed (e.g. CORS restriction)
      if (!currentServer.isProxy && activeStreamUrl) {
        const proxyServer = availableServers.find(s => s.isProxy);
        if (proxyServer) {
          setCurrentServer(proxyServer);
          setResolvedStreamUrl(api.getProxyStreamUrl(activeStreamUrl));
          return;
        }
      }
      // If current proxy stream stalled, attempt automatic failover to alternative quality server
      const altServer = availableServers.find(s => s.id !== currentServer.id && s.isProxy && s.streamUrl && !s.streamUrl.includes('preview.php'));
      if (altServer && altServer.streamUrl !== activeStreamUrl) {
        setCurrentServer(altServer);
        setResolvedStreamUrl(altServer.streamUrl);
        return;
      }
      setHasError(true);
      setErrorMessage('Media connection temporarily stalled. Please retry or choose another server.');
    };

    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('ended', onEnded);
    video.addEventListener('error', onError);

    return () => {
      emitProgress(true, false);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('error', onError);
    };
  }, [currentServer, activeStreamUrl, nextEpisodeInfo, handlePlayNextEpisode, initialTime]);

  // Controls playback toggle
  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play();
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const seek = (seconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.max(0, Math.min(video.currentTime + seconds, duration));
  };

  const handleSeekChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;
    const newTime = parseFloat(e.target.value);
    video.currentTime = newTime;
    setCurrentTime(newTime);
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !isMuted;
    setIsMuted(!isMuted);
  };

  const toggleFullscreen = async () => {
    const container = containerRef.current;
    const video = videoRef.current;
    if (!container) return;

    if (!document.fullscreenElement) {
      try {
        if (container.requestFullscreen) {
          await container.requestFullscreen();
        } else if ((video as any)?.webkitEnterFullscreen) {
          (video as any).webkitEnterFullscreen();
        }
        setIsFullscreen(true);

        // Switch to landscape orientation on mobile devices
        try {
          if ((window.screen?.orientation as any)?.lock) {
            await (window.screen.orientation as any).lock('landscape');
          }
        } catch {}
      } catch {}
    } else {
      try {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        }
        setIsFullscreen(false);

        // Unlock orientation
        try {
          if ((window.screen?.orientation as any)?.unlock) {
            (window.screen.orientation as any).unlock();
          }
        } catch {}
      } catch {}
    }
  };

  const togglePiP = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled && video.requestPictureInPicture) {
        await video.requestPictureInPicture();
      }
    } catch {}
  };

  const triggerCast = async () => {
    const video = videoRef.current as any;
    if (!video) return;
    try {
      if (video.remote && typeof video.remote.prompt === 'function') {
        await video.remote.prompt();
      } else if (typeof video.webkitShowPlaybackTargetPicker === 'function') {
        video.webkitShowPlaybackTargetPicker();
      } else {
        alert('Casting is available via Google Cast / Chrome Cast on desktop/Android or AirPlay on iOS/macOS.');
      }
    } catch {}
  };

  const handleDownloadFromPlayer = () => {
    const rawDirect = resolvedStreamUrl && !resolvedStreamUrl.includes('/stream/proxy') && !resolvedStreamUrl.includes('preview.php') && !resolvedStreamUrl.startsWith('blob:')
      ? resolvedStreamUrl
      : undefined;

    const cleanTitle = (currentEpisode?.title || item.title || 'Movie').replace(/[<>:"/\\|?*]+/g, '').trim();
    const cleanVj = (item.vj || '').replace(/[<>:"/\\|?*]+/g, '').trim();
    const vjPart = cleanVj ? ` (${cleanVj})` : '';
    let boltFilename = '';
    if (currentEpisode) {
      const sNum = String(currentEpisode.seasonNumber || 1).padStart(2, '0');
      const eNum = String(currentEpisode.episodeNumber).padStart(2, '0');
      boltFilename = `${cleanTitle} - S${sNum}E${eNum}${vjPart} - Bolt.mp4`;
    } else {
      boltFilename = `${cleanTitle}${vjPart} - Bolt.mp4`;
    }

    const downloadUrl = api.getDownloadUrl({
      id: currentEpisode?.id || item.id,
      title: currentEpisode?.title || item.title,
      vj: item.vj,
      season: currentEpisode?.seasonNumber,
      episode: currentEpisode?.episodeNumber,
      filename: boltFilename,
      url: rawDirect,
      quality: currentServer.tier === 'saver' ? 'saver' : 'fhd'
    });
    const a = document.createElement('a');
    a.href = downloadUrl;
    a.setAttribute('download', boltFilename);
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { document.body.removeChild(a); } catch {}
    }, 2000);
  };

  // Double tap gestures (±10s Seek, Double-tap center for Play/Pause)
  const lastTapRef = useRef<number>(0);
  const handleTouchZone = (e: React.TouchEvent | React.MouseEvent) => {
    const now = Date.now();
    const isDoubleTap = now - lastTapRef.current < 300;
    lastTapRef.current = now;

    if (!isDoubleTap) {
      resetHideTimer();
      return;
    }

    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;

    const clientX = 'touches' in e && e.touches.length > 0
      ? e.touches[0].clientX
      : (e as React.MouseEvent).clientX;

    const relX = (clientX - rect.left) / rect.width;

    if (relX < 0.38) {
      seek(-10);
      setSeekRipple({ text: '-10s', side: 'left' });
      setTimeout(() => setSeekRipple(null), 700);
    } else if (relX > 0.62) {
      seek(10);
      setSeekRipple({ text: '+10s', side: 'right' });
      setTimeout(() => setSeekRipple(null), 700);
    } else {
      togglePlay();
      setSeekRipple({ text: isPlaying ? 'Pause' : 'Play', side: 'center' });
      setTimeout(() => setSeekRipple(null), 700);
    }
  };

  const formatTime = (secs: number) => {
    if (isNaN(secs)) return '00:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    const h = Math.floor(m / 60);
    if (h > 0) {
      const remM = m % 60;
      return `${h}:${remM < 10 ? '0' : ''}${remM}:${s < 10 ? '0' : ''}${s}`;
    }
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  return (
    <div
      ref={containerRef}
      onMouseMove={resetHideTimer}
      onTouchStart={resetHideTimer}
      className="fixed inset-0 z-50 bg-black flex items-center justify-center select-none overflow-hidden"
    >
      {/* Video Element */}
      <video
        ref={videoRef}
        className="w-full h-full object-contain"
        playsInline
        onClick={handleTouchZone}
      />

      {/* Resolving Stream Overlay */}
      {!activeStreamUrl && isResolving && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 z-40 p-6 text-center space-y-3">
          <div className="w-14 h-14 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin" />
          <p className="text-white font-bold text-base">Connecting to Ugandan media stream node...</p>
          <p className="text-xs text-zinc-400">Resolving 1080p full stream for {item.title}</p>
        </div>
      )}

      {/* Buffering Indicator */}
      {isBuffering && !isResolving && !hasError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/40 pointer-events-none">
          <div className="w-14 h-14 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin mb-3" />
          <span className="text-xs font-bold text-white tracking-wider bg-black/60 px-3 py-1 rounded-full">
            Buffering Stream ({currentServer.name})...
          </span>
        </div>
      )}

      {/* Stream Error Fallback Screen */}
      {hasError && !isResolving && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 z-50 p-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-full bg-amber-500/10 border border-amber-500/40 flex items-center justify-center text-amber-400">
            <AlertCircle className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <h3 className="text-lg font-bold text-white">Full Ugandan Movie Unavailable</h3>
            <p className="text-xs text-zinc-400 max-w-md">
              {errorMessage || `A genuine full-length Ugandan translated stream is not currently available for "${item.title}". We do not stream promotional trailers or intro clips.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            {alternative && onSelectMovie && (
              <button
                onClick={() => {
                  onSelectMovie({
                    id: alternative.id,
                    title: alternative.title,
                    type: 'movie',
                    vj: item.vj || 'VJ Junior',
                    genre: item.genre || 'Action / Adventure',
                    year: '2024',
                    rating: '8.8',
                    duration: '2h 05m',
                    description: `Watch ${alternative.title} translated into Luganda by ${item.vj || 'popular VJs'} on Munowatch TV.`,
                    posterUrl: item.posterUrl,
                    backdropUrl: item.backdropUrl,
                    streamUrl: '',
                    isSeries: false
                  });
                }}
                className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs transition-all shadow-lg shadow-emerald-500/30 active:scale-95"
              >
                <Play className="w-4 h-4 fill-black" />
                Play Available Ugandan Version: {alternative.title}
              </button>
            )}
            <button
              onClick={triggerStreamResolution}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold text-xs border border-white/20 transition-all"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Playback
            </button>
            <button
              onClick={onBack}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold text-xs border border-white/20 transition-all"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Details
            </button>
            <button
              onClick={onBack}
              className="px-5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400 font-semibold text-xs transition-all"
            >
              Explore Other Movies
            </button>
          </div>
        </div>
      )}

      {/* Seek Animation Ripple Badges */}
      {seekRipple && (
        <div
          className={`absolute top-1/2 -translate-y-1/2 pointer-events-none z-30 transition-all duration-300 animate-ping ${
            seekRipple.side === 'left' ? 'left-16' : seekRipple.side === 'right' ? 'right-16' : 'left-1/2 -translate-x-1/2'
          }`}
        >
          <div className="px-4 py-2 rounded-full bg-emerald-500/90 text-black font-black text-sm shadow-2xl">
            {seekRipple.text}
          </div>
        </div>
      )}

      {/* Over-The-Screen Display (OSD) Controls */}
      <div
        className={`absolute inset-0 flex flex-col justify-between p-3 sm:p-6 md:p-8 bg-gradient-to-t from-black/90 via-transparent to-black/80 transition-opacity duration-300 select-none ${
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Top bar: Back button, Title & Server Switcher */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              onClick={onBack}
              className="p-2 sm:p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all backdrop-blur-md active:scale-95 touch-manipulation flex-shrink-0"
              title="Back"
            >
              <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-bold text-white truncate">
                {item.title}
              </h2>
              <p className="text-[11px] sm:text-xs text-zinc-400 flex items-center gap-1.5 sm:gap-2 truncate">
                <span className="text-emerald-400 font-bold">{item.vj}</span>
                {currentEpisode && (
                  <span className="truncate">
                    • S{currentEpisode.seasonNumber || 1}:E{currentEpisode.episodeNumber}
                    {currentEpisode.title ? `: ${currentEpisode.title}` : ''}
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Server Selector Button */}
          <div className="relative flex-shrink-0">
            <button
              onClick={() => setShowServerMenu(!showServerMenu)}
              className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold backdrop-blur-md border border-white/10 transition-all touch-manipulation"
            >
              <Server className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">{currentServer.name}</span>
              <span className="sm:hidden text-[11px]">Server</span>
            </button>

            {/* Server Dropdown */}
            {showServerMenu && (
              <div className="absolute right-0 mt-2 w-56 rounded-xl bg-[#0a0f0d]/95 border border-emerald-500/30 p-2 shadow-2xl backdrop-blur-xl z-50 space-y-1">
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400 border-b border-white/10">
                  Select Media Server
                </div>
                {availableServers.map(srv => (
                  <button
                    key={srv.id}
                    onClick={() => {
                      preferredTierRef.current = srv.tier || 'fhd';
                      setCurrentServer(srv);
                      setResolvedStreamUrl(srv.streamUrl);
                      setShowServerMenu(false);
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium text-left transition-all ${
                      currentServer.id === srv.id
                        ? 'bg-emerald-500/20 text-emerald-400 font-bold'
                        : 'text-zinc-300 hover:bg-white/5'
                    }`}
                  >
                    <span>{srv.name}</span>
                    {currentServer.id === srv.id && <Check className="w-3.5 h-3.5" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Center Big Play/Pause Button */}
        <div className="self-center">
          <button
            onClick={togglePlay}
            className="p-5 sm:p-6 rounded-full bg-emerald-500/90 hover:bg-emerald-400 text-black shadow-2xl shadow-emerald-500/40 transition-all hover:scale-110 active:scale-95"
          >
            {isPlaying ? <Pause className="w-8 h-8 fill-black" /> : <Play className="w-8 h-8 fill-black translate-x-0.5" />}
          </button>
        </div>

        {/* Bottom bar: Timeline scrubber & transport controls */}
        <div className="space-y-2 sm:space-y-3">
          {/* Scrubber slider */}
          <div className="relative flex items-center group py-2 touch-manipulation cursor-pointer">
            {/* Buffered progress track */}
            <div
              className="absolute left-0 top-1/2 -translate-y-1/2 h-1.5 sm:h-1 bg-white/30 rounded-full pointer-events-none transition-all"
              style={{ width: `${(buffered / (duration || 1)) * 100}%` }}
            />
            {/* Active playback progress track */}
            <div
              className="absolute left-0 top-1/2 -translate-y-1/2 h-1.5 sm:h-1 bg-emerald-500 rounded-full pointer-events-none transition-all"
              style={{ width: `${(currentTime / (duration || 1)) * 100}%` }}
            />
            <input
              type="range"
              min={0}
              max={duration || 100}
              value={currentTime}
              onChange={handleSeekChange}
              className="w-full h-1.5 sm:h-1 bg-transparent appearance-none cursor-pointer accent-emerald-500 z-10 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity"
            />
          </div>

          {/* Time & Action buttons */}
          <div className="flex items-center justify-between text-xs font-medium text-zinc-300 gap-2">
            <div className="flex items-center gap-2 sm:gap-4 overflow-hidden">
              <button onClick={togglePlay} className="hover:text-white transition-colors p-1 touch-manipulation">
                {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
              </button>

              <button onClick={() => seek(-10)} className="hover:text-white transition-colors p-1 touch-manipulation" title="-10 Seconds">
                <RotateCcw className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              <button onClick={() => seek(10)} className="hover:text-white transition-colors p-1 touch-manipulation" title="+10 Seconds">
                <RotateCw className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              {nextEpisodeInfo && (
                <button
                  onClick={handlePlayNextEpisode}
                  className="hover:text-[#10B981] text-zinc-300 transition-colors p-1 rounded-lg hover:bg-white/10 touch-manipulation"
                  title={`Next Episode (S${nextEpisodeInfo.seasonNumber}:E${nextEpisodeInfo.episode.episodeNumber} - ${nextEpisodeInfo.episode.title || ''})`}
                >
                  <SkipForward className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              )}

              <button onClick={toggleMute} className="hover:text-white transition-colors p-1 touch-manipulation">
                {isMuted ? <VolumeX className="w-4 h-4 sm:w-5 sm:h-5 text-red-400" /> : <Volume2 className="w-4 h-4 sm:w-5 sm:h-5" />}
              </button>

              <span className="font-mono text-[10px] sm:text-xs text-zinc-400 whitespace-nowrap">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-3 flex-shrink-0">
              {/* Episodes Drawer Toggle Button */}
              {item.isSeries && allEpisodes.length > 0 && (
                <button
                  onClick={() => setShowEpisodesDrawer(prev => !prev)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all border ${
                    showEpisodesDrawer
                      ? 'bg-[#10B981] text-black border-[#10B981]'
                      : 'bg-white/10 text-zinc-300 border-white/10 hover:text-white hover:bg-white/20'
                  }`}
                  title="View All Episodes"
                >
                  <ListVideo className="w-4 h-4" />
                  <span className="hidden sm:inline">Episodes ({allEpisodes.length})</span>
                </button>
              )}

              {/* Picture-in-Picture Button */}
              <button
                onClick={togglePiP}
                className="hover:text-white text-zinc-300 transition-colors p-1 rounded-lg hover:bg-white/10"
                title="Picture-in-Picture"
              >
                <PictureInPicture2 className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              {/* Cast Button */}
              <button
                onClick={triggerCast}
                className="hover:text-[#10B981] text-zinc-300 transition-colors p-1 rounded-lg hover:bg-white/10"
                title="Cast to TV / Big Screen"
              >
                <Cast className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              {/* Direct Download Button */}
              <button
                onClick={handleDownloadFromPlayer}
                className="hover:text-[#10B981] text-zinc-300 transition-colors p-1 rounded-lg hover:bg-white/10"
                title="Download MP4 to Local Storage"
              >
                <Download className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              <span className="hidden sm:inline-block px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold text-emerald-400">
                1080p Full HD
              </span>

              <button
                onClick={toggleFullscreen}
                className="hover:text-white transition-colors p-1 rounded-lg hover:bg-white/10"
                title="Fullscreen (Landscape on Mobile)"
              >
                {isFullscreen ? <Minimize className="w-4 h-4 sm:w-5 sm:h-5" /> : <Maximize className="w-4 h-4 sm:w-5 sm:h-5" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Up Next in 5s Countdown Card Overlay */}
      {upNextCountdown !== null && nextEpisodeInfo && (
        <div className="absolute bottom-24 right-4 sm:right-8 z-50 bg-[#0A192F]/95 backdrop-blur-md border border-[#10B981]/50 rounded-2xl p-4 shadow-2xl max-w-sm w-full animate-fadeIn">
          <div className="flex items-start gap-3">
            {nextEpisodeInfo.episode.thumbnailUrl ? (
              <img
                src={nextEpisodeInfo.episode.thumbnailUrl}
                alt={nextEpisodeInfo.episode.title}
                className="w-20 h-14 rounded-lg object-cover border border-[#1E293B]"
              />
            ) : (
              <div className="w-20 h-14 rounded-lg bg-[#132845] flex items-center justify-center text-[#10B981]">
                <Play className="w-6 h-6 fill-current" />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between text-[11px] font-bold text-[#10B981] uppercase tracking-wider mb-0.5">
                <span>Up Next in {upNextCountdown}s</span>
                <button onClick={handleCancelUpNext} className="text-[#94A3B8] hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <h4 className="text-sm font-bold text-white truncate">
                {nextEpisodeInfo.episode.title || `Episode ${nextEpisodeInfo.episode.episodeNumber}`}
              </h4>
              <p className="text-xs text-[#94A3B8] truncate">
                Season {nextEpisodeInfo.seasonNumber} • Episode {nextEpisodeInfo.episode.episodeNumber}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 mt-3 pt-2 border-t border-[#1E293B]">
            <button
              onClick={handlePlayNextEpisode}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-[#10B981] hover:bg-[#34D399] text-black font-bold text-xs rounded-xl shadow-md transition-all active:scale-95"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Play Now</span>
            </button>
            <button
              onClick={handleCancelUpNext}
              className="py-2 px-3 bg-white/10 hover:bg-white/20 text-white font-bold text-xs rounded-xl transition-all"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Episodes Slide-Over Drawer */}
      {showEpisodesDrawer && (
        <div className="absolute inset-y-0 right-0 z-50 w-full sm:w-96 bg-[#0A192F]/98 backdrop-blur-xl border-l border-[#1E293B] shadow-2xl flex flex-col animate-slideLeft">
          <div className="flex items-center justify-between p-4 border-b border-[#1E293B]">
            <div className="flex items-center gap-2">
              <ListVideo className="w-5 h-5 text-[#10B981]" />
              <h3 className="text-sm font-bold text-white">Episodes ({allEpisodes.length})</h3>
            </div>
            <button
              onClick={() => setShowEpisodesDrawer(false)}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-2">
            {allEpisodes.map(({ seasonNumber, episode: ep }, idx) => {
              const isCurrent = (currentEpisode?.id && ep.id === currentEpisode.id) ||
                (currentEpisode?.episodeNumber === ep.episodeNumber && (!currentEpisode?.seasonNumber || currentEpisode?.seasonNumber === seasonNumber));
              return (
                <div
                  key={ep.id || `${seasonNumber}_${ep.episodeNumber}_${idx}`}
                  onClick={() => handleSelectSpecificEpisode(ep)}
                  className={`flex items-center gap-3 p-2.5 rounded-xl cursor-pointer transition-all border ${
                    isCurrent
                      ? 'bg-[#10B981]/20 border-[#10B981] text-white shadow-md'
                      : 'bg-[#132845]/50 border-transparent hover:border-[#1E293B] hover:bg-[#132845] text-zinc-300'
                  }`}
                >
                  <div className="relative w-16 h-11 flex-shrink-0 rounded-lg overflow-hidden bg-black/40">
                    {ep.thumbnailUrl ? (
                      <img src={ep.thumbnailUrl} alt={ep.title} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#10B981]">
                        <Play className="w-4 h-4 fill-current" />
                      </div>
                    )}
                    {isCurrent && (
                      <div className="absolute inset-0 bg-[#10B981]/40 flex items-center justify-center">
                        <Play className="w-4 h-4 fill-black text-black" />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-[#10B981]">
                        S{seasonNumber} : E{ep.episodeNumber}
                      </span>
                      {isCurrent && (
                        <span className="text-[10px] font-black uppercase tracking-wider bg-[#10B981] text-black px-1.5 py-0.5 rounded">
                          Playing
                        </span>
                      )}
                    </div>
                    <h5 className="text-xs font-semibold truncate text-white">
                      {ep.title || `Episode ${ep.episodeNumber}`}
                    </h5>
                    {ep.duration && (
                      <span className="text-[10px] text-zinc-400">{ep.duration}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
