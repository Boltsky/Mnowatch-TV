import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Search, X, Film, Sparkles, Flame, History, Trash2 } from 'lucide-react';
import { MediaItem } from '../../types';
import { api, isTrailerOrIntroUrl } from '../../services/api';
import { TvMediaCard } from '../common/TvMediaCard';

const SEARCH_HISTORY_KEY = 'munowatch_search_history';
const MAX_SEARCH_HISTORY = 12;

const loadSearchHistory = (): string[] => {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, MAX_SEARCH_HISTORY)
      : [];
  } catch {
    return [];
  }
};

const isTrailerOnly = (item: MediaItem) => {
  if (!item.streamUrl) return false;
  return isTrailerOrIntroUrl(item.streamUrl, item.title) && !item.id.startsWith('tk_') && !item.streamUrl.includes('preview.php') && !item.streamUrl.includes('twolekede');
};

interface SearchScreenProps {
  trendingMovies?: MediaItem[];
  onItemClick: (item: MediaItem) => void;
  onPlay: (item: MediaItem) => void;
}

export const SearchScreen: React.FC<SearchScreenProps> = ({ trendingMovies = [], onItemClick }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchHistory, setSearchHistory] = useState<string[]>(() => loadSearchHistory());
  const lastHistoryRecordRef = useRef<{ term: string; at: number }>({ term: '', at: 0 });
  const [recommendations, setRecommendations] = useState<MediaItem[]>(() =>
    (trendingMovies || []).filter(i => !isTrailerOnly(i))
  );

  const saveSearchTerm = useCallback((rawTerm: string) => {
    const term = rawTerm.trim();
    if (term.length < 2) return;

    const now = Date.now();
    const prevRecord = lastHistoryRecordRef.current;

    setSearchHistory(prev => {
      const lower = term.toLowerCase();
      let filtered = prev.filter(item => item.toLowerCase() !== lower);

      // Avoid saving partial typing prefixes added right before completing a word
      if (
        prevRecord.term &&
        now - prevRecord.at < 6000 &&
        lower.startsWith(prevRecord.term.toLowerCase()) &&
        lower !== prevRecord.term.toLowerCase()
      ) {
        filtered = filtered.filter(item => item.toLowerCase() !== prevRecord.term.toLowerCase());
      }

      const updated = [term, ...filtered].slice(0, MAX_SEARCH_HISTORY);
      try {
        localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(updated));
      } catch {}
      return updated;
    });

    lastHistoryRecordRef.current = { term, at: now };
  }, []);

  const removeHistoryItem = (termToRemove: string) => {
    setSearchHistory(prev => {
      const updated = prev.filter(item => item.toLowerCase() !== termToRemove.toLowerCase());
      try {
        localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(updated));
      } catch {}
      return updated;
    });
  };

  const clearAllHistory = () => {
    setSearchHistory([]);
    try {
      localStorage.removeItem(SEARCH_HISTORY_KEY);
    } catch {}
  };

  // Sync recommendations from trendingMovies prop or fallback fetch on mount
  useEffect(() => {
    if (trendingMovies && trendingMovies.length > 0) {
      setRecommendations(trendingMovies.filter(i => !isTrailerOnly(i)));
    } else {
      let isMounted = true;
      (async () => {
        try {
          const home = await api.getHome();
          const trendingRail = home.rails.find(r => r.id === 'rail_trending' || r.title.toLowerCase().includes('trending'));
          const items = trendingRail?.items || home.rails[0]?.items || [];
          const clean = items.filter(i => !isTrailerOnly(i));
          if (isMounted && clean.length > 0) {
            setRecommendations(clean);
          }
        } catch {}
      })();
      return () => { isMounted = false; };
    }
  }, [trendingMovies]);

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      return;
    }

    const activeQuery = query;
    const searchTimer = setTimeout(async () => {
      setLoading(true);
      const items = await api.search(activeQuery);
      const cleanItems = (items || []).filter(i => !isTrailerOnly(i));
      setResults(cleanItems);
      setLoading(false);
    }, 250);

    // Record query to history after user pauses typing
    const historyTimer = setTimeout(() => {
      saveSearchTerm(activeQuery);
    }, 1400);

    return () => {
      clearTimeout(searchTimer);
      clearTimeout(historyTimer);
    };
  }, [query, saveSearchTerm]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim()) {
      saveSearchTerm(query);
    }
  };

  const handleResultClick = (item: MediaItem) => {
    if (query.trim()) {
      saveSearchTerm(query);
    }
    onItemClick(item);
  };

  return (
    <div className="min-h-screen bg-[#010318] text-white p-4 sm:p-6 md:p-8 pb-24 md:pb-12 animate-fadeIn">
      {/* Search Bar Input & Search History */}
      <div className="max-w-2xl mx-auto space-y-4">
        <form onSubmit={handleSubmit} className="relative flex items-center">
          <Search className="absolute left-4 w-5 h-5 text-[#10B981] pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search movie, translated series, or VJ name..."
            className="w-full pl-12 pr-12 py-3.5 rounded-2xl bg-[#0A192F] border border-[#132845] focus:border-[#10B981] text-white placeholder-[#94A3B8] text-sm sm:text-base outline-none shadow-xl transition-all"
            autoFocus
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-4 p-1.5 rounded-full hover:bg-white/10 text-[#94A3B8] hover:text-white"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </form>

        {/* Search History Section */}
        {searchHistory.length > 0 ? (
          <div className="space-y-2.5 pt-1">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold uppercase tracking-wider text-[#94A3B8] flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-[#10B981]" />
                Search History
              </span>
              <button
                type="button"
                onClick={clearAllHistory}
                className="text-xs font-semibold text-[#94A3B8] hover:text-red-400 flex items-center gap-1 transition-colors"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {searchHistory.map((term) => (
                <div
                  key={term}
                  className="group flex items-center rounded-full bg-[#0A192F] hover:bg-[#10B981]/15 border border-[#1E293B] hover:border-[#10B981]/50 transition-all"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setQuery(term);
                      saveSearchTerm(term);
                    }}
                    className="flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 text-xs font-semibold text-[#CBD5E1] group-hover:text-[#34D399]"
                  >
                    <History className="w-3 h-3 text-[#64748B] group-hover:text-[#10B981]" />
                    <span>{term}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeHistoryItem(term);
                    }}
                    className="pr-2.5 pl-1 py-1.5 text-[#64748B] hover:text-red-400 transition-colors"
                    aria-label={`Remove "${term}" from search history`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-center gap-1.5 text-xs text-[#64748B] pt-0.5">
            <History className="w-3.5 h-3.5" />
            <span>Your recent searches will appear here</span>
          </div>
        )}
      </div>

      {/* Results Section */}
      <div className="mt-8 w-full max-w-[2400px] mx-auto px-4 sm:px-8 md:px-10">
        {/* Empty Query: Latest Trending Movies Recommendations */}
        {!query && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-[#132845] pb-3 gap-1">
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <Flame className="w-5 h-5 text-[#EF4444] animate-pulse" />
                Trending Movie Recommendations
              </h2>
              <span className="text-xs text-[#94A3B8]">
                Popular Ugandan translated releases & top rated picks
              </span>
            </div>

            {recommendations.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8 3xl:grid-cols-10 gap-3 sm:gap-4">
                {recommendations.map((item) => (
                  <TvMediaCard
                    key={`trending_${item.id}`}
                    item={item}
                    onClick={() => onItemClick(item)}
                    cardWidth="w-full"
                  />
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-center py-12 text-[#94A3B8] text-xs sm:text-sm">
                Loading latest recommendations...
              </div>
            )}
          </div>
        )}

        {loading && (
          <div className="flex items-center justify-center py-12 text-[#94A3B8] text-sm">
            Searching translated catalog...
          </div>
        )}

        {!loading && query && results.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center space-y-2">
            <Film className="w-12 h-12 text-[#1E293B] mb-2" />
            <p className="text-white font-semibold">No movies or series found for "{query}"</p>
            <p className="text-[#94A3B8] text-xs">Try searching by movie title, genre, or VJ name.</p>
          </div>
        )}

        {results.length > 0 && (
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-[#132845] pb-3">
              <h2 className="text-xs sm:text-sm uppercase tracking-wider font-bold text-[#94A3B8] flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[#10B981]" />
                Found <strong className="text-white">{results.length}</strong> Titles
              </h2>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8 3xl:grid-cols-10 gap-3 sm:gap-4">
              {results.map((item) => (
                <TvMediaCard
                  key={item.id}
                  item={item}
                  onClick={() => handleResultClick(item)}
                  cardWidth="w-full"
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
