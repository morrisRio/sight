import {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";
import { fullImageUrl } from "../api/client";

const ZOOM_MIN = 0.1;
const ZOOM_MAX = 4;
const ZOOM_STEP = 0.25;
const WHEEL_SENSITIVITY = 0.002;

interface LightboxProps {
    imagePath: string;
    imageName: string;
    onClose: () => void;
}

export function Lightbox({ imagePath, imageName, onClose }: LightboxProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);
    const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
    const [zoom, setZoom] = useState(1);
    const [fitMode, setFitMode] = useState(true);
    const scrollRef = useRef<HTMLDivElement>(null);
    const mouseDownPosRef = useRef<{ x: number; y: number } | null>(null);

    const onLoad = useCallback(() => {
        const img = imgRef.current;
        if (img) {
            setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
        }
    }, []);

    useEffect(() => {
        const img = imgRef.current;
        if (img?.complete && img.naturalWidth) {
            setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
        }
    }, [imagePath]);

    const applyZoom = useCallback((delta: number) => {
        setZoom((z) => {
            const next = z * (1 - delta * WHEEL_SENSITIVITY);
            return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, next));
        });
        setFitMode(false);
    }, []);

    const handleWheel = useCallback(
        (e: React.WheelEvent) => {
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                applyZoom(e.deltaY);
            }
        },
        [applyZoom],
    );

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;
        const handler = (e: WheelEvent) => {
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                applyZoom(e.deltaY);
            }
        };
        el.addEventListener("wheel", handler, { passive: false });
        return () => el.removeEventListener("wheel", handler);
    }, [applyZoom]);

    const handleKeyDown = useCallback(
        (e: KeyboardEvent) => {
            if (e.key === "Escape" || e.key === " ") {
                e.preventDefault();
                onClose();
            }
        },
        [onClose],
    );

    useEffect(() => {
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [handleKeyDown]);

    const handleMouseMove = useCallback(
        (e: React.MouseEvent) => {
            const container = containerRef.current;
            const scroll = scrollRef.current;
            if (!container || !scroll || fitMode || !naturalSize) return;

            const rect = container.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;

            const maxScrollX = Math.max(0, naturalSize.w * zoom - rect.width);
            const maxScrollY = Math.max(0, naturalSize.h * zoom - rect.height);

            if (maxScrollX > 0 || maxScrollY > 0) {
                const targetScrollX =
                    maxScrollX > 0 ? (x / rect.width) * maxScrollX : 0;
                const targetScrollY =
                    maxScrollY > 0 ? (y / rect.height) * maxScrollY : 0;
                scroll.scrollLeft = Math.max(0, Math.min(maxScrollX, targetScrollX));
                scroll.scrollTop = Math.max(0, Math.min(maxScrollY, targetScrollY));
            }
        },
        [fitMode, naturalSize, zoom],
    );

    const handleMouseLeave = useCallback(() => {}, []);

    const handleMouseDown = useCallback((e: React.MouseEvent) => {
        const target = e.target as HTMLElement;
        if (target.closest(".lightbox-zoom-controls") || target.closest(".lightbox-close"))
            return;
        mouseDownPosRef.current = { x: e.clientX, y: e.clientY };
    }, []);

    const handleClick = useCallback(
        (e: React.MouseEvent) => {
            const target = e.target as HTMLElement;
            if (target.closest(".lightbox-zoom-controls") || target.closest(".lightbox-close"))
                return;

            const down = mouseDownPosRef.current;
            mouseDownPosRef.current = null;
            if (
                down &&
                (Math.abs(e.clientX - down.x) > 5 || Math.abs(e.clientY - down.y) > 5)
            ) {
                return;
            }

            if (fitMode) {
                setFitMode(false);
                setZoom(1);
            } else {
                setFitMode(true);
                setZoom(1);
            }
        },
        [fitMode],
    );

    const handleZoomIn = useCallback(() => {
        setZoom((z) => Math.min(ZOOM_MAX, z + ZOOM_STEP));
        setFitMode(false);
    }, []);

    const handleZoomOut = useCallback(() => {
        setZoom((z) => {
            const next = z - ZOOM_STEP;
            if (next <= 0.5) {
                setFitMode(true);
                return 1;
            }
            return Math.max(ZOOM_MIN, next);
        });
    }, []);

    const handleResetZoom = useCallback(() => {
        setFitMode(true);
        setZoom(1);
    }, []);

    const displayWidth = naturalSize && !fitMode ? naturalSize.w * zoom : undefined;
    const displayHeight = naturalSize && !fitMode ? naturalSize.h * zoom : undefined;

    return (
        <div
            ref={containerRef}
            className="lightbox"
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
            onMouseDown={handleMouseDown}
            onClick={handleClick}
            onWheel={handleWheel}
        >
            <div
                ref={scrollRef}
                className={`lightbox-scroll ${fitMode ? "lightbox-fit" : ""}`}
            >
                <img
                    ref={imgRef}
                    key={imagePath}
                    className="lightbox-image"
                    src={fullImageUrl(imagePath)}
                    alt={imageName}
                    onLoad={onLoad}
                    draggable={false}
                    style={
                        fitMode
                            ? undefined
                            : {
                                  width: displayWidth,
                                  height: displayHeight,
                                  maxWidth: "none",
                                  maxHeight: "none",
                                  objectFit: "none",
                              }
                    }
                />
            </div>

            <div
                className="lightbox-zoom-controls"
                onClick={(e) => e.stopPropagation()}
            >
                <button
                    type="button"
                    className="lightbox-zoom-btn"
                    onClick={handleZoomOut}
                    title="Zoom out"
                >
                    −
                </button>
                <button
                    type="button"
                    className="lightbox-zoom-btn"
                    onClick={handleResetZoom}
                    title="Reset zoom"
                >
                    ⊡
                </button>
                <button
                    type="button"
                    className="lightbox-zoom-btn"
                    onClick={handleZoomIn}
                    title="Zoom in"
                >
                    +
                </button>
            </div>

            <button
                type="button"
                className="lightbox-close"
                onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                }}
                title="Close (Esc)"
            >
                ✕
            </button>
        </div>
    );
}
