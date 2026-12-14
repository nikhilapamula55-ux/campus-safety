import {useEffect, useState} from 'react';

interface SecureIncidentImageProps {
  src: string;
  alt: string;
  adminToken?: string | null;
  deviceId?: string;
  className?: string;
  onClick?: () => void;
}

export function SecureIncidentImage({
  src,
  alt,
  adminToken,
  deviceId,
  className,
  onClick,
}: SecureIncidentImageProps) {
  const isDataUrl = src.startsWith('data:');
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(
    isDataUrl ? src : null
  );

  useEffect(() => {
    if (isDataUrl) {
      setResolvedSrc(src);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    const headers: Record<string, string> = {};
    if (adminToken) {
      headers.Authorization = `Bearer ${adminToken}`;
    } else if (deviceId) {
      headers['X-Device-Id'] = deviceId;
    }

    fetch(src, {headers})
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setResolvedSrc(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setResolvedSrc(null);
      });

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [src, isDataUrl, adminToken, deviceId]);

  if (!resolvedSrc) {
    return (
      <div
        className={`flex items-center justify-center bg-slate-100 text-[11px] text-slate-500 ${className ?? ''}`}
      >
        Photo unavailable
      </div>
    );
  }

  return (
    <img src={resolvedSrc} alt={alt} className={className} onClick={onClick} />
  );
}
