import React, { useState, useEffect, useCallback, useRef, useLayoutEffect, useMemo } from 'react';
import { Play, X } from 'lucide-react';
import { MediaItem, CatalogRail, Episode, PlaybackServer, VjItem } from './types';
import { api, FALLBACK_VJS } from './services/api';

const WATCHLIST_KEY = 'munowatch_watchlist';
const HISTORY_KEY = 'munowatch_history';
const MAX_CONTINUE_WATCHING = 24;

interface ContinueWatchingEntry {
  id: string;
  title: string;
  posterUrl: string;
  backdropUrl?: string;
  vj?: string;
  genre?: string;
  year?: string;
  rating?: string;
  duration?: string;
  description?: string;
  isSeries?: boolean;
  type?: 'movie' | 'series';
  streamUrl?: string;
  episode?: Episode;
  currentTime?: number;
  durationSeconds?: number;
  progress: number;
  timestamp: number;
}

const loadStoredList = <T,>(key: string): T[] => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};
import { TvTopBar } from './components/common/TvTopBar';
import { MunowatchMobileNav } from './components/common/MunowatchMobileNav';
import { TvHeroBanner } from './components/home/TvHeroBanner';
import { TvContentSection } from './components/home/TvContentSection';
import { TvMediaCard } from './components/common/TvMediaCard';
import { TvVjChip } from './components/home/TvVjChip';
import { MoviesScreen } from './components/movies/MoviesScreen';
import { SeriesScreen } from './components/series/SeriesScreen';
import { CategoriesScreen } from './components/categories/CategoriesScreen';
import { SearchScreen } from './components/search/SearchScreen';
import { SettingsScreen } from './components/settings/SettingsScreen';
import { ContentDetails } from './components/details/ContentDetails';
import { VideoPlayer } from './components/player/VideoPlayer';

