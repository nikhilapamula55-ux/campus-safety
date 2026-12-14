import {useCallback, useEffect, useState} from 'react';
import type {CampusPlaceInfo} from '../types/emergency';

interface UseCampusPlaceResult {
  campusPlace: CampusPlaceInfo | null;
  loading: boolean;
  error: string | null;
  upgradeCampusPlace: (info: CampusPlaceInfo) => void;
  retry: () => void;
}

export function useCampusPlace(): UseCampusPlaceResult {
  const [campusPlace, setCampusPlace] = useState<CampusPlaceInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch('/api/campus-location')
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(
            body.error || 'Could not resolve Geethanjali Institute campus coordinates.'
          );
        }
        return res.json() as Promise<{campusPlace: CampusPlaceInfo}>;
      })
      .then((data) => {
        if (cancelled) return;
        if (data?.campusPlace?.center) {
          setCampusPlace(data.campusPlace);
          setError(null);
        } else {
          setError('Campus coordinates were unavailable.');
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load Geethanjali Institute campus coordinates.'
        );
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const upgradeCampusPlace = useCallback((info: CampusPlaceInfo) => {
    setCampusPlace((prev) => {
      if (
        prev &&
        prev.resolutionSource === 'google_places' &&
        prev.placeId === info.placeId
      ) {
        return prev;
      }
      return info;
    });
  }, []);

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  return {campusPlace, loading, error, upgradeCampusPlace, retry};
}
