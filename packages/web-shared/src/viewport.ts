import { onBeforeUnmount, ref } from 'vue';

const MOBILE_VIEWPORT_QUERY = '(max-width: 639px)';
const COMPACT_VIEWPORT_QUERY = '(max-height: 480px)';

function useMediaQueryFlag(query: string) {
  const matchesQuery = ref(false);

  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return matchesQuery;
  }

  const mediaQueryList = window.matchMedia(query);

  const updateMatches = (matches: boolean): void => {
    matchesQuery.value = matches;
  };

  updateMatches(mediaQueryList.matches);

  const handleChange = (event: MediaQueryListEvent): void => {
    updateMatches(event.matches);
  };

  if (typeof mediaQueryList.addEventListener === 'function') {
    mediaQueryList.addEventListener('change', handleChange);

    onBeforeUnmount(() => {
      mediaQueryList.removeEventListener('change', handleChange);
    });

    return matchesQuery;
  }

  mediaQueryList.addListener(handleChange);

  onBeforeUnmount(() => {
    mediaQueryList.removeListener(handleChange);
  });

  return matchesQuery;
}

export function useIsMobileViewport() {
  return useMediaQueryFlag(MOBILE_VIEWPORT_QUERY);
}

export function useIsCompactViewport() {
  return useMediaQueryFlag(COMPACT_VIEWPORT_QUERY);
}