export const App: React.FC = () => {
  const [currentScreen, setCurrentScreen] = useState<string>('home');
  const [previousScreen, setPreviousScreen] = useState<string>('home');
  const [homeRails, setHomeRails] = useState<CatalogRail[]>([]);
  const [featuredItem, setFeaturedItem] = useState<MediaItem | null>(null);
  const [vjList, setVjList] = useState<VjItem[]>(FALLBACK_VJS);
  const [allMovies, setAllMovies] = useState<MediaItem[]>([]);
  const [allSeries, setAllSeries] = useState<MediaItem[]>([]);
  const [watchlist, setWatchlist] = useState<MediaItem[]>(() => loadStoredList<MediaItem>(WATCHLIST_KEY));
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingEntry[]>(() =>
    loadStoredList<ContinueWatchingEntry>(HISTORY_KEY)
  );
  const [seriesInitialVj, setSeriesInitialVj] = useState<string | null>(null);

  // Navigation targets
  const [selectedItem, setSelectedItem] = useState<MediaItem | null>(null);
  const [playerTarget, setPlayerTarget] = useState<{
    item: MediaItem;
    episode?: Episode;
    server?: PlaybackServer;
    resumeTime?: number;
  } | null>(null);

  // Set of visited screens for Keep-Alive caching (lazy-mount on first visit, preserve thereafter)
  const [visitedScreens, setVisitedScreens] = useState<Set<string>>(() => {
    const rawHash = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
    const screen = ['movies', 'series', 'categories', 'search', 'settings'].find(s => rawHash.startsWith(s)) || 'home';
    return new Set(['home', screen]);
  });

  // Track per-screen scroll positions to resume exact scroll coordinates on Back
  const scrollPositions = useRef<Record<string, number>>({});
  const prevSelectedItemRef = useRef<MediaItem | null>(null);
  const prevPlayerTargetRef = useRef<any>(null);

  // Keep visitedScreens updated whenever currentScreen changes
  useEffect(() => {
    setVisitedScreens(prev => {
      if (prev.has(currentScreen)) return prev;
      const next = new Set(prev);
      next.add(currentScreen);
      return next;
    });
  }, [currentScreen]);

  // Set manual scroll restoration so native browser popstate does not jump to top
  useEffect(() => {
    if ('scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }
  }, []);

  // Continuously track scroll position of the active catalog screen when not viewing details/player
  useEffect(() => {
    const handleScroll = () => {
      if (!selectedItem && !playerTarget) {
        const y = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
        scrollPositions.current[currentScreen] = y;
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [currentScreen, selectedItem, playerTarget]);

  // Instant scroll position restoration when returning from ContentDetails or VideoPlayer
  useLayoutEffect(() => {
    const justClosedDetails = prevSelectedItemRef.current && !selectedItem;
    const justClosedPlayer = prevPlayerTargetRef.current && !playerTarget;

    if (justClosedDetails || (justClosedPlayer && !selectedItem)) {
      const targetY = scrollPositions.current[currentScreen] || 0;
      window.scrollTo({ top: targetY, behavior: 'instant' });
      requestAnimationFrame(() => {
        window.scrollTo({ top: targetY, behavior: 'instant' });
        requestAnimationFrame(() => {
          window.scrollTo({ top: targetY, behavior: 'instant' });
        });
      });
    }

    prevSelectedItemRef.current = selectedItem;
    prevPlayerTargetRef.current = playerTarget;
  }, [selectedItem, playerTarget, currentScreen]);

  const recordContinueWatching = useCallback(
    (
      item: MediaItem,
      options?: {
        episode?: Episode;
        currentTime?: number;
        duration?: number;
        progress?: number;
        ended?: boolean;
      }
    ) => {
      setContinueWatching(prev => {
        const stored = loadStoredList<ContinueWatchingEntry>(HISTORY_KEY);
        const baseList = prev.length >= stored.length ? prev : stored;
        const existing = baseList.find(i => i.id === item.id);
        const withoutCurrent = baseList.filter(i => i.id !== item.id);

        // If a standalone movie finished completely, remove it from unfinished Continue Watching
        if (!item.isSeries && (options?.ended || (options?.progress !== undefined && options.progress >= 97))) {
          try {
            localStorage.setItem(HISTORY_KEY, JSON.stringify(withoutCurrent));
          } catch {}
          return withoutCurrent;
        }

        const isSameEpisode =
          !item.isSeries ||
          !options?.episode ||
          !existing?.episode ||
          existing.episode.id === options.episode.id ||
          existing.episode.episodeNumber === options.episode.episodeNumber;

        const nextCurrentTime =
          options?.currentTime !== undefined
            ? options.currentTime
            : isSameEpisode
              ? existing?.currentTime || 0
              : 0;

        const nextDuration =
          options?.duration !== undefined
            ? options.duration
            : isSameEpisode
              ? existing?.durationSeconds || 0
              : 0;

        const nextProgress =
          options?.progress !== undefined
            ? options.progress
            : isSameEpisode
              ? existing?.progress || 5
              : 5;

        const entry: ContinueWatchingEntry = {
          id: item.id,
          title: item.title,
          posterUrl: item.posterUrl || existing?.posterUrl || '',
          backdropUrl: item.backdropUrl || existing?.backdropUrl || item.posterUrl || '',
          vj: item.vj || existing?.vj,
          genre: item.genre || existing?.genre,
          year: item.year || existing?.year,
          rating: item.rating || existing?.rating,
          duration: item.duration || existing?.duration,
          description: item.description || existing?.description,
          isSeries: item.isSeries ?? existing?.isSeries,
          type: item.type || existing?.type,
          streamUrl: item.streamUrl || existing?.streamUrl,
          episode: options?.episode || (isSameEpisode ? existing?.episode : undefined),
          currentTime: nextCurrentTime,
          durationSeconds: nextDuration,
          progress: nextProgress,
          timestamp: Date.now()
        };

        const updated = [entry, ...withoutCurrent].slice(0, MAX_CONTINUE_WATCHING);
        try {
          localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });
    },
    []
  );

  const removeFromContinueWatching = useCallback((id: string) => {
    setContinueWatching(prev => {
      const updated = prev.filter(item => item.id !== id);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
      } catch {}
      return updated;
    });
  }, []);

  // Sync Continue Watching if cleared in Settings or updated in another tab
  useEffect(() => {
    const onCleared = () => setContinueWatching([]);
    const onStorage = (e: StorageEvent) => {
      if (e.key === HISTORY_KEY) {
        setContinueWatching(loadStoredList<ContinueWatchingEntry>(HISTORY_KEY));
      } else if (e.key === WATCHLIST_KEY) {
        setWatchlist(loadStoredList<MediaItem>(WATCHLIST_KEY));
      }
    };
    window.addEventListener('munowatch_history_cleared', onCleared);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('munowatch_history_cleared', onCleared);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Hash route parsing
  const parseHashRoute = useCallback(() => {
    const rawHash = window.location.hash.replace(/^#\/?/, '').trim();
    if (rawHash.startsWith('watch/')) {
      return { type: 'watch' as const, id: decodeURIComponent(rawHash.replace('watch/', '')) };
    }
    if (rawHash.startsWith('title/')) {
      return { type: 'title' as const, id: decodeURIComponent(rawHash.replace('title/', '')) };
    }
    const cleanScreen = rawHash.split('?')[0].toLowerCase();
    if (['home', 'movies', 'series', 'categories', 'search', 'settings'].includes(cleanScreen)) {
      return { type: 'screen' as const, screen: cleanScreen };
    }
    return { type: 'screen' as const, screen: 'home' };
  }, []);

  // Synchronize state from URL hash
  const syncFromHash = useCallback(async (moviesPool: MediaItem[], seriesPool: MediaItem[]) => {
    const route = parseHashRoute();
    if (route.type === 'screen') {
      setPlayerTarget(null);
      setSelectedItem(null);
      setCurrentScreen(route.screen);
      setPreviousScreen(route.screen);
    } else if (route.type === 'title') {
      setPlayerTarget(null);
      const combined = [...moviesPool, ...seriesPool];
      const normalizedRouteId = route.id.replace(/\+/g, ' ');
      let item = combined.find(i =>
        i.id === route.id ||
        i.id === normalizedRouteId ||
        i.id.replace(/\+/g, ' ') === normalizedRouteId ||
        decodeURIComponent(i.id) === decodeURIComponent(route.id)
      );
      if (!item) {
        try {
          const fetched = await api.getMovieDetails(route.id);
          if (fetched) item = fetched;
        } catch {}
      }
      if (!item && route.id.includes('+')) {
        try {
          const fetched = await api.getMovieDetails(normalizedRouteId);
          if (fetched) item = fetched;
        } catch {}
      }
      if (!item && route.id.startsWith('tk_series_')) {
        const raw = route.id.replace('tk_series_', '');
        let seriesTitleSlug = '';
        let seriesCatSlug = '';
        if (raw.includes('___')) {
          const parts = raw.split('___');
          seriesTitleSlug = parts[0] || '';
          seriesCatSlug = parts[1] || '';
        } else {
          const lastUnder = raw.lastIndexOf('_');
          if (lastUnder !== -1) {
            seriesTitleSlug = raw.substring(0, lastUnder);
            seriesCatSlug = raw.substring(lastUnder + 1);
          } else {
            seriesTitleSlug = raw;
          }
        }
        const parsedTitle = decodeURIComponent(seriesTitleSlug).replace(/\+/g, ' ').replace(/_/g, ' ').trim();
        let parsedVj = decodeURIComponent(seriesCatSlug).replace(/\+/g, ' ').replace(/_/g, ' ').trim();
        if (parsedVj && !parsedVj.toLowerCase().startsWith('vj')) parsedVj = `VJ ${parsedVj}`;
        item = {
          id: route.id,
          title: parsedTitle || 'Ugandan Translated Series',
          type: 'series',
          vj: parsedVj || 'VJ Junior',
          genre: 'Ugandan Translated Series',
          year: '2024',
          rating: '8.9',
          duration: 'Multi-Season',
          description: `${parsedTitle} multi-season translated series by ${parsedVj} on Munowatch TV.`,
          posterUrl: 'https://images.unsplash.com/photo-1578328819058-b69f3a3b0f6b?w=600&auto=format&fit=crop&q=80',
          backdropUrl: 'https://images.unsplash.com/photo-1578328819058-b69f3a3b0f6b?w=600&auto=format&fit=crop&q=80',
          streamUrl: '',
          isSeries: true,
          isStreamAvailable: true
        };
      }
      if (item) {
        setSelectedItem(item);
      }
    } else if (route.type === 'watch') {
      const combined = [...moviesPool, ...seriesPool];
      const normalizedRouteId = route.id.replace(/\+/g, ' ');
      let item = combined.find(i =>
        i.id === route.id ||
        i.id === normalizedRouteId ||
        i.id.replace(/\+/g, ' ') === normalizedRouteId ||
        decodeURIComponent(i.id) === decodeURIComponent(route.id)
      );
      if (!item) {
        try {
          const fetched = await api.getMovieDetails(route.id);
          if (fetched) item = fetched;
        } catch {}
      }
      if (!item && route.id.includes('+')) {
        try {
          const fetched = await api.getMovieDetails(normalizedRouteId);
          if (fetched) item = fetched;
        } catch {}
      }
      if (item) {
        const resolvedItem = item;
        let shouldRecord = false;
        setPlayerTarget(prev => {
          if (prev && prev.item.id === resolvedItem.id) {
            return prev;
          }
          shouldRecord = true;
          const saved = loadStoredList<ContinueWatchingEntry>(HISTORY_KEY).find(c => c.id === resolvedItem.id);
          return {
            item: resolvedItem,
            episode: saved?.episode,
            resumeTime: saved?.currentTime || 0
          };
        });
        if (shouldRecord) {
          const saved = loadStoredList<ContinueWatchingEntry>(HISTORY_KEY).find(c => c.id === resolvedItem.id);
          recordContinueWatching(resolvedItem, { episode: saved?.episode });
        }
      }
    }
  }, [parseHashRoute, recordContinueWatching]);

  // Load catalog on mount & initialize route
  useEffect(() => {
    const loadData = async () => {
      const [data, vjs, moviesP1, moviesP2, seriesRes] = await Promise.all([
        api.getHome(),
        api.getVjs(),
        api.getMovies({ page: 1, perPage: 48 }),
        api.getMovies({ page: 2, perPage: 48 }),
        api.getSeries({ page: 1, perPage: 36 })
      ]);

      setHomeRails(data.rails);
      if (data.featured) setFeaturedItem(data.featured);
      setVjList(vjs);

      const seenMovieIds = new Set<string>();
      const loadedMovies: MediaItem[] = [];
      for (const m of [...(moviesP1.items || []), ...(moviesP2.items || [])]) {
        if (!seenMovieIds.has(m.id)) {
          seenMovieIds.add(m.id);
          loadedMovies.push(m);
        }
      }
      setAllMovies(loadedMovies);

      const loadedSeries = seriesRes.items || [];
      setAllSeries(loadedSeries);

      // Synchronize initial route from URL hash
      await syncFromHash(loadedMovies, loadedSeries);
    };
    loadData();
  }, [syncFromHash]);

  // Listen to popstate and hashchange events for smooth back/forward navigation
  useEffect(() => {
    const onHashOrPop = () => {
      syncFromHash(allMovies, allSeries);
    };

    window.addEventListener('popstate', onHashOrPop);
    window.addEventListener('hashchange', onHashOrPop);
    return () => {
      window.removeEventListener('popstate', onHashOrPop);
      window.removeEventListener('hashchange', onHashOrPop);
    };
  }, [allMovies, allSeries, syncFromHash]);

  const navigateTo = (screen: string) => {
    // If clicking current active tab when not in details, smoothly scroll to top
    if (screen === currentScreen && !selectedItem && !playerTarget) {
      scrollPositions.current[screen] = 0;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    // Save scroll position of current screen before navigating away
    if (!selectedItem && !playerTarget) {
      const y = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
      scrollPositions.current[currentScreen] = y;
    }

    setPreviousScreen(currentScreen);
    setCurrentScreen(screen);
    setSelectedItem(null);
    setPlayerTarget(null);
    window.location.hash = `#/${screen}`;

    const targetY = scrollPositions.current[screen] || 0;
    requestAnimationFrame(() => {
      window.scrollTo({ top: targetY, behavior: 'instant' });
      requestAnimationFrame(() => {
        window.scrollTo({ top: targetY, behavior: 'instant' });
      });
    });
  };

  const handleItemClick = (item: MediaItem) => {
    // Save scroll position of current screen before opening movie details
    if (!selectedItem) {
      const y = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
      scrollPositions.current[currentScreen] = y;
    }
    setPreviousScreen(currentScreen);
    setSelectedItem(item);
    window.location.hash = `#/title/${encodeURIComponent(item.id)}`;
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handlePlay = (item: MediaItem, episode?: Episode, server?: PlaybackServer, explicitResumeTime?: number) => {
    if (!selectedItem) {
      const y = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
      scrollPositions.current[currentScreen] = y;
    }

    const existingCw = continueWatching.find(i => i.id === item.id);
    const sameEpisode =
      !item.isSeries ||
      !episode ||
      !existingCw?.episode ||
      existingCw.episode.id === episode.id ||
      existingCw.episode.episodeNumber === episode.episodeNumber;
    const resumeTime = explicitResumeTime !== undefined
      ? explicitResumeTime
      : (sameEpisode ? existingCw?.currentTime : 0);

    setPlayerTarget({ item, episode, server, resumeTime });
    window.location.hash = `#/watch/${encodeURIComponent(item.id)}`;
    recordContinueWatching(item, { episode, currentTime: resumeTime });
  };

  const toggleFavorite = (item: MediaItem) => {
    const exists = watchlist.some(w => w.id === item.id);
    let updated: MediaItem[];
    if (exists) {
      updated = watchlist.filter(w => w.id !== item.id);
    } else {
      updated = [item, ...watchlist];
    }
    setWatchlist(updated);
    try {
      localStorage.setItem('munowatch_watchlist', JSON.stringify(updated));
    } catch {}
  };

  const handleBack = () => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      if (playerTarget) {
        setPlayerTarget(null);
        if (selectedItem) {
          window.location.hash = `#/title/${encodeURIComponent(selectedItem.id)}`;
        } else {
          navigateTo(previousScreen || 'home');
        }
      } else if (selectedItem) {
        setSelectedItem(null);
        navigateTo(previousScreen || 'home');
      } else {
        navigateTo('home');
      }
    }
  };

  // Slideshow carousel items for Home Hero Banner: latest releases & top trending movies
  const featuredSlides = useMemo<MediaItem[]>(() => {
    const list: MediaItem[] = [];
    const seen = new Set<string>();

    const add = (m?: MediaItem | null) => {
      if (!m || !m.id || seen.has(m.id)) return;
      seen.add(m.id);
      list.push(m);
    };

    // 1. First add the featured premiere item (e.g. Deadpool & Wolverine)
    if (featuredItem) add(featuredItem);

    // 2. Add top releases from home rails (Trending, New Releases, etc.)
    if (homeRails && homeRails.length > 0) {
      for (const rail of homeRails) {
        for (const item of (rail.items || []).slice(0, 4)) {
          add(item);
          if (list.length >= 8) break;
        }
        if (list.length >= 8) break;
      }
    }

    // 3. Fallback/supplement from allMovies if needed
    if (allMovies && allMovies.length > 0 && list.length < 8) {
      for (const m of allMovies.slice(0, 10)) {
        add(m);
        if (list.length >= 8) break;
      }
    }

    return list;
  }, [featuredItem, homeRails, allMovies]);

  // Top trending movies for Search Screen recommendations
  const trendingMovies = useMemo<MediaItem[]>(() => {
    const trendingRail = homeRails.find(r => r.id === 'rail_trending' || r.title.toLowerCase().includes('trending'));
    if (trendingRail && trendingRail.items && trendingRail.items.length > 0) {
      return trendingRail.items;
    }
    return allMovies.slice(0, 24);
  }, [homeRails, allMovies]);

  // Proactively enrich any slide that still has a generic description with genuine synopsis from API
  useEffect(() => {
    if (featuredSlides.length === 0) return;
    const genericSlides = featuredSlides.filter(s =>
      !s.description ||
      s.description.includes('translated into Luganda by') ||
      s.description.includes('Full HD 1080p release available')
    );
    if (genericSlides.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const slide of genericSlides) {
        if (cancelled) break;
        try {
          const detailed = await api.getMovieDetails(slide.id, slide.title);
          if (detailed && detailed.description && !detailed.description.includes('translated into Luganda by')) {
            if (featuredItem && featuredItem.id === slide.id) {
              setFeaturedItem(prev => prev ? { ...prev, ...detailed } : detailed);
            }
            setHomeRails(prevRails =>
              prevRails.map(rail => ({
                ...rail,
                items: rail.items.map(item => item.id === slide.id ? { ...item, ...detailed } : item)
              }))
            );
            setAllMovies(prev =>
              prev.map(item => item.id === slide.id ? { ...item, ...detailed } : item)
            );
          }
        } catch {}
      }
    })();

    return () => { cancelled = true; };
  }, [featuredSlides, featuredItem]);

  return (
    <div className="min-h-screen bg-[#010318] text-[#F8FAFC] pb-28 sm:pb-24 md:pb-8 flex flex-col">
      {/* 1. Fullscreen Video Player overlay */}
      {playerTarget && (
        <VideoPlayer
          item={playerTarget.item}
          episode={playerTarget.episode}
          initialServer={playerTarget.server}
          initialTime={playerTarget.resumeTime}
          onBack={handleBack}
          onSelectMovie={handleItemClick}
          onPlayEpisode={(item, ep) => {
            setPlayerTarget(prev => prev ? { ...prev, item, episode: ep, resumeTime: 0 } : { item, episode: ep, resumeTime: 0 });
            recordContinueWatching(item, { episode: ep, currentTime: 0, progress: 5 });
          }}
          onProgressUpdate={(info) => {
            recordContinueWatching(playerTarget.item, {
              episode: playerTarget.episode,
              currentTime: info.currentTime,
              duration: info.duration,
              progress: info.progress,
              ended: info.ended
            });
          }}
        />
      )}

      {/* Main App view (hidden when VideoPlayer is active so player has total immersion) */}
      <div style={{ display: playerTarget ? 'none' : 'flex' }} className="flex-col flex-1">
        {/* Universal TopBar with munowatch VIP & responsive navigation on EVERY page */}
        <TvTopBar
          currentRoute={selectedItem ? previousScreen : currentScreen}
          onNavigate={navigateTo}
        />

        {/* Main Screen Views */}
        <div className="flex-1 w-full">
          {/* If Details View is active, render ContentDetails below Universal TopBar */}
          {selectedItem && (
            <ContentDetails
              item={selectedItem}
              allMovies={[...allMovies, ...allSeries]}
              onPlay={handlePlay}
              onBack={handleBack}
              onSelectMovie={handleItemClick}
              onToggleWatchlist={toggleFavorite}
              isInWatchlist={watchlist.some(w => w.id === selectedItem.id)}
            />
          )}

          {/* Preserved Catalog Views: hidden while ContentDetails is open, preserving all loaded movies, filters, and scroll position */}
          <div style={{ display: selectedItem ? 'none' : 'block' }}>
            {/* --- SCREEN: HOME --- */}
            {visitedScreens.has('home') && (
              <div style={{ display: currentScreen === 'home' ? 'block' : 'none' }}>
                <main className="p-4 sm:p-8 md:p-10 w-full max-w-[2400px] mx-auto space-y-6">
                  {/* 1. Featured Hero Banner Slideshow Carousel matching Android TV hero */}
                  {featuredSlides.length > 0 && (
                    <TvHeroBanner
                      items={featuredSlides}
                      item={featuredSlides[0]}
                      isFavorite={(target) => watchlist.some(w => w.id === target.id)}
                      onPlayClick={(target) => handlePlay(target)}
                      onFavoriteClick={(target) => toggleFavorite(target)}
                      onDetailsClick={(target) => handleItemClick(target)}
                    />
                  )}

                  {/* 2. Continue Watching (if exists) matching Android ContinueWatching section */}
                  {continueWatching.length > 0 && (
                    <TvContentSection
                      title="Continue Watching"
                      subtitle="Resume your unfinished movies & series right where you left off"
                    >
                      {continueWatching.map(cw => {
                        const remainingSecs = cw.durationSeconds && cw.currentTime
                          ? Math.max(0, Math.round(cw.durationSeconds - cw.currentTime))
                          : 0;
                        const remainingMins = remainingSecs > 60 ? Math.ceil(remainingSecs / 60) : 0;

                        return (
                          <div
                            key={cw.id}
                            onClick={() => {
                              const catalogMatch = allMovies.find(m => m.id === cw.id) || allSeries.find(s => s.id === cw.id);
                              const resumeItem: MediaItem = catalogMatch || {
                                id: cw.id,
                                title: cw.title,
                                type: cw.type || (cw.isSeries ? 'series' : 'movie'),
                                vj: cw.vj || 'Munowatch',
                                genre: cw.genre || 'Translated',
                                year: cw.year || '',
                                rating: cw.rating || '8.5',
                                duration: cw.duration || '',
                                description: cw.description || '',
                                posterUrl: cw.posterUrl,
                                backdropUrl: cw.backdropUrl || cw.posterUrl,
                                streamUrl: cw.streamUrl || '',
                                isSeries: Boolean(cw.isSeries),
                                isStreamAvailable: true
                              };
                              handlePlay(resumeItem, cw.episode, undefined, cw.currentTime || 0);
                            }}
                            className="flex-shrink-0 w-48 sm:w-60 cursor-pointer select-none tv-card-focus group rounded-xl overflow-hidden bg-[#0A192F] border border-[#1E293B] hover:border-[#10B981]/60 transition-all"
                          >
                            <div className="relative aspect-video w-full bg-[#132845] overflow-hidden">
                              <img
                                src={cw.backdropUrl || cw.posterUrl}
                                alt={cw.title}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                onError={(e) => {
                                  if (cw.posterUrl && (e.target as HTMLImageElement).src !== cw.posterUrl) {
                                    (e.target as HTMLImageElement).src = cw.posterUrl;
                                  }
                                }}
                              />
                              <div className="absolute inset-0 bg-black/25 group-hover:bg-black/40 transition-colors flex items-center justify-center">
                                <div className="w-9 h-9 rounded-full bg-black/45 backdrop-blur-md border border-white/35 text-white flex items-center justify-center group-hover:bg-[#10B981] group-hover:text-black group-hover:border-[#10B981] transition-all">
                                  <Play className="w-4 h-4 fill-current ml-0.5" />
                                </div>
                              </div>
                              {cw.episode && (
                                <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-sm text-[10px] font-bold text-[#34D399] border border-[#10B981]/40">
                                  S{cw.episode.seasonNumber || 1}:E{cw.episode.episodeNumber}
                                </div>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeFromContinueWatching(cw.id);
                                }}
                                className="absolute top-2 right-2 p-1 rounded-full bg-black/60 text-white/70 hover:text-white hover:bg-black/85 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                                aria-label={`Remove ${cw.title} from Continue Watching`}
                                title="Remove from Continue Watching"
                              >
                                <X className="w-3 h-3" />
                              </button>
                              {/* Progress bar */}
                              <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
                                <div
                                  className="h-full bg-[#10B981]"
                                  style={{ width: `${Math.max(4, Math.min(100, cw.progress || 5))}%` }}
                                />
                              </div>
                            </div>
                            <div className="p-2.5">
                              <h4 className="text-xs font-bold text-white truncate group-hover:text-[#34D399]">
                                {cw.title}
                              </h4>
                              <div className="flex items-center justify-between text-[10px] mt-0.5">
                                <span className="text-[#10B981] font-semibold truncate">{cw.vj || 'Translated'}</span>
                                <span className="text-[#94A3B8] font-mono flex-shrink-0 ml-2">
                                  {remainingMins > 0 ? `${remainingMins}m left` : `${Math.round(cw.progress || 5)}%`}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </TvContentSection>
                  )}

                  {/* 3. My Watchlist Row (if saved) matching Android HomeScreen */}
                  {watchlist.length > 0 && (
                    <TvContentSection
                      title="My Watchlist"
                      subtitle="Saved movies & series for later"
                    >
                      {watchlist.map(item => (
                        <TvMediaCard
                          key={`wl_${item.id}`}
                          item={item}
                          onClick={() => handleItemClick(item)}
                        />
                      ))}
                    </TvContentSection>
                  )}

                  {/* 4. Latest Translated Movies */}
                  <TvContentSection
                    title="Latest Translated Movies"
                    subtitle="Freshly dubbed and updated releases"
                  >
                    {allMovies.slice(0, 36).map(movie => (
                      <TvMediaCard
                        key={movie.id}
                        item={movie}
                        onClick={() => handleItemClick(movie)}
                      />
                    ))}
                  </TvContentSection>

                  {/* 5. Popular Translated Series matching Android HomeScreen */}
                  {allSeries.length > 0 && (
                    <TvContentSection
                      title="Popular Series"
                      subtitle="Full seasons translated with Veejay commentary"
                    >
                      {allSeries.map(s => (
                        <TvMediaCard
                          key={s.id}
                          item={s}
                          onClick={() => handleItemClick(s)}
                        />
                      ))}
                    </TvContentSection>
                  )}

                  {/* 6. Featured Ugandan Video Jockeys (VJs) chips matching TvVjChip in HomeScreen */}
                  <TvContentSection
                    title="Ugandan Video Jockeys (VJs)"
                    subtitle="Browse by your favorite translator"
                  >
                    {vjList.map(vj => (
                      <TvVjChip
                        key={vj.id}
                        vj={vj}
                        onClick={() => navigateTo('categories')}
                      />
                    ))}
                  </TvContentSection>

                  {/* 7. Catalog Rails */}
                  {homeRails.map(rail => (
                    <TvContentSection
                      key={rail.id}
                      title={rail.title}
                    >
                      {rail.items.map(item => (
                        <TvMediaCard
                          key={item.id}
                          item={item}
                          onClick={() => handleItemClick(item)}
                        />
                      ))}
                    </TvContentSection>
                  ))}
                </main>
              </div>
            )}

            {/* --- SCREEN: MOVIES (Clone of MoviesScreen.kt) --- */}
            {visitedScreens.has('movies') && (
              <div style={{ display: currentScreen === 'movies' ? 'block' : 'none' }}>
                <MoviesScreen
                  movies={allMovies}
                  vjs={vjList}
                  onMovieClick={handleItemClick}
                  onNavigateToSeries={(vj) => {
                    setSeriesInitialVj(vj || null);
                    navigateTo('series');
                  }}
                />
              </div>
            )}

            {/* --- SCREEN: SERIES (Clone of SeriesScreen.kt) --- */}
            {visitedScreens.has('series') && (
              <div style={{ display: currentScreen === 'series' ? 'block' : 'none' }}>
                <SeriesScreen
                  series={allSeries}
                  vjs={vjList}
                  onSeriesClick={handleItemClick}
                  initialVj={seriesInitialVj || undefined}
                />
              </div>
            )}

            {/* --- SCREEN: CATEGORIES (Clone of CategoriesScreen.kt) --- */}
            {visitedScreens.has('categories') && (
              <div style={{ display: currentScreen === 'categories' ? 'block' : 'none' }}>
                <CategoriesScreen
                  movies={[...allMovies, ...allSeries]}
                  vjs={vjList}
                  onItemClick={handleItemClick}
                />
              </div>
            )}

            {/* --- SCREEN: SEARCH (Clone of SearchScreen.kt with TV Keypad & Trending Recommendations) --- */}
            {visitedScreens.has('search') && (
              <div style={{ display: currentScreen === 'search' ? 'block' : 'none' }}>
                <SearchScreen
                  trendingMovies={trendingMovies}
                  onItemClick={handleItemClick}
                  onPlay={handlePlay}
                />
              </div>
            )}

            {/* --- SCREEN: SETTINGS (Clone of SettingsScreen.kt) --- */}
            {visitedScreens.has('settings') && (
              <div style={{ display: currentScreen === 'settings' ? 'block' : 'none' }}>
                <SettingsScreen />
              </div>
            )}
          </div>
        </div>

        {/* Mobile Bottom Navigation for phone thumb reachability (< 768px) */}
        <MunowatchMobileNav
          currentScreen={currentScreen}
          onNavigate={navigateTo}
        />
      </div>
    </div>
  );
};

export default App;
