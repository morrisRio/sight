import { useCallback, useEffect, useRef, useState } from "react";
import { fetchLightboxImageUrl, isAbortError } from "../api/imageLoader";

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 8;
const ZOOM_STEP = 0.5;
const CLICK_ZOOM_STEP = 1;
const WHEEL_ZOOM_STEP = 0.05;
const PINCH_ZOOM_SENSITIVITY = 0.75;
const PINCH_CENTER_SMOOTHING = 0.9;
const DOUBLE_CLICK_MS = 300;
const PAN_EDGE_FRACTION = 0.2;
const CONTROLS_HIDE_DELAY_MS = 1200;

interface LightboxProps {
    imagePath: string;
    imageName: string;
    variantLabel?: "RAW" | "JPEG";
    infoImageKey: string;
    infoRating: number;
    infoFormat: string;
    onRate: (rating: number) => void;
    onClose: () => void;
}

export function Lightbox({
    imagePath,
    imageName,
    variantLabel,
    infoImageKey,
    infoRating,
    infoFormat,
    onRate,
    onClose,
}: LightboxProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);

    const [imageSrc, setImageSrc] = useState<string | null>(null);
    const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
    const [zoom, setZoom] = useState(1);
    const zoomRef = useRef(1);
    zoomRef.current = zoom;

    const lastMouseDownRef = useRef<{ x: number; y: number; time: number } | null>(null);
    const pinchStartRef = useRef<{
        distance: number;
        zoom: number;
        lastZoom: number;
        centerX: number;
        centerY: number;
    } | null>(null);
    const ratingFlashTokenRef = useRef(0);
    const ratingFlashTimerRef = useRef<number | null>(null);
    const [ratingFlash, setRatingFlash] = useState<{ value: number; token: number } | null>(null);
    const variantFlashTokenRef = useRef(0);
    const variantFlashTimerRef = useRef<number | null>(null);
    const prevVariantLabelRef = useRef<"RAW" | "JPEG" | undefined>(undefined);
    const [variantFlash, setVariantFlash] = useState<{ value: string; token: number } | null>(null);
    const prevImagePathRef = useRef<string | null>(null);
    const prevImageKeyRef = useRef<string | null>(null);
    const controlsHideTimerRef = useRef<number | null>(null);
    const [controlsVisible, setControlsVisible] = useState(true);

    const requestFullscreen = useCallback(async () => {
        const el = containerRef.current;
        if (!el) return;
        try {
            const anyEl = el as any;
            if (document.fullscreenElement !== el) {
                if (typeof el.requestFullscreen === "function") {
                    await el.requestFullscreen();
                } else if (typeof anyEl.webkitRequestFullscreen === "function") {
                    anyEl.webkitRequestFullscreen();
                }
            }
        } catch {
            // Fullscreen can be blocked by browser policy; ignore gracefully.
        }
    }, []);

    const exitFullscreen = useCallback(async () => {
        try {
            const anyDoc = document as any;
            if (document.fullscreenElement) {
                await document.exitFullscreen();
            } else if (typeof anyDoc.webkitExitFullscreen === "function") {
                anyDoc.webkitExitFullscreen();
            }
        } catch {
            // Ignore fullscreen exit failures.
        }
    }, []);

    const bumpControlsVisibility = useCallback(() => {
        setControlsVisible(true);
        if (controlsHideTimerRef.current !== null) {
            window.clearTimeout(controlsHideTimerRef.current);
        }
        controlsHideTimerRef.current = window.setTimeout(() => {
            setControlsVisible(false);
        }, CONTROLS_HIDE_DELAY_MS);
    }, []);

    const showImageInfoFlash = useCallback(() => {
        ratingFlashTokenRef.current += 1;
        setRatingFlash({
            value: Math.max(0, Math.min(5, infoRating)),
            token: ratingFlashTokenRef.current,
        });
        if (ratingFlashTimerRef.current !== null) {
            window.clearTimeout(ratingFlashTimerRef.current);
        }
        ratingFlashTimerRef.current = window.setTimeout(() => {
            setRatingFlash(null);
        }, 1100);

        variantFlashTokenRef.current += 1;
        setVariantFlash({ value: infoFormat, token: variantFlashTokenRef.current });
        if (variantFlashTimerRef.current !== null) {
            window.clearTimeout(variantFlashTimerRef.current);
        }
        variantFlashTimerRef.current = window.setTimeout(() => {
            setVariantFlash(null);
        }, 1100);
    }, [infoFormat, infoRating]);

    const getFitScale = useCallback(() => {
        const scroll = scrollRef.current;
        if (!scroll || !naturalSize) return 1;
        const vw = scroll.clientWidth;
        const vh = scroll.clientHeight;
        return Math.min(vw / naturalSize.w, vh / naturalSize.h, 1);
    }, [naturalSize]);

    const getPixelZoom = useCallback(() => {
        const fit = getFitScale();
        return fit > 0 ? 1 / fit : 1;
    }, [getFitScale]);

    const getDisplaySize = useCallback(() => {
        if (!naturalSize) return { w: 0, h: 0 };
        const fit = getFitScale();
        return {
            w: naturalSize.w * fit * zoom,
            h: naturalSize.h * fit * zoom,
        };
    }, [naturalSize, zoom, getFitScale]);

    const clampZoom = (z: number) => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));

    /** True if (clientX, clientY) is within the actual rendered image (not the letterbox). */
    const isClickOnRenderedImage = useCallback(
        (clientX: number, clientY: number): boolean => {
            const img = imgRef.current;
            if (!img || !naturalSize) return false;
            const rect = img.getBoundingClientRect();
            const ar = naturalSize.w / naturalSize.h;
            const boxAr = rect.width / rect.height;
            let w: number, h: number, left: number, top: number;
            if (boxAr > ar) {
                h = rect.height;
                w = h * ar;
                left = rect.left + (rect.width - w) / 2;
                top = rect.top;
            } else {
                w = rect.width;
                h = w / ar;
                left = rect.left;
                top = rect.top + (rect.height - h) / 2;
            }
            return clientX >= left && clientX <= left + w && clientY >= top && clientY <= top + h;
        },
        [naturalSize],
    );

    // --- Image load ---

    const onLoad = useCallback(() => {
        const img = imgRef.current;
        if (img) setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
    }, []);

    useEffect(() => {
        const ac = new AbortController();
        let cancelled = false;
        let createdUrl: string | null = null;

        setNaturalSize(null);
        setZoom(1);
        setImageSrc(null);

        fetchLightboxImageUrl(imagePath, ac.signal)
            .then((url) => {
                if (cancelled) {
                    URL.revokeObjectURL(url);
                    return;
                }
                createdUrl = url;
                setImageSrc(url);
            })
            .catch((err) => {
                if (cancelled || isAbortError(err)) return;
            });

        return () => {
            cancelled = true;
            ac.abort();
            if (createdUrl) {
                URL.revokeObjectURL(createdUrl);
            }
        };
    }, [imagePath]);

    useEffect(() => {
        return () => {
            if (ratingFlashTimerRef.current !== null) {
                window.clearTimeout(ratingFlashTimerRef.current);
            }
            if (variantFlashTimerRef.current !== null) {
                window.clearTimeout(variantFlashTimerRef.current);
            }
            if (controlsHideTimerRef.current !== null) {
                window.clearTimeout(controlsHideTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        bumpControlsVisibility();
    }, [bumpControlsVisibility]);

    useEffect(() => {
        requestFullscreen();
        return () => {
            exitFullscreen();
        };
    }, [requestFullscreen, exitFullscreen]);

    useEffect(() => {
        const onFullscreenChange = () => {
            const anyDoc = document as any;
            const isFullscreenActive =
                !!document.fullscreenElement || !!anyDoc.webkitFullscreenElement;
            if (!isFullscreenActive) {
                onClose();
            }
        };

        document.addEventListener("fullscreenchange", onFullscreenChange);
        document.addEventListener("webkitfullscreenchange", onFullscreenChange as EventListener);
        return () => {
            document.removeEventListener("fullscreenchange", onFullscreenChange);
            document.removeEventListener(
                "webkitfullscreenchange",
                onFullscreenChange as EventListener,
            );
        };
    }, [onClose]);

    useEffect(() => {
        const prev = prevVariantLabelRef.current;
        if (prev && variantLabel && prev !== variantLabel) {
            variantFlashTokenRef.current += 1;
            setVariantFlash({ value: variantLabel, token: variantFlashTokenRef.current });
            if (variantFlashTimerRef.current !== null) {
                window.clearTimeout(variantFlashTimerRef.current);
            }
            variantFlashTimerRef.current = window.setTimeout(() => {
                setVariantFlash(null);
            }, 1100);
        }
        prevVariantLabelRef.current = variantLabel;
    }, [variantLabel]);

    useEffect(() => {
        if (
            prevImagePathRef.current &&
            prevImagePathRef.current !== imagePath &&
            prevImageKeyRef.current !== null &&
            prevImageKeyRef.current !== infoImageKey
        ) {
            showImageInfoFlash();
        }
        prevImagePathRef.current = imagePath;
        prevImageKeyRef.current = infoImageKey;
    }, [imagePath, infoImageKey, showImageInfoFlash]);

    // --- Zoom helpers ---

    const adjustScrollForZoom = useCallback(
        (oldZoom: number, newZoom: number, cx: number, cy: number) => {
            const scroll = scrollRef.current;
            if (!scroll) return;
            requestAnimationFrame(() => {
                const ratio = newZoom / oldZoom;
                const newLeft = (scroll.scrollLeft + cx) * ratio - cx;
                const newTop = (scroll.scrollTop + cy) * ratio - cy;
                const maxX = Math.max(0, scroll.scrollWidth - scroll.clientWidth);
                const maxY = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
                scroll.scrollLeft = Math.max(0, Math.min(maxX, newLeft));
                scroll.scrollTop = Math.max(0, Math.min(maxY, newTop));
            });
        },
        [],
    );

    const zoomBy = useCallback(
        (delta: number, cx?: number, cy?: number) => {
            const scroll = scrollRef.current;
            if (!scroll) return;
            const old = zoomRef.current;
            const next = clampZoom(old + delta);
            if (next === old) return;
            const centerX = cx ?? scroll.clientWidth / 2;
            const centerY = cy ?? scroll.clientHeight / 2;
            setZoom(next);
            adjustScrollForZoom(old, next, centerX, centerY);
        },
        [adjustScrollForZoom],
    );

    // --- Wheel (trackpad pinch + Cmd+scroll) ---

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;
        const handler = (e: WheelEvent) => {
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                e.stopPropagation();
                const scroll = scrollRef.current;
                if (!scroll) return;
                const rect = scroll.getBoundingClientRect();
                const cx = e.clientX - rect.left;
                const cy = e.clientY - rect.top;
                const step = e.deltaY > 0 ? -WHEEL_ZOOM_STEP : WHEEL_ZOOM_STEP;
                zoomBy(step, cx, cy);
            }
        };
        el.addEventListener("wheel", handler, { passive: false });
        return () => el.removeEventListener("wheel", handler);
    }, [zoomBy]);

    // --- Touch pinch ---

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const dist = (t: TouchList) => {
            if (t.length < 2) return 0;
            return Math.hypot(t[1].clientX - t[0].clientX, t[1].clientY - t[0].clientY);
        };

        const onStart = (e: TouchEvent) => {
            if (e.touches.length === 2) {
                const scroll = scrollRef.current;
                if (!scroll) return;
                const rect = scroll.getBoundingClientRect();
                const centerX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
                const centerY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
                pinchStartRef.current = {
                    distance: Math.max(dist(e.touches), 0.001),
                    zoom: zoomRef.current,
                    lastZoom: zoomRef.current,
                    centerX,
                    centerY,
                };
            }
        };

        const onMove = (e: TouchEvent) => {
            if (e.touches.length === 2 && pinchStartRef.current) {
                e.preventDefault();
                const scroll = scrollRef.current;
                if (!scroll) return;
                const start = pinchStartRef.current;
                const rawScale = dist(e.touches) / start.distance;
                const scale = 1 + (rawScale - 1) * PINCH_ZOOM_SENSITIVITY;
                const newZoom = clampZoom(start.zoom * scale);

                const rect = scroll.getBoundingClientRect();
                const rawCx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
                const rawCy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;

                // Smooth pinch anchor point to reduce micro-jitter from touch input noise.
                const cx = start.centerX + (rawCx - start.centerX) * PINCH_CENTER_SMOOTHING;
                const cy = start.centerY + (rawCy - start.centerY) * PINCH_CENTER_SMOOTHING;

                const old = start.lastZoom;
                if (Math.abs(newZoom - old) < 0.0001) {
                    start.centerX = cx;
                    start.centerY = cy;
                    return;
                }
                setZoom(newZoom);
                adjustScrollForZoom(old, newZoom, cx, cy);
                start.lastZoom = newZoom;
                start.centerX = cx;
                start.centerY = cy;
            }
        };

        const onEnd = (e: TouchEvent) => {
            if (e.touches.length < 2) pinchStartRef.current = null;
        };

        el.addEventListener("touchstart", onStart, { passive: true });
        el.addEventListener("touchmove", onMove, { passive: false });
        el.addEventListener("touchend", onEnd, { passive: true });
        el.addEventListener("touchcancel", onEnd, { passive: true });
        return () => {
            el.removeEventListener("touchstart", onStart);
            el.removeEventListener("touchmove", onMove);
            el.removeEventListener("touchend", onEnd);
            el.removeEventListener("touchcancel", onEnd);
        };
    }, [adjustScrollForZoom]);

    // --- Mouse-driven pan ---

    const handleMouseMove = useCallback(
        (e: React.MouseEvent) => {
            bumpControlsVisibility();
            showImageInfoFlash();
            const scroll = scrollRef.current;
            if (!scroll || zoom <= 1) return;

            const rect = scroll.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            const vw = scroll.clientWidth;
            const vh = scroll.clientHeight;
            const maxX = Math.max(0, scroll.scrollWidth - vw);
            const maxY = Math.max(0, scroll.scrollHeight - vh);

            const edge = PAN_EDGE_FRACTION;
            const range = 1 - 2 * edge;
            const tx = Math.max(0, Math.min(1, (x / vw - edge) / range));
            const ty = Math.max(0, Math.min(1, (y / vh - edge) / range));

            if (maxX > 0) scroll.scrollLeft = tx * maxX;
            if (maxY > 0) scroll.scrollTop = ty * maxY;
        },
        [zoom, bumpControlsVisibility, showImageInfoFlash],
    );

    const applyMousePanPosition = useCallback((clientX: number, clientY: number) => {
        const scroll = scrollRef.current;
        if (!scroll) return;
        const rect = scroll.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        const vw = scroll.clientWidth;
        const vh = scroll.clientHeight;
        const maxX = Math.max(0, scroll.scrollWidth - vw);
        const maxY = Math.max(0, scroll.scrollHeight - vh);

        const edge = PAN_EDGE_FRACTION;
        const range = 1 - 2 * edge;
        const tx = Math.max(0, Math.min(1, (x / vw - edge) / range));
        const ty = Math.max(0, Math.min(1, (y / vh - edge) / range));

        if (maxX > 0) scroll.scrollLeft = tx * maxX;
        if (maxY > 0) scroll.scrollTop = ty * maxY;
    }, []);

    // --- Mouse down: zoom in immediately; double-click within 300ms resets ---

    const handleMouseDown = useCallback(
        (e: React.MouseEvent) => {
            const t = e.target as HTMLElement;
            if (t.closest(".lightbox-zoom-controls") || t.closest(".lightbox-close")) return;
            if (!isClickOnRenderedImage(e.clientX, e.clientY)) return; // only zoom when clicking on image
            const scroll = scrollRef.current;
            if (!scroll) return;

            const now = Date.now();
            const prev = lastMouseDownRef.current;

            if (
                prev &&
                now - prev.time < DOUBLE_CLICK_MS &&
                Math.abs(e.clientX - prev.x) < 10 &&
                Math.abs(e.clientY - prev.y) < 10
            ) {
                lastMouseDownRef.current = null;
                setZoom(1);
            } else {
                lastMouseDownRef.current = { x: e.clientX, y: e.clientY, time: now };
                const clickX = e.clientX;
                const clickY = e.clientY;
                const old = zoomRef.current;
                const next = clampZoom(old + CLICK_ZOOM_STEP);
                if (next === old) return;
                setZoom(next);
                requestAnimationFrame(() => {
                    applyMousePanPosition(clickX, clickY);
                });
            }
        },
        [getPixelZoom, isClickOnRenderedImage, applyMousePanPosition],
    );

    // --- Keyboard ---

    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if (e.metaKey || e.ctrlKey) {
                const num = parseInt(e.key, 10);
                // Shift+Cmd+digit and Option+Cmd+digit are the strip's filter, not a rating.
                if (num >= 0 && num <= 5 && !e.shiftKey && !e.altKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    onRate(num);
                    ratingFlashTokenRef.current += 1;
                    setRatingFlash({ value: num, token: ratingFlashTokenRef.current });
                    if (ratingFlashTimerRef.current !== null) {
                        window.clearTimeout(ratingFlashTimerRef.current);
                    }
                    ratingFlashTimerRef.current = window.setTimeout(() => {
                        setRatingFlash(null);
                    }, 1100);
                }
                return;
            }
            if (e.key === "Escape" || e.key === " ") {
                e.preventDefault();
                onClose();
            } else if (e.key === "=" || e.key === "+") {
                e.preventDefault();
                zoomBy(ZOOM_STEP);
            } else if (e.key === "-") {
                e.preventDefault();
                zoomBy(-ZOOM_STEP);
            }
        };
        window.addEventListener("keydown", handler);
        return () => window.removeEventListener("keydown", handler);
    }, [onClose, onRate, zoomBy]);

    // --- Render ---

    const { w: dw, h: dh } = getDisplaySize();

    return (
        <div
            ref={containerRef}
            className="lightbox"
            onMouseMove={handleMouseMove}
            onMouseDown={handleMouseDown}
            onClick={(e) => {
                const t = e.target as HTMLElement;
                if (e.detail > 1) return; // Ignore double-click sequences on backdrop.
                if (t.closest(".lightbox-zoom-controls") || t.closest(".lightbox-close")) return;
                if (isClickOnRenderedImage(e.clientX, e.clientY)) return; // keep zoom behavior on image
                onClose();
            }}
        >
            <div ref={scrollRef} className="lightbox-scroll">
                <div
                    className="lightbox-content"
                    style={{ width: dw || undefined, height: dh || undefined }}
                >
                    {imageSrc ? (
                        <img
                            ref={imgRef}
                            key={imagePath}
                            className="lightbox-image"
                            src={imageSrc}
                            alt={imageName}
                            onLoad={onLoad}
                            draggable={false}
                        />
                    ) : (
                        <div className="loading">Loading...</div>
                    )}
                </div>
            </div>

            <div
                className={`lightbox-zoom-controls ${controlsVisible ? "" : "hidden"}`}
                onClick={(e) => e.stopPropagation()}
            >
                <button
                    type="button"
                    className="lightbox-zoom-btn"
                    onClick={() => zoomBy(-ZOOM_STEP)}
                    title="Zoom out"
                >
                    −
                </button>
                <button
                    type="button"
                    className="lightbox-zoom-btn"
                    onClick={() => setZoom(1)}
                    title="Reset zoom"
                >
                    ⊡
                </button>
                <button
                    type="button"
                    className="lightbox-zoom-btn"
                    onClick={() => zoomBy(ZOOM_STEP)}
                    title="Zoom in"
                >
                    +
                </button>
            </div>

            <button
                type="button"
                className={`lightbox-close ${controlsVisible ? "" : "hidden"}`}
                onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                }}
                title="Close (Esc)"
            >
                ✕
            </button>

            {ratingFlash && (
                <div key={ratingFlash.token} className="lightbox-rating-flash">
                    {"★".repeat(ratingFlash.value)}
                    {"☆".repeat(5 - ratingFlash.value)}
                </div>
            )}

            {variantFlash && (
                <div key={variantFlash.token} className="lightbox-variant-flash">
                    {variantFlash.value}
                </div>
            )}
        </div>
    );
}
